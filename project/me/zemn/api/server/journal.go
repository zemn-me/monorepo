package apiserver

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/aws/signer/v4"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	s3types "github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/aws/smithy-go"
	"github.com/google/uuid"
	"github.com/russross/blackfriday/v2"
	"github.com/zemn-me/monorepo/project/me/zemn/api/server/auth"
)

const (
	journalOwnerSubject        = "thomas"
	journalLocalOwnerSubject   = "integration-test-local"
	maxJournalAudioBytes       = 256 * 1024 * 1024
	journalPlaybackURLLifetime = 24 * time.Hour
	journalUploadURLLifetime   = 5 * time.Minute
)

var journalCitationReferencePattern = regexp.MustCompile(`\[\^([0-9]+)\]`)

func journalCitationReferenceIndexes(markdown string) ([]int, error) {
	matches := journalCitationReferencePattern.FindAllStringSubmatch(markdown, -1)
	indexes := make([]int, 0, len(matches))
	for _, match := range matches {
		index, err := strconv.Atoi(match[1])
		if err != nil {
			return nil, fmt.Errorf("parse journal citation reference %q: %w", match[0], err)
		}
		indexes = append(indexes, index)
	}
	return indexes, nil
}

type JournalObjectStore interface {
	ListParts(context.Context, *s3.ListPartsInput, ...func(*s3.Options)) (*s3.ListPartsOutput, error)
	CreateMultipartUpload(context.Context, *s3.CreateMultipartUploadInput, ...func(*s3.Options)) (*s3.CreateMultipartUploadOutput, error)
	UploadPart(context.Context, *s3.UploadPartInput, ...func(*s3.Options)) (*s3.UploadPartOutput, error)
	CompleteMultipartUpload(context.Context, *s3.CompleteMultipartUploadInput, ...func(*s3.Options)) (*s3.CompleteMultipartUploadOutput, error)
	AbortMultipartUpload(context.Context, *s3.AbortMultipartUploadInput, ...func(*s3.Options)) (*s3.AbortMultipartUploadOutput, error)
	HeadObject(context.Context, *s3.HeadObjectInput, ...func(*s3.Options)) (*s3.HeadObjectOutput, error)
	DeleteObject(context.Context, *s3.DeleteObjectInput, ...func(*s3.Options)) (*s3.DeleteObjectOutput, error)
	GetObject(context.Context, *s3.GetObjectInput, ...func(*s3.Options)) (*s3.GetObjectOutput, error)
	PutObject(context.Context, *s3.PutObjectInput, ...func(*s3.Options)) (*s3.PutObjectOutput, error)
}

type JournalPresigner interface {
	PresignGetObject(context.Context, *s3.GetObjectInput, ...func(*s3.PresignOptions)) (*v4.PresignedHTTPRequest, error)
	PresignPutObject(context.Context, *s3.PutObjectInput, ...func(*s3.PresignOptions)) (*v4.PresignedHTTPRequest, error)
}

func journalSubject(ctx context.Context) (string, error) {
	info, ok := auth.UserInfoFromContext(ctx)
	if !ok || info == nil || info.Subject == "" {
		return "", errors.New("authenticated subject is unavailable")
	}
	if info.Subject == journalLocalOwnerSubject {
		return journalOwnerSubject, nil
	}
	if info.Subject != journalOwnerSubject {
		return "", errors.New("the journal is restricted to its owner")
	}
	return info.Subject, nil
}

func journalEntryKey(entryID string) string { return "entries/" + entryID + "/source" }

func journalEntryRecordKey(entryID string) string { return "ENTRY#" + entryID }

func journalContentHashRecordKey(contentSHA256 string) string {
	return "CONTENT_SHA256#" + contentSHA256
}

func journalEntryIDFromKey(key string) (string, bool) {
	parts := strings.Split(key, "/")
	if len(parts) != 3 || parts[0] != "entries" || parts[2] != "source" {
		return "", false
	}
	if _, err := uuid.Parse(parts[1]); err != nil {
		return "", false
	}
	return parts[1], true
}

func visibleJournalItems(items []map[string]types.AttributeValue) []map[string]types.AttributeValue {
	return slices.DeleteFunc(items, func(item map[string]types.AttributeValue) bool { return item["deleting"] != nil })
}

func (s *Server) listJournalRecords(ctx context.Context, subject string) ([]JournalStoredRecord, error) {
	input := &dynamodb.QueryInput{
		TableName:              aws.String(s.journalTableName),
		ConsistentRead:         aws.Bool(true),
		KeyConditionExpression: aws.String("id = :id"),
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":id": &types.AttributeValueMemberS{Value: subject},
		},
	}
	var records []JournalStoredRecord
	for {
		out, err := s.ddb.Query(ctx, input)
		if err != nil {
			return nil, err
		}
		var page []JournalStoredRecord
		if err := attributevalue.UnmarshalListOfMaps(visibleJournalItems(out.Items), &page); err != nil {
			return nil, err
		}
		records = append(records, page...)
		if len(out.LastEvaluatedKey) == 0 {
			break
		}
		input.ExclusiveStartKey = out.LastEvaluatedKey
	}
	return records, nil
}

func (s *Server) putJournalRecord(ctx context.Context, record JournalStoredRecord) error {
	item, err := attributevalue.MarshalMap(record)
	if err != nil {
		return err
	}
	if record.Entry != nil {
		return s.writeJournalSource(ctx, record.Id, types.TransactWriteItem{Put: &types.Put{TableName: &s.journalTableName, Item: item}})
	}
	_, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(s.journalTableName),
		Item:      item,
	})
	return err
}

func (s *Server) putJournalJSON(ctx context.Context, key string, value any) error {
	return s.putJournalJSONIfMatch(ctx, key, value, nil)
}

func encodeJournalJSON(value any) ([]byte, error) {
	body, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return nil, err
	}
	return append(body, '\n'), nil
}

func (s *Server) putJournalJSONIfMatch(ctx context.Context, key string, value any, etag *string) error {
	if s.journalObjects == nil || s.journalBucketName == "" {
		return errors.New("journal object storage is not configured")
	}
	body, err := encodeJournalJSON(value)
	if err != nil {
		return err
	}
	_, err = s.journalObjects.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(s.journalBucketName),
		Key:         aws.String(key),
		Body:        bytes.NewReader(body),
		IfMatch:     etag,
		ContentType: aws.String("application/json"),
	})
	return err
}

func journalEntryMetadata(entry JournalStoredEntry) JournalEntryMetadata {
	metadata := JournalEntryMetadata{
		SchemaVersion: 1,
		Id:            entry.Id,
		RecordedAt:    entry.RecordedAt,
		Location:      entry.Location,
		TimeZone:      entry.TimeZone,
		DurationMs:    entry.DurationMs,
		ContentType:   entry.ContentType,
		ByteLength:    entry.ByteLength,
		ContentSha256: entry.ContentSha256,
		AudioKey:      entry.AudioKey,
		Status:        entry.Status,
	}
	metadata.RecordingStartedAt = entry.RecordingStartedAt
	if entry.Error != "" {
		metadata.Error = &entry.Error
	}
	metadata.ProcessingProgress = entry.ProcessingProgress
	return metadata
}

func (s *Server) journalEntryTransition(subject string, previous, corrected JournalStoredEntry) (*types.Put, error) {
	next := JournalStoredRecord{Id: subject, When: journalEntryRecordKey(corrected.Id), Kind: JournalStoredRecordKindEntry, Entry: &corrected}
	item, err := attributevalue.MarshalMap(next)
	if err != nil {
		return nil, err
	}
	expected, err := attributevalue.Marshal(previous)
	if err != nil {
		return nil, err
	}
	return &types.Put{
		TableName: &s.journalTableName, Item: item, ConditionExpression: aws.String("#entry = :previousEntry AND attribute_not_exists(#deleting)"),
		ExpressionAttributeNames: map[string]string{"#entry": "entry", "#deleting": "deleting"}, ExpressionAttributeValues: map[string]types.AttributeValue{":previousEntry": expected},
	}, nil
}
func (s *Server) replaceJournalSource(ctx context.Context, subject string, previous, corrected JournalStoredEntry, related ...types.TransactWriteItem) error {
	put, err := s.journalEntryTransition(subject, previous, corrected)
	if err != nil {
		return err
	}
	return s.writeJournalSource(ctx, subject, types.TransactWriteItem{Put: put}, related...)
}

func (s *Server) correctJournalDate(ctx context.Context, subject string, previous, corrected JournalStoredEntry) error {
	// Schedule repair in the same transaction as the new date. A curator
	// publication can become stale before it gets a chance to resume.
	job := journalDateRefresh{Id: journalDateRefreshPartition, When: corrected.Id + "#" + uuid.NewString(),
		Previous: previous.RecordedAt, Current: corrected.RecordedAt, Zone: corrected.TimeZone}
	item, err := attributevalue.MarshalMap(job)
	if err != nil {
		return err
	}
	if err := s.replaceJournalSource(ctx, subject, previous, corrected, types.TransactWriteItem{Put: &types.Put{TableName: &s.journalTableName, Item: item}}); err != nil {
		return err
	}
	return s.completeJournalDateRefresh(ctx, corrected.Id)
}

