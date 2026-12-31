package apiserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/google/uuid"
	"github.com/zemn-me/monorepo/project/me/zemn/api/server/auth"
)

type fakeJournalCurator struct {
	corpus                   journalCorpus
	result                   *JournalCurationResult
	prepares, starts, cleans int
	failure                  error
	startFailure             error
	cleanupErrors            map[string]error
	submissions              []journalTestSubmission
}

func (f *fakeJournalCurator) Prepare(_ context.Context, _ string, data []byte) (string, error) {
	f.prepares++
	return "sess_test", json.Unmarshal(data, &f.corpus)
}

type journalTestSubmission struct {
	session, key string
	remaining    time.Duration
}

func (f *fakeJournalCurator) Start(_ context.Context, session, key string, remaining time.Duration) error {
	f.starts++
	f.submissions = append(f.submissions, journalTestSubmission{session, key, remaining})
	return f.startFailure
}
func (f *fakeJournalCurator) Collect(context.Context, string) (*JournalCurationResult, error) {
	return f.result, f.failure
}
func (f *fakeJournalCurator) Cleanup(_ context.Context, runID, _ string) error {
	f.cleans++
	return f.cleanupErrors[runID]
}

type transcriptionOnlyJournalAI struct {
	fakeJournalAI
	t *testing.T
}

func (ai transcriptionOnlyJournalAI) AnalyzeEntry(context.Context, time.Time, string, []JournalSummarySource) (JournalEntryAnalysisResult, error) {
	ai.t.Fatal("upload called per-entry analysis")
	return JournalEntryAnalysisResult{}, nil
}

func (ai transcriptionOnlyJournalAI) Summarize(context.Context, string, []JournalSummarySource) (JournalSummaryResult, error) {
	ai.t.Fatal("upload called aggregate summarization")
	return JournalSummaryResult{}, nil
}

func TestJournalKnowledgeUploadOnlyTranscribes(t *testing.T) {
	s, _, ctx, _, now := journalKnowledgeFixture(t)
	s.journalAI = transcriptionOnlyJournalAI{t: t}
	response, err := s.PostJournalEntries(ctx, PostJournalEntriesRequestObject{Body: &JournalEntryCreate{
		ContentType: "audio/mp4", RecordedAt: now, TimeZone: "UTC",
	}})
	if err != nil {
		t.Fatal(err)
	}
	id := response.(PostJournalEntries201JSONResponse).Entry.Id.String()
	embeddedDate := now.Add(-48 * time.Hour)
	audio := testMP4(embeddedDate, 0)
	s.journalObjects.(*fakeJournalObjects).objects = map[string][]byte{journalEntryKey(id): audio}
	for range 2 {
		if err := s.ProcessJournalUpload(ctx, "journal", journalEntryKey(id), int64(len(audio))); err != nil {
			t.Fatal(err)
		}
	}
	journalResponse, err := s.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range journalResponse.(GetJournal200JSONResponse).Entries {
		if entry.Id.String() == id {
			if entry.Status != "ready" || len(entry.Transcript) == 0 || entry.Summary != nil || entry.ProcessingProgress != nil || !entry.RecordedAt.Equal(embeddedDate) {
				t.Fatalf("unexpected transcribed entry: %#v", entry)
			}
			return
		}
	}
	t.Fatal("uploaded entry missing")
}

func journalKnowledgeFixture(t *testing.T) (*Server, *fakeJournalCurator, context.Context, []JournalStoredEntry, time.Time) {
	t.Helper()
	curator := &fakeJournalCurator{}
	s := &Server{ddb: &inMemoryDDB{}, journalTableName: "journal", journalBucketName: "journal", journalObjects: &fakeJournalObjects{}, journalPresigner: fakeJournalPresigner{}, journalAI: fakeJournalAI{}, journalCurator: curator, journalCurationEnabled: true}
	ctx := context.WithValue(t.Context(), auth.IDTokenKey, &auth.IDToken{Subject: journalOwnerSubject})
	now := time.Date(2026, 9, 29, 12, 0, 0, 0, time.UTC)
	entries := []JournalStoredEntry{}
	for i, text := range []string{"I spoke to Cass about moving.", "Kasimir is the friend I meant yesterday when I talked about the move."} {
		entry := JournalStoredEntry{SchemaVersion: 1, Id: uuid.NewString(), RecordedAt: now.Add(time.Duration(i-2) * 24 * time.Hour), TimeZone: "UTC", Status: JournalEntryStatusReady, ContentType: "audio/wav", AudioKey: fmt.Sprintf("source-%d", i), Transcript: []JournalTranscriptSegment{{Id: "s0", Text: text, StartMs: 0, EndMs: 1500}}, DurationMs: 1500}
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
			t.Fatal(err)
		}
		entries = append(entries, entry)
	}
	return s, curator, ctx, entries, now
}

func journalKnowledgeResult(entries []JournalStoredEntry) JournalCurationResult {
	pageID := uuid.New()
	citations := []JournalCitation{}
	for _, entry := range entries {
		citations = append(citations, JournalCitation{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text})
	}
	blocks := []JournalSummaryBlock{{Markdown: fmt.Sprintf("The move involved [Kasimir](/journal?wiki=%s).[^1] The following day's recording clarified the name.[^2]", pageID), Citations: citations}}
	result := JournalCurationResult{Pages: []JournalWikiPage{{Id: pageID, Title: "Kasimir", Kind: "person", Aliases: []string{"Cass"}, Blocks: blocks}}}
	for _, entry := range entries {
		result.Entries = append(result.Entries, JournalCuratedEntry{EntryId: uuid.MustParse(entry.Id), Title: "The move", Blocks: blocks})
	}
	return result
}

func TestJournalKnowledgePublishesCrossDateWikiAndDailySummaries(t *testing.T) {
	s, curator, ctx, entries, now := journalKnowledgeFixture(t)
	if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
		t.Fatal(err)
	}
	if curator.prepares != 1 || curator.starts != 1 || len(curator.corpus.Entries) != 2 {
		t.Fatalf("missing corpus or start: %#v", curator)
	}
	if curator.corpus.OutputSchema == nil {
		t.Fatal("missing output contract")
	}
	response, err := s.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	if response.(GetJournal200JSONResponse).Curation.Status != "running" {
		t.Fatal("missing running status")
	}
	// Another schedule tick reconciles the same run without starting more work.
	if err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if curator.starts != 1 {
		t.Fatal("duplicate start")
	}
	result := journalKnowledgeResult(entries)
	curator.result = &result
	if err := s.RefreshJournalKnowledge(ctx, now.Add(10*time.Minute)); err != nil {
		t.Fatal(err)
	}
	response, err = s.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal := response.(GetJournal200JSONResponse)
	if journal.Curation.Status != "ready" || journal.Wiki == nil || len(*journal.Wiki) != 1 {
		t.Fatalf("not published: %#v", journal)
	}
	if len(journal.Summaries) != 2 {
		t.Fatal("missing daily summaries")
	}
	for _, summary := range journal.Summaries {
		if summary.Period != JournalSummaryPeriodDay || len(summary.Blocks[0].Citations) != 2 {
			t.Fatal("day lacks cross-date evidence")
		}
	}
	for _, entry := range journal.Entries {
		if entry.Summary != nil {
			t.Fatal("recording duplicated the day summary")
		}
	}
	page, err := s.GetJournalWikiPageId(ctx, GetJournalWikiPageIdRequestObject{PageId: result.Pages[0].Id})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := page.(GetJournalWikiPageId200JSONResponse); !ok {
		t.Fatalf("missing wiki page: %T", page)
	}
	_, search, err := s.searchJournalWikiMCP(ctx, nil, journalWikiMCPFilter{Query: "Cass"})
	if err != nil || len(search.Pages) != 1 {
		t.Fatalf("wiki MCP search: %#v %v", search, err)
	}
	_, mcpEntry, err := s.getJournalEntryMCP(ctx, nil, journalMCPTranscriptArgs{ID: entries[0].Id})
	if err != nil || mcpEntry.Summary != nil || len(mcpEntry.Transcript) == 0 {
		t.Fatalf("MCP recording: %#v %v", mcpEntry, err)
	}
	_, daily, err := s.listJournalSummariesMCP(ctx, nil, journalMCPSummaryArgs{Period: "day"})
	if err != nil || !reflect.DeepEqual(daily.Summaries, journal.Summaries) {
		t.Fatal("MCP and calendar summaries differ")
	}
	if err := s.RefreshJournalKnowledge(ctx, now.Add(15*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if curator.cleans != 1 {
		t.Fatal("session not cleaned up")
	}
	if err := s.RefreshJournalKnowledge(ctx, now.Add(2*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if curator.starts != 1 {
		t.Fatal("unchanged corpus triggered paid work")
	}
}

func TestJournalKnowledgeRejectsInvalidEvidenceAndLinks(t *testing.T) {
	_, _, _, entries, _ := journalKnowledgeFixture(t)
	records := []JournalStoredRecord{{Entry: &entries[0]}, {Entry: &entries[1]}}
	corpus := journalCorpusFromRecords(records)
	valid := journalKnowledgeResult(entries)
	valid.Pages[0].Blocks[0].Markdown = "Later evidence clarified the name.[^1][^2]"
	if err := validateJournalCuration(valid, corpus); err != nil {
		t.Fatalf("adjacent citations: %v", err)
	}
	for _, test := range []struct {
		name   string
		mutate func(*JournalCurationResult)
	}{
		{"fabricated quote", func(r *JournalCurationResult) { r.Entries[0].Blocks[0].Citations[0].Quote = "invented" }},
		{"unknown source", func(r *JournalCurationResult) { r.Pages[0].Blocks[0].Citations[0].EntryId = uuid.NewString() }},
		{"missing entry", func(r *JournalCurationResult) { r.Entries = r.Entries[:1] }},
		{"duplicate entry", func(r *JournalCurationResult) { r.Entries[1].EntryId = r.Entries[0].EntryId }},
		{"duplicate page", func(r *JournalCurationResult) { r.Pages = append(r.Pages, r.Pages[0]) }},
		{"unknown wiki page", func(r *JournalCurationResult) { r.Pages[0].Blocks[0].Markdown += " [unknown](/journal?wiki=missing)" }},
		{"external link", func(r *JournalCurationResult) { r.Pages[0].Blocks[0].Markdown += " [external](https://example.com)" }},
		{"reference link", func(r *JournalCurationResult) { r.Pages[0].Blocks[0].Markdown += " [external][destination]" }},
		{"invalid footnote", func(r *JournalCurationResult) { r.Pages[0].Blocks[0].Markdown += "[^99]" }},
	} {
		t.Run(test.name, func(t *testing.T) {
			result := journalKnowledgeResult(entries)
			test.mutate(&result)
			if validateJournalCuration(result, corpus) == nil {
				t.Fatal("invalid output accepted")
			}
		})
	}
}

func TestJournalKnowledgeDeletionHidesDerivedContentEverywhere(t *testing.T) {
	s, curator, ctx, entries, now := journalKnowledgeFixture(t)
	result := journalKnowledgeResult(entries)
	curator.result = &result
	for _, at := range []time.Time{now, now.Add(5 * time.Minute)} {
		if err := s.RefreshJournalKnowledge(ctx, at); err != nil {
			t.Fatal(err)
		}
	}
	s.journalObjects = interruptedJournalDelete{s.journalObjects, "entries/" + entries[0].Id + "/metadata.json"}
	id := uuid.MustParse(entries[0].Id)
	if _, err := s.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: id}); err == nil {
		t.Fatal("expected interrupted mirror deletion")
	}
	status, err := s.GetJournalEntries(ctx, GetJournalEntriesRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	metadata := status.(GetJournalEntries200JSONResponse)
	if len(metadata.Entries) != 1 || metadata.Entries[0].Id == id {
		t.Fatal("retiring recording remains in upload status")
	}
	response, err := s.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal := response.(GetJournal200JSONResponse)
	if len(journal.Entries) != 1 || journal.Entries[0].Id == id || len(*journal.Wiki) != 0 || journal.Entries[0].Summary != nil {
		t.Fatal("deleted evidence remains visible")
	}
	page, err := s.GetJournalWikiPageId(ctx, GetJournalWikiPageIdRequestObject{PageId: result.Pages[0].Id})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := page.(GetJournalWikiPageId404JSONResponse); !ok {
		t.Fatal("deleted evidence retained in wiki endpoint")
	}
	_, search, err := s.searchJournalWikiMCP(ctx, nil, journalWikiMCPFilter{})
	if err != nil || len(search.Pages) != 0 {
		t.Fatal("deleted evidence retained in MCP")
	}
}

func TestJournalKnowledgeChangedSourceCannotPublish(t *testing.T) {
	s, curator, ctx, entries, now := journalKnowledgeFixture(t)
	if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
		t.Fatal(err)
	}
	result := journalKnowledgeResult(entries)
	curator.result = &result
	entries[0].RecordedAt = now
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[0]); err != nil {
		t.Fatal(err)
	}
	if err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); err != nil {
		t.Fatal(err)
	}
	state, err := s.readJournalCurationState(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if state.PublishedKey != "" || !state.Cleaning {
		t.Fatalf("stale result published: %#v", state)
	}
}

