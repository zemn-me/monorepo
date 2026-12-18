package apiserver

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	s3types "github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/google/uuid"
)

var errJournalAggregateChanged = errors.New("journal changed during aggregate refresh")

// The revision read and the conditional transaction detect the same race.
// Only a failure of the revision guard is safe to retry on a fresh snapshot.
func journalGuardRejected(err error) bool {
	var cancelled *types.TransactionCanceledException
	if !errors.As(err, &cancelled) || len(cancelled.CancellationReasons) != 2 {
		return false
	}
	return aws.ToString(cancelled.CancellationReasons[0].Code) == "ConditionalCheckFailed" && aws.ToString(cancelled.CancellationReasons[1].Code) == "None"
}

func journalAggregateWriteError(err error) error {
	if journalGuardRejected(err) {
		return errJournalAggregateChanged
	}
	return err
}

func retryJournalAggregate(ctx context.Context, refresh func() error) error {
	for attempt := 0; ; attempt++ {
		err := refresh()
		if err != errJournalAggregateChanged || attempt >= 6 {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After((10 * time.Millisecond) << attempt):
		}
	}
}

// Advance the shared revision with each canonical aggregate change. The
// hierarchy depends on child aggregates as well as on the primary entries.
func (s *Server) aggregateRevisionGuard(subject, previous, next string) types.TransactWriteItem {
	item := journalRevisionKey(subject)
	item["revision"] = &types.AttributeValueMemberS{Value: next}
	put := &types.Put{TableName: &s.journalTableName, Item: item, ConditionExpression: aws.String("#revision = :expected"), ExpressionAttributeNames: map[string]string{"#revision": "revision"}, ExpressionAttributeValues: map[string]types.AttributeValue{":expected": &types.AttributeValueMemberS{Value: previous}}}
	if previous == "" {
		put.ConditionExpression = aws.String("attribute_not_exists(#revision) OR #revision = :expected")
	}
	return types.TransactWriteItem{Put: put}
}

func (s *Server) commitJournalAggregate(ctx context.Context, row *JournalStoredRecord, revision *string) error {
	next := uuid.NewString()
	// Retain the identity of a removed period until its two mirrors have
	// been repaired. Readers omit rows without a summary.
	row.AggregateRevision = next
	item, err := attributevalue.MarshalMap(row)
	if err != nil {
		return err
	}
	change := types.TransactWriteItem{Put: &types.Put{TableName: &s.journalTableName, Item: item}}
	return s.writeJournalAggregateChange(ctx, row.Id, next, revision, change)
}

func (s *Server) writeJournalAggregateChange(ctx context.Context, subject, next string, revision *string, change types.TransactWriteItem) error {
	_, err := s.ddb.TransactWriteItems(ctx, &dynamodb.TransactWriteItemsInput{ClientRequestToken: &next, TransactItems: []types.TransactWriteItem{s.aggregateRevisionGuard(subject, *revision, next), change}})
	if err == nil {
		*revision = next
	}
	return journalAggregateWriteError(err)
}

func (s *Server) finishJournalAggregateRemoval(ctx context.Context, subject, key, revision string) error {
	remove := types.TransactWriteItem{Delete: &types.Delete{TableName: &s.journalTableName, Key: map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: subject}, "when": &types.AttributeValueMemberS{Value: key}}}}
	_, err := s.ddb.TransactWriteItems(ctx, &dynamodb.TransactWriteItemsInput{TransactItems: []types.TransactWriteItem{s.aggregateRevisionGuard(subject, revision, revision), remove}})
	return journalAggregateWriteError(err)
}

func (s *Server) checkJournalAggregateRevision(ctx context.Context, subject, revision string) error {
	current, err := s.journalSourceRevision(ctx, subject)
	if err == nil && current != revision {
		return errJournalAggregateChanged
	}
	return err
}

func (s *Server) syncJournalPeriodMirrors(ctx context.Context, subject string, period JournalSummaryPeriod, start time.Time, revision string, desired JournalStoredRecord, records []JournalStoredRecord) error {
	legacy := journalAggregateObjectKey(period, start)
	if period == JournalSummaryPeriodJournal {
		return s.syncJournalAggregate(ctx, subject, legacy, revision, desired)
	}
	// The historical path addresses a UTC date. Keep it pointing to the
	// earliest surviving period on that date, and publish each exact period
	// separately so two different local midnights cannot overwrite each other.
	exact := fmt.Sprintf("aggregates/%s/%s.json", period, start.UTC().Format(time.RFC3339))
	if err := s.syncJournalAggregate(ctx, subject, exact, revision, desired); err != nil {
		return err
	}
	alias := desired
	for _, record := range records {
		row := record.Summary
		if row != nil && row.Period == period && journalAggregateObjectKey(period, row.Start) == legacy &&
			(alias.Summary == nil || row.Start.Before(alias.Summary.Start)) {
			alias = record
		}
	}
	return s.syncJournalAggregate(ctx, subject, legacy, revision, alias)
}

