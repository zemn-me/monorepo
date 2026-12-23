package apiserver

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"
)

// Exercise the HTTP date editor contract against published curation and durable
// storage, rather than testing the frontend's fallback label in isolation.
func TestJournalDateCorrectionPreservesPublishedKnowledge(t *testing.T) {
	server, curator, ctx, entries, now := journalKnowledgeFixture(t)
	result := journalKnowledgeResult(entries)
	for i := range result.Entries {
		result.Entries[i].Title = []string{"Planning the move", "A conversation with Kasimir"}[i]
	}
	curator.result = &result
	for _, at := range []time.Time{now, now.Add(5 * time.Minute)} {
		if err := server.RefreshJournalKnowledge(ctx, at); err != nil {
			t.Fatal(err)
		}
	}
	handler := Handler(NewStrictHandler(server, nil))
	request := func(method, path, body string, target any) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body)).WithContext(ctx)
		req.Header.Set("Content-Type", "application/json")
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, req)
		if response.Code != http.StatusOK {
			t.Fatalf("%s %s: %d %s", method, path, response.Code, response.Body.String())
		}
		if err := json.Unmarshal(response.Body.Bytes(), target); err != nil {
			t.Fatal(err)
		}
	}
	type recording struct {
		ID         string                     `json:"id"`
		Title      *string                    `json:"title"`
		RecordedAt time.Time                  `json:"recordedAt"`
		Summary    *JournalSummary            `json:"summary"`
		Transcript []JournalTranscriptSegment `json:"transcript"`
	}
	type diary struct {
		Summaries []JournalSummary        `json:"summaries"`
		Entries   []recording             `json:"entries"`
		Wiki      []JournalWikiIndexEntry `json:"wiki"`
	}
	var before diary
	request(http.MethodGet, "/journal", "", &before)
	wantTitles := map[string]string{}
	wantBlocks := map[string][]JournalSummaryBlock{}
	for _, day := range before.Summaries {
		wantBlocks[day.Title] = day.Blocks
	}
	for _, entry := range before.Entries {
		if entry.Title == nil || len(wantBlocks[*entry.Title]) == 0 {
			t.Fatal("fixture did not publish a titled day")
		}
		wantTitles[entry.ID] = *entry.Title
	}
	for _, date := range []string{"2026-09-26", "2026-09-25"} {
		var edited recording
		request(http.MethodPatch, "/journal/entries/"+entries[0].Id, `{"recordedDate":"`+date+`"}`, &edited)
		if edited.Title == nil || *edited.Title != wantTitles[edited.ID] {
			t.Fatal("date editor response lost the edited recording's title")
		}
		var after diary
		request(http.MethodGet, "/journal", "", &after)
		if len(after.Entries) != len(before.Entries) {
			t.Fatal("date edit removed a recording")
		}
		for _, entry := range after.Entries {
			title := "Voice note"
			if entry.Title != nil {
				title = *entry.Title
			} else if entry.Summary != nil {
				title = entry.Summary.Title
			}
			if title != wantTitles[entry.ID] {
				t.Fatalf("after editing %s, recording %s became %q; want %q", entries[0].Id, entry.ID, title, wantTitles[entry.ID])
			}
			if entry.Summary != nil {
				t.Fatal("unexpected per-recording summary")
			}
			found := false
			for _, day := range after.Summaries {
				if day.Id == "day:"+entry.RecordedAt.Format(time.DateOnly) && day.Title == title && reflect.DeepEqual(day.Blocks, wantBlocks[title]) {
					found = true
				}
			}
			if !found {
				t.Fatal("daily summary did not follow the corrected recording")
			}
			if len(entry.Transcript) == 0 {
				t.Fatal("date correction removed the original transcript")
			}
			if entry.ID == entries[0].Id && entry.RecordedAt.Format(time.DateOnly) != date {
				t.Fatalf("recording date = %s, want %s", entry.RecordedAt, date)
			}
		}
		if !reflect.DeepEqual(after.Wiki, before.Wiki) {
			t.Fatal("date correction discarded published wiki pages")
		}
		var page JournalWikiPage
		request(http.MethodGet, "/journal/wiki/"+result.Pages[0].Id.String(), "", &page)
		if !reflect.DeepEqual(page, result.Pages[0]) {
			t.Fatal("date correction changed the published wiki page")
		}
		_, matches, err := server.searchJournalMCP(ctx, nil, journalMCPFilter{})
		if err != nil || len(matches.Entries) != len(after.Entries) {
			t.Fatalf("read recordings through MCP: %#v %v", matches, err)
		}
		for _, match := range matches.Entries {
			if match.Title != wantTitles[match.ID] {
				t.Fatalf("MCP recording title = %q, want %q", match.Title, wantTitles[match.ID])
			}
			_, recording, err := server.getJournalEntryMCP(ctx, nil, journalMCPTranscriptArgs{ID: match.ID})
			if err != nil || recording.Title == nil || *recording.Title != match.Title || recording.Summary != nil || len(recording.Transcript) == 0 {
				t.Fatalf("MCP recording lost its title or transcript: %#v %v", recording, err)
			}
		}
	}
}