func TestJournalKnowledgeFailureDoesNotHideTranscript(t *testing.T) {
	s, curator, ctx, _, now := journalKnowledgeFixture(t)
	if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
		t.Fatal(err)
	}
	curator.failure = &journalCuratorTerminalError{reason: "failed"}
	if err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); err == nil {
		t.Fatal("missing failure")
	}
	response, err := s.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal := response.(GetJournal200JSONResponse)
	if journal.Curation.Status != "failed" || len(journal.Entries) != 2 || len(journal.Entries[0].Transcript) == 0 {
		t.Fatal("curator failure damaged source availability")
	}
}

func TestJournalKnowledgeOwnershipAndStateFencing(t *testing.T) {
	s, _, ctx, _, _ := journalKnowledgeFixture(t)
	other := context.WithValue(ctx, auth.IDTokenKey, &auth.IDToken{Subject: "other"})
	if _, err := s.GetJournalWikiPageId(other, GetJournalWikiPageIdRequestObject{PageId: uuid.New()}); err == nil {
		t.Fatal("non-owner can read wiki")
	}
	state, err := s.readJournalCurationState(ctx)
	if err != nil {
		t.Fatal(err)
	}
	stale := state
	if err := s.saveJournalCurationState(ctx, &state); err != nil {
		t.Fatal(err)
	}
	if err := s.saveJournalCurationState(ctx, &stale); err == nil {
		t.Fatal("stale coordinator acquired state")
	}
	if err := s.saveJournalCurationState(ctx, &state); err != nil {
		t.Fatal(err)
	}
}

// Observe every write, including a delete followed by recreation of identical
// bytes, which a final-state comparison alone would miss.
type journalCurationObservedObjects struct {
	*fakeJournalObjects
	writes, deletes []string
}

func (o *journalCurationObservedObjects) PutObject(ctx context.Context, input *s3.PutObjectInput, options ...func(*s3.Options)) (*s3.PutObjectOutput, error) {
	o.writes = append(o.writes, *input.Key)
	return o.fakeJournalObjects.PutObject(ctx, input, options...)
}

func (o *journalCurationObservedObjects) DeleteObject(ctx context.Context, input *s3.DeleteObjectInput, options ...func(*s3.Options)) (*s3.DeleteObjectOutput, error) {
	o.deletes = append(o.deletes, *input.Key)
	return o.fakeJournalObjects.DeleteObject(ctx, input, options...)
}

func TestJournalKnowledgeBackfillPreservesExistingDiary(t *testing.T) {
	for _, outcome := range []string{"published", "invalid output", "agent failure", "timeout"} {
		t.Run(outcome, func(t *testing.T) {
			s, curator, ctx, entries, now := journalKnowledgeFixture(t)
			objects := s.journalObjects.(*fakeJournalObjects)
			for i := range entries {
				entry := &entries[i]
				entry.AudioKey = journalEntryKey(entry.Id)
				entry.ContentSha256 = fmt.Sprintf("%064x", i+1)
				citation := JournalCitation{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text}
				entry.Summary = ptr(summaryRecord("entry:"+entry.Id, JournalSummaryPeriodEntry, entry.RecordedAt, entry.RecordedAt, JournalSummaryResult{
					Title: "Original entry summary", Blocks: []JournalSummaryBlock{{Markdown: "The move.[^1]", Citations: []JournalCitation{citation}}},
				}, "original"))
				if err := s.updateJournalEntry(ctx, journalOwnerSubject, *entry); err != nil {
					t.Fatal(err)
				}
				objects.objects[entry.AudioKey] = []byte{0, 1, 2, byte(i), 255}
				seedJournalHashReservation(t, s, ctx, entry.Id, entry.ContentSha256)
			}
			legacy := *entries[0].Summary
			legacy.Id, legacy.Period = "old-day-summary", JournalSummaryPeriodDay
			if err := s.putJournalRecord(ctx, JournalStoredRecord{Id: journalOwnerSubject, When: "SUMMARY#day", Kind: JournalStoredRecordKindSummary, Summary: &legacy}); err != nil {
				t.Fatal(err)
			}
			if err := s.putJournalJSON(ctx, journalAggregateObjectKey(legacy.Period, legacy.Start), legacy); err != nil {
				t.Fatal(err)
			}
			originalObjects := map[string][]byte{}
			for key, data := range objects.objects {
				originalObjects[key] = bytes.Clone(data)
			}
			diaryRecords := func() map[string]string {
				records := map[string]string{}
				for _, item := range s.ddb.(*inMemoryDDB).journal {
					if keyTableRecordWhen(item) == journalCurationKey {
						continue
					}
					data, err := json.Marshal(item)
					if err != nil {
						t.Fatal(err)
					}
					records[keyTableRecordID(item)+"/"+keyTableRecordWhen(item)] = string(data)
				}
				return records
			}
			originalRecords := diaryRecords()
			observed := &journalCurationObservedObjects{fakeJournalObjects: objects}
			s.journalObjects = observed
			if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
				t.Fatal(err)
			}
			state, err := s.readJournalCurationState(ctx)
			if err != nil || state.PublishedKey != "" || state.InputKey == "" {
				t.Fatalf("expected first backfill with no published generation: %#v %v", state, err)
			}
			inputKey := state.InputKey
			result := journalKnowledgeResult(entries)
			curator.result = &result
			collectAt := now.Add(5 * time.Minute)
			switch outcome {
			case "invalid output":
				result.Entries = nil
			case "agent failure":
				curator.failure = &journalCuratorTerminalError{reason: "failed"}
			case "timeout":
				collectAt = now.Add(30 * time.Minute)
				curator.result = nil
			}
			err = s.RefreshJournalKnowledge(ctx, collectAt)
			wantError := outcome == "invalid output" || outcome == "agent failure"
			if (err != nil) != wantError {
				t.Fatalf("collect: %v", err)
			}
			if err := s.RefreshJournalKnowledge(ctx, collectAt.Add(5*time.Minute)); err != nil {
				t.Fatal(err)
			}
			state, err = s.readJournalCurationState(ctx)
			if err != nil || (state.PublishedKey != "") != (outcome == "published") || curator.cleans != 1 {
				t.Fatalf("unexpected publication/cleanup: %#v %v", state, err)
			}
			response, err := s.GetJournal(ctx, GetJournalRequestObject{})
			if err != nil || len(response.(GetJournal200JSONResponse).Entries) != len(entries) {
				t.Fatalf("entries unavailable after backfill: %v", err)
			}
			for key, before := range originalObjects {
				after, exists := objects.objects[key]
				if !exists || !bytes.Equal(before, after) {
					t.Errorf("original object changed or deleted: %s", key)
				}
			}
			if !reflect.DeepEqual(originalRecords, diaryRecords()) {
				t.Fatal("backfill changed existing diary records")
			}
			for _, key := range observed.writes {
				if !strings.HasPrefix(key, "curation/") {
					t.Errorf("curator wrote outside derived artifacts: %s", key)
				}
			}
			if !reflect.DeepEqual(observed.deletes, []string{inputKey}) {
				t.Fatalf("cleanup deleted objects other than its temporary input: %v", observed.deletes)
			}
		})
	}
}

func TestJournalKnowledgeCleanupRejectsUnexpectedObjectKeys(t *testing.T) {
	for _, target := range []string{"audio", "transcript", "another run", "generation", "invalid run ID"} {
		t.Run(target, func(t *testing.T) {
			s, curator, ctx, entries, now := journalKnowledgeFixture(t)
			runID := uuid.NewString()
			key := journalCurationInputKey(runID)
			switch target {
			case "audio":
				key = journalEntryKey(entries[0].Id)
			case "transcript":
				key = "entries/" + entries[0].Id + "/transcript.json"
			case "another run":
				key = journalCurationInputKey(uuid.NewString())
			case "generation":
				key = "curation/generations/" + runID + ".json"
			case "invalid run ID":
				runID = "../originals"
				key = journalCurationInputKey(runID)
			}
			objects := &journalCurationObservedObjects{fakeJournalObjects: s.journalObjects.(*fakeJournalObjects)}
			s.journalObjects = objects
			objects.objects[key] = []byte("preserve this object")
			state := journalCurationState{ID: journalOwnerSubject, When: journalCurationKey, RunID: runID, InputKey: key, Cleaning: true}
			if err := s.saveJournalCurationState(ctx, &state); err != nil {
				t.Fatal(err)
			}
			if err := s.RefreshJournalKnowledge(ctx, now); err == nil {
				t.Fatal("cleanup accepted an unexpected object key")
			}
			if len(objects.deletes) != 0 || curator.cleans != 0 || string(objects.objects[key]) != "preserve this object" {
				t.Fatal("unsafe cleanup performed a deletion")
			}
		})
	}
}