// Capture all mirror versions before checking the source. The source check
// catches a newer edit already present when HEAD ran; If-Match catches
// replacements and deletions after HEAD.
func (s *Server) replaceJournalDateMirrors(ctx context.Context, subject string, entry JournalStoredEntry) error {
	return s.replaceJournalMirrors(ctx, subject, entry, false)
}
func (s *Server) replaceJournalMirrors(ctx context.Context, subject string, entry JournalStoredEntry, includeTranscript bool) error {
	type mirror struct {
		key   string
		value any
		etag  *string
	}
	prefix := "entries/" + entry.Id + "/"
	// If a date is changed and then restored, the new JSON must still get a
	// different ETag. Otherwise an older conditional writer can undo the undo.
	publication := journalMirrorPublication{uuid.NewString()}
	metadata := struct {
		JournalEntryMetadata
		journalMirrorPublication
	}{journalEntryMetadata(entry), publication}
	mirrors := []mirror{{key: prefix + "metadata.json", value: metadata}}
	if includeTranscript && len(entry.Transcript) > 0 {
		transcript := struct {
			JournalTranscriptFile
			journalMirrorPublication
		}{JournalTranscriptFile{SchemaVersion: 1, EntryId: entry.Id, Segments: entry.Transcript}, publication}
		mirrors = append(mirrors, mirror{key: prefix + "transcript.json", value: transcript})
	}
	if entry.Summary != nil {
		mirrors = append(mirrors, mirror{key: prefix + "summary.json", value: journalSummaryMirror{entry.Summary, publication}})
	}
	for i, m := range mirrors {
		head, err := s.journalObjects.HeadObject(ctx, &s3.HeadObjectInput{Bucket: &s.journalBucketName, Key: &m.key})
		if journalObjectHeadMissing(err) {
			continue
		}
		if err != nil {
			return err
		}
		if aws.ToString(head.ETag) == "" {
			return errors.New("missing journal object ETag")
		}
		mirrors[i].etag = head.ETag
	}
	if err := s.checkJournalMirrorSource(ctx, subject, entry); err != nil {
		return err
	}
	classifyWrite := func(err error) error {
		var serviceErr smithy.APIError
		if !errors.As(err, &serviceErr) {
			return err
		}
		switch serviceErr.ErrorCode() {
		case "PreconditionFailed", "ConditionalRequestConflict":
			return &types.ConditionalCheckFailedException{Message: aws.String("recording mirror changed during publication")}
		case "NoSuchUpload", "NoSuchKey", "NotFound":
			// DELETE can revoke registered uploads or remove an If-Match
			// target. A missing object alone does not establish a source race.
			if sourceErr := s.checkJournalMirrorSource(ctx, subject, entry); sourceErr != nil {
				return sourceErr
			}
		}
		return err
	}
	for _, m := range mirrors {
		var err error
		if m.etag == nil {
			err = s.createJournalMirror(ctx, subject, entry, m.key, m.value, classifyWrite)
		} else {
			err = s.putJournalJSONIfMatch(ctx, m.key, m.value, m.etag)
			if err != nil {
				err = classifyWrite(err)
			}
		}
		if err != nil {
			return err
		}
	}
	return nil
}

func (s *Server) checkJournalMirrorSource(ctx context.Context, subject string, entry JournalStoredEntry) error {
	source, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{TableName: &s.journalTableName, ConsistentRead: aws.Bool(true), Key: map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: subject}, "when": &types.AttributeValueMemberS{Value: journalEntryRecordKey(entry.Id)}}, ProjectionExpression: aws.String("#entry, #deleting"), ExpressionAttributeNames: map[string]string{"#entry": "entry", "#deleting": "deleting"}})
	if err != nil {
		return err
	}
	expected, err := attributevalue.Marshal(entry)
	if err != nil {
		return err
	}
	if source.Item["deleting"] != nil || !reflect.DeepEqual(source.Item["entry"], expected) {
		return &types.ConditionalCheckFailedException{Message: aws.String("recording changed during date edit")}
	}
	return nil
}

func (s *Server) journalAudioURL(ctx context.Context, entry JournalStoredEntry) *string {
	if s.journalPresigner == nil || entry.AudioKey == "" || entry.Status == JournalEntryStatusAwaitingUpload {
		return nil
	}
	request, err := s.journalPresigner.PresignGetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(s.journalBucketName),
		Key:    aws.String(entry.AudioKey),
	}, func(options *s3.PresignOptions) { options.Expires = journalPlaybackURLLifetime })
	if err != nil {
		return nil
	}
	return &request.URL
}

func (s *Server) apiJournalEntry(ctx context.Context, entry JournalStoredEntry) JournalEntry {
	result := journalEntryContent(entry)
	result.AudioUrl = s.journalAudioURL(ctx, entry)
	return result
}

func journalEntryContent(entry JournalStoredEntry) JournalEntry {
	result := JournalEntry{
		SchemaVersion: 1,
		Id:            openapiUUID(entry.Id),
		RecordedAt:    entry.RecordedAt,
		Title:         entry.Title,
		Location:      entry.Location,
		TimeZone:      entry.TimeZone,
		DurationMs:    entry.DurationMs,
		ContentType:   entry.ContentType,
		ByteLength:    entry.ByteLength,
		ContentSha256: entry.ContentSha256,
		Status:        JournalEntryStatus(entry.Status),
		Transcript:    entry.Transcript,
	}
	result.RecordingStartedAt = entry.RecordingStartedAt
	if entry.Error != "" {
		result.Error = &entry.Error
	}
	if entry.Summary != nil {
		result.Summary = entry.Summary
	}
	result.ProcessingProgress = entry.ProcessingProgress
	return result
}

func openapiUUID(value string) uuid.UUID {
	parsed, _ := uuid.Parse(value)
	return parsed
}

func (s *Server) publishedJournalRecords(ctx context.Context, includeInterviews bool) ([]JournalStoredRecord, journalGeneration, journalCurationState, error) {
	subject, err := journalSubject(ctx)
	if err != nil {
		return nil, journalGeneration{}, journalCurationState{}, err
	}
	var records []JournalStoredRecord
	if includeInterviews {
		records, _, err = s.journalDiaryRecords(ctx, subject)
	} else {
		records, err = s.listJournalRecords(ctx, subject)
	}
	if err != nil {
		return nil, journalGeneration{}, journalCurationState{}, err
	}
	generation, state, err := s.journalPublishedGeneration(ctx, records)
	if err != nil {
		return nil, generation, state, err
	}
	return applyJournalGeneration(records, generation), generation, state, nil
}

func (s *Server) continueJournalInventory(ctx context.Context, subject string, params GetJournalParams) (GetJournalResponseObject, error) {
	parts := strings.SplitN(*params.InventoryAfter, "~", 4)
	if len(parts) != 4 {
		return GetJournal409Response{}, nil
	}
	id, prefix, zone := parts[0], parts[1], parts[2]
	focus, err := time.Parse(time.RFC3339Nano, parts[3])
	var digest inventoryDigest
	if err != nil || len(zone) == 0 || len(zone) > 128 || uuid.Validate(id) != nil || len(prefix) != hex.EncodedLen(len(digest)) || params.InventoryRevision == nil || len(*params.InventoryRevision) != len(prefix) {
		return GetJournal409Response{}, nil
	}
	if _, err := hex.Decode(digest[:], []byte(prefix)); err != nil {
		return GetJournal409Response{}, nil
	}
	owner := &types.AttributeValueMemberS{Value: subject}
	page, err := s.ddb.Query(ctx, &dynamodb.QueryInput{
		TableName: aws.String(s.journalTableName), ConsistentRead: aws.Bool(true),
		KeyConditionExpression:    aws.String("id = :id AND begins_with(#when, :prefix)"),
		ExpressionAttributeNames:  map[string]string{"#when": "when"},
		ExpressionAttributeValues: map[string]types.AttributeValue{":id": owner, ":prefix": &types.AttributeValueMemberS{Value: journalEntryRecordKey("")}},
		ExclusiveStartKey:         map[string]types.AttributeValue{"id": owner, "when": &types.AttributeValueMemberS{Value: journalEntryRecordKey(id)}},
	})
	if err != nil {
		return nil, err
	}
	var records []JournalStoredRecord
	if err := attributevalue.UnmarshalListOfMaps(visibleJournalItems(page.Items), &records); err != nil {
		return nil, err
	}
	records, err = s.publishedPrintRecords(ctx, subject, records)
	if err != nil {
		return nil, err
	}
	nextID := ""
	if key, ok := page.LastEvaluatedKey["when"].(*types.AttributeValueMemberS); ok {
		nextID = strings.TrimPrefix(key.Value, journalEntryRecordKey(""))
	}
	now := time.Now().UTC()
	result := inventoryPage(volumeResponse(focus, zone), readyRecordings(records), nil, digest, nextID, *params.InventoryRevision)
	if completed, ok := result.(GetJournal200JSONResponse); ok && completed.Browse.NextInventory == nil {
		// The rolling digest validates the pages actually delivered. Before
		// publishing them, also check for edits behind a consumed storage key.
		current, _, _, err := s.publishedJournalRecords(ctx, false)
		if err != nil {
			return nil, err
		}
		_, zone := journalFocus(current, now)
		_, revision, _ := journalManifest(readyRecordings(current), zone.String())
		if revision != *params.InventoryRevision {
			return GetJournal409Response{}, nil
		}
	}
	return result, nil
}

// The aggregate repair pass uses this revision to fence its source snapshot.
// Advance it atomically with each source mutation.
func journalRevisionKey(subject string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: "JOURNAL_SOURCE_REVISION"}, "when": &types.AttributeValueMemberS{Value: subject}}
}

func (s *Server) writeJournalSource(ctx context.Context, subject string, change types.TransactWriteItem, related ...types.TransactWriteItem) error {
	revision := uuid.NewString()
	marker := journalRevisionKey(subject)
	marker["revision"] = &types.AttributeValueMemberS{Value: revision}
	tx := &dynamodb.TransactWriteItemsInput{
		ClientRequestToken: &revision,
		TransactItems:      append([]types.TransactWriteItem{change, {Put: &types.Put{TableName: &s.journalTableName, Item: marker}}}, related...),
	}
	for attempt := 0; ; attempt++ {
		_, err := s.ddb.TransactWriteItems(ctx, tx)
		var cancelled *types.TransactionCanceledException
		if !errors.As(err, &cancelled) {
			return err
		}
		if len(cancelled.CancellationReasons) > 0 && aws.ToString(cancelled.CancellationReasons[0].Code) == "ConditionalCheckFailed" {
			return &types.ConditionalCheckFailedException{Message: cancelled.CancellationReasons[0].Message}
		}
		// Concurrent writes to different recordings can contend for the shared marker.
		collision := false
		for _, reason := range cancelled.CancellationReasons {
			if aws.ToString(reason.Code) == "TransactionConflict" {
				collision = true
			}
		}
		if !collision || attempt >= 4 {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After((10 * time.Millisecond) << attempt):
		}
	}
}