// Curator date corrections use the same public diary surfaces as manual edits.
func TestJournalCuratorCorrectsRecordingDateWithoutLosingKnowledge(t *testing.T) {
	server, curator, ctx, entries, now := journalKnowledgeFixture(t)
	result := journalKnowledgeResult(entries)
	entries[0].TimeZone = "America/Los_Angeles"
	entries[0].Transcript[0].Text = "This recording is for September 25, 2026. I spoke to Cass about moving."
	if err := server.updateJournalEntry(ctx, journalOwnerSubject, entries[0]); err != nil {
		t.Fatal(err)
	}
	result = journalKnowledgeResult(entries)
	curator.result = &result
	for _, at := range []time.Time{now, now.Add(5 * time.Minute), now.Add(10 * time.Minute)} {
		if err := server.RefreshJournalKnowledge(ctx, at); err != nil {
			t.Fatal(err)
		}
	}
	result.DateCorrections = []JournalCuratedDateCorrection{{
		EntryId: result.Entries[0].EntryId, RecordedDate: "2026-09-25",
		Citations: []JournalCitation{{EntryId: entries[0].Id, SegmentId: "s0", Quote: entries[0].Transcript[0].Text}},
	}}
	// A user edit makes the corpus eligible for another curation; that later
	// complete generation can correct another previously published recording.
	entries[1].RecordedAt = entries[1].RecordedAt.Add(24 * time.Hour)
	if err := server.updateJournalEntry(ctx, journalOwnerSubject, entries[1]); err != nil {
		t.Fatal(err)
	}
	for _, at := range []time.Time{now.Add(25 * time.Hour), now.Add(25*time.Hour + 5*time.Minute)} {
		if err := server.RefreshJournalKnowledge(ctx, at); err != nil {
			t.Fatal(err)
		}
	}

	handler := Handler(NewStrictHandler(server, nil))
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/journal", nil).WithContext(ctx))
	if response.Code != http.StatusOK {
		t.Fatalf("GET journal: %d", response.Code)
	}
	var diary GetJournal200JSONResponse
	if err := json.Unmarshal(response.Body.Bytes(), &diary); err != nil {
		t.Fatal(err)
	}
	if len(diary.Entries) != len(entries) || (diary.Wiki == nil || len(*diary.Wiki) != len(result.Pages)) {
		t.Fatal("curator correction lost published knowledge")
	}
	for _, entry := range diary.Entries {
		if entry.Summary != nil || entry.Title == nil || *entry.Title != "The move" {
			t.Fatal("incorrect corrected recording metadata")
		}
		start, end := periodBounds(entry.RecordedAt, journalZone(entry.TimeZone), "day")
		found := false
		for _, day := range diary.Summaries {
			if day.Start.Equal(start) && day.End.Equal(end) && len(day.Blocks) > 0 {
				found = true
			}
		}
		if !found {
			t.Fatal("summary did not follow corrected local day")
		}
		if entry.Id.String() == entries[0].Id {
			location, err := time.LoadLocation("America/Los_Angeles")
			if err != nil {
				t.Fatal(err)
			}
			if got := entry.RecordedAt.In(location).Format(time.DateOnly); got != "2026-09-25" {
				t.Fatalf("curator left recording date at %s", got)
			}
			if entry.RecordedAt.In(location).Hour() != entries[0].RecordedAt.In(location).Hour() {
				t.Fatal("date correction changed recording's local time")
			}
		}
	}
	for _, page := range result.Pages {
		response := httptest.NewRecorder()
		handler.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/journal/wiki/"+page.Id.String(), nil).WithContext(ctx))
		if response.Code != http.StatusOK {
			t.Fatalf("wiki unavailable after date correction: %d", response.Code)
		}
	}
	records, err := server.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		t.Fatal(err)
	}
	_, fingerprint := journalCorpusHashes(journalCorpusFromRecords(records))
	state, err := server.readJournalCurationState(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if state.PublishedFingerprint != fingerprint {
		t.Fatal("curator dates made its own generation dirty")
	}
}