type unavailableJournalCleanupStore struct{ DynamoDBClient }

func (db unavailableJournalCleanupStore) PutItem(ctx context.Context, in *dynamodb.PutItemInput, options ...func(*dynamodb.Options)) (*dynamodb.PutItemOutput, error) {
	if id, ok := in.Item["id"].(*types.AttributeValueMemberS); ok && id.Value == journalCleanupPartition {
		return nil, errors.New("cleanup job could not be persisted")
	}
	return db.DynamoDBClient.PutItem(ctx, in, options...)
}

func TestJournalRetainsActiveCheckpointWhenCleanupHandoffFails(t *testing.T) {
	s, curator, ctx, _, now := journalKnowledgeFixture(t)
	if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
		t.Fatal(err)
	}
	before, err := s.readJournalCurationState(ctx)
	if err != nil {
		t.Fatal(err)
	}
	curator.failure = &journalCuratorTerminalError{reason: "sandbox setup failed"}
	if err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); err == nil {
		t.Fatal("expected failed run")
	}
	curator.cleanupErrors = map[string]error{before.RunID: errJournalSessionUnsettled}
	s.ddb = unavailableJournalCleanupStore{s.ddb}
	if err := s.RefreshJournalKnowledge(ctx, now.Add(10*time.Minute)); err == nil {
		t.Fatal("lost cleanup persistence error")
	}
	after, err := s.readJournalCurationState(ctx)
	if err != nil || !after.Cleaning || after.RunID != before.RunID || after.SessionID != before.SessionID || after.InputKey != before.InputKey {
		t.Fatalf("failed handoff must retain ownership: %v", err)
	}
}

func TestJournalPublishesWhileFailedSessionAwaitsDeletion(t *testing.T) {
	s, curator, ctx, entries, now := journalKnowledgeFixture(t)
	tick := func(after time.Duration) {
		t.Helper()
		if err := s.RefreshJournalKnowledge(ctx, now.Add(after)); err != nil {
			t.Fatal(err)
		}
	}
	tick(0)
	failed, err := s.readJournalCurationState(ctx)
	if err != nil {
		t.Fatal(err)
	}
	curator.failure = &journalCuratorTerminalError{reason: "sandbox setup failed"}
	if err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); err == nil {
		t.Fatal("expected terminal failure")
	}
	curator.cleanupErrors = map[string]error{failed.RunID: errJournalSessionUnsettled}
	tick(10 * time.Minute)
	// A cold worker must recover both the normal attempt budget and cleanup ownership.
	restarted := *s
	s = &restarted
	curator.failure = nil
	tick(30 * time.Minute)
	if curator.starts != 1 {
		t.Fatal("bypassed the retry budget")
	}
	tick(time.Hour)
	result := journalKnowledgeResult(entries)
	curator.result = &result
	tick(65 * time.Minute)
	response, err := s.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal := response.(GetJournal200JSONResponse)
	if journal.Wiki == nil || len(*journal.Wiki) != 1 || len(journal.Entries) != len(entries) || len(journal.Summaries) != 2 {
		t.Fatal("replacement run did not publish the wiki and daily summaries")
	}
	tick(70 * time.Minute) // Retire the successful session.
	tick(71 * time.Minute) // The old session still refuses deletion.
	objects := s.journalObjects.(*fakeJournalObjects).objects
	if _, ok := objects[failed.InputKey]; !ok {
		t.Fatal("lost the outstanding cleanup before retirement succeeded")
	}
	cleans := curator.cleans
	delete(curator.cleanupErrors, failed.RunID)
	tick(75 * time.Minute)
	if curator.cleans != cleans {
		t.Fatal("retried outstanding cleanup too soon")
	}
	tick(131 * time.Minute)
	if _, ok := objects[failed.InputKey]; ok {
		t.Fatal("did not retire the old snapshot")
	}
	tick(195 * time.Minute)
	if curator.cleans != cleans+1 || curator.starts != 2 {
		t.Fatal("repeated retired work or started an extra paid run")
	}
}

func TestJournalCleanupBacklogDoesNotStarveLaterJobs(t *testing.T) {
	s, curator, ctx, _, now := journalKnowledgeFixture(t)
	curator.cleanupErrors = map[string]error{}
	objects := s.journalObjects.(*fakeJournalObjects).objects
	originalObjects := len(objects)
	var last string
	for i := range 13 {
		run := fmt.Sprintf("00000000-0000-4000-8000-%012d", i)
		job := journalCleanupJob{ID: journalCleanupPartition, RunID: run, SessionID: "sess", InputKey: journalCurationInputKey(run)}
		if err := s.scheduleJournalCleanup(ctx, job, now.Add(-2*time.Hour)); err != nil {
			t.Fatal(err)
		}
		objects[job.InputKey] = []byte("snapshot")
		if i < 12 {
			curator.cleanupErrors[run] = errJournalSessionUnsettled
		}
		last = job.InputKey
	}
	for i := range 13 {
		err := s.retryDeferredJournalCleanup(ctx, now.Add(time.Duration(i)*5*time.Minute))
		if err != nil && !errors.Is(err, errJournalSessionUnsettled) {
			t.Fatal(err)
		}
	}
	if _, ok := objects[last]; ok || len(objects) != originalObjects+12 || curator.cleans != 13 {
		t.Fatalf("last pending = %v, pending snapshot count = %d, attempts = %d", ok, len(objects)-originalObjects, curator.cleans)
	}
}

func TestJournalKnowledgeDailyAttempts(t *testing.T) {
	for _, outcome := range []string{"agent failure", "invalid output", "timeout"} {
		t.Run(outcome, func(t *testing.T) {
			s, curator, ctx, entries, now := journalKnowledgeFixture(t)
			for attempt := range 3 {
				at := now.Add(time.Duration(attempt) * 3 * time.Hour)
				if err := s.RefreshJournalKnowledge(ctx, at); err != nil {
					t.Fatal(err)
				}
				if curator.starts != attempt+1 {
					t.Fatalf("attempt %d: starts = %d", attempt+1, curator.starts)
				}
				failedAt := at.Add(5 * time.Minute)
				switch outcome {
				case "agent failure":
					curator.failure = &journalCuratorTerminalError{reason: "failed"}
				case "invalid output":
					curator.result = &JournalCurationResult{}
				case "timeout":
					failedAt = at.Add(30 * time.Minute)
				}
				err := s.RefreshJournalKnowledge(ctx, failedAt)
				if (err != nil) != (outcome != "timeout") {
					t.Fatalf("failure result: %v", err)
				}
				if err := s.RefreshJournalKnowledge(ctx, failedAt.Add(5*time.Minute)); err != nil {
					t.Fatal(err)
				}
				if outcome != "timeout" {
					if err := s.RefreshJournalKnowledge(ctx, failedAt.Add(10*time.Minute)); err != nil {
						t.Fatal(err)
					}
				}
				if curator.starts != attempt+1 {
					t.Fatal("failure retried before hourly backoff or daily cap")
				}
			}
			// Uploading another source must not reset the exhausted budget.
			entries[0].Transcript[0].Text = "Changed source."
			if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[0]); err != nil {
				t.Fatal(err)
			}
			for at := now.Add(9 * time.Hour); at.Before(now.Add(24 * time.Hour)); at = at.Add(5 * time.Minute) {
				if err := s.RefreshJournalKnowledge(ctx, at); err != nil {
					t.Fatal(err)
				}
			}
			if curator.starts != 3 {
				t.Fatalf("daily budget exceeded: %d", curator.starts)
			}
			state, err := s.readJournalCurationState(ctx)
			if err != nil || state.Attempts != 3 || !state.AttemptWindowStart.Equal(now) {
				t.Fatalf("budget not durable: %#v %v", state, err)
			}
			if err := s.RefreshJournalKnowledge(ctx, now.Add(24*time.Hour)); err != nil {
				t.Fatal(err)
			}
			if curator.starts != 4 {
				t.Fatal("next day's attempt did not start")
			}
		})
	}
}

func TestJournalKnowledgeSuccessWaitsUntilNextDay(t *testing.T) {
	for _, retry := range []bool{false, true} {
		t.Run(fmt.Sprint("retry=", retry), func(t *testing.T) {
			s, curator, ctx, entries, now := journalKnowledgeFixture(t)
			if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
				t.Fatal(err)
			}
			at := now
			if retry {
				curator.failure = &journalCuratorTerminalError{reason: "failed"}
				if err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); err == nil {
					t.Fatal("missing failure")
				}
				if err := s.RefreshJournalKnowledge(ctx, now.Add(10*time.Minute)); err != nil {
					t.Fatal(err)
				}
				curator.failure = nil
				at = now.Add(time.Hour)
				if err := s.RefreshJournalKnowledge(ctx, at); err != nil {
					t.Fatal(err)
				}
			}
			result := journalKnowledgeResult(entries)
			curator.result = &result
			for _, tick := range []time.Time{at.Add(5 * time.Minute), at.Add(10 * time.Minute)} {
				if err := s.RefreshJournalKnowledge(ctx, tick); err != nil {
					t.Fatal(err)
				}
			}
			starts := curator.starts
			entries[0].RecordedAt = now
			if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[0]); err != nil {
				t.Fatal(err)
			}
			_, midnight := periodBounds(now, time.UTC, "day")
			for tick := now.Add(2 * time.Hour); tick.Before(midnight); tick = tick.Add(5 * time.Minute) {
				if err := s.RefreshJournalKnowledge(ctx, tick); err != nil {
					t.Fatal(err)
				}
			}
			if curator.starts != starts {
				t.Fatal("changed sources triggered another run before midnight")
			}
			if err := s.RefreshJournalKnowledge(ctx, midnight); err != nil {
				t.Fatal(err)
			}
			if curator.starts != starts+1 {
				t.Fatal("changed sources did not start next day")
			}
		})
	}
}

