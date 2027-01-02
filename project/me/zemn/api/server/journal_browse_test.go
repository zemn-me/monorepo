package apiserver

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/google/uuid"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"
)

func TestJournalCalendarLoadsOnlySelectedDay(t *testing.T) {
	s, _, ctx, entries, now := journalKnowledgeFixture(t)
	view := GetJournalParamsView("day")
	at := entries[0].RecordedAt
	response, err := s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &view, At: &at}})
	if err != nil {
		t.Fatal(err)
	}
	journal := response.(GetJournal200JSONResponse)
	if journal.Wiki != nil {
		t.Fatal("opening a journal entry also returned the wiki index")
	}
	if len(journal.Entries) != 1 || journal.Entries[0].Id.String() != entries[0].Id || len(journal.Entries[0].Transcript) == 0 {
		t.Fatalf("selected day should load its own transcript: %#v", journal.Entries)
	}
	if journal.Browse == nil || journal.Browse.Next == nil || journal.Browse.Previous != nil {
		t.Fatalf("missing next-day navigation: %#v", journal.Browse)
	}
	view = GetJournalParamsView("month")
	response, err = s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &view, At: &at}})
	if err != nil {
		t.Fatal(err)
	}
	month := response.(GetJournal200JSONResponse)
	if len(month.Entries) != 0 {
		t.Fatal("month browsing loaded recordings")
	}
	days := 0
	for _, period := range month.Browse.Periods {
		if period.Period == "day" {
			days++
		}
	}
	if days != 2 {
		t.Fatalf("month day choices = %d", days)
	}
	view = GetJournalParamsView("overview")
	response, err = s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &view}})
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range response.(GetJournal200JSONResponse).Entries {
		if len(entry.Transcript) != 0 || entry.AudioUrl != nil {
			t.Fatal("overview loaded recording payloads")
		}
	}
	// Empty dates remain addressable rather than silently showing a different day.
	empty := now.AddDate(0, 0, 4)
	view = GetJournalParamsView("day")
	response, err = s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &view, At: &empty}})
	if err != nil {
		t.Fatal(err)
	}
	if len(response.(GetJournal200JSONResponse).Entries) != 0 {
		t.Fatal("empty day loaded a neighboring recording")
	}
}

func TestJournalCalendarDateIsNotARecordingInstant(t *testing.T) {
	s, _, ctx, entries, _ := journalKnowledgeFixture(t)
	// Los Angeles noon on November 1 is already November 2 in Tokyo.
	entries[0].RecordedAt = time.Date(2026, 11, 1, 20, 0, 0, 0, time.UTC)
	entries[0].TimeZone = "Asia/Tokyo"
	entries[1].RecordedAt = entries[0].RecordedAt.Add(time.Hour)
	entries[1].TimeZone = "America/Los_Angeles"
	for _, entry := range entries {
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
			t.Fatal(err)
		}
	}
	view, date := GetJournalParamsView("day"), "2026-11-01"
	for _, tc := range []struct {
		params GetJournalParams
		want   string
	}{
		{GetJournalParams{View: &view, LocalDate: &date}, entries[1].Id},
		{GetJournalParams{View: &view, At: &entries[0].RecordedAt}, entries[0].Id},
	} {
		response, err := s.GetJournal(ctx, GetJournalRequestObject{Params: tc.params})
		if err != nil {
			t.Fatal(err)
		}
		got := response.(GetJournal200JSONResponse).Entries
		if len(got) != 1 || got[0].Id.String() != tc.want {
			t.Fatalf("expected recording %s, got %+v", tc.want, got)
		}
	}
}

func TestJournalCalendarWeekIncludesBothMonths(t *testing.T) {
	s, _, ctx, entries, now := journalKnowledgeFixture(t)
	for i := range entries {
		entries[i].RecordedAt = time.Date(2026, 8, 31+i, 12, 0, 0, 0, time.UTC)
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[i]); err != nil {
			t.Fatal(err)
		}
	}
	records, err := s.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		t.Fatal(err)
	}
	browse, _, _ := journalBrowse(records, "week", &entries[0].RecordedAt, nil, now)
	days := 0
	for _, choice := range browse.Periods {
		if choice.Period == "day" {
			days++
		}
	}
	if days != 2 {
		t.Fatalf("cross-month week lost day choices: %#v", browse.Periods)
	}
}

