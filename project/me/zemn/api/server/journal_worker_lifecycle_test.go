package apiserver

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

type lifecycleJournalAI struct {
	fakeJournalAI
	beforeProgress func()
	beforeReady    func()
}

func (ai lifecycleJournalAI) TranscribeWithProgress(ctx context.Context, r io.Reader, kind string, _ bool, report func(int, int) error) (JournalTranscriptionResult, error) {
	if ai.beforeProgress != nil {
		ai.beforeProgress()
	}
	if err := report(1, 1); err != nil {
		return JournalTranscriptionResult{}, err
	}
	if ai.beforeReady != nil {
		ai.beforeReady()
	}
	return ai.Transcribe(ctx, r, kind)
}

type lifecycleObjects struct {
	JournalObjectStore
	afterCreate    func(string)
	beforePut      func(string) error
	beforeComplete func(string) error
}

func (o *lifecycleObjects) CreateMultipartUpload(ctx context.Context, in *s3.CreateMultipartUploadInput, opts ...func(*s3.Options)) (*s3.CreateMultipartUploadOutput, error) {
	out, err := o.JournalObjectStore.CreateMultipartUpload(ctx, in, opts...)
	if err == nil && o.afterCreate != nil {
		o.afterCreate(*in.Key)
	}
	return out, err
}
func (o *lifecycleObjects) PutObject(ctx context.Context, in *s3.PutObjectInput, opts ...func(*s3.Options)) (*s3.PutObjectOutput, error) {
	if o.beforePut != nil {
		if err := o.beforePut(*in.Key); err != nil {
			return nil, err
		}
	}
	return o.JournalObjectStore.PutObject(ctx, in, opts...)
}
func (o *lifecycleObjects) CompleteMultipartUpload(ctx context.Context, in *s3.CompleteMultipartUploadInput, opts ...func(*s3.Options)) (*s3.CompleteMultipartUploadOutput, error) {
	if o.beforeComplete != nil {
		if err := o.beforeComplete(*in.Key); err != nil {
			return nil, err
		}
	}
	return o.JournalObjectStore.CompleteMultipartUpload(ctx, in, opts...)
}

func TestJournalWorkerCannotRestoreDeletedEntry(t *testing.T) {
	for _, boundary := range []string{"progress mirror", "ready transition", "unregistered first transcript", "first transcript completion", "retry interrupted first transcript"} {
		t.Run(boundary, func(t *testing.T) {
			s, _, ctx, examples, _ := journalKnowledgeFixture(t)
			store := s.journalObjects.(*fakeJournalObjects)
			active := &lifecycleObjects{JournalObjectStore: store}
			s.journalObjects = active
			created, err := s.PostJournalEntries(ctx, PostJournalEntriesRequestObject{Body: &JournalEntryCreate{ContentType: "audio/wav", RecordedAt: examples[0].RecordedAt, TimeZone: "UTC"}})
			if err != nil {
				t.Fatal(err)
			}
			id := created.(PostJournalEntries201JSONResponse).Entry.Id.String()
			prefix := "entries/" + id + "/"
			if _, ok := store.objects[prefix+"transcript.json"]; ok {
				t.Fatal("untranscribed source had a transcript mirror")
			}
			if _, ok := store.objects[prefix+"summary.json"]; ok {
				t.Fatal("unanalyzed source had a summary mirror")
			}
			audio := []byte("test recording")
			store.objects[prefix+"source"] = audio
			removed := false
			remove := func() {
				records, err := s.listJournalRecords(ctx, journalOwnerSubject)
				if err != nil {
					t.Fatal(err)
				}
				entry, err := s.findJournalEntry(records, id)
				if err != nil {
					t.Fatal(err)
				}
				if entry.Status == JournalEntryStatusProcessing {
					// The processing-worker cleanup path shares the same deletion fence.
					if err := s.deleteJournalEntry(ctx, journalOwnerSubject, *entry); err != nil {
						t.Fatal(err)
					}
				} else {
					response, err := s.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(id)})
					if _, ok := response.(DeleteJournalEntriesEntryId204Response); err != nil || !ok {
						t.Fatalf("public DELETE did not finish: %T %v", response, err)
					}
				}
				removed = true
			}
			ai := lifecycleJournalAI{}
			switch boundary {
			case "progress mirror":
				ai.beforeProgress = func() {
					active.beforePut = func(key string) error {
						if key == prefix+"metadata.json" {
							active.beforePut = nil
							remove()
						}
						return nil
					}
				}
			case "unregistered first transcript":
				active.afterCreate = func(key string) {
					if key == prefix+"transcript.json" {
						active.afterCreate = nil
						remove()
					}
				}
			case "ready transition":
				ai.beforeReady = remove
			default:
				active.beforeComplete = func(key string) error {
					if key != prefix+"transcript.json" {
						return nil
					}
					active.beforeComplete = nil
					if boundary == "retry interrupted first transcript" {
						return errors.New("interrupted first transcript")
					}
					remove()
					return nil
				}
			}
			s.journalAI = ai
			run := func() error {
				return s.ProcessJournalUpload(ctx, s.journalBucketName, prefix+"source", int64(len(audio)))
			}
			if err := run(); err == nil {
				t.Fatal("worker unexpectedly finished interrupted transition")
			}
			if boundary == "retry interrupted first transcript" {
				if err := run(); err != nil {
					t.Fatal(err)
				}
				if _, ok := store.objects[prefix+"transcript.json"]; !ok {
					t.Fatal("ready retry did not repair missing first transcript")
				}
				return
			}
			if !removed {
				t.Fatal("deletion did not complete")
			}
			for key, body := range store.objects {
				if key == prefix+"source" && len(body) == 0 {
					continue
				}
				if strings.HasPrefix(key, prefix) {
					t.Fatalf("deleted mirror reappeared at %s", key)
				}
			}
			if len(store.uploads) > 0 {
				t.Fatal("registered multipart upload survived deletion")
			}
			records, err := s.listJournalRecords(ctx, journalOwnerSubject)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := s.findJournalEntry(records, id); err == nil {
				t.Fatal("worker restored the deleted source row")
			}
		})
	}
}