func TestJournalKnowledgeExistingCheckpointCountsAsAttempt(t *testing.T) {
	s, curator, ctx, _, now := journalKnowledgeFixture(t)
	state := journalCurationState{ID: journalOwnerSubject, When: journalCurationKey, StartedAt: now}
	if err := s.saveJournalCurationState(ctx, &state); err != nil {
		t.Fatal(err)
	}
	if err := s.RefreshJournalKnowledge(ctx, now.Add(2*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if curator.starts != 0 {
		t.Fatal("existing successful attempt ignored")
	}
	state, err := s.readJournalCurationState(ctx)
	if err != nil {
		t.Fatal(err)
	}
	state.Failed = true
	if err := s.saveJournalCurationState(ctx, &state); err != nil {
		t.Fatal(err)
	}
	if err := s.RefreshJournalKnowledge(ctx, now.Add(3*time.Hour)); err != nil {
		t.Fatal(err)
	}
	state, err = s.readJournalCurationState(ctx)
	if err != nil || state.Attempts != 2 || curator.starts != 1 {
		t.Fatalf("legacy failed attempt not counted: %#v %v", state, err)
	}
}

func TestJournalKnowledgeSourceChangePreservesUnrelatedBlocks(t *testing.T) {
	for _, change := range []string{"delete", "correct transcript"} {
		t.Run(change, func(t *testing.T) {
			s, curator, ctx, entries, now := journalKnowledgeFixture(t)
			blocks := []JournalSummaryBlock{}
			for _, entry := range entries {
				blocks = append(blocks, JournalSummaryBlock{
					Markdown:  entry.Transcript[0].Text + "[^1]",
					Citations: []JournalCitation{{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text}},
				})
			}
			result := journalKnowledgeResult(entries)
			for i := range result.Entries {
				result.Entries[i].Blocks = blocks
			}
			result.Pages[0].Blocks = blocks
			curator.result = &result
			for _, at := range []time.Time{now, now.Add(5 * time.Minute)} {
				if err := s.RefreshJournalKnowledge(ctx, at); err != nil {
					t.Fatal(err)
				}
			}
			state, err := s.readJournalCurationState(ctx)
			if err != nil {
				t.Fatal(err)
			}
			original := append([]byte(nil), s.journalObjects.(*fakeJournalObjects).objects[state.PublishedKey]...)
			if change == "delete" {
				if _, err := s.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: uuid.MustParse(entries[0].Id)}); err != nil {
					t.Fatal(err)
				}
			} else {
				entry := entries[0]
				entry.Transcript = []JournalTranscriptSegment{{Id: "s0", Text: "I corrected the original transcript.", StartMs: 0, EndMs: 1500}}
				if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
					t.Fatal(err)
				}
			}
			response, err := s.GetJournal(ctx, GetJournalRequestObject{})
			if err != nil {
				t.Fatal(err)
			}
			journal := response.(GetJournal200JSONResponse)
			if journal.Wiki == nil || len(*journal.Wiki) != 1 {
				t.Fatal("one changed source cleared the diary wiki")
			}
			if len(journal.Summaries) == 0 || journal.Summaries[0].Id != "day:2026-09-28" || !reflect.DeepEqual(journal.Summaries[0].Blocks, blocks[1:]) {
				t.Fatal("unrelated daily summary was discarded")
			}
			pageResponse, err := s.GetJournalWikiPageId(ctx, GetJournalWikiPageIdRequestObject{PageId: result.Pages[0].Id})
			if err != nil {
				t.Fatal(err)
			}
			page, ok := pageResponse.(GetJournalWikiPageId200JSONResponse)
			if !ok || !reflect.DeepEqual(page.Blocks, blocks[1:]) {
				t.Fatal("wiki did not retain only the unaffected block")
			}
			_, wiki, err := s.searchJournalWikiMCP(ctx, nil, journalWikiMCPFilter{})
			if err != nil || len(wiki.Pages) != 1 {
				t.Fatalf("MCP did not preserve wiki content with live evidence: %#v %v", wiki, err)
			}
			_, mcpPage, err := s.getJournalWikiMCP(ctx, nil, journalMCPEntryArgs{ID: result.Pages[0].Id.String()})
			if err != nil || !reflect.DeepEqual(mcpPage.Blocks, blocks[1:]) {
				t.Fatalf("MCP wiki retained invalid evidence or discarded an unrelated block: %#v %v", mcpPage, err)
			}
			if !bytes.Equal(original, s.journalObjects.(*fakeJournalObjects).objects[state.PublishedKey]) {
				t.Fatal("read filtering overwrote the recoverable published generation")
			}
		})
	}
}

func TestJournalLegacySourceChangePreservesUnrelatedBlocks(t *testing.T) {
	s, _, ctx, entries, _ := journalKnowledgeFixture(t)
	blocks := []JournalSummaryBlock{}
	for _, entry := range entries {
		blocks = append(blocks, JournalSummaryBlock{
			Markdown:  entry.Transcript[0].Text + "[^1]",
			Citations: []JournalCitation{{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text}},
		})
	}
	entry := entries[1]
	entry.Summary = ptr(summaryRecord("entry:"+entry.Id, JournalSummaryPeriodEntry, entry.RecordedAt, entry.RecordedAt, JournalSummaryResult{Title: "A retained label", Blocks: blocks}, "legacy"))
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: uuid.MustParse(entries[0].Id)}); err != nil {
		t.Fatal(err)
	}
	response, err := s.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal := response.(GetJournal200JSONResponse)
	if len(journal.Entries) != 1 || journal.Entries[0].Summary == nil || !reflect.DeepEqual(journal.Entries[0].Summary.Blocks, blocks[1:]) {
		t.Fatal("legacy filtering discarded an unrelated block")
	}
}

func TestJournalCuratorRejectsInvalidDateCorrectionsBeforeWriting(t *testing.T) {
	for _, name := range []string{"invalid date", "foreign evidence", "altered quote", "missing evidence", "unknown entry", "duplicate"} {
		t.Run(name, func(t *testing.T) {
			s, curator, ctx, entries, now := journalKnowledgeFixture(t)
			result := journalKnowledgeResult(entries)
			correction := JournalCuratedDateCorrection{EntryId: uuid.MustParse(entries[0].Id), RecordedDate: "2026-09-25", Citations: []JournalCitation{{EntryId: entries[0].Id, SegmentId: "s0", Quote: entries[0].Transcript[0].Text}}}
			switch name {
			case "invalid date":
				correction.RecordedDate = "2026-02-30"
			case "foreign evidence":
				correction.Citations = []JournalCitation{{EntryId: entries[1].Id, SegmentId: "s0", Quote: entries[1].Transcript[0].Text}}
			case "altered quote":
				correction.Citations[0].Quote = "fabricated date evidence"
			case "missing evidence":
				correction.Citations = []JournalCitation{}
			case "unknown entry":
				correction.EntryId = uuid.New()
			}
			result.DateCorrections = []JournalCuratedDateCorrection{correction}
			if name == "duplicate" {
				result.DateCorrections = append(result.DateCorrections, correction)
			}
			curator.result = &result
			if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
				t.Fatal(err)
			}
			if err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); err == nil {
				t.Fatal("invalid correction was accepted")
			}
			records, err := s.listJournalRecords(ctx, journalOwnerSubject)
			if err != nil {
				t.Fatal(err)
			}
			for _, original := range entries {
				got, err := s.findJournalEntry(records, original.Id)
				if err != nil || !got.RecordedAt.Equal(original.RecordedAt) {
					t.Fatal("invalid output mutated recording dates")
				}
			}
			state, err := s.readJournalCurationState(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if state.PublishedKey != "" {
				t.Fatal("invalid output was published")
			}
		})
	}
}

type racingJournalCuratorDateDB struct {
	*inMemoryDDB
	race func()
}

func (db *racingJournalCuratorDateDB) TransactWriteItems(ctx context.Context, input *dynamodb.TransactWriteItemsInput, opts ...func(*dynamodb.Options)) (*dynamodb.TransactWriteItemsOutput, error) {
	if put := input.TransactItems[0].Put; db.race != nil && put != nil && put.ExpressionAttributeValues[":previousEntry"] != nil {
		race := db.race
		db.race = nil
		race()
	}
	return db.inMemoryDDB.TransactWriteItems(ctx, input, opts...)
}

func TestJournalCuratorDateCorrectionCannotOverwriteConcurrentEditOrDeletion(t *testing.T) {
	for _, deleted := range []bool{false, true} {
		t.Run(fmt.Sprintf("deleted=%t", deleted), func(t *testing.T) {
			s, curator, ctx, entries, now := journalKnowledgeFixture(t)
			result := journalKnowledgeResult(entries)
			result.DateCorrections = []JournalCuratedDateCorrection{{EntryId: uuid.MustParse(entries[0].Id), RecordedDate: "2026-09-25", Citations: []JournalCitation{{EntryId: entries[0].Id, SegmentId: "s0", Quote: entries[0].Transcript[0].Text}}}}
			curator.result = &result
			db := &racingJournalCuratorDateDB{inMemoryDDB: s.ddb.(*inMemoryDDB)}
			db.race = func() {
				if deleted {
					_, err := db.DeleteItem(ctx, &dynamodb.DeleteItemInput{TableName: &s.journalTableName, Key: map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: journalOwnerSubject}, "when": &types.AttributeValueMemberS{Value: journalEntryRecordKey(entries[0].Id)}}})
					if err != nil {
						t.Fatal(err)
					}
				} else {
					edited := entries[0]
					edited.RecordedAt = edited.RecordedAt.Add(48 * time.Hour)
					if err := s.updateJournalEntry(ctx, journalOwnerSubject, edited); err != nil {
						t.Fatal(err)
					}
				}
			}
			s.ddb = db
			if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
				t.Fatal(err)
			}
			err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute))
			var conditional *types.ConditionalCheckFailedException
			if !errors.As(err, &conditional) {
				t.Fatalf("stale curator write returned %v, expected a conditional failure", err)
			}
			records, err := s.listJournalRecords(ctx, journalOwnerSubject)
			if err != nil {
				t.Fatal(err)
			}
			got, err := s.findJournalEntry(records, entries[0].Id)
			if deleted {
				if err == nil {
					t.Fatal("deleted recording resurrected")
				}
			} else if err != nil || !got.RecordedAt.Equal(entries[0].RecordedAt.Add(48*time.Hour)) {
				t.Fatal("manual date correction overwritten")
			}
			state, err := s.readJournalCurationState(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if state.PublishedKey != "" {
				t.Fatal("stale curation published")
			}
		})
	}
}