func TestJournalCalendarDayBoundsRespectDST(t *testing.T) {
	s, _, ctx, entries, now := journalKnowledgeFixture(t)
	at := time.Date(2026, 11, 1, 20, 0, 0, 0, time.UTC)
	entries[0].RecordedAt, entries[0].TimeZone = at, "America/Los_Angeles"
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[0]); err != nil {
		t.Fatal(err)
	}
	records, err := s.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		t.Fatal(err)
	}
	browse, start, end := journalBrowse(records, "day", &at, nil, now)
	if end.Sub(start) != 25*time.Hour || browse.TimeZone != "America/Los_Angeles" {
		t.Fatalf("DST day bounds: %s to %s, %s", start, end, browse.TimeZone)
	}
}

func TestJournalBrowseCitationSourcesExcludeUncitedTranscript(t *testing.T) {
	s, _, ctx, entries, _ := journalKnowledgeFixture(t)
	entries[1].Transcript = append(entries[1].Transcript, JournalTranscriptSegment{Id: "uncited", Text: "Unrelated private material"})
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[1]); err != nil {
		t.Fatal(err)
	}
	records, err := s.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		t.Fatal(err)
	}
	sources := journalBrowseSources(records, nil, []JournalSummary{{Blocks: []JournalSummaryBlock{{Citations: []JournalCitation{{EntryId: entries[1].Id, SegmentId: "s0"}}}}}})
	if len(sources) != 1 || len(sources[0].Transcript) != 1 || sources[0].Transcript[0].Id != "s0" || sources[0].AudioUrl != nil {
		t.Fatalf("citation previews loaded unrelated evidence or audio: %#v", sources)
	}
}

func TestJournalCalendarMonthNavigationCrossesYearBoundary(t *testing.T) {
	s, _, ctx, entries, now := journalKnowledgeFixture(t)
	entries[0].RecordedAt = time.Date(2025, 12, 15, 12, 0, 0, 0, time.UTC)
	entries[1].RecordedAt = time.Date(2026, 1, 15, 12, 0, 0, 0, time.UTC)
	entries[0].Location = &JournalLocation{Latitude: 51.5, Longitude: 0, AccuracyMeters: 25}
	entries[1].Location = &JournalLocation{Latitude: 40.7, Longitude: -74, AccuracyMeters: 25}
	for _, entry := range entries {
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
			t.Fatal(err)
		}
	}
	records, err := s.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		t.Fatal(err)
	}
	browse, _, _ := journalBrowse(records, "month", &entries[1].RecordedAt, nil, now)
	if browse.Previous == nil || browse.Previous.Year() != 2025 || browse.Previous.Month() != time.December || browse.Next != nil {
		t.Fatalf("month navigation lost the previous year: %#v", browse)
	}
	for _, choice := range browse.Periods {
		if choice.Period == "month" && choice.Start.Year() != 2026 {
			t.Fatal("month choices escaped selected year")
		}
	}
	if len(browse.Locations) != 1 || len(browse.Locations[0].Transcript) != 0 || browse.Locations[0].AudioUrl != nil {
		t.Fatalf("map loaded recording payloads: %#v", browse.Locations)
	}
	overview, _, _ := journalBrowse(records, "overview", nil, nil, now)
	if len(overview.Locations) != 2 {
		t.Fatalf("overview map omitted the prior year's recording: %#v", overview.Locations)
	}
	for _, point := range overview.Locations {
		if point.Location == nil || len(point.Transcript) != 0 || point.AudioUrl != nil || point.Summary != nil {
			t.Fatalf("expected only recording metadata at map point: %#v", point)
		}
	}
}