func seedJournalHashReservation(t *testing.T, s *Server, ctx context.Context, id, hash string) {
	t.Helper()
	err := s.putJournalRecord(ctx, JournalStoredRecord{
		Id: journalContentHashRecordKey(hash), When: journalOwnerSubject, Kind: JournalStoredRecordKindContentHash,
		ContentHash: &JournalContentHashReservation{Sha256: hash, EntryId: openapiUUID(id)},
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestJournalUploadAfterInterruptedReservation(t *testing.T) {
	s, _, ctx, examples, _ := journalKnowledgeFixture(t)
	audio := []byte("recover this synthetic recording")
	create := func() string {
		t.Helper()
		created, err := s.PostJournalEntries(ctx, PostJournalEntriesRequestObject{Body: &JournalEntryCreate{
			ContentType: "audio/wav", RecordedAt: examples[0].RecordedAt, TimeZone: "UTC",
		}})
		if err != nil {
			t.Fatal(err)
		}
		id := created.(PostJournalEntries201JSONResponse).Entry.Id.String()
		s.journalObjects.(*fakeJournalObjects).objects[journalEntryKey(id)] = audio
		return id
	}
	original := create()
	// Earlier workers could die after claiming a hash, leaving an awaiting
	// entry that did not yet contain the hash for DELETE to release.
	seedJournalHashReservation(t, s, ctx, original, fmt.Sprintf("%x", sha256.Sum256(audio)))
	response, err := s.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(original)})
	if _, ok := response.(DeleteJournalEntriesEntryId204Response); err != nil || !ok {
		t.Fatalf("delete: %T %v", response, err)
	}

	replacement := create()
	duplicate := create()
	process := func(id string) {
		t.Helper()
		if err := s.ProcessJournalUpload(ctx, s.journalBucketName, journalEntryKey(id), int64(len(audio))); err != nil {
			t.Fatal(err)
		}
	}
	// Interrupt the worker immediately after it takes ownership, when it
	// mirrors the processing status. Its redelivery must resume the same claim.
	store := s.journalObjects
	interrupted := errors.New("interrupted processing mirror")
	s.journalObjects = &lifecycleObjects{JournalObjectStore: store, beforePut: func(string) error { return interrupted }}
	err = s.ProcessJournalUpload(ctx, s.journalBucketName, journalEntryKey(replacement), int64(len(audio)))
	if !errors.Is(err, interrupted) {
		t.Fatalf("first delivery: %v", err)
	}
	s.journalObjects = store
	// Deliver a second recording with the same bytes while its owner is transcribing.
	s.journalAI = lifecycleJournalAI{beforeProgress: func() { process(duplicate) }}
	process(replacement)
	process(replacement) // Redelivered S3 event.
	records, err := s.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		t.Fatal(err)
	}
	entry, err := s.findJournalEntry(records, replacement)
	if err != nil || entry.Status != JournalEntryStatusReady {
		t.Fatalf("replacement: %#v, %v", entry, err)
	}
	if _, err := s.findJournalEntry(records, duplicate); err == nil {
		t.Fatal("kept a duplicate of the in-flight recording")
	}
}