func TestVolumePickupPreservesCallerOrderAcrossHTTP(t *testing.T) {
	s, _, ctx, entries, _ := journalKnowledgeFixture(t)
	entries[0].Transcript = []JournalTranscriptSegment{{Text: "abcdef"}}
	entries[1].Transcript = []JournalTranscriptSegment{{Text: "uvwxyz"}}
	for _, entry := range entries {
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
			t.Fatal(err)
		}
	}
	// The wire has one recordingIds value. Reordering query keys at a proxy
	// cannot change which recording receives each boundary offset.
	query := url.Values{"recordingIds": {entries[1].Id + "," + entries[0].Id}, "firstCharacter": {"2"}, "endCharacter": {"3"}, "view": {"volumes"}}
	req := httptest.NewRequest(http.MethodGet, "/journal?"+query.Encode(), nil).WithContext(ctx)
	w := httptest.NewRecorder()
	Handler(NewStrictHandler(s, nil)).ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("HTTP %d: %s", w.Code, w.Body.String())
	}
	var result Journal
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	printed := *result.Browse.PrintedEntries
	if len(printed) != 2 || printed[0].Id != entries[1].Id || printed[1].Id != entries[0].Id ||
		!reflect.DeepEqual(printed[0].Paragraphs, []string{"wxyz"}) || !reflect.DeepEqual(printed[1].Paragraphs, []string{"abc"}) {
		t.Fatalf("wrong ordered pickup: %#v", printed)
	}

	query.Set("recordingIds", entries[1].Id)
	for _, offset := range []string{"0", "3", "6", "7"} {
		query.Set("firstCharacter", offset)
		query.Set("endCharacter", offset)
		w = httptest.NewRecorder()
		Handler(NewStrictHandler(s, nil)).ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/journal?"+query.Encode(), nil).WithContext(ctx))
		if offset == "7" {
			if w.Code != http.StatusConflict {
				t.Fatalf("out-of-range empty slice returned HTTP %d", w.Code)
			}
			continue
		}
		var empty Journal
		if w.Code != http.StatusOK {
			t.Fatalf("empty slice at %s returned HTTP %d", offset, w.Code)
		}
		if err := json.Unmarshal(w.Body.Bytes(), &empty); err != nil {
			t.Fatal(err)
		}
		got := *empty.Browse.PrintedEntries
		if len(got) != 1 || got[0].Id != printed[0].Id || got[0].Revision == "" || got[0].Revision != printed[0].Revision || !reflect.DeepEqual(got[0].Paragraphs, []string{}) {
			t.Fatalf("empty slice at %s lost recording metadata or did not return []: %#v", offset, got)
		}
	}

	query.Set("recordingIds", entries[1].Id+",invalid")
	w = httptest.NewRecorder()
	Handler(NewStrictHandler(s, nil)).ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/journal?"+query.Encode(), nil).WithContext(ctx))
	if w.Code != http.StatusBadRequest {
		t.Fatalf("invalid recording UUID returned HTTP %d", w.Code)
	}
}

// The deployed study shelves an overview of local dates, then loads one day
// per pickup. Decode exactly the fields consumed by that browser bundle.
func TestDeployedStudyPrintsItsShelvedDayOverHTTP(t *testing.T) {
	s, _, ctx, entries, _ := journalKnowledgeFixture(t)
	at := time.Date(2025, 12, 2, 7, 59, 0, 0, time.UTC)
	zone := "America/Los_Angeles"
	for i, entry := range entries {
		entry.TimeZone = zone
		entry.RecordedAt = at.Add(time.Duration(i) * time.Minute)
		entry.Title = ptr("Recording")
		entry.Transcript = []JournalTranscriptSegment{{Text: strings.Repeat("界", 16)}}
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
			t.Fatal(err)
		}
	}
	handler := Handler(NewStrictHandler(s, nil))
	get := func(ctx context.Context, query string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/journal?"+query, nil).WithContext(ctx))
		return w
	}
	type oldEntry struct {
		RecordedAt time.Time
		Title      string
		Pages      [][]string
	}
	type oldJournal struct {
		Browse struct {
			TimeZone       string
			PrintedDays    map[string]int
			PrintedEntries []oldEntry
		}
	}
	read := func(query string) oldJournal {
		t.Helper()
		w := get(ctx, query)
		var result oldJournal
		if w.Code != 200 {
			t.Fatalf("HTTP %d: %s", w.Code, w.Body.String())
		}
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		return result
	}
	index := read("view=overview&print=true")
	if index.Browse.TimeZone != zone || !reflect.DeepEqual(index.Browse.PrintedDays, map[string]int{"2025-12-01": 2, "2025-12-02": 2}) || index.Browse.PrintedEntries != nil {
		t.Fatalf("unexpected shelf inventory: %#v", index)
	}
	day := read("view=day&print=true&at=" + url.QueryEscape(at.Format(time.RFC3339)))
	pages := [][]string{{strings.Repeat("界", 15), "界"}, {}}
	if !reflect.DeepEqual(day.Browse.PrintedEntries, []oldEntry{{at, "Recording", pages}}) || day.Browse.PrintedDays != nil {
		t.Fatalf("unexpected day pickup: %#v", day)
	}
	if w := get(t.Context(), "view=day&print=true"); w.Code == http.StatusOK {
		t.Fatal("unauthenticated print returned journal")
	}
}