func (s *Server) journalSourceRevision(ctx context.Context, subject string) (string, error) {
	out, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{TableName: &s.journalTableName, ConsistentRead: aws.Bool(true), Key: journalRevisionKey(subject)})
	// Older diaries acquire a marker on their first edit.
	if err != nil || len(out.Item) == 0 {
		return "", err
	}
	revision, ok := out.Item["revision"].(*types.AttributeValueMemberS)
	if !ok {
		return "", errors.New("invalid journal source revision")
	}
	return revision.Value, nil
}

func (s *Server) GetJournal(ctx context.Context, request GetJournalRequestObject) (GetJournalResponseObject, error) {
	params := request.Params
	var localDate *time.Time
	if params.LocalDate != nil {
		date, err := time.Parse(time.DateOnly, *params.LocalDate)
		if err != nil || params.View == nil || *params.View != "day" || params.At != nil {
			return GetJournal400Response{}, nil
		}
		localDate = &date
	}
	volumes := params.View != nil && *params.View == "volumes"
	pickup := params.RecordingIds != nil || params.FirstCharacter != nil || params.EndCharacter != nil
	if !volumes && (params.InventoryAfter != nil || params.InventoryRevision != nil || pickup) {
		return GetJournal400Response{}, nil
	}
	if pickup && (params.RecordingIds == nil || len(*params.RecordingIds) == 0 || len(*params.RecordingIds) > 100 || params.FirstCharacter == nil || params.EndCharacter == nil ||
		*params.FirstCharacter < 0 || *params.EndCharacter < 0 || params.InventoryAfter != nil || params.InventoryRevision != nil) {
		return GetJournal400Response{}, nil
	}
	if volumes && params.Print != nil && *params.Print {
		return GetJournal400Response{}, nil
	}
	if pickup {
		subject, err := journalSubject(ctx)
		if err != nil {
			return nil, err
		}
		ids := make(map[string]bool, len(*params.RecordingIds))
		for _, recording := range *params.RecordingIds {
			id := recording.String()
			if ids[id] {
				return GetJournal400Response{}, nil
			}
			ids[id] = true
		}
		// Validate the whole selection but read only this response's window.
		ordered := *params.RecordingIds
		for _, id := range ordered[min(len(ordered), pickupReadLimit):] {
			delete(ids, id.String())
		}
		records, err := s.journalSourceRecords(ctx, subject, ids, false)
		if err != nil {
			return nil, err
		}
		records, err = s.publishedPrintRecords(ctx, subject, records)
		if err != nil {
			return nil, err
		}
		return selectedJournalVolume(records, params), nil
	}
	if volumes && params.InventoryAfter != nil {
		subject, err := journalSubject(ctx)
		if err != nil {
			return nil, err
		}
		return s.continueJournalInventory(ctx, subject, params)
	}
	records, generation, curationState, err := s.publishedJournalRecords(ctx, !volumes && (params.Print == nil || !*params.Print))
	if err != nil {
		return nil, err
	}
	if volumes {
		return printedJournal(records, params, time.Now().UTC()), nil
	}
	now := time.Now().UTC()
	var calendar *time.Location
	if params.View != nil {
		_, calendar = journalFocus(records, now)
	}
	records = journalCalendarRecords(records, generation, calendar)
	var browse *JournalBrowse
	var start, end time.Time
	view := ""
	if request.Params.View != nil {
		view = string(*request.Params.View)
		sortJournalRecords(records)

		selection, from, to := journalBrowse(records, view, params.At, localDate, now)
		browse, start, end = &selection, from, to
		if params.Print != nil && *params.Print && (view == "overview" || view == "day") {
			return legacyPrintedJournal(records, selection, view, from, to), nil
		}
		if view == "overview" {
			page := timelinePage(records, calendar, "")
			browse.Timeline = &page
		}
	}
	entries := make([]JournalEntry, 0)
	summaries := make([]JournalSummary, 0)
	for _, record := range records {
		if record.Entry != nil && journalEntryIsVisible(*record.Entry, now) {
			if browse == nil || (view == "day" && journalDay(record.Entry.RecordedAt, record.Entry.TimeZone) == journalDay(browse.Focus, browse.TimeZone)) || (view == "overview" && len(entries) < 5) || record.Entry.Status != JournalEntryStatusReady {
				if browse != nil && view == "overview" && record.Entry.Status == JournalEntryStatusReady {
					entry := journalEntryContent(*record.Entry)
					entry.Transcript = []JournalTranscriptSegment{}
					entries = append(entries, entry)
				} else {
					entries = append(entries, s.apiJournalEntry(ctx, *record.Entry))
				}
			}
		}
		if summary := record.Summary; summary != nil {
			midpoint := summary.Start.Add(summary.End.Sub(summary.Start) / 2)
			selected := string(summary.Period) == view && !midpoint.Before(start) && midpoint.Before(end)
			if browse == nil || (view == "overview" && summary.Period == JournalSummaryPeriodJournal) || selected {
				summaries = append(summaries, *summary)
			}
		}
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].RecordedAt.After(entries[j].RecordedAt) })
	sort.Slice(summaries, func(i, j int) bool {
		if summaries[i].Start.Equal(summaries[j].Start) {
			return summaries[i].Period < summaries[j].Period
		}
		return summaries[i].Start.After(summaries[j].Start)
	})
	result := GetJournal200JSONResponse{Entries: entries, Summaries: summaries, Browse: browse}
	// Keep the full export compatible. Browsing loads the index only at /journal/wiki.
	if browse == nil {
		wiki := make([]JournalWikiIndexEntry, 0, len(generation.Result.Pages))
		for _, page := range generation.Result.Pages {
			wiki = append(wiki, JournalWikiIndexEntry{Id: page.Id, Title: page.Title, Kind: string(page.Kind), Aliases: page.Aliases})
		}
		sort.Slice(wiki, func(i, j int) bool { return wiki[i].Title < wiki[j].Title })
		result.Wiki = &wiki
	}
	if s.journalCurationEnabled || curationState.Version != "" {
		status := JournalCurationStatus{Status: JournalCurationStatusStatusPending}
		_, fingerprint := journalCorpusHashes(journalCorpusFromRecords(records))
		if curationState.PublishedFingerprint == fingerprint && len(generation.Sources) > 0 {
			status.Status = JournalCurationStatusStatusReady
		}
		if curationState.RunID != "" && !curationState.Cleaning {
			status.Status = JournalCurationStatusStatusRunning
		}
		if curationState.Failed {
			status.Status = JournalCurationStatusStatusFailed
		}
		if !curationState.PublishedAt.IsZero() {
			status.UpdatedAt = &curationState.PublishedAt
			status.Generation = &curationState.PublishedKey
		}
		result.Curation = &status
	}
	if browse != nil {
		browse.Sources = journalBrowseSources(records, entries, summaries)
	}
	return result, nil
}

func journalEntryIsVisible(entry JournalStoredEntry, now time.Time) bool {
	switch entry.Status {
	case JournalEntryStatusReady, JournalEntryStatusProcessing, JournalEntryStatusFailed:
		return true
	case JournalEntryStatusAwaitingUpload:
		return entry.UploadExpiresAt != nil && now.Before(*entry.UploadExpiresAt)
	default:
		return false
	}
}

func transcriptSources(entryID string, segments []JournalTranscriptSegment) []JournalSummarySource {
	sources := make([]JournalSummarySource, 0, len(segments))
	for _, segment := range segments {
		if strings.HasPrefix(segment.Id, "turn-interviewer-") {
			continue
		}
		citation := JournalCitation{EntryId: entryID, SegmentId: segment.Id, Quote: segment.Text}
		sources = append(sources, JournalSummarySource{
			Label: fmt.Sprintf("%s#%s", entryID, segment.Id), Text: segment.Text, Citations: []JournalCitation{citation},
		})
	}
	return sources
}

func summarySourceFingerprint(sources []JournalSummarySource) (string, error) {
	encoded, err := json.Marshal(sources)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%x", sha256.Sum256(encoded)), nil
}

func summaryRecord(id string, period JournalSummaryPeriod, start, end time.Time, result JournalSummaryResult, sourceFingerprint string) JournalSummary {
	return JournalSummary{
		SchemaVersion: 1, Id: id, Period: period, Start: start, End: end,
		Title: result.Title, Blocks: result.Blocks, SourceFingerprint: sourceFingerprint,
	}
}

func periodBounds(at time.Time, location *time.Location, period string) (time.Time, time.Time) {
	local := at.In(location)
	var start time.Time
	switch period {
	case "day":
		start = time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, location)
	case "week":
		day := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, location)
		daysSinceMonday := (int(day.Weekday()) + 6) % 7
		start = day.AddDate(0, 0, -daysSinceMonday)
	case "month":
		start = time.Date(local.Year(), local.Month(), 1, 0, 0, 0, 0, location)
	case "year":
		start = time.Date(local.Year(), time.January, 1, 0, 0, 0, 0, location)
	}
	var end time.Time
	switch period {
	case "day":
		end = start.AddDate(0, 0, 1)
	case "week":
		end = start.AddDate(0, 0, 7)
	case "month":
		end = start.AddDate(0, 1, 0)
	case "year":
		end = start.AddDate(1, 0, 0)
	}
	return start.UTC(), end.UTC()
}