type resumeAfterJournalRead struct {
	DynamoDBClient
	when   string
	resume func()
}

func (db *resumeAfterJournalRead) GetItem(ctx context.Context, in *dynamodb.GetItemInput, opts ...func(*dynamodb.Options)) (*dynamodb.GetItemOutput, error) {
	out, err := db.DynamoDBClient.GetItem(ctx, in, opts...)
	if err == nil && db.resume != nil && keyTableRecordWhen(in.Key) == db.when {
		resume := db.resume
		db.resume = nil
		resume()
	}
	return out, err
}

func TestReuploadWithLegacyHashOwner(t *testing.T) {
	const original = "00000000-0000-4000-8000-000000000001"
	const replacement = "00000000-0000-4000-8000-000000000002"
	for _, tc := range []struct {
		name             string
		originalLifetime time.Duration
		failed           bool
		resumeOriginal   bool
		winner, loser    string
	}{
		{"expired original stays interrupted", -time.Hour, false, false, replacement, original},
		{"original can still receive uploads", time.Hour, false, false, original, replacement},
		{"original resumes after its expired state is read", -time.Hour, false, true, original, replacement},
		{"failed original still holds the hash", -time.Hour, true, false, replacement, original},
		{"failed original resumes after its state is read", -time.Hour, true, true, original, replacement},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, _, ctx, _, _ := journalKnowledgeFixture(t)
			audio := []byte("an interrupted synthetic recording")
			hash := fmt.Sprintf("%x", sha256.Sum256(audio))
			now := time.Now().UTC()
			seed := func(id string, expiry time.Time) {
				t.Helper()
				entry := JournalStoredEntry{SchemaVersion: 1, Id: id, Status: JournalEntryStatusAwaitingUpload,
					ContentType: "audio/wav", AudioKey: journalEntryKey(id), RecordedAt: now, TimeZone: "UTC", UploadExpiresAt: &expiry}
				if id == original && tc.failed {
					entry.Status = JournalEntryStatusFailed
					entry.ContentSha256 = hash
				}
				if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
					t.Fatal(err)
				}
				s.journalObjects.(*fakeJournalObjects).objects[entry.AudioKey] = audio
			}
			seed(original, now.Add(tc.originalLifetime))
			seed(replacement, now.Add(time.Hour))
			seedJournalHashReservation(t, s, ctx, original, hash)
			process := func(id string) {
				t.Helper()
				if err := s.ProcessJournalUpload(ctx, s.journalBucketName, journalEntryKey(id), int64(len(audio))); err != nil {
					t.Fatal(err)
				}
			}
			if tc.resumeOriginal {
				s.ddb = &resumeAfterJournalRead{DynamoDBClient: s.ddb, when: journalEntryRecordKey(original), resume: func() { process(original) }}
			}
			process(replacement)
			process(original) // A late delivery also leaves the surviving recording intact.
			winner, _, err := s.journalEntryForWrite(ctx, journalOwnerSubject, tc.winner)
			if err != nil || winner == nil || winner.Status != JournalEntryStatusReady || winner.ContentSha256 != hash {
				t.Fatalf("surviving recording: %#v, %v", winner, err)
			}
			loser, _, err := s.journalEntryForWrite(ctx, journalOwnerSubject, tc.loser)
			if err != nil || loser != nil {
				t.Fatalf("duplicate recording: %#v, %v", loser, err)
			}
		})
	}
}