func TestJournalKnowledgeContinuesSameSessionUntilPublication(t *testing.T) {
	s, curator, ctx, entries, now := journalKnowledgeFixture(t)
	tick := func(minutes int) {
		t.Helper()
		if err := s.RefreshJournalKnowledge(ctx, now.Add(time.Duration(minutes)*time.Minute)); err != nil {
			t.Fatal(err)
		}
	}
	tick(0)
	curator.failure = &journalCuratorIncompleteError{turnID: "turn_one", reason: "Review unfinished"}
	tick(5)
	tick(10) // Stale reads of the completed turn must not queue extra messages.
	curator.failure = &journalCuratorIncompleteError{turnID: "turn_two", reason: "Review still unfinished"}
	tick(15)
	state, err := s.readJournalCurationState(ctx)
	if err != nil || state.Failed || state.Cleaning || state.Attempts != 1 || curator.prepares != 1 || curator.starts != 3 || curator.cleans != 0 {
		t.Fatalf("continuation restarted or retired the run: %#v %#v %v", state, curator, err)
	}
	if curator.submissions[1].session != "sess_test" || curator.submissions[1].remaining != 25*time.Minute || curator.submissions[2].remaining != 15*time.Minute || curator.submissions[1].key == curator.submissions[2].key {
		t.Fatalf("wrong continuation messages: %#v", curator.submissions)
	}
	result := journalKnowledgeResult(entries)
	curator.failure, curator.result = nil, &result
	tick(20)
	state, err = s.readJournalCurationState(ctx)
	if err != nil || state.PublishedKey == "" || state.Failed {
		t.Fatalf("continuation result not published: %#v %v", state, err)
	}
	tick(25)
	if curator.cleans != 1 {
		t.Fatal("completed session not cleaned up")
	}
}

func TestJournalKnowledgeContinuationSubmissionRecovery(t *testing.T) {
	s, curator, ctx, _, now := journalKnowledgeFixture(t)
	if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
		t.Fatal(err)
	}
	curator.failure = &journalCuratorIncompleteError{turnID: "turn_one", reason: "Needs more review"}
	curator.startFailure = errors.New("lost submission response")
	if err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); err == nil {
		t.Fatal("lost response not reported")
	}
	state, err := s.readJournalCurationState(ctx)
	if err != nil || state.ContinuationSubmitted || state.ContinuationTurnID != "turn_one" || state.ContinuationRemaining != 25*time.Minute || state.Failed {
		t.Fatalf("submission not checkpointed: %#v %v", state, err)
	}
	curator.startFailure = nil
	// Reconstruct the coordinator with the same durable services after a restart.
	restarted := *s
	if err := restarted.RefreshJournalKnowledge(ctx, now.Add(10*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if len(curator.submissions) != 3 || curator.submissions[1] != curator.submissions[2] {
		t.Fatalf("retry changed logical message: %#v", curator.submissions)
	}
	if err := restarted.RefreshJournalKnowledge(ctx, now.Add(15*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if len(curator.submissions) != 3 {
		t.Fatal("completed-turn replay queued another message")
	}
}

func TestJournalKnowledgeContinuationDeadline(t *testing.T) {
	for _, pending := range []bool{false, true} {
		t.Run(fmt.Sprint("pending=", pending), func(t *testing.T) {
			s, curator, ctx, _, now := journalKnowledgeFixture(t)
			if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
				t.Fatal(err)
			}
			if pending {
				curator.failure = &journalCuratorIncompleteError{turnID: "turn_last", reason: "Unfinished"}
				curator.startFailure = errors.New("lost response")
				if err := s.RefreshJournalKnowledge(ctx, now.Add(25*time.Minute)); err == nil {
					t.Fatal("missing submission failure")
				}
			}
			starts := curator.starts
			if err := s.RefreshJournalKnowledge(ctx, now.Add(30*time.Minute)); err != nil {
				t.Fatal(err)
			}
			state, err := s.readJournalCurationState(ctx)
			if err != nil || !state.Failed || state.RunID != "" || state.PublishedKey != "" || curator.cleans != 1 || curator.starts != starts {
				t.Fatalf("30-minute deadline did not retire session: %#v %#v %v", state, curator, err)
			}
		})
	}
}

func TestJournalKnowledgeCollectsCompletedResultAtDeadline(t *testing.T) {
	s, curator, ctx, entries, now := journalKnowledgeFixture(t)
	if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
		t.Fatal(err)
	}
	result := journalKnowledgeResult(entries)
	curator.result = &result
	if err := s.RefreshJournalKnowledge(ctx, now.Add(30*time.Minute)); err != nil {
		t.Fatal(err)
	}
	state, err := s.readJournalCurationState(ctx)
	if err != nil || state.PublishedKey == "" || state.Failed || curator.starts != 1 {
		t.Fatalf("discarded completed output at deadline: %#v %v", state, err)
	}
}

type interruptedPublicationObjects struct {
	JournalObjectStore
	failSuffix string
}

func (store *interruptedPublicationObjects) PutObject(ctx context.Context, input *s3.PutObjectInput, opts ...func(*s3.Options)) (*s3.PutObjectOutput, error) {
	if store.failSuffix != "" && strings.HasSuffix(*input.Key, store.failSuffix) {
		store.failSuffix = ""
		return nil, errors.New("interrupted artifact write")
	}
	return store.JournalObjectStore.PutObject(ctx, input, opts...)
}

func TestCollectedCurationSurvivesPartialDatesAndWikiPublication(t *testing.T) {
	for _, edit := range []string{"no owner edit", "different date", "undo"} {
		t.Run(edit, func(t *testing.T) {
			s, curator, ctx, entries, now := journalKnowledgeFixture(t)
			result := journalKnowledgeResult(entries)
			for _, entry := range entries {
				result.DateCorrections = append(result.DateCorrections, JournalCuratedDateCorrection{EntryId: uuid.MustParse(entry.Id), RecordedDate: "2026-06-12", Citations: []JournalCitation{{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text}}})
			}
			// Both corrected recordings belong to a single daily narrative.
			result.Entries = result.Entries[:1]
			result.Entries[0].EntryId = uuid.MustParse(min(entries[0].Id, entries[1].Id))
			if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
				t.Fatal(err)
			}
			curator.result = &result
			objects := s.journalObjects.(*fakeJournalObjects)
			store := &interruptedPublicationObjects{JournalObjectStore: objects, failSuffix: "/metadata.json"}
			s.journalObjects = store
			if err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); err == nil {
				t.Fatal("missing mirror interruption")
			}
			records, err := s.listJournalRecords(ctx, journalOwnerSubject)
			if err != nil {
				t.Fatal(err)
			}
			var corrected []JournalStoredEntry
			for _, record := range records {
				if entry := record.Entry; entry != nil && entry.RecordedAt.Format(time.DateOnly) == "2026-06-12" {
					corrected = append(corrected, *entry)
				}
			}
			if len(corrected) != 1 {
				t.Fatalf("expected one durable date, got %d", len(corrected))
			}
			// A restarted worker must recover the saved result, even if the external
			// session is unavailable beyond its original half-hour budget.
			curator.result = nil
			curator.failure = errors.New("completed session is no longer available")
			worker := &Server{ddb: s.ddb, journalCurator: curator, journalObjects: store, journalTableName: s.journalTableName, journalBucketName: s.journalBucketName}
			if edit != "no owner edit" {
				entry := corrected[0]
				date := now.AddDate(0, 0, -50).Format(time.DateOnly)
				if edit == "undo" {
					for _, original := range entries {
						if original.Id == entry.Id {
							date = original.RecordedAt.Format(time.DateOnly)
						}
					}
				}
				response, err := s.PatchJournalEntriesEntryId(ctx, PatchJournalEntriesEntryIdRequestObject{
					EntryId: uuid.MustParse(entry.Id), Body: &JournalEntryDateUpdate{RecordedDate: date},
				})
				if _, ok := response.(PatchJournalEntriesEntryId200JSONResponse); !ok || err != nil {
					t.Fatalf("owner edit returned %T, %v", response, err)
				}
				if err := worker.RefreshJournalKnowledge(ctx, now.Add(40*time.Minute)); err != nil {
					t.Fatal(err)
				}
				saved, _, err := worker.journalEntryForWrite(ctx, journalOwnerSubject, entry.Id)
				if err != nil || saved == nil {
					t.Fatalf("missing recording after curator restart: %v", err)
				}
				if got := saved.RecordedAt.Format(time.DateOnly); got != date {
					t.Fatalf("restarted curator replaced owner's date %s with %s", date, got)
				}
				var metadata JournalEntryMetadata
				if err := json.Unmarshal(objects.objects["entries/"+entry.Id+"/metadata.json"], &metadata); err != nil || metadata.RecordedAt.Format(time.DateOnly) != date {
					t.Fatalf("restarted curator replaced owner's metadata date %s: got %v, %v", date, metadata.RecordedAt, err)
				}
				state, err := worker.readJournalCurationState(ctx)
				if err != nil || !state.Failed || state.PublishedKey != "" {
					t.Fatal("external correction escaped snapshot validation")
				}
				return
			}
			store.failSuffix = "/wiki/index.json"
			if err := worker.RefreshJournalKnowledge(ctx, now.Add(40*time.Minute)); err == nil {
				t.Fatal("missing wiki interruption")
			}
			if err := worker.RefreshJournalKnowledge(ctx, now.Add(45*time.Minute)); err != nil {
				t.Fatal(err)
			}
			state, err := worker.readJournalCurationState(ctx)
			if err != nil || state.PublishedKey == "" || state.Failed {
				t.Fatal("restarted curator failed to publish")
			}
			page, err := worker.GetJournalWikiPageId(ctx, GetJournalWikiPageIdRequestObject{PageId: result.Pages[0].Id})
			if _, ok := page.(GetJournalWikiPageId200JSONResponse); err != nil || !ok {
				t.Fatal("published wiki unavailable")
			}
			if err := worker.RefreshJournalKnowledge(ctx, now.Add(50*time.Minute)); err != nil {
				t.Fatal(err)
			}
			if curator.starts != 1 || curator.prepares != 1 {
				t.Fatal("retry repeated paid curator work")
			}
		})
	}
}

type deleteBeforeDateMirror struct {
	JournalObjectStore
	metadata string
	remove   func() error
}

func (s *deleteBeforeDateMirror) PutObject(ctx context.Context, in *s3.PutObjectInput, opts ...func(*s3.Options)) (*s3.PutObjectOutput, error) {
	if s.remove != nil && *in.Key == s.metadata {
		remove := s.remove
		s.remove = nil
		if err := remove(); err != nil {
			return nil, err
		}
	}
	return s.JournalObjectStore.PutObject(ctx, in, opts...)
}