func TestJournalCalendarSummaryKeepsItsDateAcrossTimeZones(t *testing.T) {
	s, _, ctx, entries, _ := journalKnowledgeFixture(t)
	for i, title := range []string{"Selected day", "Neighboring day"} {
		start := time.Date(2026, 9, 27-i, 7, 0, 0, 0, time.UTC)
		summary := summaryRecord(title, JournalSummaryPeriodDay, start, start.Add(24*time.Hour), JournalSummaryResult{
			Title: title, Blocks: []JournalSummaryBlock{{Markdown: "A cited note.[^1]", Citations: []JournalCitation{{EntryId: entries[0].Id, SegmentId: "s0", Quote: entries[0].Transcript[0].Text}}}},
		}, "fixture")
		if err := s.putJournalRecord(ctx, JournalStoredRecord{Id: journalOwnerSubject, When: journalSummaryRecordKey(JournalSummaryPeriodDay, start), Kind: JournalStoredRecordKindSummary, Summary: &summary}); err != nil {
			t.Fatal(err)
		}
	}
	view := GetJournalParamsView("day")
	response, err := s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &view, At: &entries[0].RecordedAt}})
	if err != nil {
		t.Fatal(err)
	}
	summaries := response.(GetJournal200JSONResponse).Summaries
	if len(summaries) != 1 || summaries[0].Title != "Selected day" {
		t.Fatalf("summary selection included a neighboring date: %#v", summaries)
	}
}

func TestOverviewMapsVisibleUnfinishedRecordings(t *testing.T) {
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	past, future := now.Add(-time.Hour), now.Add(time.Hour)
	location := &JournalLocation{Latitude: 40.7, Longitude: -74, AccuracyMeters: 25}
	records := []JournalStoredRecord{
		{Entry: &JournalStoredEntry{Id: "00000000-0000-4000-8000-000000000001", TimeZone: "UTC", RecordedAt: now, Location: location, Status: JournalEntryStatusProcessing}},
		{Entry: &JournalStoredEntry{Id: "00000000-0000-4000-8000-000000000002", TimeZone: "UTC", RecordedAt: now, Location: location, Status: JournalEntryStatusFailed}},
		{Entry: &JournalStoredEntry{Id: "00000000-0000-4000-8000-000000000003", TimeZone: "UTC", RecordedAt: now, Location: location, Status: JournalEntryStatusAwaitingUpload, UploadExpiresAt: &future}},
		{Entry: &JournalStoredEntry{Id: "00000000-0000-4000-8000-000000000004", TimeZone: "UTC", RecordedAt: now, Location: location, Status: JournalEntryStatusAwaitingUpload, UploadExpiresAt: &past}},
	}
	overview, _, _ := journalBrowse(records, "overview", nil, nil, now)
	if len(overview.Locations) != 3 {
		t.Fatalf("expected three visible recording locations: %#v", overview.Locations)
	}
	for i, point := range overview.Locations {
		if point.Id.String() != records[i].Entry.Id || point.Status != JournalEntryStatus(records[i].Entry.Status) {
			t.Fatalf("unexpected map entry at position %d: %#v", i, point)
		}
	}
}