func TestJournalFailureReleasesHashBeforeWritingMirror(t *testing.T) {
	s, _, ctx, _, now := journalKnowledgeFixture(t)
	store := s.journalObjects.(*fakeJournalObjects)
	audio := []byte("synthetic interrupted failure")
	hash := fmt.Sprintf("%x", sha256.Sum256(audio))
	create := func() string {
		t.Helper()
		result, err := s.PostJournalEntries(ctx, PostJournalEntriesRequestObject{Body: &JournalEntryCreate{
			ContentType: "audio/wav", RecordedAt: now, TimeZone: "UTC",
		}})
		if err != nil {
			t.Fatal(err)
		}
		id := result.(PostJournalEntries201JSONResponse).Entry.Id.String()
		store.objects[journalEntryKey(id)] = audio
		return id
	}
	id := create()
	active := &lifecycleObjects{JournalObjectStore: store}
	s.journalObjects = active
	mirrors := 0
	s.journalAI = lifecycleJournalAI{beforeProgress: func() {
		active.beforePut = func(string) error {
			mirrors++
			return errors.New("interrupted metadata mirror")
		}
	}}
	if err := s.ProcessJournalUpload(ctx, s.journalBucketName, journalEntryKey(id), int64(len(audio))); err == nil || mirrors != 2 {
		t.Fatalf("progress and failure mirrors: %d, %v", mirrors, err)
	}
	failed, _, err := s.journalEntryForWrite(ctx, journalOwnerSubject, id)
	if err != nil || failed == nil || failed.Status != JournalEntryStatusFailed {
		t.Fatalf("failed source: %#v, %v", failed, err)
	}
	claim := s.journalHashRelease(journalOwnerSubject, id, hash)
	held, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{TableName: claim.TableName, Key: claim.Key})
	if err != nil || len(held.Item) != 0 {
		t.Fatalf("hash left after failure: %#v, %v", held, err)
	}
	s.journalAI = fakeJournalAI{}
	s.journalObjects = store
	replacement := create()
	if err := s.ProcessJournalUpload(ctx, s.journalBucketName, journalEntryKey(replacement), int64(len(audio))); err != nil {
		t.Fatal(err)
	}
	ready, _, err := s.journalEntryForWrite(ctx, journalOwnerSubject, replacement)
	if err != nil || ready == nil || ready.Status != JournalEntryStatusReady || ready.ContentSha256 != hash {
		t.Fatalf("replacement: %#v, %v", ready, err)
	}
	// A malformed redelivery of the failed original still cannot clear the
	// replacement's reservation. A later duplicate must find the ready owner.
	if err := s.ProcessJournalUpload(ctx, s.journalBucketName, journalEntryKey(id), 0); err == nil {
		t.Fatal("accepted empty delivery")
	}
	duplicate := create()
	if err := s.ProcessJournalUpload(ctx, s.journalBucketName, journalEntryKey(duplicate), int64(len(audio))); err != nil {
		t.Fatal(err)
	}
	if entry, _, err := s.journalEntryForWrite(ctx, journalOwnerSubject, duplicate); err != nil || entry != nil {
		t.Fatalf("duplicate survived: %#v, %v", entry, err)
	}
}