func journalBounds(records []JournalStoredRecord) (time.Time, time.Time) {
	var start, end time.Time
	for _, record := range records {
		if record.Entry == nil || record.Entry.Status != JournalEntryStatusReady || record.Entry.Summary == nil {
			continue
		}
		recordedAt := record.Entry.RecordedAt
		if start.IsZero() || recordedAt.Before(start) {
			start = recordedAt
		}
		if end.IsZero() || recordedAt.After(end) {
			end = recordedAt
		}
	}
	if !end.IsZero() {
		end = end.Add(time.Nanosecond)
	}
	return start, end
}

func summaryText(summary JournalSummary) string {
	parts := make([]string, 0, len(summary.Blocks))
	for _, block := range summary.Blocks {
		parts = append(parts, strings.TrimSpace(journalCitationReferencePattern.ReplaceAllString(block.Markdown, "")))
	}
	return strings.Join(parts, "\n\n")
}

// plainSummaryText keeps the words readers see, without link targets or citation marks.
func plainSummaryText(summary *JournalSummary) string {
	if summary == nil {
		return ""
	}
	var text strings.Builder
	doc := blackfriday.New(blackfriday.WithExtensions(blackfriday.CommonExtensions)).Parse([]byte(summaryText(*summary)))
	doc.Walk(func(node *blackfriday.Node, entering bool) blackfriday.WalkStatus {
		if !entering {
			return blackfriday.GoToNext
		}
		switch node.Type {
		case blackfriday.Text:
			text.WriteString(html.UnescapeString(string(node.Literal)))
		case blackfriday.Code:
			text.Write(node.Literal)
		case blackfriday.CodeBlock:
			text.WriteByte(' ')
			text.Write(node.Literal)
		case blackfriday.Paragraph, blackfriday.Heading, blackfriday.Item, blackfriday.TableCell, blackfriday.Softbreak, blackfriday.Hardbreak:
			text.WriteByte(' ')
		}
		return blackfriday.GoToNext
	})
	return strings.Join(strings.Fields(text.String()), " ")
}

func summaryCitations(summary JournalSummary) []JournalCitation {
	var citations []JournalCitation
	for _, block := range summary.Blocks {
		citations = append(citations, block.Citations...)
	}
	return citations
}

func journalSummarySource(summary JournalSummary) JournalSummarySource {
	return JournalSummarySource{
		Label: summary.Id, Text: summaryText(summary), Citations: summaryCitations(summary),
	}
}

func readyEntrySummarySources(records []JournalStoredRecord, start, end time.Time) []JournalSummarySource {
	var sources []JournalSummarySource
	for _, record := range records {
		if record.Entry == nil {
			continue
		}
		entry := record.Entry
		if entry.Status != JournalEntryStatusReady || entry.Summary == nil || entry.RecordedAt.Before(start) || !entry.RecordedAt.Before(end) {
			continue
		}
		sources = append(sources, journalSummarySource(*entry.Summary))
	}
	return sources
}

func childJournalSummaries(records []JournalStoredRecord, period JournalSummaryPeriod, start, end time.Time) []JournalSummary {
	var summaries []JournalSummary
	for _, record := range records {
		if record.Summary != nil && record.Summary.Period == period && !record.Summary.Start.Before(start) && record.Summary.Start.Before(end) {
			summaries = append(summaries, *record.Summary)
		}
	}
	return summaries
}

func journalSummaryCovers(summary JournalSummary, timestamp time.Time) bool {
	return !timestamp.Before(summary.Start) && timestamp.Before(summary.End)
}

func dayJournalSummarySources(records []JournalStoredRecord, start, end time.Time) []JournalSummarySource {
	daySummaries := childJournalSummaries(records, JournalSummaryPeriodDay, start, end)
	sources := make([]JournalSummarySource, 0, len(daySummaries))
	for _, summary := range daySummaries {
		sources = append(sources, journalSummarySource(summary))
	}
	for _, record := range records {
		if record.Entry == nil {
			continue
		}
		entry := record.Entry
		if entry.Status != JournalEntryStatusReady || entry.Summary == nil || entry.RecordedAt.Before(start) || !entry.RecordedAt.Before(end) {
			continue
		}
		covered := false
		for _, summary := range daySummaries {
			if journalSummaryCovers(summary, entry.RecordedAt) {
				covered = true
				break
			}
		}
		if !covered {
			sources = append(sources, journalSummarySource(*entry.Summary))
		}
	}
	return sources
}

func monthJournalSummarySources(records []JournalStoredRecord, start, end time.Time) ([]JournalSummarySource, error) {
	monthSummaries := childJournalSummaries(records, JournalSummaryPeriodMonth, start, end)
	sources := make([]JournalSummarySource, 0, len(monthSummaries))
	for _, summary := range monthSummaries {
		sources = append(sources, journalSummarySource(summary))
	}
	type monthBounds struct{ start, end time.Time }
	missingMonths := map[string]monthBounds{}
	for _, record := range records {
		if record.Entry == nil {
			continue
		}
		entry := record.Entry
		if entry.Status != JournalEntryStatusReady || entry.Summary == nil || entry.RecordedAt.Before(start) || !entry.RecordedAt.Before(end) {
			continue
		}
		covered := false
		for _, summary := range monthSummaries {
			if journalSummaryCovers(summary, entry.RecordedAt) {
				covered = true
				break
			}
		}
		if covered {
			continue
		}
		location, err := time.LoadLocation(entry.TimeZone)
		if err != nil {
			return nil, err
		}
		monthStart, monthEnd := periodBounds(entry.RecordedAt, location, string(JournalSummaryPeriodMonth))
		// At a mixed-zone new year this recording's month can start before
		// the enclosing year's boundary. Its monthly row is not a child of
		// that year; use the in-period recording directly.
		if monthStart.Before(start) {
			sources = append(sources, journalSummarySource(*entry.Summary))
			continue
		}
		missingMonths[monthStart.Format(time.RFC3339)] = monthBounds{start: monthStart, end: monthEnd}
	}
	keys := make([]string, 0, len(missingMonths))
	for key := range missingMonths {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		bounds := missingMonths[key]
		monthSources := dayJournalSummarySources(records, bounds.start, bounds.end)
		switch len(monthSources) {
		case 1:
			sources = append(sources, monthSources[0])
		case 0:
			continue
		default:
			return nil, fmt.Errorf("month %s has %d sources but no month summary", key, len(monthSources))
		}
	}
	return sources, nil
}

func journalSummarySources(records []JournalStoredRecord, start, end time.Time) ([]JournalSummarySource, error) {
	var yearSummaries []JournalSummary
	for _, record := range records {
		if record.Summary != nil && record.Summary.Period == JournalSummaryPeriodYear && record.Summary.Start.Before(end) && record.Summary.End.After(start) {
			yearSummaries = append(yearSummaries, *record.Summary)
		}
	}
	sources := make([]JournalSummarySource, 0, len(yearSummaries))
	for _, summary := range yearSummaries {
		sources = append(sources, journalSummarySource(summary))
	}
	type yearBounds struct{ start, end time.Time }
	missingYears := map[string]yearBounds{}
	for _, record := range records {
		if record.Entry == nil {
			continue
		}
		entry := record.Entry
		if entry.Status != JournalEntryStatusReady || entry.Summary == nil || entry.RecordedAt.Before(start) || !entry.RecordedAt.Before(end) {
			continue
		}
		covered := false
		for _, summary := range yearSummaries {
			if journalSummaryCovers(summary, entry.RecordedAt) {
				covered = true
				break
			}
		}
		if covered {
			continue
		}
		location, err := time.LoadLocation(entry.TimeZone)
		if err != nil {
			return nil, err
		}
		yearStart, yearEnd := periodBounds(entry.RecordedAt, location, string(JournalSummaryPeriodYear))
		missingYears[yearStart.Format(time.RFC3339)] = yearBounds{start: yearStart, end: yearEnd}
	}
	keys := make([]string, 0, len(missingYears))
	for key := range missingYears {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		bounds := missingYears[key]
		yearSources, err := monthJournalSummarySources(records, bounds.start, bounds.end)
		if err != nil {
			return nil, err
		}
		switch len(yearSources) {
		case 1:
			sources = append(sources, yearSources[0])
		case 0:
			continue
		default:
			return nil, fmt.Errorf("year %s has %d sources but no year summary", key, len(yearSources))
		}
	}
	return sources, nil
}

func summarySources(records []JournalStoredRecord, period JournalSummaryPeriod, start, end time.Time) ([]JournalSummarySource, error) {
	var sources []JournalSummarySource
	switch period {
	case JournalSummaryPeriodDay:
		sources = readyEntrySummarySources(records, start, end)
	case JournalSummaryPeriodWeek, JournalSummaryPeriodMonth:
		sources = dayJournalSummarySources(records, start, end)
	case JournalSummaryPeriodYear:
		var err error
		sources, err = monthJournalSummarySources(records, start, end)
		if err != nil {
			return nil, err
		}
	case JournalSummaryPeriodJournal:
		var err error
		sources, err = journalSummarySources(records, start, end)
		if err != nil {
			return nil, err
		}
	}
	sort.Slice(sources, func(i, j int) bool { return sources[i].Label < sources[j].Label })
	return sources, nil
}

func journalSummaryRecordKey(period JournalSummaryPeriod, start time.Time) string {
	if period == JournalSummaryPeriodJournal {
		return "SUMMARY#journal"
	}
	return "SUMMARY#" + string(period) + "#" + start.Format(time.RFC3339)
}

func removeJournalSummary(records []JournalStoredRecord, key string) []JournalStoredRecord {
	result := records[:0]
	for _, record := range records {
		if record.When != key {
			result = append(result, record)
		}
	}
	return result
}