func TestPrintInventoryAndWholeVolumeAcrossDates(t *testing.T) {
	s, _, ctx, entries, _ := journalKnowledgeFixture(t)
	view := GetJournalParamsView("volumes")
	params := GetJournalParams{View: &view}
	read := func() GetJournal200JSONResponse {
		t.Helper()
		response, err := s.GetJournal(ctx, GetJournalRequestObject{Params: params})
		if err != nil {
			t.Fatal(err)
		}
		return response.(GetJournal200JSONResponse)
	}
	if _, err := s.GetJournal(t.Context(), GetJournalRequestObject{Params: params}); err == nil {
		t.Fatal("anonymous caller could read the print inventory")
	}
	index := read()
	if len(index.Entries) != 0 || len(index.Summaries) != 0 || index.Browse.PrintedEntries != nil {
		t.Fatal("inventory returned journal text")
	}
	measures := *index.Browse.PrintInventory
	sort.Slice(measures, func(i, j int) bool { return measures[i].RecordedAt.Before(measures[j].RecordedAt) })
	if len(measures) != 2 || measures[0].Id != entries[0].Id || measures[1].Id != entries[1].Id {
		t.Fatal("missing chronological inventory")
	}
	params.RecordingIds = &[]uuid.UUID{uuid.MustParse(entries[0].Id), uuid.MustParse(entries[1].Id)}
	start, end := 0, 0
	for _, word := range strings.Fields(entries[1].Transcript[0].Text) {
		end += len([]rune(word))
	}
	params.FirstCharacter, params.EndCharacter = &start, &end
	volume := read()
	printed := *volume.Browse.PrintedEntries
	if len(printed) != 2 || volume.Browse.PrintInventory != nil {
		t.Fatal("missing whole volume")
	}
	for i, entry := range printed {
		if entry.Revision == "" || entry.Revision != measures[i].Revision || entry.Id != entries[i].Id || !slices.Equal(entry.Paragraphs, []string{entries[i].Transcript[0].Text}) {
			t.Fatal("volume changed recording order or content")
		}
		for j, word := range strings.Fields(entry.Paragraphs[0]) {
			if !slices.Equal(measures[i].WordRuns[j], []int{len([]rune(word))}) {
				t.Fatal("recording measurement disagrees with transcript")
			}
		}
	}
	end = 0
	if selected := *read().Browse.PrintedEntries; len(selected) != 2 || selected[0].Id != entries[0].Id || !slices.Equal(selected[0].Paragraphs, []string{entries[0].Transcript[0].Text}) || selected[1].Id != entries[1].Id || selected[1].Revision != measures[1].Revision || len(selected[1].Paragraphs) != 0 {
		t.Fatal("range ending at the start of the next recording lost the preceding text")
	}
	end = 8
	params.RecordingIds = &[]uuid.UUID{uuid.MustParse(entries[1].Id)}
	db := &wikiReadDDB{DynamoDBClient: s.ddb, allowed: map[string]bool{entries[1].Id: true}, entries: map[string]bool{}}
	s.ddb = db
	if selected := *read().Browse.PrintedEntries; len(selected) != 1 || selected[0].Id != entries[1].Id {
		t.Fatal("returned an adjacent recording")
	}
	start, end = 2, 8
	if selected := *read().Browse.PrintedEntries; len(selected) != 1 || !slices.Equal(selected[0].Paragraphs, []string{"simir i"}) {
		t.Fatal("pickup did not cut the selected recording at its character boundaries")
	}
	entries[1].Title = ptr("Revised heading")
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[1]); err != nil {
		t.Fatal(err)
	}
	renamed := (*read().Browse.PrintedEntries)[0]
	if renamed.Revision == measures[1].Revision || renamed.Title != "Revised heading" {
		t.Fatal("title-only edit did not revise the printed volume")
	}
	entries[1].Transcript[0].Text += " More words."
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[1]); err != nil {
		t.Fatal(err)
	}
	if selected := *read().Browse.PrintedEntries; len(selected) != 1 || selected[0].Revision == renamed.Revision || !slices.Equal(selected[0].Paragraphs, []string{"simir i"}) {
		t.Fatal("a matching text prefix concealed an edited recording")
	}
	if db.queries != 0 || len(db.entries) != 1 || !db.entries[entries[1].Id] {
		t.Fatal("pickup did not restrict storage reads to its selected recording")
	}
	entries[1].Status = JournalEntryStatusProcessing
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[1]); err != nil {
		t.Fatal(err)
	}
	response, err := s.GetJournal(ctx, GetJournalRequestObject{Params: params})
	if _, conflict := response.(GetJournal409Response); err != nil || !conflict {
		t.Fatalf("unavailable recording returned %T, %v", response, err)
	}
}

func TestVolumePickupPrintsPublishedSummaryBeforeItsRecording(t *testing.T) {
	s, curator, ctx, entries, now := journalKnowledgeFixture(t)
	if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
		t.Fatal(err)
	}
	result := journalKnowledgeResult(entries)
	curator.result = &result
	if err := s.RefreshJournalKnowledge(ctx, now.Add(10*time.Minute)); err != nil {
		t.Fatal(err)
	}
	params := GetJournalParams{View: ptr(GetJournalParamsView("volumes"))}
	read := func() *JournalBrowse {
		t.Helper()
		response, err := s.GetJournal(ctx, GetJournalRequestObject{Params: params})
		if err != nil {
			t.Fatal(err)
		}
		return response.(GetJournal200JSONResponse).Browse
	}
	index := read()
	var revision string
	for _, measure := range *index.PrintInventory {
		if measure.Id == entries[0].Id && measure.SummaryWordRuns != nil {
			revision = measure.Revision
		}
	}
	if revision == "" || index.PrintedEntries != nil {
		t.Fatal("missing summary measurement")
	}
	params.RecordingIds = &[]uuid.UUID{uuid.MustParse(entries[0].Id)}
	params.IncludeSummaries = ptr(true)
	summary := "The move involved Kasimir. The following day's recording clarified the name."
	end := len(strings.Join(strings.Fields(summary), ""))
	params.FirstCharacter, params.EndCharacter = ptr(0), ptr(end+1)
	entry := (*read().PrintedEntries)[0]
	if entry.Revision != revision || !slices.Equal(entry.Paragraphs, []string{summary, "I"}) {
		t.Fatalf("picked up %#v", entry)
	}
	if err := s.deleteJournalEntry(ctx, journalOwnerSubject, entries[1]); err != nil {
		t.Fatal(err)
	}
	params.EndCharacter = ptr(1)
	entry = (*read().PrintedEntries)[0]
	if entry.Revision == revision || !slices.Equal(entry.Paragraphs, []string{"I"}) {
		t.Fatal("deleted evidence remained in print")
	}
}