func TestScheduledWorkerFinishesInterruptedJournalDeletion(t *testing.T) {
	api, curator, ctx, entries, now := journalKnowledgeFixture(t)
	entry := entries[0]
	store := api.journalObjects.(*fakeJournalObjects)
	store.objects[entry.AudioKey] = []byte("synthetic audio")
	store.objects["entries/"+entry.Id+"/summary.json"] = []byte(`{"title":"Fixture summary"}`)
	interrupted := errors.New("worker stopped before audio fence")
	api.journalObjects = &lifecycleObjects{JournalObjectStore: store, beforePut: func(key string) error {
		if key == entry.AudioKey {
			return interrupted
		}
		return nil
	}}
	_, err := api.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(entry.Id)})
	if !errors.Is(err, interrupted) || string(store.objects[entry.AudioKey]) != "synthetic audio" {
		t.Fatalf("expected interrupted deletion with live audio: %v", err)
	}
	uploads, err := api.GetJournalEntries(ctx, GetJournalEntriesRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	for _, visible := range uploads.(GetJournalEntries200JSONResponse).Entries {
		if visible.Id.String() == entry.Id {
			t.Fatal("pending deletion remained visible")
		}
	}

	worker := JournalWorker{server: &Server{ddb: api.ddb, journalTableName: api.journalTableName, journalObjects: store,
		journalBucketName: api.journalBucketName, journalCurator: curator, journalCurationEnabled: true}}
	if err := worker.RefreshSummaries(t.Context(), now); err != nil {
		t.Fatal(err)
	}
	if body, ok := store.objects[entry.AudioKey]; !ok || len(body) != 0 {
		t.Fatal("schedule did not fence the audio")
	}
	for _, suffix := range []string{"metadata.json", "transcript.json", "summary.json"} {
		if _, ok := store.objects["entries/"+entry.Id+"/"+suffix]; ok {
			t.Fatalf("schedule retained %s", suffix)
		}
	}
	remaining, _, err := worker.server.journalEntryForWrite(t.Context(), journalOwnerSubject, entry.Id)
	if err != nil || remaining != nil {
		t.Fatalf("canonical recording survived cleanup: %v", err)
	}
	job, err := api.ddb.GetItem(ctx, &dynamodb.GetItemInput{TableName: &api.journalTableName, Key: journalDeletionKey(journalOwnerSubject, entry.Id)})
	if err != nil || len(job.Item) != 0 {
		t.Fatalf("completed deletion remained queued: %v", err)
	}
	if _, ok := store.objects["entries/"+entries[1].Id+"/transcript.json"]; !ok {
		t.Fatal("unrelated recording lost its transcript")
	}
}

func TestCuratedWorkerRepairsInterruptedOwnerDateEdits(t *testing.T) {
	api, curator, ctx, entries, now := journalKnowledgeFixture(t)
	entry := entries[0]
	// A recording retained from the hierarchical journal also has a summary mirror.
	entry.Summary = &JournalSummary{Title: "Synthetic recording", Start: entry.RecordedAt, End: entry.RecordedAt.Add(time.Second)}
	if err := api.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
		t.Fatal(err)
	}
	store := api.journalObjects.(*fakeJournalObjects)
	interrupted := errors.New("stopped during date publication")
	api.journalObjects = &lifecycleObjects{JournalObjectStore: store, beforePut: func(string) error { return interrupted }}
	for _, day := range []string{"2026-09-25", "2026-09-24"} {
		_, err := api.PatchJournalEntriesEntryId(ctx, PatchJournalEntriesEntryIdRequestObject{
			EntryId: openapiUUID(entry.Id), Body: &JournalEntryDateUpdate{RecordedDate: day},
		})
		if !errors.Is(err, interrupted) {
			t.Fatalf("expected interrupted PATCH for %s: %v", day, err)
		}
	}
	worker := JournalWorker{server: &Server{ddb: api.ddb, journalTableName: api.journalTableName, journalObjects: store,
		journalBucketName: api.journalBucketName, journalCurator: curator, journalCurationEnabled: true}}
	if err := worker.RefreshSummaries(t.Context(), now); err != nil {
		t.Fatal(err)
	}
	prefix := "entries/" + entry.Id + "/"
	var metadata JournalEntryMetadata
	var summary JournalSummary
	if err := json.Unmarshal(store.objects[prefix+"metadata.json"], &metadata); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(store.objects[prefix+"summary.json"], &summary); err != nil {
		t.Fatal(err)
	}
	want := time.Date(2026, 9, 24, 12, 0, 0, 0, time.UTC)
	if !metadata.RecordedAt.Equal(want) || !summary.Start.Equal(want) || !summary.End.Equal(want.Add(time.Duration(entry.DurationMs)*time.Millisecond)) {
		t.Fatalf("worker did not publish the latest owner edit: metadata %v summary %v–%v", metadata.RecordedAt, summary.Start, summary.End)
	}
	for key := range store.objects {
		if strings.HasPrefix(key, "aggregates/") {
			t.Fatalf("curated journal produced hierarchical aggregate %s", key)
		}
	}
}