func journalAggregateObjectKey(period JournalSummaryPeriod, start time.Time) string {
	if period == JournalSummaryPeriodJournal {
		return "aggregates/journal.json"
	}
	return fmt.Sprintf("aggregates/%s/%s.json", period, start.Format("2006-01-02"))
}

func (s *Server) refreshJournalSummary(ctx context.Context, subject string, period JournalSummaryPeriod, start, end time.Time, records []JournalStoredRecord, revision *string) ([]JournalStoredRecord, error) {
	sources, err := summarySources(records, period, start, end)
	if err != nil {
		return records, err
	}
	key := journalSummaryRecordKey(period, start)
	minimumSources := 2
	if period == JournalSummaryPeriodJournal {
		readyEntries := 0
		for _, record := range records {
			if record.Entry != nil && record.Entry.Status == JournalEntryStatusReady && record.Entry.Summary != nil {
				readyEntries++
			}
		}
		if readyEntries >= 2 {
			minimumSources = 1
		}
	}
	row := JournalStoredRecord{Id: subject, When: key, Kind: JournalStoredRecordKindSummary}
	index := -1
	for i, record := range records {
		if record.When == key {
			row, index = record, i
			break
		}
	}
	previous := row.Summary
	var desired *JournalSummary
	if len(sources) >= minimumSources {
		fingerprint, err := summarySourceFingerprint(sources)
		if err != nil {
			return records, err
		}
		desired = previous
		if previous == nil || previous.SourceFingerprint != fingerprint {
			result, err := s.journalAI.Summarize(ctx, string(period), sources)
			if err != nil {
				return records, err
			}
			id := string(period) + ":" + start.Format(time.RFC3339)
			if period == JournalSummaryPeriodJournal {
				id = "journal"
			}
			desired = ptr(summaryRecord(id, period, start, end, result, fingerprint))
		} else if !previous.Start.Equal(start) || !previous.End.Equal(end) {
			updated := *previous
			updated.Start, updated.End = start, end
			desired = &updated
		}
	}
	if previous != desired {
		row.Summary = desired
		if err := s.commitJournalAggregate(ctx, &row, revision); err != nil {
			return records, err
		}
	}
	if desired == nil {
		records = removeJournalSummary(records, key)
	} else if index >= 0 {
		records[index] = row
	} else {
		records = append(records, row)
	}
	if err := s.syncJournalPeriodMirrors(ctx, subject, period, start, *revision, row, records); err != nil {
		return records, err
	}
	if desired == nil && index >= 0 {
		return records, s.finishJournalAggregateRemoval(ctx, subject, key, *revision)
	}
	return records, nil
}

func requestHeaders(headers http.Header) map[string]string {
	result := make(map[string]string, len(headers))
	for name, values := range headers {
		if strings.EqualFold(name, "host") {
			continue
		}
		if len(values) > 0 {
			result[name] = values[0]
		}
	}
	return result
}

func (s *Server) PostJournalEntries(ctx context.Context, request PostJournalEntriesRequestObject) (PostJournalEntriesResponseObject, error) {
	subject, err := journalSubject(ctx)
	if err != nil {
		return nil, err
	}
	if request.Body == nil {
		return PostJournalEntries400JSONResponse{Cause: "request body is required"}, nil
	}
	if _, err := time.LoadLocation(request.Body.TimeZone); err != nil {
		return PostJournalEntries400JSONResponse{Cause: "timeZone must be a valid IANA time zone"}, nil
	}
	if s.journalPresigner == nil || s.journalObjects == nil || s.journalBucketName == "" {
		return nil, errors.New("journal object storage is not configured")
	}
	entryID := uuid.NewString()
	contentType := string(request.Body.ContentType)
	expiresAt := time.Now().UTC().Add(journalUploadURLLifetime)
	entry := JournalStoredEntry{
		SchemaVersion:   1,
		Id:              entryID,
		RecordedAt:      request.Body.RecordedAt,
		Location:        request.Body.Location,
		TimeZone:        request.Body.TimeZone,
		ContentType:     contentType,
		AudioKey:        journalEntryKey(entryID),
		UploadExpiresAt: &expiresAt,
		Status:          JournalEntryStatusAwaitingUpload,
		Transcript:      []JournalTranscriptSegment{},
	}
	entry.RecordingStartedAt = request.Body.RecordingStartedAt
	if entry.RecordingStartedAt != nil {
		entry.RecordedAt = *entry.RecordingStartedAt
	}
	if err := s.putJournalRecord(ctx, JournalStoredRecord{
		Id: subject, When: journalEntryRecordKey(entryID), Kind: JournalStoredRecordKindEntry, Entry: &entry,
	}); err != nil {
		return nil, err
	}
	if err := s.replaceJournalDateMirrors(ctx, subject, entry); err != nil {
		return nil, err
	}
	upload, err := s.journalPresigner.PresignPutObject(ctx, &s3.PutObjectInput{
		Bucket: aws.String(s.journalBucketName), Key: aws.String(entry.AudioKey), ContentType: aws.String(contentType),
		IfNoneMatch: aws.String("*"),
	}, func(options *s3.PresignOptions) { options.Expires = journalUploadURLLifetime })
	if err != nil {
		return nil, err
	}
	return PostJournalEntries201JSONResponse{
		Entry: s.apiJournalEntry(ctx, entry),
		Upload: JournalUpload{
			Url: upload.URL, Method: JournalUploadMethod("PUT"), Headers: requestHeaders(upload.SignedHeader), ExpiresAt: expiresAt,
		},
	}, nil
}

func (s *Server) PatchJournalEntriesEntryId(ctx context.Context, request PatchJournalEntriesEntryIdRequestObject) (PatchJournalEntriesEntryIdResponseObject, error) {
	subject, err := journalSubject(ctx)
	if err != nil {
		return nil, err
	}
	if request.Body == nil {
		return PatchJournalEntriesEntryId400JSONResponse{Cause: "request body is required"}, nil
	}
	records, err := s.listJournalRecords(ctx, subject)
	if err != nil {
		return nil, err
	}
	entry, err := s.findJournalEntry(records, request.EntryId.String())
	if err != nil {
		return PatchJournalEntriesEntryId404JSONResponse{Cause: "journal entry not found"}, nil
	}
	if entry.Status != JournalEntryStatusReady {
		return PatchJournalEntriesEntryId409JSONResponse{
			Cause: "only completed entries can have their date changed",
		}, nil
	}
	previous := *entry
	entry.RecordedAt, err = journalTimestampOnLocalDate(entry.RecordedAt, entry.TimeZone, request.Body.RecordedDate)
	if err != nil {
		return PatchJournalEntriesEntryId400JSONResponse{Cause: "recordedDate must be a valid calendar date"}, nil
	}
	generation, state, err := s.journalPublishedGeneration(ctx, records)
	if err != nil {
		return nil, err
	}
	// A recording can be read by clients outside the curator's audience.
	// Never promote an interview-informed title to raw recording metadata.
	title, titled := generation.Titles[entry.Id]
	if titled && len(state.InterviewClients) == 0 {
		entry.Title = &title
	}
	if entry.RecordedAt.Equal(previous.RecordedAt) {
		// The title shown to the caller may be curated. Repair only the actual
		// stored snapshot; a prior PATCH may have committed before S3 was updated.
		err = s.replaceJournalDateMirrors(ctx, subject, previous)
		if err == nil {
			err = s.completeJournalDateRefresh(ctx, entry.Id)
		}
	} else {
		entry.OwnerDateRevision++
		if entry.Summary != nil {
			summary := *entry.Summary
			summary.Start = entry.RecordedAt
			summary.End = entry.RecordedAt.Add(time.Duration(entry.DurationMs) * time.Millisecond)
			entry.Summary = &summary
		}
		err = s.correctJournalDate(ctx, subject, previous, *entry)
	}
	if err != nil {
		var stale *types.ConditionalCheckFailedException
		if errors.As(err, &stale) {
			return PatchJournalEntriesEntryId409JSONResponse{Cause: "recording changed during date edit"}, nil
		}
		return nil, err
	}
	if titled {
		entry.Title = &title
	}
	return PatchJournalEntriesEntryId200JSONResponse(s.apiJournalEntry(ctx, *entry)), nil
}

type journalDateRefresh struct {
	Id       string    `dynamodbav:"id"`
	When     string    `dynamodbav:"when"`
	Previous time.Time `dynamodbav:"previous"`
	Current  time.Time `dynamodbav:"current"`
	Zone     string    `dynamodbav:"zone"`
}

// All outstanding corrections share a partition so a fresh worker can find
// them. An entry-specific prefix lets PATCH and DELETE finish their own work.
const journalDateRefreshPartition = "PENDING_DATE_REFRESH#" + journalOwnerSubject

func (s *Server) completeJournalDateRefresh(ctx context.Context, id string) error {
	query := &dynamodb.QueryInput{
		TableName: &s.journalTableName, ConsistentRead: aws.Bool(true),
		KeyConditionExpression:    aws.String("id = :id"),
		ExpressionAttributeValues: map[string]types.AttributeValue{":id": &types.AttributeValueMemberS{Value: journalDateRefreshPartition}},
	}
	if id != "" {
		query.KeyConditionExpression = aws.String("id = :id AND begins_with(#when, :prefix)")
		query.ExpressionAttributeNames = map[string]string{"#when": "when"}
		query.ExpressionAttributeValues[":prefix"] = &types.AttributeValueMemberS{Value: id + "#"}
	}
	pages := dynamodb.NewQueryPaginator(s.ddb, query)
	var failures error
	for pages.HasMorePages() {
		page, err := pages.NextPage(ctx)
		if err != nil {
			return errors.Join(failures, err)
		}
		for _, item := range page.Items {
			var job journalDateRefresh
			if err := attributevalue.UnmarshalMap(item, &job); err != nil {
				failures = errors.Join(failures, err)
				continue
			}
			failures = errors.Join(failures, s.reconcileJournalDateRefresh(ctx, job))
		}
	}
	return failures
}