func TestVolumePrintsSummaryWithoutTranscriptText(t *testing.T) {
	id := uuid.New()
	entry := JournalStoredEntry{Id: id.String(), Status: JournalEntryStatusReady, Summary: &JournalSummary{
		Blocks: []JournalSummaryBlock{{Markdown: "A **map** &amp; `key` for [the desk](/wiki/desk).[^1]"}},
	}}
	records := []JournalStoredRecord{{Entry: &entry}}
	inventory := printedJournal(records, GetJournalParams{}, time.Now()).(GetJournal200JSONResponse)
	measure := (*inventory.Browse.PrintInventory)[0]
	wantWords := [][]int{{1}, {3}, {1}, {3}, {3}, {3}, {5}}
	if measure.SummaryWordRuns == nil || !slices.EqualFunc(*measure.SummaryWordRuns, wantWords, slices.Equal[[]int]) {
		t.Fatalf("summary word measurements: %v", measure.SummaryWordRuns)
	}
	encoded, err := json.Marshal(measure)
	if err != nil || !strings.Contains(string(encoded), `"wordRuns":[]`) {
		t.Fatalf("invalid empty transcript: %s %v", encoded, err)
	}
	pickup := selectedJournalVolume(records, GetJournalParams{RecordingIds: &[]uuid.UUID{id},
		IncludeSummaries: ptr(true), FirstCharacter: ptr(0), EndCharacter: ptr(19)}).(GetJournal200JSONResponse)
	if got := (*pickup.Browse.PrintedEntries)[0].Paragraphs; !slices.Equal(got, []string{"A map & key for the desk."}) {
		t.Fatal(got)
	}
}

func TestVolumePickupRequiresVolumesView(t *testing.T) {
	s, _, ctx, entries, _ := journalKnowledgeFixture(t)
	params := GetJournalParams{RecordingIds: &[]uuid.UUID{uuid.MustParse(entries[0].Id)},
		FirstCharacter: ptr(0), EndCharacter: ptr(4), InventoryRevision: ptr("prior inventory")}
	response, err := s.GetJournal(ctx, GetJournalRequestObject{Params: params})
	if _, bad := response.(GetJournal400Response); err != nil || !bad {
		t.Fatalf("misdirected pickup returned %T, %v", response, err)
	}
}

func TestVolumePickupRejectsOffsetWithoutRecordingRange(t *testing.T) {
	s, _, ctx, _, _ := journalKnowledgeFixture(t)
	view := GetJournalParamsView("volumes")
	result, err := s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &view, FirstCharacter: ptr(0)}})
	if _, bad := result.(GetJournal400Response); err != nil || !bad {
		t.Fatalf("offset-only pickup returned %T, %v", result, err)
	}
}

func TestVolumeInventoryDescribesMixedScriptWordRuns(t *testing.T) {
	view := GetJournalParamsView("volumes")
	entry := JournalStoredEntry{Id: "mixed", TimeZone: "UTC", Status: JournalEntryStatusReady, Transcript: []JournalTranscriptSegment{{Text: "é語🎵a"}}}
	response := printedJournal([]JournalStoredRecord{{Entry: &entry}}, GetJournalParams{View: &view}, time.Now())
	runs := (*response.(GetJournal200JSONResponse).Browse.PrintInventory)[0].WordRuns
	if len(runs) != 1 || !slices.Equal(runs[0], []int{1, -2, 1}) {
		t.Fatalf("mixed-script inventory = %v", runs)
	}
}