func TestWorkerRepairsCuratorDateAfterAnUnrelatedRecordingInvalidatesPublication(t *testing.T) {
	for _, add := range []bool{false, true} {
		name := "edit another recording"
		if add {
			name = "add another recording"
		}
		t.Run(name, func(t *testing.T) {
			api, curator, ctx, entries, now := journalKnowledgeFixture(t)
			entry := entries[0]
			entry.Summary = &JournalSummary{Title: "Synthetic recording", Start: entry.RecordedAt, End: entry.RecordedAt.Add(time.Second)}
			if err := api.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
				t.Fatal(err)
			}
			if err := api.RefreshJournalKnowledge(ctx, now); err != nil {
				t.Fatal(err)
			}
			result := journalKnowledgeResult(entries)
			result.DateCorrections = []JournalCuratedDateCorrection{{EntryId: openapiUUID(entry.Id), RecordedDate: "2026-06-12",
				Citations: []JournalCitation{{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text}}}}
			curator.result = &result
			store := api.journalObjects.(*fakeJournalObjects)
			key := "entries/" + entry.Id + "/metadata.json"
			interrupted := errors.New("interrupted curator mirror write")
			api.journalObjects = &lifecycleObjects{JournalObjectStore: store, beforePut: func(object string) error {
				if object == key {
					return interrupted
				}
				return nil
			}}
			if err := api.RefreshJournalKnowledge(ctx, now.Add(5*time.Minute)); !errors.Is(err, interrupted) {
				t.Fatalf("expected interrupted curator correction: %v", err)
			}
			want := time.Date(2026, 6, 12, entry.RecordedAt.Hour(), entry.RecordedAt.Minute(), 0, 0, time.UTC)
			stored, _, err := api.journalEntryForWrite(ctx, journalOwnerSubject, entry.Id)
			if err != nil || stored == nil || !stored.RecordedAt.Equal(want) {
				t.Fatalf("correction was not committed before the interruption: %v, %v", stored, err)
			}
			var metadata JournalEntryMetadata
			if err := json.Unmarshal(store.objects[key], &metadata); err != nil || !metadata.RecordedAt.Equal(entry.RecordedAt) {
				t.Fatalf("mirror should still have the previous date: %v, %v", metadata.RecordedAt, err)
			}

			other := entries[1]
			if add {
				other.Id = "9cd6ea9d-9b17-49b0-88ed-7ca9fdaacc90"
			}
			other.Transcript = []JournalTranscriptSegment{{Id: "s0", Text: "New independent evidence."}}
			if err := api.updateJournalEntry(ctx, journalOwnerSubject, other); err != nil {
				t.Fatal(err)
			}
			worker := JournalWorker{server: &Server{ddb: api.ddb, journalTableName: api.journalTableName, journalObjects: store,
				journalBucketName: api.journalBucketName, journalCurator: curator, journalCurationEnabled: true}}
			if err := worker.RefreshSummaries(ctx, now.Add(10*time.Minute)); err != nil {
				t.Fatal(err)
			}
			state, err := worker.server.readJournalCurationState(ctx)
			if err != nil || state.PublishedKey != "" || !state.Failed {
				t.Fatalf("stale curation publication survived: %+v, %v", state, err)
			}
			if err := json.Unmarshal(store.objects[key], &metadata); err != nil || !metadata.RecordedAt.Equal(want) {
				t.Fatalf("fresh worker failed to restore corrected metadata: %v, %v", metadata.RecordedAt, err)
			}
			var summary JournalSummary
			if err := json.Unmarshal(store.objects["entries/"+entry.Id+"/summary.json"], &summary); err != nil ||
				!summary.Start.Equal(want) || !summary.End.Equal(want.Add(time.Duration(entry.DurationMs)*time.Millisecond)) {
				t.Fatalf("fresh worker failed to restore corrected summary: %+v, %v", summary, err)
			}
		})
	}
}