func (s *Server) reconcileJournalDateRefresh(ctx context.Context, job journalDateRefresh) error {
	id, _, ok := strings.Cut(job.When, "#")
	if !ok || uuid.Validate(id) != nil {
		return errors.New("invalid pending journal date correction")
	}
	entry, deleting, err := s.journalEntryForWrite(ctx, journalOwnerSubject, id)
	if err != nil {
		return err
	}
	// Another edit may have superseded this job. Publish only the current
	// source. A tombstone still needs its former periods reconciled.
	if entry != nil && !deleting {
		if err := s.replaceJournalDateMirrors(ctx, journalOwnerSubject, *entry); err != nil {
			return err
		}
	}
	if err := s.repairJournalChangedPeriods(ctx, id, JournalStoredEntry{RecordedAt: job.Previous, TimeZone: job.Zone}, JournalStoredEntry{RecordedAt: job.Current, TimeZone: job.Zone}); err != nil {
		return err
	}
	_, err = s.ddb.DeleteItem(ctx, &dynamodb.DeleteItemInput{TableName: &s.journalTableName, Key: map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: job.Id}, "when": &types.AttributeValueMemberS{Value: job.When}}})
	return err
}

// A deletion claim remains on the source until every registered S3 upload
// and object is gone. A repeated DELETE can therefore finish partial cleanup.
func (s *Server) journalEntryForWrite(ctx context.Context, subject, id string) (*JournalStoredEntry, bool, error) {
	out, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{TableName: &s.journalTableName, ConsistentRead: aws.Bool(true), Key: map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: subject}, "when": &types.AttributeValueMemberS{Value: journalEntryRecordKey(id)}}})
	if err != nil {
		return nil, false, err
	}
	var record JournalStoredRecord
	if err := attributevalue.UnmarshalMap(out.Item, &record); err != nil {
		return nil, false, err
	}
	return record.Entry, out.Item["deleting"] != nil, nil
}

func (s *Server) DeleteJournalEntriesEntryId(ctx context.Context, request DeleteJournalEntriesEntryIdRequestObject) (DeleteJournalEntriesEntryIdResponseObject, error) {
	subject, err := journalSubject(ctx)
	if err != nil {
		return nil, err
	}
	entry, deleting, err := s.journalEntryForWrite(ctx, subject, request.EntryId.String())
	if err != nil {
		return nil, err
	}
	if entry == nil {
		return DeleteJournalEntriesEntryId204Response{}, nil
	}
	if entry.Status == JournalEntryStatusProcessing && !deleting {
		return DeleteJournalEntriesEntryId409JSONResponse{
			Cause: "an entry cannot be deleted while it is being processed",
		}, nil
	}
	if err := s.deleteJournalEntry(ctx, subject, *entry); err != nil {
		var stale *types.ConditionalCheckFailedException
		if errors.As(err, &stale) {
			return DeleteJournalEntriesEntryId409JSONResponse{Cause: "recording changed during deletion"}, nil
		}
		return nil, err
	}
	return DeleteJournalEntriesEntryId204Response{}, nil
}

func (s *Server) findJournalEntry(records []JournalStoredRecord, entryID string) (*JournalStoredEntry, error) {
	for _, record := range records {
		if record.When == journalEntryRecordKey(entryID) && record.Entry != nil {
			entry := *record.Entry
			return &entry, nil
		}
	}
	return nil, fmt.Errorf("journal entry %s was not initialized", entryID)
}

// A progress callback changes only the processing counters. Fence the
// existing entry so a stale worker cannot restore a deleted or edited source.
func (s *Server) updateJournalProgress(ctx context.Context, entry *JournalStoredEntry, completed, total int) error {
	next := *entry
	next.ProcessingProgress = &JournalProcessingProgress{Stage: JournalProcessingProgressStageTranscribing, CompletedChunks: completed, TotalChunks: total}
	put, err := s.journalEntryTransition(journalOwnerSubject, *entry, next)
	if err != nil {
		return err
	}
	_, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{TableName: put.TableName, Item: put.Item, ConditionExpression: put.ConditionExpression, ExpressionAttributeNames: put.ExpressionAttributeNames, ExpressionAttributeValues: put.ExpressionAttributeValues})
	if err != nil {
		return err
	}
	*entry = next
	return s.replaceJournalDateMirrors(ctx, journalOwnerSubject, next)
}

// attributevalue encodes the OpenAPI UUID ([16]byte) in content_hash.entry_id as binary.
func journalHashOwner(entryID string) types.AttributeValue {
	id := openapiUUID(entryID)
	return &types.AttributeValueMemberB{Value: id[:]}
}

// Claim the bytes in the same transaction that records their hash on the
// source. A stopped worker therefore always leaves enough state for DELETE.
func (s *Server) startJournalProcessing(ctx context.Context, subject string, previous, entry JournalStoredEntry) (bool, error) {
	record := JournalStoredRecord{
		Id: journalContentHashRecordKey(entry.ContentSha256), When: subject, Kind: JournalStoredRecordKindContentHash,
		ContentHash: &JournalContentHashReservation{Sha256: entry.ContentSha256, EntryId: openapiUUID(entry.Id)},
	}
	item, err := attributevalue.MarshalMap(record)
	if err != nil {
		return false, err
	}
	claim := &types.Put{
		TableName: &s.journalTableName, Item: item,
		ConditionExpression:                 aws.String("attribute_not_exists(#id) OR #content_hash.#entry_id = :entry_id"),
		ExpressionAttributeNames:            map[string]string{"#id": "id", "#content_hash": "content_hash", "#entry_id": "entry_id"},
		ExpressionAttributeValues:           map[string]types.AttributeValue{":entry_id": journalHashOwner(entry.Id)},
		ReturnValuesOnConditionCheckFailure: types.ReturnValuesOnConditionCheckFailureAllOld,
	}
	for {
		err := s.replaceJournalSource(ctx, subject, previous, entry, types.TransactWriteItem{Put: claim})
		if err == nil {
			return true, nil
		}
		var cancelled *types.TransactionCanceledException
		if !errors.As(err, &cancelled) {
			return false, err
		}
		// Only the claim requests the conflicting row. Source conflicts and other
		// transaction failures must never be treated as duplicate recordings.
		var holder JournalStoredRecord
		for _, reason := range cancelled.CancellationReasons {
			if aws.ToString(reason.Code) == "ConditionalCheckFailed" && len(reason.Item) > 0 {
				if err := attributevalue.UnmarshalMap(reason.Item, &holder); err != nil {
					return false, err
				}
			}
		}
		if holder.ContentHash == nil || holder.ContentHash.Sha256 != entry.ContentSha256 {
			return false, err
		}
		ownerID := holder.ContentHash.EntryId.String()
		owner, deleting, err := s.journalEntryForWrite(ctx, subject, ownerID)
		if err != nil {
			return false, err
		}
		expiredLegacyOwner := owner != nil && owner.Status == JournalEntryStatusAwaitingUpload &&
			owner.ContentSha256 == "" && owner.UploadExpiresAt != nil && !time.Now().Before(*owner.UploadExpiresAt)
		if expiredLegacyOwner {
			// Older workers could reserve a hash before attaching it to the entry.
			// Retire an expired, hashless owner through the normal deletion fence.
			// If its delivery resumed meanwhile, recheck who owns these bytes.
			if err := s.deleteJournalEntry(ctx, subject, *owner); err != nil {
				var changed *types.ConditionalCheckFailedException
				if errors.As(err, &changed) {
					continue
				}
				return false, err
			}
		} else if owner != nil && !deleting && owner.Status == JournalEntryStatusFailed {
			// Older workers committed failure before releasing the hash. A retry
			// of that recording may already have reclaimed it since our read.
			err := s.replaceJournalSource(ctx, subject, *owner, *owner, types.TransactWriteItem{Delete: s.journalHashRelease(subject, ownerID, entry.ContentSha256)})
			var changed *types.ConditionalCheckFailedException
			if err != nil && !errors.As(err, &changed) && !journalHashReleaseConflict(err) {
				return false, err
			}
			continue
		} else if owner != nil && !deleting {
			return false, nil
		}
		// Release the orphan only if it still belongs to the departed owner.
		if err := s.releaseJournalContentHash(ctx, subject, ownerID, entry.ContentSha256); err != nil {
			return false, err
		}
	}
}

// The source and inventory marker precede the hash operation in replaceJournalSource.
func journalHashReleaseConflict(err error) bool {
	var canceled *types.TransactionCanceledException
	return errors.As(err, &canceled) && len(canceled.CancellationReasons) == 3 &&
		aws.ToString(canceled.CancellationReasons[2].Code) == "ConditionalCheckFailed"
}

func (s *Server) journalHashRelease(subject, entryID, contentSHA256 string) *types.Delete {
	return &types.Delete{
		TableName: aws.String(s.journalTableName),
		Key: map[string]types.AttributeValue{
			"id":   &types.AttributeValueMemberS{Value: journalContentHashRecordKey(contentSHA256)},
			"when": &types.AttributeValueMemberS{Value: subject},
		},
		ConditionExpression: aws.String("attribute_not_exists(#id) OR #content_hash.#entry_id = :entry_id"),
		ExpressionAttributeNames: map[string]string{
			"#id": "id", "#content_hash": "content_hash",
			"#entry_id": "entry_id",
		},
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":entry_id": journalHashOwner(entryID),
		},
	}
}

func (s *Server) releaseJournalContentHash(ctx context.Context, subject, entryID, contentSHA256 string) error {
	if contentSHA256 == "" {
		return nil
	}
	release := s.journalHashRelease(subject, entryID, contentSHA256)
	_, err := s.ddb.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: release.TableName, Key: release.Key, ConditionExpression: release.ConditionExpression,
		ExpressionAttributeNames: release.ExpressionAttributeNames, ExpressionAttributeValues: release.ExpressionAttributeValues,
	})
	var conditionFailed *types.ConditionalCheckFailedException
	if errors.As(err, &conditionFailed) {
		return nil
	}
	return err
}