// Model DynamoDB's exclusive start key and allow snapshot verification only
// after the final storage page.
type journalInventoryPageDB struct {
	DynamoDBClient
	lastPage bool
}

func (db *journalInventoryPageDB) Query(ctx context.Context, in *dynamodb.QueryInput, options ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error) {
	after := keyTableRecordWhen(in.ExclusiveStartKey)
	if after == "" && db.lastPage {
		db.lastPage = false
		return db.DynamoDBClient.Query(ctx, in, options...)
	}
	if !strings.HasPrefix(after, "ENTRY#") || !strings.Contains(*in.KeyConditionExpression, "begins_with") || keyTableRecordID(in.ExclusiveStartKey) != journalOwnerSubject {
		return nil, fmt.Errorf("unbounded continuation")
	}
	out, err := db.DynamoDBClient.Query(ctx, in, options...)
	if err != nil {
		return nil, err
	}
	var items []map[string]types.AttributeValue
	for _, item := range out.Items {
		key := keyTableRecordWhen(item)
		if strings.HasPrefix(key, "ENTRY#") && key > after {
			items = append(items, item)
		}
	}
	sort.Slice(items, func(i, j int) bool { return keyTableRecordWhen(items[i]) < keyTableRecordWhen(items[j]) })
	out.Items = items
	db.lastPage = len(items) <= 1
	if len(items) > 1 {
		out.Items = items[:1]
		out.LastEvaluatedKey = map[string]types.AttributeValue{"when": items[0]["when"], "id": items[0]["id"]}
	}
	return out, nil
}

func TestVolumeInventoryContinuationIncludesEveryRecording(t *testing.T) {
	s, _, ctx, entries, _ := journalKnowledgeFixture(t)
	third := entries[0]
	third.TimeZone = "Europe/London"
	third.RecordedAt = entries[1].RecordedAt.Add(time.Hour)
	third.Id = "ffffffff-ffff-4fff-afff-ffffffffffff"
	entries = append(entries, third)
	for i := range entries {
		entries[i].Transcript[0].Text = strings.Repeat("w ", 140000)
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[i]); err != nil {
			t.Fatal(err)
		}
	}
	view := GetJournalParamsView("volumes")
	params := GetJournalParams{View: &view}
	storage := s.ddb
	paged := &journalInventoryPageDB{DynamoDBClient: storage}
	read := func() GetJournalResponseObject {
		t.Helper()
		if params.InventoryAfter != nil {
			s.ddb = paged
			defer func() { s.ddb = storage }()
		}
		result, err := s.GetJournal(ctx, GetJournalRequestObject{Params: params})
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	initial := read().(GetJournal200JSONResponse).Browse
	params.InventoryRevision = initial.InventoryRevision
	seen := []string{}
	page := initial
	for {
		if page.TimeZone != "Europe/London" || !page.Focus.Equal(third.RecordedAt) {
			t.Fatal("continuation changed inventory metadata")
		}
		if len(*page.PrintInventory) != 1 || len((*page.PrintInventory)[0].WordRuns) != 140000 {
			t.Fatal("expected one complete recording per page")
		}
		seen = append(seen, (*page.PrintInventory)[0].Id)
		if page.NextInventory == nil {
			break
		}
		params.InventoryAfter = page.NextInventory
		page = read().(GetJournal200JSONResponse).Browse
	}
	expected := []string{entries[0].Id, entries[1].Id, third.Id}
	sort.Strings(expected)
	if !slices.Equal(seen, expected) {
		t.Fatalf("read %v, expected %v", seen, expected)
	}
	// Removing text already returned on the first page must also invalidate
	// the otherwise unchanged last page.
	if err := s.deleteJournalEntry(ctx, journalOwnerSubject, entries[0]); err != nil {
		t.Fatal(err)
	}
	if _, conflict := read().(GetJournal409Response); !conflict {
		t.Fatal("completed obsolete prefix after deletion")
	}
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[0]); err != nil {
		t.Fatal(err)
	}
	third.RecordedAt = third.RecordedAt.Add(-time.Hour)
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, third); err != nil {
		t.Fatal(err)
	}
	if _, conflict := read().(GetJournal409Response); !conflict {
		t.Fatal("changed snapshot completed successfully")
	}
}