func TestDeletionFencesDateMirrorWrites(t *testing.T) {
	for _, mode := range []string{"curator", "retry", "owner"} {
		t.Run(mode, func(t *testing.T) {
			s, curator, ctx, entries, now := journalKnowledgeFixture(t)
			entry := entries[0]
			entry.Summary = &JournalSummary{Title: "Private recording"}
			if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
				t.Fatal(err)
			}
			store := s.journalObjects.(*fakeJournalObjects)
			prefix := "entries/" + entry.Id + "/"
			if mode != "owner" {
				result := journalKnowledgeResult(entries)
				result.DateCorrections = []JournalCuratedDateCorrection{{EntryId: uuid.MustParse(entry.Id), RecordedDate: "2026-06-12", Citations: []JournalCitation{{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text}}}}
				curator.result = &result
				if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
					t.Fatal(err)
				}
				if mode == "retry" {
					s.journalObjects = &interruptedPublicationObjects{JournalObjectStore: store, failSuffix: "/metadata.json"}
					if err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); err == nil {
						t.Fatal("expected interrupted date mirror")
					}
				}
			}
			deleted := false
			s.journalObjects = &deleteBeforeDateMirror{JournalObjectStore: store, metadata: prefix + "metadata.json", remove: func() error {
				response, err := s.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: uuid.MustParse(entry.Id)})
				_, deleted = response.(DeleteJournalEntriesEntryId204Response)
				return err
			}}
			if mode == "owner" {
				_, _ = s.PatchJournalEntriesEntryId(ctx, PatchJournalEntriesEntryIdRequestObject{EntryId: uuid.MustParse(entry.Id), Body: &PatchJournalEntriesEntryIdJSONRequestBody{RecordedDate: "2026-06-12"}})
			} else {
				_ = s.RefreshJournalKnowledge(ctx, now.Add(10*time.Minute))
			}
			if !deleted {
				t.Fatal("deletion did not complete before the mirror write")
			}
			for _, name := range []string{"metadata.json", "transcript.json", "summary.json"} {
				if _, ok := store.objects[prefix+name]; ok {
					t.Errorf("deleted %s was restored", name)
				}
			}
			records, err := s.listJournalRecords(ctx, journalOwnerSubject)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.findJournalEntry(records, entry.Id); err == nil {
				t.Fatal("deleted source row was restored")
			}
		})
	}
}

type editBeforeDateHead struct {
	JournalObjectStore
	edit func() error
}

func (s *editBeforeDateHead) HeadObject(ctx context.Context, in *s3.HeadObjectInput, opts ...func(*s3.Options)) (*s3.HeadObjectOutput, error) {
	if s.edit != nil {
		edit := s.edit
		s.edit = nil
		if err := edit(); err != nil {
			return nil, err
		}
	}
	return s.JournalObjectStore.HeadObject(ctx, in, opts...)
}

func TestNewerDateEditBeforeRetryHeadKeepsItsMirrors(t *testing.T) {
	s, curator, ctx, entries, now := journalKnowledgeFixture(t)
	entry := entries[0]
	entry.Summary = &JournalSummary{Title: "Private recording"}
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
		t.Fatal(err)
	}
	result := journalKnowledgeResult(entries)
	result.DateCorrections = []JournalCuratedDateCorrection{{EntryId: uuid.MustParse(entry.Id), RecordedDate: "2026-06-12", Citations: []JournalCitation{{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text}}}}
	curator.result = &result
	if err := s.RefreshJournalKnowledge(ctx, now); err != nil {
		t.Fatal(err)
	}
	store := s.journalObjects.(*fakeJournalObjects)
	s.journalObjects = &interruptedPublicationObjects{JournalObjectStore: store, failSuffix: "/metadata.json"}
	if err := s.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); err == nil {
		t.Fatal("expected interrupted mirror")
	}
	newer := "2026-08-23"
	s.journalObjects = &editBeforeDateHead{JournalObjectStore: store, edit: func() error {
		res, err := s.PatchJournalEntriesEntryId(ctx, PatchJournalEntriesEntryIdRequestObject{EntryId: uuid.MustParse(entry.Id), Body: &JournalEntryDateUpdate{RecordedDate: newer}})
		if _, ok := res.(PatchJournalEntriesEntryId200JSONResponse); err != nil || !ok {
			return fmt.Errorf("newer edit failed: %v", err)
		}
		return nil
	}}
	_ = s.RefreshJournalKnowledge(ctx, now.Add(10*time.Minute))
	prefix := "entries/" + entry.Id + "/"
	var metadata JournalEntryMetadata
	var summary JournalSummary
	if err := json.Unmarshal(store.objects[prefix+"metadata.json"], &metadata); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(store.objects[prefix+"summary.json"], &summary); err != nil {
		t.Fatal(err)
	}
	if metadata.RecordedAt.Format(time.DateOnly) != newer || summary.Start.Format(time.DateOnly) != newer {
		t.Fatal("stale retry replaced newer date mirrors")
	}
}

func TestUndoDateEditFencesOlderEntryMirror(t *testing.T) {
	for _, tc := range []struct {
		name, key           string
		missing, registered bool
	}{
		{"existing metadata", "metadata.json", false, false},
		{"existing summary", "summary.json", false, false},
		{"missing metadata", "metadata.json", true, false},
		{"missing summary", "summary.json", true, false},
		{"registered metadata", "metadata.json", true, true},
		{"registered summary", "summary.json", true, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, _, ctx, entries, _ := journalKnowledgeFixture(t)
			entry := entries[0]
			entry.Summary = &JournalSummary{Title: "Private recording", Start: entry.RecordedAt, End: entry.RecordedAt.Add(time.Duration(entry.DurationMs) * time.Millisecond)}
			// The original files predate publication revisions.
			if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
				t.Fatal(err)
			}
			edit := func(date string) (PatchJournalEntriesEntryIdResponseObject, error) {
				return s.PatchJournalEntriesEntryId(ctx, PatchJournalEntriesEntryIdRequestObject{
					EntryId: uuid.MustParse(entry.Id), Body: &JournalEntryDateUpdate{RecordedDate: date},
				})
			}
			store := s.journalObjects.(*fakeJournalObjects)
			mirror := &lifecycleObjects{JournalObjectStore: store}
			s.journalObjects = mirror
			prefix := "entries/" + entry.Id + "/"
			undo := func(key string) {
				if key != prefix+tc.key {
					return
				}
				// The older editor has read its source and is about to register
				// a first upload or conditionally replace an existing object.
				// Finish the undo on the same backing stores before it resumes.
				mirror.beforePut = nil
				mirror.afterCreate = nil
				mirror.beforeComplete = nil
				response, err := edit(entry.RecordedAt.Format(time.DateOnly))
				if _, ok := response.(PatchJournalEntriesEntryId200JSONResponse); !ok || err != nil {
					t.Fatalf("undo returned %T, %v", response, err)
				}
			}
			if tc.missing {
				delete(store.objects, prefix+tc.key)
				if tc.registered {
					mirror.beforeComplete = func(key string) error { undo(key); return nil }
				} else {
					mirror.afterCreate = undo
				}
			} else {
				mirror.beforePut = func(key string) error {
					undo(key)
					return nil
				}
			}
			response, err := edit("2026-06-12")
			if _, ok := response.(PatchJournalEntriesEntryId409JSONResponse); !ok || err != nil {
				t.Errorf("superseded edit returned %T, %v", response, err)
			}

			source, deleting, err := s.journalEntryForWrite(ctx, journalOwnerSubject, entry.Id)
			if err != nil || deleting || source == nil || !source.RecordedAt.Equal(entry.RecordedAt) {
				t.Fatal("canonical recording lost the undo", err)
			}
			var metadata JournalEntryMetadata
			if err := json.Unmarshal(store.objects[prefix+"metadata.json"], &metadata); err != nil || !reflect.DeepEqual(metadata, journalEntryMetadata(entry)) {
				t.Fatalf("metadata after undo = %+v, %v", metadata, err)
			}
			var summary JournalSummary
			if err := json.Unmarshal(store.objects[prefix+"summary.json"], &summary); err != nil || !reflect.DeepEqual(summary, *entry.Summary) {
				t.Fatalf("summary after undo = %+v, %v", summary, err)
			}
		})
	}
}

func TestJournalDailyTravelAndMidnight(t *testing.T) {
	s, curator, ctx, entries, _ := journalKnowledgeFixture(t)
	// The first note is on the previous UTC date, the last on the next.
	for i, zone := range []string{"Asia/Tokyo", "America/Los_Angeles"} {
		entries[i].TimeZone = zone
		entries[i].RecordedAt = time.Date(2026, 9, 28, 1+22*i, 15, 0, 0, journalZone(zone))
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[i]); err != nil {
			t.Fatal(err)
		}
	}
	midnight := time.Date(2026, 9, 29, 7, 0, 0, 0, time.UTC)
	tick := func(at time.Time) {
		t.Helper()
		if err := s.RefreshJournalKnowledge(ctx, at); err != nil {
			t.Fatal(err)
		}
	}
	tick(midnight.Add(-time.Minute))
	if curator.starts != 0 {
		t.Fatal("started before the last local midnight")
	}
	tick(midnight)
	group := curator.corpus.Days["2026-09-28"]
	if len(group) != 2 || len(curator.corpus.Days) != 1 || curator.starts != 1 {
		t.Fatal("travel split the day or skipped the midnight run")
	}
	result := journalKnowledgeResult(entries)
	if validateJournalCuration(result, curator.corpus) == nil {
		t.Fatal("accepted two summaries for one day")
	}
	result.Entries = result.Entries[:1]
	result.Entries[0].EntryId = uuid.MustParse(group[0])
	original := result.Entries[0].Blocks
	result.Entries[0].Blocks = []JournalSummaryBlock{{Markdown: "One recording.[^1]", Citations: original[0].Citations[:1]}}
	if validateJournalCuration(result, curator.corpus) == nil {
		t.Fatal("accepted a summary omitting one recording")
	}
	result.Entries[0].Blocks = original
	curator.result = &result
	// Today's upload must not restart or invalidate yesterday's paid work.
	next := entries[1]
	next.Id = uuid.NewString()
	next.RecordedAt = midnight.Add(time.Minute)
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, next); err != nil {
		t.Fatal(err)
	}
	for _, d := range []time.Duration{5 * time.Minute, 10 * time.Minute, 2 * time.Hour} {
		tick(midnight.Add(d))
	}
	if curator.starts != 1 {
		t.Fatal("started twice")
	}
	overview := GetJournalParamsView("overview")
	home, err := s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &overview}})
	if err != nil {
		t.Fatal(err)
	}
	days := home.(GetJournal200JSONResponse).Browse.Timeline.Entries
	if len(days) != 2 || days[0].RecordingCount != 1 || days[0].Title != nil || days[0].Excerpt != "" {
		t.Fatalf("expected a separate day awaiting curation: %+v", days)
	}
	day := days[1]
	if day.RecordingCount != 2 || day.WordCount != 19 || day.Title == nil || *day.Title != "The move" || day.Excerpt == "" {
		t.Fatalf("missing shared preview for the travel day: %+v", day)
	}
	for _, e := range entries {
		view := GetJournalParamsView("day")
		response, err := s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &view, At: &e.RecordedAt}})
		if err != nil {
			t.Fatal(err)
		}
		j := response.(GetJournal200JSONResponse)
		if len(j.Entries) != 2 || len(j.Summaries) != 1 || j.Summaries[0].Id != "day:2026-09-28" || len(j.Summaries[0].Blocks[0].Citations) != 2 {
			t.Fatal("timeline link did not load both recordings and their shared summary")
		}
		if j.Browse.Next == nil {
			t.Fatal("missing next day")
		}
		later, err := s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &view, At: j.Browse.Next}})
		if err != nil {
			t.Fatal(err)
		}
		following := later.(GetJournal200JSONResponse)
		if len(following.Entries) != 1 || following.Entries[0].Id.String() != next.Id || len(following.Summaries) != 0 {
			t.Fatal("next link changed zones or repeated the previous day")
		}
		for _, recording := range j.Entries {
			if recording.Summary != nil || recording.Id.String() == next.Id {
				t.Fatal("wrong day or duplicate summary")
			}
		}
	}
	tick(midnight.Add(24 * time.Hour))
	if curator.starts != 2 || len(curator.corpus.Days) != 2 {
		t.Fatal("new day was not admitted")
	}
}