func (s *Server) cancelStaleAggregateUploads(ctx context.Context, subject, key, revision string) error {
	return s.visitJournalMirrorUploads(ctx, "AGGREGATE_UPLOAD#"+key, func(job journalMirrorUpload) error {
		if job.Key != key {
			return errors.New("invalid aggregate mirror upload")
		}
		if job.Revision == revision {
			return nil
		}
		// A stale worker must never cancel a newer registration.
		if err := s.checkJournalAggregateRevision(ctx, subject, revision); err != nil {
			return err
		}
		return s.abortJournalMirrorUpload(ctx, job)
	})
}

// The row is canonical. A retry repairs the S3 mirror even when its source
// fingerprint is unchanged or there is no longer a row for this period.
func (s *Server) syncJournalAggregate(ctx context.Context, subject, key, revision string, row JournalStoredRecord) error {
	if err := s.cancelStaleAggregateUploads(ctx, subject, key, revision); err != nil {
		return err
	}
	head, err := s.journalObjects.HeadObject(ctx, &s3.HeadObjectInput{Bucket: &s.journalBucketName, Key: &key})
	if journalObjectHeadMissing(err) {
		head = nil
	} else if err != nil {
		return err
	}
	if err := s.checkJournalAggregateRevision(ctx, subject, revision); err != nil {
		return err
	}
	if row.Summary == nil {
		if head == nil {
			return nil
		}
		if aws.ToString(head.ETag) == "" {
			return errors.New("missing aggregate ETag")
		}
		_, err := s.journalObjects.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &s.journalBucketName, Key: &key, IfMatch: head.ETag})
		return err
	}
	publication := row.AggregateRevision
	if publication == "" {
		// Rows written before publication IDs existed keep their content identity
		// until the next canonical change, which always assigns a new UUID.
		data, err := json.Marshal(row.Summary)
		if err != nil {
			return err
		}
		publication = fmt.Sprintf("legacy-%x", sha256.Sum256(data))
	}
	if head != nil && head.Metadata["publication"] == publication {
		return nil
	}
	// Give each physical publication a distinct ETag, including when the
	// date alias switches away from and then back to the same canonical row.
	body := journalSummaryMirror{row.Summary, journalMirrorPublication{uuid.NewString()}}
	return s.uploadJournalMirror(ctx, journalMirrorUpload{Partition: "AGGREGATE_UPLOAD#" + key, Key: key, Revision: revision}, body, s.aggregateRevisionGuard(subject, revision, revision), nil, publication, nil)
}

// Curated journals no longer generate hierarchical summaries. A delete or
// date change invalidates blocks citing that recording, including any prose
// based jointly on it and other sources. Keep independent blocks verbatim.
func legacyJournalSummaryWithoutEntry(summary *JournalSummary, id string) *JournalSummary {
	blocks := slices.DeleteFunc(slices.Clone(summary.Blocks), func(block JournalSummaryBlock) bool {
		return slices.ContainsFunc(block.Citations, func(c JournalCitation) bool { return c.EntryId == id })
	})
	if len(blocks) == len(summary.Blocks) {
		return summary
	}
	if len(blocks) == 0 {
		return nil
	}
	updated := *summary
	updated.Blocks, updated.SourceFingerprint = blocks, ""
	// The old title summarizes all of the original blocks.
	updated.Title = fmt.Sprintf("Journal summary (%s)", summary.Period)
	return &updated
}

// The pre-curation writer stored only the UTC date of the local period
// start in its S3 key. The recordings, child summaries, and parent summaries
// can each use a different time zone. No surviving row identifies the zone
// of an orphan. Bound the possible UTC dates at each level of the hierarchy.
func addLegacyCalendarAliases(keys map[string]bool, recordedAt time.Time) {
	starts := func(period JournalSummaryPeriod, children map[time.Time]bool) map[time.Time]bool {
		parents := map[time.Time]bool{}
		for utcDate := range children {
			// Civil time zone offsets have magnitude less than one day.
			// A child's local date can be the previous, same, or next date.
			for d := -1; d <= 1; d++ {
				nominal, _ := periodBounds(utcDate.AddDate(0, 0, d), time.UTC, string(period))
				// Local midnight can fall on the previous UTC date (east)
				// or the same UTC date (west). Include the following date
				// for calendar transitions at a skipped local midnight.
				for shift := -1; shift <= 1; shift++ {
					start := nominal.AddDate(0, 0, shift)
					parents[start] = true
					keys[journalAggregateObjectKey(period, start)] = true
				}
			}
		}
		return parents
	}
	recording := map[time.Time]bool{recordedAt.UTC().Truncate(24 * time.Hour): true}
	days := starts(JournalSummaryPeriodDay, recording)
	starts(JournalSummaryPeriodWeek, days)
	months := starts(JournalSummaryPeriodMonth, days)
	starts(JournalSummaryPeriodYear, months)
}