// The API and worker can list the journal bucket, so HeadObject distinguishes a
// missing object from a denied read. Only a confirmed absence permits cleanup.
func journalObjectHeadMissing(err error) bool {
	var missing *s3types.NotFound
	return errors.As(err, &missing)
}

// Browser uploads are signed with If-None-Match: *. An empty current object
// erases the live audio and blocks PUTs already in flight when DELETE returns.
func (s *Server) fenceJournalAudio(ctx context.Context, key string) error {
	head, err := s.journalObjects.HeadObject(ctx, &s3.HeadObjectInput{Bucket: &s.journalBucketName, Key: &key})
	if err != nil && !journalObjectHeadMissing(err) {
		return err
	}
	if err == nil && head.ContentLength != nil && *head.ContentLength == 0 {
		// Retried cleanup, including an S3 event for the fence itself, must
		// not produce another notification.
		return nil
	}
	_, err = s.journalObjects.PutObject(ctx, &s3.PutObjectInput{
		Bucket: &s.journalBucketName, Key: &key, Body: strings.NewReader(""),
	})
	return err
}

// Keep pending deletions discoverable without reading the owner's transcripts on
// every schedule tick. The source tombstone and its queue key share a transaction.
func journalDeletionPartition(subject string) string { return "PENDING_DELETIONS#" + subject }
func journalDeletionKey(subject, id string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{
		"id":   &types.AttributeValueMemberS{Value: journalDeletionPartition(subject)},
		"when": &types.AttributeValueMemberS{Value: id},
	}
}

func (s *Server) retryJournalDeletions(ctx context.Context) error {
	subject := journalOwnerSubject
	pages := dynamodb.NewQueryPaginator(s.ddb, &dynamodb.QueryInput{
		TableName: &s.journalTableName, ConsistentRead: aws.Bool(true), KeyConditionExpression: aws.String("id = :id"),
		ExpressionAttributeValues: map[string]types.AttributeValue{":id": &types.AttributeValueMemberS{Value: journalDeletionPartition(subject)}},
	})
	var failures error
	for pages.HasMorePages() {
		page, err := pages.NextPage(ctx)
		if err != nil {
			return errors.Join(failures, err)
		}
		for _, item := range page.Items {
			id, ok := item["when"].(*types.AttributeValueMemberS)
			if !ok || uuid.Validate(id.Value) != nil {
				failures = errors.Join(failures, errors.New("invalid pending journal deletion"))
				continue
			}
			entry, deleting, err := s.journalEntryForWrite(ctx, subject, id.Value)
			if err == nil && entry != nil {
				if deleting && entry.Id == id.Value {
					err = s.finishJournalEntryDeletion(ctx, subject, *entry)
				} else {
					err = errors.New("pending journal deletion does not match its source")
				}
			}
			// An absent source means another worker finished after the queue query.
			if err != nil {
				failures = errors.Join(failures, err)
			}
		}
	}
	return failures
}

func (s *Server) deleteJournalEntry(ctx context.Context, subject string, entry JournalStoredEntry) error {
	record := JournalStoredRecord{Id: subject, When: journalEntryRecordKey(entry.Id), Kind: JournalStoredRecordKindEntry, Entry: &entry}
	item, err := attributevalue.MarshalMap(record)
	if err != nil {
		return err
	}
	expected := item["entry"]
	item["deleting"] = &types.AttributeValueMemberBOOL{Value: true}
	mark := types.TransactWriteItem{Put: &types.Put{
		TableName: &s.journalTableName, Item: item, ConditionExpression: aws.String("#entry = :previousEntry"),
		ExpressionAttributeNames: map[string]string{"#entry": "entry"}, ExpressionAttributeValues: map[string]types.AttributeValue{":previousEntry": expected},
	}}
	enqueue := types.TransactWriteItem{Put: &types.Put{TableName: &s.journalTableName, Item: journalDeletionKey(subject, entry.Id)}}
	err = s.writeJournalSource(ctx, subject, mark, enqueue)
	if err != nil {
		return err
	}
	return s.finishJournalEntryDeletion(ctx, subject, entry)
}

func (s *Server) finishJournalEntryDeletion(ctx context.Context, subject string, entry JournalStoredEntry) error {
	if err := s.cancelJournalMirrorUploads(ctx, entry.Id); err != nil {
		return err
	}
	if err := s.fenceJournalAudio(ctx, entry.AudioKey); err != nil {
		return err
	}
	for _, key := range []string{
		"entries/" + entry.Id + "/metadata.json",
		"entries/" + entry.Id + "/transcript.json",
		"entries/" + entry.Id + "/summary.json",
	} {
		if _, err := s.journalObjects.DeleteObject(ctx, &s3.DeleteObjectInput{
			Bucket: aws.String(s.journalBucketName),
			Key:    aws.String(key),
		}); err != nil {
			return err
		}
	}
	if err := s.releaseJournalContentHash(ctx, subject, entry.Id, entry.ContentSha256); err != nil {
		return err
	}
	if err := s.completeJournalDateRefresh(ctx, entry.Id); err != nil {
		return err
	}
	// Retain the claim until both the entry objects and its calendar aggregates are clean.
	if entry.Status == JournalEntryStatusReady {
		if err := s.repairJournalChangedPeriods(ctx, entry.Id, entry); err != nil {
			return err
		}
	}
	remove := types.TransactWriteItem{Delete: &types.Delete{TableName: &s.journalTableName, Key: map[string]types.AttributeValue{
		"id": &types.AttributeValueMemberS{Value: subject}, "when": &types.AttributeValueMemberS{Value: journalEntryRecordKey(entry.Id)},
	}}}
	dequeue := types.TransactWriteItem{Delete: &types.Delete{TableName: &s.journalTableName, Key: journalDeletionKey(subject, entry.Id)}}
	return s.writeJournalSource(ctx, subject, remove, dequeue)
}

func (s *Server) journalObjectSHA256(ctx context.Context, bucket, key string, size int64) (string, error) {
	object, err := s.journalObjects.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(bucket), Key: aws.String(key),
	})
	if err != nil {
		return "", err
	}
	defer object.Body.Close()
	if object.ContentLength != nil && *object.ContentLength != size {
		return "", fmt.Errorf("downloaded audio length %d does not match S3 event length %d", *object.ContentLength, size)
	}
	hash := sha256.New()
	read, err := io.Copy(hash, io.LimitReader(object.Body, size+1))
	if err != nil {
		return "", err
	}
	if read != size {
		return "", fmt.Errorf("downloaded audio length %d does not match S3 event length %d", read, size)
	}
	return fmt.Sprintf("%x", hash.Sum(nil)), nil
}

func journalTimestampOnLocalDate(timestamp time.Time, timeZone, localDate string) (time.Time, error) {
	date, err := time.Parse(time.DateOnly, localDate)
	if err != nil {
		return time.Time{}, err
	}
	location, err := time.LoadLocation(timeZone)
	if err != nil {
		return time.Time{}, err
	}
	local := timestamp.In(location)
	return time.Date(
		date.Year(), date.Month(), date.Day(),
		local.Hour(), local.Minute(), local.Second(), local.Nanosecond(),
		location,
	).UTC(), nil
}

var journalAggregatePeriods = []JournalSummaryPeriod{
	JournalSummaryPeriodDay,
	JournalSummaryPeriodWeek,
	JournalSummaryPeriodMonth,
	JournalSummaryPeriodYear,
	JournalSummaryPeriodJournal,
}

func (s *Server) repairJournalChangedPeriods(ctx context.Context, id string, dates ...JournalStoredEntry) error {
	if !s.journalCurationEnabled {
		if err := s.refreshJournalPeriods(ctx, dates, time.Time{}); err != nil {
			return err
		}
	}
	return retryJournalAggregate(ctx, func() error { return s.repairLegacyJournalAggregates(ctx, id, dates) })
}

func (s *Server) refreshJournalSummariesForEntries(ctx context.Context, entries ...JournalStoredEntry) error {
	if s.journalCurationEnabled {
		return nil
	}
	return s.refreshJournalPeriods(ctx, entries, time.Time{})
}

func (s *Server) refreshJournalSummariesForEntry(ctx context.Context, entry JournalStoredEntry) error {
	return s.refreshJournalSummariesForEntries(ctx, entry)
}

// RefreshJournalSummaries backfills elapsed periods and the whole-journal overview.
func (s *Server) RefreshJournalSummaries(ctx context.Context, now time.Time) error {
	if s.journalCurationEnabled {
		return s.RefreshJournalKnowledge(ctx, now)
	}
	return errors.Join(s.retryJournalDeletions(ctx), s.completeJournalDateRefresh(ctx, ""), s.refreshJournalPeriods(ctx, nil, now))
}

func (s *Server) refreshJournalPeriods(ctx context.Context, changed []JournalStoredEntry, elapsedBy time.Time) error {
	return retryJournalAggregate(ctx, func() error {
		s.journalHierarchyMu.Lock()
		defer s.journalHierarchyMu.Unlock()
		return s.refreshJournalPeriodsSnapshot(ctx, changed, elapsedBy)
	})
}