func TestJournalDailyDST(t *testing.T) {
	zone := journalZone("America/New_York")
	for _, tc := range []struct {
		month      time.Month
		day, hours int
	}{{time.March, 8, 23}, {time.November, 1, 25}} {
		s, curator, ctx, entries, _ := journalKnowledgeFixture(t)
		start := time.Date(2026, tc.month, tc.day, 0, 0, 0, 0, zone)
		for i := range entries {
			entries[i].TimeZone = zone.String()
			entries[i].RecordedAt = start.AddDate(0, 0, i-1).Add(time.Hour)
			if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[i]); err != nil {
				t.Fatal(err)
			}
		}
		tick := func(at time.Time) {
			t.Helper()
			if err := s.RefreshJournalKnowledge(ctx, at); err != nil {
				t.Fatal(err)
			}
		}
		tick(start)
		if len(curator.corpus.Entries) != 1 {
			t.Fatal("included open day")
		}
		citation := JournalCitation{EntryId: entries[0].Id, SegmentId: "s0", Quote: entries[0].Transcript[0].Text}
		curator.result = &JournalCurationResult{
			Entries: []JournalCuratedEntry{{
				EntryId: uuid.MustParse(entries[0].Id),
				Title:   "Yesterday",
				Blocks:  []JournalSummaryBlock{{Markdown: "Yesterday.[^1]", Citations: []JournalCitation{citation}}},
			}},
			Pages: []JournalWikiPage{},
		}
		tick(start.Add(5 * time.Minute))
		tick(start.Add(10 * time.Minute))
		end := start.Add(time.Duration(tc.hours) * time.Hour)
		tick(end.Add(-time.Minute))
		if curator.starts != 1 {
			t.Fatal("started before midnight")
		}
		tick(end)
		if curator.starts != 2 || len(curator.corpus.Entries) != 2 {
			t.Fatalf("missed %d-hour day", tc.hours)
		}
	}
}

func TestJournalDailyDeletionKeepsUnrelatedEvidence(t *testing.T) {
	_, _, _, entries, _ := journalKnowledgeFixture(t)
	entries[1].RecordedAt = entries[0].RecordedAt.Add(time.Hour)
	records := []JournalStoredRecord{{Entry: &entries[0]}, {Entry: &entries[1]}}
	corpus := journalCorpusFromRecords(records)
	ids := corpus.Days["2026-09-27"]
	if len(ids) != 2 {
		t.Fatal("missing date members")
	}
	result := journalKnowledgeResult(entries)
	result.Entries = result.Entries[:1]
	result.Entries[0].EntryId = uuid.MustParse(ids[0])
	result.Entries[0].Title = "Private detail from the deleted recording"
	result.Entries[0].Blocks = nil
	var survivor JournalStoredRecord
	for _, record := range records {
		e := record.Entry
		if e.Id == ids[1] {
			survivor = record
		}
		result.Entries[0].Blocks = append(result.Entries[0].Blocks, JournalSummaryBlock{
			Markdown:  e.Transcript[0].Text + "[^1]",
			Citations: []JournalCitation{{EntryId: e.Id, SegmentId: "s0", Quote: e.Transcript[0].Text}},
		})
	}
	if err := validateJournalCuration(result, corpus); err != nil {
		t.Fatal(err)
	}
	remaining := []JournalStoredRecord{survivor}
	generation := validatePublishedGeneration(journalGeneration{Days: corpus.Days, Result: result}, remaining)
	rows := journalCalendarRecords(applyJournalGeneration(remaining, generation), generation, nil)
	if len(rows) != 2 || rows[0].Summary == nil || len(rows[0].Summary.Blocks) != 1 || rows[0].Summary.Blocks[0].Citations[0].EntryId != ids[1] {
		t.Fatal("deleting the day key should retain only surviving evidence")
	}
	if rows[0].Summary.Title != "2026-09-27" || rows[1].Entry.Title != nil || len(generation.Titles) != 0 {
		t.Fatal("a deleted source left a private title on the remaining day")
	}
}

func TestJournalDailyCorrectionOntoExistingDay(t *testing.T) {
	_, _, _, entries, _ := journalKnowledgeFixture(t)
	records := []JournalStoredRecord{{Entry: &entries[0]}, {Entry: &entries[1]}}
	g := journalGeneration{Days: journalCorpusFromRecords(records).Days, Result: journalKnowledgeResult(entries)}
	g.Result.Entries[0].Title = "Moved recording"
	g.Result.Entries[1].Title = "Original day"
	entries[0].RecordedAt = entries[1].RecordedAt.Add(time.Hour)
	g = validatePublishedGeneration(g, records)
	printed := applyJournalGeneration(records, g)
	if printed[0].Entry.Summary != nil || printed[0].Entry.Title == nil || *printed[0].Entry.Title != "Moved recording" || printed[1].Entry.Summary == nil {
		t.Fatal("two narratives would print for one date or the recording lost its label")
	}
	rows := journalCalendarRecords(printed, g, nil)
	if len(rows) != 3 || rows[1].Summary == nil || rows[1].Summary.Title != "Original day" {
		t.Fatal("the moved recording displaced the existing daily summary")
	}
}

func TestJournalDailyProcessingBackfillDoesNotRemovePublishedDay(t *testing.T) {
	s, curator, ctx, entries, now := journalKnowledgeFixture(t)
	result := journalKnowledgeResult(entries)
	curator.result = &result
	tick := func(at time.Time) {
		t.Helper()
		if err := s.RefreshJournalKnowledge(ctx, at); err != nil {
			t.Fatal(err)
		}
	}
	for _, d := range []time.Duration{0, 5 * time.Minute, 10 * time.Minute} {
		tick(now.Add(d))
	}
	late := entries[0]
	late.Id = uuid.NewString()
	late.Status = JournalEntryStatusProcessing
	late.UploadExpiresAt = ptr(now.Add(25 * time.Hour))
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, late); err != nil {
		t.Fatal(err)
	}
	tick(now.Add(24 * time.Hour))
	tick(now.Add(26 * time.Hour))
	if curator.starts != 1 {
		t.Fatal("processing backfill invalidated the previous day")
	}
	late.Status = JournalEntryStatusReady
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, late); err != nil {
		t.Fatal(err)
	}
	tick(now.Add(27 * time.Hour))
	if curator.starts != 2 || len(curator.corpus.Entries) != 3 || len(curator.corpus.Days) != 2 {
		t.Fatal("completed backfill did not join its original date")
	}
}

func TestJournalDailySummaryOnLaterTimelinePage(t *testing.T) {
	s, curator, ctx, entries, now := journalKnowledgeFixture(t)
	entries[1].RecordedAt = entries[0].RecordedAt.Add(time.Hour)
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, entries[1]); err != nil {
		t.Fatal(err)
	}
	result := journalKnowledgeResult(entries)
	result.Entries = result.Entries[:1]
	result.Entries[0].EntryId = uuid.MustParse(min(entries[0].Id, entries[1].Id))
	curator.result = &result
	for _, at := range []time.Time{now, now.Add(5 * time.Minute)} {
		if err := s.RefreshJournalKnowledge(ctx, at); err != nil {
			t.Fatal(err)
		}
	}
	for i := range 24 {
		newer := entries[0]
		newer.Id = uuid.NewString()
		newer.RecordedAt = now.AddDate(0, 0, i)
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, newer); err != nil {
			t.Fatal(err)
		}
	}
	view := GetJournalParamsView("overview")
	overview, err := s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &view}})
	if err != nil {
		t.Fatal(err)
	}
	cursor := overview.(GetJournal200JSONResponse).Browse.Timeline.Next
	if cursor == nil {
		t.Fatal("missing second page")
	}
	page, err := s.GetJournalTimeline(ctx, GetJournalTimelineRequestObject{Params: GetJournalTimelineParams{Before: *cursor}})
	if err != nil {
		t.Fatal(err)
	}
	items := page.(GetJournalTimeline200JSONResponse).Entries
	if len(items) != 1 || items[0].RecordingCount != 2 || items[0].Title == nil || *items[0].Title != "The move" {
		t.Fatalf("expected one older day with its published title: %+v", items)
	}
	if items[0].Excerpt != "The move involved Kasimir. The following day's recording clarified the name." {
		t.Fatalf("unexpected daily excerpt: %q", items[0].Excerpt)
	}
}