func TestCuratedWorkerRepairsPreCurationAggregates(t *testing.T) {
	for _, op := range []string{"delete", "change date"} {
		t.Run(op, func(t *testing.T) {
			api, curator, ctx, entries, now := journalKnowledgeFixture(t)
			api.journalAI = nil // Production API does not generate new hierarchy prose.
			store := api.journalObjects.(*fakeJournalObjects)
			entry, other := entries[0], entries[1]
			block := func(e JournalStoredEntry) JournalSummaryBlock {
				return JournalSummaryBlock{Markdown: e.Transcript[0].Text + "[^1]", Citations: []JournalCitation{{EntryId: e.Id, SegmentId: "s0", Quote: e.Transcript[0].Text}}}
			}
			start, end := periodBounds(entry.RecordedAt, time.UTC, "day")
			old := JournalSummary{SchemaVersion: 1, Id: "journal", Period: JournalSummaryPeriodJournal, Start: start, End: other.RecordedAt.Add(time.Hour), Title: entry.Transcript[0].Text, SourceFingerprint: "legacy", Blocks: []JournalSummaryBlock{block(entry), block(other)}}
			row := JournalStoredRecord{Id: journalOwnerSubject, When: "SUMMARY#journal", Kind: JournalStoredRecordKindSummary, Summary: &old}
			if err := api.putJournalRecord(ctx, row); err != nil {
				t.Fatal(err)
			}
			alias := "aggregates/journal.json"
			if err := api.putJournalJSON(ctx, alias, old); err != nil {
				t.Fatal(err)
			}
			// The old date alias may have survived without its source row.
			orphan := journalAggregateObjectKey(JournalSummaryPeriodDay, start)
			day := old
			day.Period, day.Start, day.End, day.Blocks = JournalSummaryPeriodDay, start, end, []JournalSummaryBlock{block(entry)}
			if err := api.putJournalJSON(ctx, orphan, day); err != nil {
				t.Fatal(err)
			}
			unrelated := "aggregates/day/2025-02-03.json"
			store.objects[unrelated] = []byte("unrelated historical object")
			interrupted := errors.New("legacy mirror repair unavailable")
			api.journalObjects = &lifecycleObjects{JournalObjectStore: store, beforePut: func(key string) error {
				if key == alias {
					return interrupted
				}
				return nil
			}}
			var err error
			if op == "delete" {
				_, err = api.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(entry.Id)})
			} else {
				_, err = api.PatchJournalEntriesEntryId(ctx, PatchJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(entry.Id), Body: &JournalEntryDateUpdate{RecordedDate: "2026-01-02"}})
			}
			if !errors.Is(err, interrupted) {
				t.Fatalf("source operation acknowledged interrupted repair: %v", err)
			}
			worker := JournalWorker{server: &Server{ddb: api.ddb, journalTableName: api.journalTableName, journalBucketName: api.journalBucketName, journalObjects: store, journalCurator: curator, journalCurationEnabled: true}}
			if err := worker.RefreshSummaries(t.Context(), now); err != nil {
				t.Fatal(err)
			}
			if _, ok := store.objects[orphan]; ok {
				t.Fatal("superseded day mirror is still current")
			}
			if string(store.objects[unrelated]) != "unrelated historical object" {
				t.Fatal("unrelated mirror changed")
			}
			check := func(value *JournalSummary) {
				t.Helper()
				if value == nil || value.Title == old.Title || value.SourceFingerprint != "" || len(value.Blocks) != 1 || value.Blocks[0].Markdown != block(other).Markdown || len(value.Blocks[0].Citations) != 1 || value.Blocks[0].Citations[0].EntryId != other.Id {
					t.Fatalf("unexpected aggregate after repair: %#v", value)
				}
			}
			var current JournalSummary
			if err := json.Unmarshal(store.objects[alias], &current); err != nil {
				t.Fatal(err)
			}
			check(&current)
			records, err := api.listJournalRecords(ctx, journalOwnerSubject)
			if err != nil {
				t.Fatal(err)
			}
			found := false
			for _, r := range records {
				if r.When == row.When {
					found = true
					check(r.Summary)
				}
			}
			if !found {
				t.Fatal("lost the surviving canonical summary")
			}
			live, _, err := api.journalEntryForWrite(ctx, journalOwnerSubject, other.Id)
			if err != nil || live == nil || !live.RecordedAt.Equal(other.RecordedAt) {
				t.Fatal("lost other recording", err)
			}
			live, _, err = api.journalEntryForWrite(ctx, journalOwnerSubject, entry.Id)
			if err != nil || (op == "delete" && live != nil) || (op == "change date" && (live == nil || live.RecordedAt.Format(time.DateOnly) != "2026-01-02")) {
				t.Fatalf("final source %v, %v", live, err)
			}
		})
	}
}