func (s *Server) refreshJournalPeriodsSnapshot(ctx context.Context, changed []JournalStoredEntry, elapsedBy time.Time) error {
	revision, err := s.journalSourceRevision(ctx, journalOwnerSubject)
	if err != nil {
		return err
	}
	records, err := s.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		return err
	}
	calendars := make(map[JournalSummaryPeriod]map[time.Time]time.Time)
	for _, period := range journalAggregatePeriods {
		calendars[period] = make(map[time.Time]time.Time)
	}
	for _, row := range records {
		entry := row.Entry
		if entry == nil || entry.Status != JournalEntryStatusReady {
			continue
		}
		location, err := time.LoadLocation(entry.TimeZone)
		if err != nil {
			return err
		}
		for _, period := range journalAggregatePeriods {
			if period == JournalSummaryPeriodJournal {
				continue
			}
			start, end := periodBounds(entry.RecordedAt, location, string(period))
			// Equal local midnights can have different ends across a DST change.
			// Their shared row covers the union of the live calendar periods.
			if end.After(calendars[period][start]) {
				calendars[period][start] = end
			}
		}
	}
	affected := map[time.Time]bool{}
	for _, row := range records {
		if row.Kind != JournalStoredRecordKindSummary {
			continue
		}
		if summary := row.Summary; summary != nil {
			calendar := calendars[summary.Period]
			if calendar != nil && summary.Period != JournalSummaryPeriodJournal {
				start := summary.Start.UTC()
				if end, live := calendar[start]; !live {
					calendar[start] = summary.End.UTC()
				} else if !end.Equal(summary.End) {
					// A removed anchor may lie outside the remaining interval.
					affected[start] = true
				}
			}
			continue
		}
		// A row with no summary tracks an interrupted mirror removal. Its last
		// recording may have been the only anchor in the original time zone.
		parts := strings.Split(row.When, "#")
		if len(parts) != 3 || parts[0] != "SUMMARY" {
			continue
		}
		start, err := time.Parse(time.RFC3339, parts[2])
		if err != nil {
			return err
		}
		calendar := calendars[JournalSummaryPeriod(parts[1])]
		if _, anchored := calendar[start]; !anchored && calendar != nil {
			calendar[start] = time.Time{}
		}
	}
	for _, entry := range changed {
		affected[entry.RecordedAt.UTC()] = true
		location, err := time.LoadLocation(entry.TimeZone)
		if err != nil {
			return err
		}
		for period, calendar := range calendars {
			if period == JournalSummaryPeriodJournal {
				continue
			}
			start, _ := periodBounds(entry.RecordedAt, location, string(period))
			// The departed recording may be the only way to locate a legacy
			// mirror with no summary row. A zero end schedules removal.
			if _, known := calendar[start]; !known {
				calendar[start] = time.Time{}
			}
		}
	}
	start, end := journalBounds(records)
	calendars[JournalSummaryPeriodJournal][start] = end
	// A child summary contributes to a parent by its start, which may lie
	// across midnight from the changed recording in another time zone.
	for _, period := range journalAggregatePeriods {
		candidates := calendars[period]
		var starts []time.Time
		for start, end := range candidates {
			selected := period == JournalSummaryPeriodJournal || end.IsZero()
			if len(changed) == 0 {
				selected = selected || !elapsedBy.Before(end)
			} else {
				for at := range affected {
					if !at.Before(start) && at.Before(end) {
						selected = true
						break
					}
				}
			}
			if selected {
				starts = append(starts, start)
			}
		}
		sort.Slice(starts, func(i, j int) bool { return starts[i].Before(starts[j]) })
		for _, start := range starts {
			records, err = s.refreshJournalSummary(ctx, journalOwnerSubject, period, start, candidates[start], records, &revision)
			if err != nil {
				return err
			}
			affected[start] = true
		}
	}
	return nil
}

// ProcessJournalUpload completes the expensive journal work after S3 has
// durably accepted a browser upload. Repeated S3 notifications are safe.
func (s *Server) ProcessJournalUpload(ctx context.Context, bucket, key string, size int64) error {
	if bucket != s.journalBucketName {
		return fmt.Errorf("unexpected journal bucket %q", bucket)
	}
	entryID, ok := journalEntryIDFromKey(key)
	if !ok {
		return nil
	}
	entry, deleting, err := s.journalEntryForWrite(ctx, journalOwnerSubject, entryID)
	if err != nil {
		return err
	}
	if entry == nil {
		// The source row precedes the signed upload. Notifications delivered
		// after its deletion (including the empty fence) are terminal.
		return nil
	}
	if deleting {
		// The fence notification can race DELETE. Resume the existing claim
		// without advancing the revision simply to claim it a second time.
		return s.finishJournalEntryDeletion(ctx, journalOwnerSubject, *entry)
	}
	if entry.Status == JournalEntryStatusReady {
		if err := s.replaceJournalMirrors(ctx, journalOwnerSubject, *entry, true); err != nil {
			return err
		}
		return s.refreshJournalSummariesForEntry(ctx, *entry)
	}
	previous := *entry
	persist := func(related ...types.TransactWriteItem) error {
		if err := s.replaceJournalSource(ctx, journalOwnerSubject, previous, *entry, related...); err != nil {
			return err
		}
		previous = *entry
		return s.replaceJournalMirrors(ctx, journalOwnerSubject, *entry, true)
	}
	fail := func(cause error) error {
		entry.Status = JournalEntryStatusFailed
		entry.ProcessingProgress = nil
		entry.Error = cause.Error()
		if entry.ContentSha256 != "" {
			err := persist(types.TransactWriteItem{Delete: s.journalHashRelease(journalOwnerSubject, entry.Id, entry.ContentSha256)})
			if !journalHashReleaseConflict(err) {
				return err
			}
			// A previously failed recording can be redelivered after another
			// recording claimed its bytes. Only its own source needs updating.
		}
		return persist()
	}
	entry.ByteLength = size
	if size <= 0 || size > maxJournalAudioBytes {
		cause := fmt.Errorf("uploaded audio length %d is outside the allowed range of 1 byte to 256 MiB", size)
		_ = fail(cause)
		return cause
	}
	contentSHA256, err := s.journalObjectSHA256(ctx, bucket, key, size)
	if err != nil {
		_ = fail(err)
		return err
	}
	entry.ContentSha256 = contentSHA256
	entry.Status = JournalEntryStatusProcessing
	entry.ProcessingProgress = &JournalProcessingProgress{Stage: JournalProcessingProgressStageTranscribing}
	entry.Error = ""
	owned, err := s.startJournalProcessing(ctx, journalOwnerSubject, previous, *entry)
	if err != nil {
		return err
	}
	if !owned {
		return s.deleteJournalEntry(ctx, journalOwnerSubject, previous)
	}
	previous = *entry
	if err := s.replaceJournalMirrors(ctx, journalOwnerSubject, *entry, true); err != nil {
		return err
	}
	object, err := s.journalObjects.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(bucket), Key: aws.String(key),
	})
	if err != nil {
		_ = fail(err)
		return err
	}
	defer object.Body.Close()
	if object.ContentLength != nil && *object.ContentLength != size {
		cause := fmt.Errorf("downloaded audio length %d does not match S3 event length %d", *object.ContentLength, size)
		_ = fail(cause)
		return cause
	}
	audio := io.Reader(io.LimitReader(object.Body, size))
	finishMetadata := func() (time.Time, bool) { return time.Time{}, false }
	if entry.ContentType == "audio/mp4" {
		audio, finishMetadata = observeQuickTimeCreationTime(audio)
	}
	var transcription JournalTranscriptionResult
	if ai, ok := s.journalAI.(interface {
		TranscribeWithProgress(context.Context, io.Reader, string, func(int, int) error) (JournalTranscriptionResult, error)
	}); ok {
		transcription, err = ai.TranscribeWithProgress(ctx, audio, entry.ContentType, func(completed, total int) error {
			err := s.updateJournalProgress(ctx, entry, completed, total)
			previous = *entry
			return err
		})
	} else {
		transcription, err = s.journalAI.Transcribe(ctx, audio, entry.ContentType)
	}
	embeddedRecordedAt, hasEmbeddedRecordedAt := finishMetadata()
	if err != nil {
		var stale *types.ConditionalCheckFailedException
		if errors.As(err, &stale) {
			return err
		} // A stale callback must not mark the replacement source as failed.
		_ = fail(err)
		return err
	}
	if hasEmbeddedRecordedAt && entry.RecordingStartedAt == nil {
		entry.RecordedAt = embeddedRecordedAt
	}
	entry.DurationMs = transcription.DurationMs
	entry.Transcript = transcription.Segments
	if s.journalCurationEnabled {
		// The scheduled curator owns diary prose; uploads only transcribe.
		entry.Status = JournalEntryStatusReady
		entry.ProcessingProgress = nil
		return persist()
	} else {
		progress := *entry.ProcessingProgress
		progress.Stage = JournalProcessingProgressStageSummarizing
		entry.ProcessingProgress = &progress
	}
	if err := persist(); err != nil {
		return err
	}
	sources := transcriptSources(entry.Id, transcription.Segments)
	analysis, err := s.journalAI.AnalyzeEntry(ctx, entry.RecordedAt, entry.TimeZone, sources)
	if err != nil {
		_ = fail(err)
		return err
	}
	if analysis.RecordedDate != "" {
		entry.RecordedAt, err = journalTimestampOnLocalDate(entry.RecordedAt, entry.TimeZone, analysis.RecordedDate)
		if err != nil {
			_ = fail(err)
			return err
		}
	}
	entry.Transcript = transcription.Segments
	sourceFingerprint, err := summarySourceFingerprint(sources)
	if err != nil {
		_ = fail(err)
		return err
	}
	entry.Summary = ptr(summaryRecord(
		"entry:"+entry.Id,
		JournalSummaryPeriodEntry,
		entry.RecordedAt,
		entry.RecordedAt.Add(time.Duration(entry.DurationMs)*time.Millisecond),
		analysis.Summary,
		sourceFingerprint,
	))
	entry.Status = JournalEntryStatusReady
	entry.ProcessingProgress = nil
	if err := persist(); err != nil {
		return err
	}
	return s.refreshJournalSummariesForEntry(ctx, *entry)
}

func ptr[T any](value T) *T { return &value }