func TestInterviewDayAndWiki(t *testing.T) {
	s, curator, owner, _, _ := journalKnowledgeFixture(t)
	s.ddb = &inMemoryDDB{}
	writer := context.WithValue(owner, interviewAccessKey{}, interviewAccess{ClientID: "one", Grant: "grant"})
	other := context.WithValue(owner, interviewAccessKey{}, interviewAccess{ClientID: "two", Grant: "other"})
	fix := &JournalLocation{Latitude: 51, Longitude: 1, AccuracyMeters: 500, CapturedAt: time.Now().UTC()}
	_, receipt, err := s.startInterview(writer, nil, interviewStart{
		interviewTurn: interviewTurn{Speaker: "interviewer", Text: "A rainy day?"},
		TimeZone: "Asia/Tokyo", Location: fix,
	})
	if err != nil {
		t.Fatal(err)
	}
	answer := interviewAppend{ID: receipt.ID, Number: 2, interviewTurn: interviewTurn{Speaker: "user", Text: "It was sunny."}}
	if _, _, err := s.appendInterviewTurn(writer, nil, answer); err != nil {
		t.Fatal(err)
	}
	view := GetJournalParamsView("day")
	response, err := s.GetJournal(owner, GetJournalRequestObject{Params: GetJournalParams{View: &view}})
	if err != nil {
		t.Fatal(err)
	}
	day := response.(GetJournal200JSONResponse)
	if len(day.Entries) != 1 {
		t.Fatal("interview missing from day")
	}
	view = "overview"
	response, err = s.GetJournal(owner, GetJournalRequestObject{Params: GetJournalParams{View: &view}})
	if err != nil {
		t.Fatal(err)
	}
	browse := response.(GetJournal200JSONResponse).Browse
	if len(browse.Locations) != 1 || browse.Locations[0].Location.AccuracyMeters != 500 || len(browse.Timeline.Entries) != 1 || browse.Timeline.Entries[0].Id.String() != receipt.ID {
		t.Fatal("interview missing from timeline or map")
	}
	entry := day.Entries[0]
	if entry.AudioUrl != nil || entry.TimeZone != "Asia/Tokyo" || entry.RecordedAt.IsZero() || len(entry.Transcript) != 2 || entry.Transcript[1].Text != answer.Text {
		t.Fatal("interview did not preserve capture details and turns")
	}
	_, midnight := periodBounds(entry.RecordedAt, journalZone(entry.TimeZone), "day")
	if err := s.RefreshJournalKnowledge(owner, midnight.Add(-time.Minute)); err != nil || curator.starts != 0 {
		t.Fatalf("open day started curation: %v", err)
	}
	if err := s.RefreshJournalKnowledge(owner, midnight); err != nil || len(curator.corpus.Entries) != 1 {
		t.Fatalf("missing interview in closed day: %v", err)
	}
	turns := curator.corpus.Entries[0].Transcript
	if len(turns) != 2 || turns[0].Id != "turn-interviewer-1" || turns[1].Id != "turn-user-2" {
		t.Fatal("lost speaker context")
	}
	savedAt := entry.Transcript[1].SavedAt
	if savedAt == nil {
		t.Fatal("interview turn had no server receipt")
	}
	reported := savedAt.Add(-time.Minute)
	if _, _, err := s.setInterviewTurnTime(writer, nil, interviewTurnTime{ID: receipt.ID, Number: 2, ModelTime: reported}); err != nil {
		t.Fatal(err)
	}
	view = "day"
	response, err = s.GetJournal(owner, GetJournalRequestObject{Params: GetJournalParams{View: &view}})
	if err != nil {
		t.Fatal(err)
	}
	backfilled := response.(GetJournal200JSONResponse)
	if len(backfilled.Entries) != 1 || len(backfilled.Entries[0].Transcript) != 2 {
		t.Fatal("backfill changed the transcript shape")
	}
	turn := backfilled.Entries[0].Transcript[1]
	if turn.ModelTime == nil || !turn.ModelTime.Equal(reported) || turn.SavedAt == nil || !turn.SavedAt.Equal(*savedAt) {
		t.Fatalf("backfill did not preserve both times: %+v", turn)
	}
	quote := JournalCitation{EntryId: receipt.ID, SegmentId: turns[1].Id, Quote: answer.Text}
	blocks := []JournalSummaryBlock{{Markdown: "It was sunny.[^1]", Citations: []JournalCitation{quote}}}
	page := JournalWikiPage{Id: uuid.New(), Title: "Weather", Kind: "subject", Aliases: []string{}, Blocks: blocks}
	result := JournalCurationResult{
		Entries: []JournalCuratedEntry{{EntryId: entry.Id, Title: "Sun", Blocks: blocks}},
		Pages:   []JournalWikiPage{page},
	}
	blocks[0].Citations[0] = JournalCitation{EntryId: receipt.ID, SegmentId: turns[0].Id, Quote: turns[0].Text}
	if validateJournalCuration(result, curator.corpus) == nil {
		t.Fatal("interviewer was accepted as evidence")
	}
	blocks[0].Citations[0] = quote
	curator.result = &result
	if err := s.RefreshJournalKnowledge(owner, midnight.Add(5*time.Minute)); err != nil {
		t.Fatal(err)
	}
	_, summaries, err := s.listJournalSummariesMCP(writer, nil, journalMCPSummaryArgs{Period: "day"})
	if err != nil || len(summaries.Summaries) != 1 || summaries.Summaries[0].Blocks[0].Citations[0] != quote {
		t.Fatalf("missing interview narrative: %v", err)
	}
	args := journalMCPEntryArgs{ID: page.Id.String()}
	_, wiki, err := s.getJournalWikiMCP(writer, nil, args)
	if err != nil || wiki.Blocks[0].Citations[0] != quote {
		t.Fatalf("missing wiki evidence: %v", err)
	}
	for _, restricted := range []context.Context{other, owner} {
		_, hidden, err := s.listJournalSummariesMCP(restricted, nil, journalMCPSummaryArgs{})
		if err != nil || len(hidden.Summaries) != 0 {
			t.Fatal("disclosed a derived summary")
		}
		_, search, err := s.searchJournalWikiMCP(restricted, nil, journalWikiMCPFilter{})
		if err != nil || len(search.Pages) != 0 {
			t.Fatal("disclosed a wiki title")
		}
		if _, _, err := s.getJournalWikiMCP(restricted, nil, args); err == nil {
			t.Fatal("disclosed a wiki page")
		}
	}
	answer.Number++
	answer.Text = "Then it rained."
	if _, _, err := s.appendInterviewTurn(writer, nil, answer); err != nil {
		t.Fatal(err)
	}
	for _, at := range []time.Time{midnight.Add(10 * time.Minute), midnight.Add(25 * time.Hour)} {
		if err := s.RefreshJournalKnowledge(owner, at); err != nil {
			t.Fatal(err)
		}
	}
	if curator.starts != 2 || len(curator.corpus.Entries[0].Transcript) != 3 || curator.corpus.Entries[0].Transcript[1].Id != quote.SegmentId {
		t.Fatal("late turn did not refresh the day with stable citations")
	}
	if curator.corpus.Entries[0].Transcript[1].ModelTime != nil {
		t.Fatal("backfilled time entered curator inputs")
	}
}

func TestInterviewExcludedFromPrintPickup(t *testing.T) {
	s, curator, ctx, _, _ := journalKnowledgeFixture(t)
	s.ddb = &inMemoryDDB{}
	writer := context.WithValue(ctx, interviewAccessKey{}, interviewAccess{ClientID: "one", Grant: "grant"})
	_, receipt, err := s.startInterview(writer, nil, interviewStart{interviewTurn: interviewTurn{Speaker: "user", Text: "New information."}})
	if err != nil {
		t.Fatal(err)
	}
	_, saved, err := s.getJournalEntryMCP(writer, nil, journalMCPTranscriptArgs{ID: receipt.ID})
	if err != nil {
		t.Fatal(err)
	}
	voice := JournalStoredEntry{
		SchemaVersion: 1, Id: "00000000-0000-4000-8000-000000000001", RecordedAt: saved.RecordedAt,
		TimeZone: "UTC", Status: JournalEntryStatusReady, ContentType: "audio/wav", AudioKey: "test",
		Transcript: []JournalTranscriptSegment{{Id: "s0", Text: "Voice."}},
	}
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, voice); err != nil {
		t.Fatal(err)
	}
	result := JournalCurationResult{Pages: []JournalWikiPage{}}
	result.Entries = append(result.Entries, JournalCuratedEntry{
		EntryId: uuid.MustParse(voice.Id), Title: "Mixed day", Blocks: []JournalSummaryBlock{{
			Markdown: "Combined.[^1][^2]", Citations: []JournalCitation{
				{EntryId: voice.Id, SegmentId: "s0", Quote: "Voice."},
				{EntryId: receipt.ID, SegmentId: "turn-user-1", Quote: "New information."},
			},
		}},
	})
	curator.result = &result
	now := voice.RecordedAt.Add(24 * time.Hour)
	for _, at := range []time.Time{now, now.Add(5 * time.Minute)} {
		if err := s.RefreshJournalKnowledge(ctx, at); err != nil {
			t.Fatal(err)
		}
	}
	params := GetJournalParams{View: ptr(GetJournalParamsView("volumes"))}
	read := func() GetJournalResponseObject {
		t.Helper()
		response, err := s.GetJournal(ctx, GetJournalRequestObject{Params: params})
		if err != nil {
			t.Fatal(err)
		}
		return response
	}
	inventory := *read().(GetJournal200JSONResponse).Browse.PrintInventory
	params.RecordingIds = &[]uuid.UUID{uuid.MustParse(voice.Id)}
	params.FirstCharacter, params.EndCharacter, params.IncludeSummaries = ptr(0), ptr(1), ptr(true)
	pickup := (*read().(GetJournal200JSONResponse).Browse.PrintedEntries)[0]
	if len(inventory) != 1 || inventory[0].Id != voice.Id || inventory[0].Revision != pickup.Revision {
		t.Fatal("mixed day changed print revision between inventory and pickup")
	}
	params.RecordingIds = &[]uuid.UUID{uuid.MustParse(receipt.ID)}
	if _, conflict := read().(GetJournal409Response); !conflict {
		t.Fatal("print pickup accepted an interview ID")
	}
}

func TestInterviewTitleStaysPrivateAfterRecordingDateEdit(t *testing.T) {
	s, curator, ctx, entries, now := journalKnowledgeFixture(t)
	result := journalKnowledgeResult(entries)
	result.Entries[0].Title = "A detail from a separate interview"
	curator.result = &result
	for _, at := range []time.Time{now, now.Add(5 * time.Minute)} {
		if err := s.RefreshJournalKnowledge(ctx, at); err != nil {
			t.Fatal(err)
		}
	}
	state, err := s.readJournalCurationState(ctx)
	if err != nil {
		t.Fatal(err)
	}
	state.InterviewClients = []string{"one"}
	if err := s.saveJournalCurationState(ctx, &state); err != nil {
		t.Fatal(err)
	}
	edited, err := s.PatchJournalEntriesEntryId(ctx, PatchJournalEntriesEntryIdRequestObject{
		EntryId: openapiUUID(entries[0].Id), Body: &JournalEntryDateUpdate{RecordedDate: "2026-09-25"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if title := edited.(PatchJournalEntriesEntryId200JSONResponse).Title; title == nil || *title != result.Entries[0].Title {
		t.Fatal("owner lost the curated title")
	}
	other := context.WithValue(ctx, interviewAccessKey{}, interviewAccess{ClientID: "two", Grant: "other"})
	_, raw, err := s.getJournalEntryMCP(other, nil, journalMCPTranscriptArgs{ID: entries[0].Id})
	if err != nil || raw.Title != nil {
		t.Fatalf("edited recording disclosed a restricted title: %v", err)
	}
}