func TestVolumeInventoryContinuationSkipsPendingDeletion(t *testing.T) {
	s, _, ctx, examples, _ := journalKnowledgeFixture(t)
	s.ddb = &inMemoryDDB{}
	var ids []string
	for n := 1; n <= 3; n++ {
		e := examples[0]
		e.Id = fmt.Sprintf("00000000-0000-4000-8000-%012d", n)
		e.AudioKey = journalEntryKey(e.Id)
		e.Transcript = []JournalTranscriptSegment{{Text: strings.Repeat("w ", 140000)}}
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, e); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, e.Id)
	}
	s.journalObjects = interruptedJournalDelete{s.journalObjects, "entries/" + ids[1] + "/metadata.json"}
	response, err := s.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(ids[1])})
	if response != nil || err == nil {
		t.Fatalf("DELETE should leave a pending tombstone: %T, %v", response, err)
	}
	view := GetJournalParamsView("volumes")
	params := GetJournalParams{View: &view}
	read := func() *JournalBrowse {
		t.Helper()
		result, err := s.GetJournal(ctx, GetJournalRequestObject{Params: params})
		page, ok := result.(GetJournal200JSONResponse)
		if !ok || err != nil {
			t.Fatalf("inventory returned %T, %v", result, err)
		}
		return page.Browse
	}
	initial := read()
	if len(*initial.PrintInventory) != 1 || (*initial.PrintInventory)[0].Id != ids[0] || initial.NextInventory == nil {
		t.Fatal("expected first live recording and continuation")
	}
	s.ddb = &journalInventoryPageDB{DynamoDBClient: s.ddb}
	params.InventoryRevision, params.InventoryAfter = initial.InventoryRevision, initial.NextInventory
	hidden := read()
	if len(*hidden.PrintInventory) != 0 || hidden.NextInventory == nil {
		t.Fatal("tombstoned storage page disclosed an inventory measure or stopped early")
	}
	if !strings.HasPrefix(*hidden.NextInventory, ids[1]+"~") {
		t.Fatal("continuation did not advance over the hidden storage row")
	}
	params.InventoryAfter = hidden.NextInventory
	final := read()
	if len(*final.PrintInventory) != 1 || (*final.PrintInventory)[0].Id != ids[2] || final.NextInventory != nil {
		t.Fatal("final inventory did not deliver the remaining live recording")
	}
}

func TestSelectedVolumeBoundsLargeResponsesAndPreservesOrder(t *testing.T) {
	const count = 100
	s, _, ctx, samples, _ := journalKnowledgeFixture(t)
	ids := make([]uuid.UUID, count)
	text := strings.Repeat("a", 140*1024)
	for i := range ids {
		ids[i] = uuid.MustParse(fmt.Sprintf("%08x-0000-4000-8000-000000000001", i))
		entry := samples[0]
		entry.Id = ids[i].String()
		entry.Transcript = []JournalTranscriptSegment{{Text: text}}
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
			t.Fatal(err)
		}
	}
	db := &wikiReadDDB{DynamoDBClient: s.ddb}
	s.ddb = db
	view := GetJournalParamsView("volumes")
	first, end := 5, 17
	pages, read := 0, 0
	for read < count {
		remaining := ids[read:]
		params := GetJournalParams{View: &view, RecordingIds: &remaining, FirstCharacter: &first, EndCharacter: &end}
		db.allowed, db.entries = map[string]bool{}, map[string]bool{}
		for _, id := range remaining[:min(4, len(remaining))] {
			db.allowed[id.String()] = true
		}
		res, err := s.GetJournal(ctx, GetJournalRequestObject{Params: params})
		if err != nil {
			t.Fatal(err)
		}
		response := res.(GetJournal200JSONResponse)
		if len(db.entries) > 4 || db.queries != 0 {
			t.Fatal("pickup read outside its storage window")
		}
		encoded, err := json.Marshal(response)
		if err != nil || len(encoded) > 513*1024 {
			t.Fatalf("pickup page used %d bytes: %v", len(encoded), err)
		}
		printed := *response.Browse.PrintedEntries
		if len(printed) == 0 {
			t.Fatal("pickup did not make progress")
		}
		for _, item := range printed {
			expected := text
			if read == 0 {
				expected = text[first:]
			}
			if read == count-1 {
				expected = text[:end]
			}
			if item.Id != ids[read].String() || !slices.Equal(item.Paragraphs, []string{expected}) {
				t.Fatalf("incorrect selection at %d", read)
			}
			read++
		}
		if read < count && (response.Browse.NextRecording == nil || *response.Browse.NextRecording != ids[read].String()) {
			t.Fatal("incorrect continuation")
		}
		if read == count && response.Browse.NextRecording != nil {
			t.Fatal("unexpected final continuation")
		}
		first = 0
		pages++
	}
	if pages < 2 {
		t.Fatal("large pickup returned one response")
	}
}