func TestSourceChangesRepairOrphanedCrossZoneCalendarAliases(t *testing.T) {
	for _, curated := range []bool{true, false} {
		for _, operation := range []string{"delete", "edit date"} {
			t.Run(fmt.Sprintf("curated=%t/%s", curated, operation), func(t *testing.T) {
				api, curator, ctx, entries, now := journalKnowledgeFixture(t)
				api.journalCurationEnabled = curated
				store := api.journalObjects.(*fakeJournalObjects)
				changed, kept := entries[0], entries[1]
				// 2 January 2023 was Monday. Every Sydney period starts on a different
				// UTC date from its UTC counterpart, including the month and year.
				changed.RecordedAt = time.Date(2023, 1, 2, 1, 0, 0, 0, time.UTC)
				kept.RecordedAt = changed.RecordedAt.Add(time.Minute)
				if err := api.updateJournalEntry(ctx, journalOwnerSubject, kept); err != nil {
					t.Fatal(err)
				}
				if err := api.updateJournalEntry(ctx, journalOwnerSubject, changed); err != nil {
					t.Fatal(err)
				}
				sydney, err := time.LoadLocation("Australia/Sydney")
				if err != nil {
					t.Fatal(err)
				}
				block := func(entry JournalStoredEntry) JournalSummaryBlock {
					return JournalSummaryBlock{Markdown: entry.Transcript[0].Text + "[^1]", Citations: []JournalCitation{{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text}}}
				}
				var keys []string
				for _, period := range []JournalSummaryPeriod{JournalSummaryPeriodDay, JournalSummaryPeriodWeek, JournalSummaryPeriodMonth, JournalSummaryPeriodYear} {
					start, end := periodBounds(changed.RecordedAt, sydney, string(period))
					key := journalAggregateObjectKey(period, start)
					keys = append(keys, key)
					if err := api.putJournalJSON(ctx, key, JournalSummary{Period: period, Start: start, End: end, Title: "Before deletion", Blocks: []JournalSummaryBlock{block(changed), block(kept)}}); err != nil {
						t.Fatal(err)
					}
				}
				// A UTC weekly parent may include this Sydney day via its Sunday UTC
				// start, although the recording itself falls in the following UTC week.
				dayStart, _ := periodBounds(changed.RecordedAt, sydney, "day")
				parentStart, parentEnd := periodBounds(dayStart, time.UTC, "week")
				parent := journalAggregateObjectKey(JournalSummaryPeriodWeek, parentStart)
				keys = append(keys, parent)
				if err := api.putJournalJSON(ctx, parent, JournalSummary{Period: JournalSummaryPeriodWeek, Start: parentStart, End: parentEnd, Blocks: []JournalSummaryBlock{block(changed), block(kept)}}); err != nil {
					t.Fatal(err)
				}
				interrupted := errors.New("interrupted orphan alias repair")
				api.journalObjects = &lifecycleObjects{JournalObjectStore: store, beforePut: func(key string) error {
					if key == parent {
						return interrupted
					}
					return nil
				}}
				var response any
				if operation == "delete" {
					response, err = api.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(changed.Id)})
				} else {
					response, err = api.PatchJournalEntriesEntryId(ctx, PatchJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(changed.Id), Body: &JournalEntryDateUpdate{RecordedDate: "2024-04-02"}})
				}
				if response != nil || !errors.Is(err, interrupted) {
					t.Fatalf("%s acknowledged before orphan repair: %T, %v", operation, response, err)
				}
				worker := JournalWorker{server: &Server{ddb: api.ddb, journalTableName: api.journalTableName, journalBucketName: api.journalBucketName, journalObjects: store, journalAI: api.journalAI, journalCurator: curator, journalCurationEnabled: curated}}
				if err := worker.RefreshSummaries(t.Context(), now); err != nil {
					t.Fatal(err)
				}
				if entry, _, err := api.journalEntryForWrite(ctx, journalOwnerSubject, changed.Id); err != nil || (operation == "delete" && entry != nil) || (operation == "edit date" && (entry == nil || entry.RecordedAt.Format(time.DateOnly) != "2024-04-02")) {
					t.Fatal("retry did not finish source operation", err)
				}
				for _, key := range keys {
					var summary JournalSummary
					if err := json.Unmarshal(store.objects[key], &summary); err != nil {
						t.Fatal(key, err)
					}
					if len(summary.Blocks) != 1 || len(summary.Blocks[0].Citations) != 1 || summary.Blocks[0].Citations[0].EntryId != kept.Id {
						t.Errorf("%s retained stale or lost independent evidence: %+v", key, summary.Blocks)
					}
				}
			})
		}
	}
}