func (s *Server) repairLegacyJournalAggregates(ctx context.Context, id string, dates []JournalStoredEntry) error {
	revision, err := s.journalSourceRevision(ctx, journalOwnerSubject)
	if err != nil {
		return err
	}
	records, err := s.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		return err
	}
	keys := map[string]bool{}
	for _, date := range dates {
		addLegacyCalendarAliases(keys, date.RecordedAt)
	}
	if !s.journalCurationEnabled {
		// The hierarchy just recomputed the changed periods. Rows may still
		// legitimately cite a date-edited recording. On a shared date alias,
		// the earliest surviving row is authoritative even when an old object
		// under that key belonged to another time zone.
		canonical := map[string]JournalStoredRecord{}
		for _, row := range records {
			if row.Summary == nil {
				continue
			}
			key := journalAggregateObjectKey(row.Summary.Period, row.Summary.Start)
			first := canonical[key].Summary
			if keys[key] && (first == nil || row.Summary.Start.Before(first.Start)) {
				canonical[key] = row
			}
		}
		for _, key := range slices.Sorted(maps.Keys(keys)) {
			if row, ok := canonical[key]; ok {
				err = s.syncJournalAggregate(ctx, journalOwnerSubject, key, revision, row)
			} else {
				err = s.repairLegacyJournalMirror(ctx, key, id, revision)
			}
			if err != nil {
				return err
			}
		}
		return s.checkJournalAggregateRevision(ctx, journalOwnerSubject, revision)
	}
	addPeriod := func(period JournalSummaryPeriod, start time.Time) {
		keys[journalAggregateObjectKey(period, start.UTC())] = true
		if period != JournalSummaryPeriodJournal {
			keys[fmt.Sprintf("aggregates/%s/%s.json", period, start.UTC().Format(time.RFC3339))] = true
		}
	}
	// A mirror can outlive its canonical row after an interrupted old write.
	for _, date := range dates {
		zone, err := time.LoadLocation(date.TimeZone)
		if err != nil {
			return err
		}
		for _, period := range journalAggregatePeriods {
			if period == JournalSummaryPeriodJournal {
				addPeriod(period, time.Time{})
				continue
			}
			start, _ := periodBounds(date.RecordedAt, zone, string(period))
			addPeriod(period, start)
		}
	}
	var changed []JournalStoredRecord
	for _, row := range records {
		old := row.Summary
		if old == nil || row.Kind != JournalStoredRecordKindSummary {
			continue
		}
		updated := legacyJournalSummaryWithoutEntry(old, id)
		if updated != old || slices.ContainsFunc(dates, func(date JournalStoredEntry) bool {
			return !date.RecordedAt.Before(old.Start) && date.RecordedAt.Before(old.End)
		}) {
			addPeriod(old.Period, old.Start)
		}
		if updated != old {
			row.Summary = updated
			changed = append(changed, row)
		}
	}
	// Repair mirrors first. The original rows and the durable source job
	// still identify all affected periods if any object operation fails.
	for _, key := range slices.Sorted(maps.Keys(keys)) {
		if err := s.repairLegacyJournalMirror(ctx, key, id, revision); err != nil {
			return err
		}
	}
	for _, row := range changed {
		if row.Summary == nil {
			remove := types.TransactWriteItem{Delete: &types.Delete{TableName: &s.journalTableName, Key: map[string]types.AttributeValue{
				"id": &types.AttributeValueMemberS{Value: row.Id}, "when": &types.AttributeValueMemberS{Value: row.When},
			}}}
			err = s.writeJournalAggregateChange(ctx, row.Id, uuid.NewString(), &revision, remove)
		} else {
			err = s.commitJournalAggregate(ctx, &row, &revision)
		}
		if err != nil {
			return err
		}
	}
	return s.checkJournalAggregateRevision(ctx, journalOwnerSubject, revision)
}

func (s *Server) repairLegacyJournalMirror(ctx context.Context, key, id, revision string) error {
	if err := s.cancelStaleAggregateUploads(ctx, journalOwnerSubject, key, revision); err != nil {
		return err
	}
	out, err := s.journalObjects.GetObject(ctx, &s3.GetObjectInput{Bucket: &s.journalBucketName, Key: &key})
	var missing *s3types.NoSuchKey
	if errors.As(err, &missing) {
		return nil
	}
	if err != nil {
		return err
	}
	defer out.Body.Close()
	var old JournalSummary
	if err := json.NewDecoder(out.Body).Decode(&old); err != nil {
		return err
	}
	updated := legacyJournalSummaryWithoutEntry(&old, id)
	if updated == &old {
		return nil
	}
	if aws.ToString(out.ETag) == "" {
		return errors.New("missing legacy journal aggregate ETag")
	}
	if err := s.checkJournalAggregateRevision(ctx, journalOwnerSubject, revision); err != nil {
		return err
	}
	if updated == nil {
		_, err = s.journalObjects.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &s.journalBucketName, Key: &key, IfMatch: out.ETag})
		return err
	}
	return s.putJournalJSONIfMatch(ctx, key, journalSummaryMirror{updated, journalMirrorPublication{uuid.NewString()}}, out.ETag)
}