func TestPickupBoundsOneRecordingWithoutDiscardingTypesetWords(t *testing.T) {
	entry := JournalStoredEntry{Id: uuid.NewString(), Status: JournalEntryStatusReady,
		Transcript: []JournalTranscriptSegment{{Text: "a" + strings.Repeat(" ", 3<<20) + "b"}}}
	ids := []uuid.UUID{uuid.MustParse(entry.Id)}
	start, end := 0, 2
	params := GetJournalParams{RecordingIds: &ids, FirstCharacter: &start, EndCharacter: &end}
	pick := func() GetJournalResponseObject {
		return selectedJournalVolume([]JournalStoredRecord{{Entry: &entry}}, params)
	}
	printed := *pick().(GetJournal200JSONResponse).Browse.PrintedEntries
	if len(printed) != 1 || !slices.Equal(printed[0].Paragraphs, []string{"a b"}) {
		t.Fatal("lost printable words")
	}
	entry.Transcript[0].Text = strings.Repeat("x", 3<<20)
	end = len(entry.Transcript[0].Text)
	if _, ok := pick().(GetJournal413Response); !ok {
		t.Fatal("unbounded single selection")
	}
	end = 2
	if got := (*pick().(GetJournal200JSONResponse).Browse.PrintedEntries)[0].Paragraphs; !slices.Equal(got, []string{"xx"}) {
		t.Fatal("shorter selection failed")
	}
}

func TestLegacyPrintRefusesOversizedDayInsteadOfReturningPartialPages(t *testing.T) {
	at := time.Date(2025, 12, 2, 7, 59, 0, 0, time.UTC)
	records := make([]JournalStoredRecord, 24)
	text := strings.Repeat("a", 300<<10)
	for i := range records {
		records[i].Entry = &JournalStoredEntry{Id: uuid.NewString(), RecordedAt: at, Status: JournalEntryStatusReady, Transcript: []JournalTranscriptSegment{{Text: text}}}
	}
	calendar := JournalBrowse{TimeZone: "UTC", Focus: at}
	if _, ok := legacyPrintedJournal(records, calendar, "day", at, at.Add(time.Hour)).(GetJournal413Response); !ok {
		t.Fatal("oversized legacy day returned partial or undeliverable pages")
	}
}

func TestRecordingPinFollowsCivilDateAcrossCalendarZones(t *testing.T) {
	// The overview links to the exact recording instant. It is still
	// December in the newer entry's zone at that instant.
	at := time.Date(2027, time.January, 1, 4, 0, 0, 0, time.UTC)
	now := at.Add(24 * time.Hour)
	records := []JournalStoredRecord{
		{Entry: &JournalStoredEntry{Id: "00000000-0000-4000-8000-000000000001", TimeZone: "UTC", RecordedAt: at, Status: JournalEntryStatusReady, Location: &JournalLocation{Latitude: 40.7, Longitude: -74, AccuracyMeters: 25}}},
		{Entry: &JournalStoredEntry{Id: "00000000-0000-4000-8000-000000000002", TimeZone: "America/Los_Angeles", RecordedAt: now, Status: JournalEntryStatusReady}},
	}
	for _, view := range []string{"day", "month", "year"} {
		browse, start, _ := journalBrowse(records, view, &at, nil, now)
		if start.Year() != 2027 || start.Month() != time.January {
			t.Errorf("%s opened %s for the January recording", view, start)
		}
		if view != "day" && (len(browse.Locations) != 1 || browse.Locations[0].Id.String() != records[0].Entry.Id) {
			t.Errorf("%s lost the recording pin: %#v", view, browse.Locations)
		}
	}
}
