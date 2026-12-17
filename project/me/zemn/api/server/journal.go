package apiserver

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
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
	"github.com/google/uuid"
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
		if err := attributevalue.UnmarshalListOfMaps(out.Items, &page); err != nil {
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
	_, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName: aws.String(s.journalTableName),
		Item:      item,
	})
	return err
}

func (s *Server) putJournalJSON(ctx context.Context, key string, value any) error {
	if s.journalObjects == nil || s.journalBucketName == "" {
		return errors.New("journal object storage is not configured")
	}
	body, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	_, err = s.journalObjects.PutObject(ctx, &s3.PutObjectInput{
		Bucket:      aws.String(s.journalBucketName),
		Key:         aws.String(key),
		Body:        bytes.NewReader(append(body, '\n')),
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

func (s *Server) writeJournalEntryFiles(ctx context.Context, entry JournalStoredEntry) error {
	prefix := "entries/" + entry.Id + "/"
	if err := s.putJournalJSON(ctx, prefix+"metadata.json", journalEntryMetadata(entry)); err != nil {
		return err
	}
	if len(entry.Transcript) > 0 {
		if err := s.putJournalJSON(ctx, prefix+"transcript.json", JournalTranscriptFile{
			SchemaVersion: 1,
			EntryId:       entry.Id,
			Segments:      entry.Transcript,
		}); err != nil {
			return err
		}
	}
	if entry.Summary != nil {
		if err := s.putJournalJSON(ctx, prefix+"summary.json", entry.Summary); err != nil {
			return err
		}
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

func (s *Server) publishedJournalRecords(ctx context.Context) ([]JournalStoredRecord, journalGeneration, journalCurationState, error) {
	subject, err := journalSubject(ctx)
	if err != nil {
		return nil, journalGeneration{}, journalCurationState{}, err
	}
	records, err := s.listJournalRecords(ctx, subject)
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
	if err := attributevalue.UnmarshalListOfMaps(page.Items, &records); err != nil {
		return nil, err
	}
	generation, _, err := s.journalPublishedGeneration(ctx, records)
	if err != nil {
		return nil, err
	}
	records = applyJournalGeneration(records, generation)
	nextID := ""
	if key, ok := page.LastEvaluatedKey["when"].(*types.AttributeValueMemberS); ok {
		nextID = strings.TrimPrefix(key.Value, journalEntryRecordKey(""))
	}
	now := time.Now().UTC()
	result := inventoryPage(volumeResponse(focus, zone), readyRecordings(records), nil, digest, nextID, *params.InventoryRevision)
	if completed, ok := result.(GetJournal200JSONResponse); ok && completed.Browse.NextInventory == nil {
		// The rolling digest validates the pages actually delivered. Before
		// publishing them, also check for edits behind a consumed storage key.
		current, _, _, err := s.publishedJournalRecords(ctx)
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

func (s *Server) GetJournal(ctx context.Context, request GetJournalRequestObject) (GetJournalResponseObject, error) {
	params := request.Params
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
		records, err := s.journalSourceRecords(ctx, subject, ids)
		if err != nil {
			return nil, err
		}
		generation, _, err := s.journalPublishedGeneration(ctx, records)
		if err != nil {
			return nil, err
		}
		return selectedJournalVolume(applyJournalGeneration(records, generation), params), nil
	}
	if volumes && params.InventoryAfter != nil {
		subject, err := journalSubject(ctx)
		if err != nil {
			return nil, err
		}
		return s.continueJournalInventory(ctx, subject, params)
	}
	records, generation, curationState, err := s.publishedJournalRecords(ctx)
	if err != nil {
		return nil, err
	}
	if volumes {
		return printedJournal(records, params, time.Now().UTC()), nil
	}
	var browse *JournalBrowse
	var start, end time.Time
	view := ""
	if request.Params.View != nil {
		view = string(*request.Params.View)
		sortJournalRecords(records)

		selection, from, to := journalBrowse(records, view, request.Params.At, time.Now().UTC())
		browse, start, end = &selection, from, to
		if params.Print != nil && *params.Print && (view == "overview" || view == "day") {
			return legacyPrintedJournal(records, selection, view, from, to), nil
		}
		if view == "overview" {
			page := timelinePage(records, time.Time{}, "")
			browse.Timeline = &page
		}
	}
	entries := make([]JournalEntry, 0)
	summaries := make([]JournalSummary, 0)
	now := time.Now().UTC()
	for _, record := range records {
		if record.Entry != nil && journalEntryIsVisible(*record.Entry, now) {
			if browse == nil || (view == "day" && !record.Entry.RecordedAt.Before(start) && record.Entry.RecordedAt.Before(end)) || (view == "overview" && len(entries) < 5) || record.Entry.Status != JournalEntryStatusReady {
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

func replaceJournalSummary(records []JournalStoredRecord, subject string, summary JournalSummary) []JournalStoredRecord {
	key := journalSummaryRecordKey(summary.Period, summary.Start)
	for i := range records {
		if records[i].When == key {
			records[i].Summary = &summary
			return records
		}
	}
	return append(records, JournalStoredRecord{Id: subject, When: key, Kind: JournalStoredRecordKindSummary, Summary: &summary})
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

func (s *Server) deleteJournalSummary(ctx context.Context, subject, key string, period JournalSummaryPeriod, start time.Time, records []JournalStoredRecord) ([]JournalStoredRecord, error) {
	found := false
	for _, record := range records {
		if record.When == key && record.Summary != nil {
			found = true
			break
		}
	}
	if !found {
		return records, nil
	}
	if _, err := s.journalObjects.DeleteObject(ctx, &s3.DeleteObjectInput{
		Bucket: aws.String(s.journalBucketName),
		Key:    aws.String(journalAggregateObjectKey(period, start)),
	}); err != nil {
		return records, err
	}
	if _, err := s.ddb.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: aws.String(s.journalTableName),
		Key: map[string]types.AttributeValue{
			"id":   &types.AttributeValueMemberS{Value: subject},
			"when": &types.AttributeValueMemberS{Value: key},
		},
	}); err != nil {
		return records, err
	}
	return removeJournalSummary(records, key), nil
}

func (s *Server) refreshJournalSummary(ctx context.Context, subject string, period JournalSummaryPeriod, at time.Time, location *time.Location, records []JournalStoredRecord) ([]JournalStoredRecord, error) {
	var start, end time.Time
	if period == JournalSummaryPeriodJournal {
		start, end = journalBounds(records)
	} else {
		start, end = periodBounds(at, location, string(period))
	}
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
	if len(sources) < minimumSources {
		return s.deleteJournalSummary(ctx, subject, key, period, start, records)
	}
	sourceFingerprint, err := summarySourceFingerprint(sources)
	if err != nil {
		return records, err
	}
	for _, record := range records {
		if record.When == key && record.Summary != nil && record.Summary.SourceFingerprint == sourceFingerprint {
			return records, nil
		}
	}
	result, err := s.journalAI.Summarize(ctx, string(period), sources)
	if err != nil {
		return records, err
	}
	summaryID := string(period) + ":" + start.Format(time.RFC3339)
	if period == JournalSummaryPeriodJournal {
		summaryID = "journal"
	}
	summary := summaryRecord(summaryID, period, start, end, result, sourceFingerprint)
	record := JournalStoredRecord{
		Id: subject, When: key, Kind: JournalStoredRecordKindSummary, Summary: &summary,
	}
	if err := s.putJournalRecord(ctx, record); err != nil {
		return records, err
	}
	objectKey := journalAggregateObjectKey(period, start)
	if err := s.putJournalJSON(ctx, objectKey, summary); err != nil {
		return records, err
	}
	return replaceJournalSummary(records, subject, summary), nil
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
	if err := s.writeJournalEntryFiles(ctx, entry); err != nil {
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
	generation, _, err := s.journalPublishedGeneration(ctx, records)
	if err != nil {
		return nil, err
	}
	if title, ok := generation.Titles[entry.Id]; ok {
		entry.Title = ptr(title)
	}
	if entry.RecordedAt.Equal(previous.RecordedAt) {
		return PatchJournalEntriesEntryId200JSONResponse(s.apiJournalEntry(ctx, *entry)), nil
	}
	if entry.Summary != nil {
		summary := *entry.Summary
		summary.Start = entry.RecordedAt
		summary.End = entry.RecordedAt.Add(time.Duration(entry.DurationMs) * time.Millisecond)
		entry.Summary = &summary
	}
	if err := s.updateJournalEntry(ctx, subject, *entry); err != nil {
		return nil, err
	}
	if err := s.refreshJournalSummariesForEntries(ctx, previous, *entry); err != nil {
		return nil, err
	}
	return PatchJournalEntriesEntryId200JSONResponse(s.apiJournalEntry(ctx, *entry)), nil
}

func (s *Server) DeleteJournalEntriesEntryId(ctx context.Context, request DeleteJournalEntriesEntryIdRequestObject) (DeleteJournalEntriesEntryIdResponseObject, error) {
	subject, err := journalSubject(ctx)
	if err != nil {
		return nil, err
	}
	records, err := s.listJournalRecords(ctx, subject)
	if err != nil {
		return nil, err
	}
	entryID := request.EntryId.String()
	var entry *JournalStoredEntry
	for _, record := range records {
		if record.When == journalEntryRecordKey(entryID) && record.Entry != nil {
			value := *record.Entry
			entry = &value
			break
		}
	}
	if entry == nil {
		return DeleteJournalEntriesEntryId204Response{}, nil
	}
	if entry.Status == JournalEntryStatusProcessing {
		return DeleteJournalEntriesEntryId409JSONResponse{
			Cause: "an entry cannot be deleted while it is being processed",
		}, nil
	}
	if err := s.deleteJournalEntry(ctx, subject, *entry); err != nil {
		return nil, err
	}
	if entry.Status == JournalEntryStatusReady {
		if err := s.refreshJournalSummariesForEntry(ctx, *entry); err != nil {
			return nil, err
		}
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

func (s *Server) updateJournalEntry(ctx context.Context, subject string, entry JournalStoredEntry) error {
	if err := s.putJournalRecord(ctx, JournalStoredRecord{
		Id: subject, When: journalEntryRecordKey(entry.Id), Kind: JournalStoredRecordKindEntry, Entry: &entry,
	}); err != nil {
		return err
	}
	return s.writeJournalEntryFiles(ctx, entry)
}

func (s *Server) claimJournalContentHash(ctx context.Context, subject, entryID, contentSHA256 string) (bool, error) {
	record := JournalStoredRecord{
		Id:   journalContentHashRecordKey(contentSHA256),
		When: subject,
		Kind: JournalStoredRecordKindContentHash,
		ContentHash: &JournalContentHashReservation{
			Sha256:  contentSHA256,
			EntryId: openapiUUID(entryID),
		},
	}
	item, err := attributevalue.MarshalMap(record)
	if err != nil {
		return false, err
	}
	_, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{
		TableName:           aws.String(s.journalTableName),
		Item:                item,
		ConditionExpression: aws.String("attribute_not_exists(#id)"),
		ExpressionAttributeNames: map[string]string{
			"#id": "id",
		},
	})
	if err == nil {
		return true, nil
	}
	var conditionFailed *types.ConditionalCheckFailedException
	if !errors.As(err, &conditionFailed) {
		return false, err
	}
	existing, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: aws.String(s.journalTableName),
		Key: map[string]types.AttributeValue{
			"id":   &types.AttributeValueMemberS{Value: record.Id},
			"when": &types.AttributeValueMemberS{Value: record.When},
		},
	})
	if err != nil {
		return false, err
	}
	var reservation JournalStoredRecord
	if len(existing.Item) == 0 {
		return false, errors.New("journal content hash reservation disappeared")
	}
	if err := attributevalue.UnmarshalMap(existing.Item, &reservation); err != nil {
		return false, err
	}
	if reservation.ContentHash == nil {
		return false, errors.New("journal content hash key contains an invalid record")
	}
	return reservation.ContentHash.EntryId == openapiUUID(entryID), nil
}

func (s *Server) releaseJournalContentHash(ctx context.Context, subject, entryID, contentSHA256 string) error {
	if contentSHA256 == "" {
		return nil
	}
	_, err := s.ddb.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: aws.String(s.journalTableName),
		Key: map[string]types.AttributeValue{
			"id":   &types.AttributeValueMemberS{Value: journalContentHashRecordKey(contentSHA256)},
			"when": &types.AttributeValueMemberS{Value: subject},
		},
		ConditionExpression: aws.String("#content_hash.#entry_id = :entry_id"),
		ExpressionAttributeNames: map[string]string{
			"#content_hash": "content_hash",
			"#entry_id":     "entry_id",
		},
		ExpressionAttributeValues: map[string]types.AttributeValue{
			":entry_id": &types.AttributeValueMemberS{Value: entryID},
		},
	})
	var conditionFailed *types.ConditionalCheckFailedException
	if errors.As(err, &conditionFailed) {
		return nil
	}
	return err
}

func (s *Server) deleteJournalEntry(ctx context.Context, subject string, entry JournalStoredEntry) error {
	for _, key := range []string{
		entry.AudioKey,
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
	_, err := s.ddb.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: aws.String(s.journalTableName),
		Key: map[string]types.AttributeValue{
			"id":   &types.AttributeValueMemberS{Value: subject},
			"when": &types.AttributeValueMemberS{Value: journalEntryRecordKey(entry.Id)},
		},
	})
	return err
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

func (s *Server) failJournalEntry(ctx context.Context, subject string, entry JournalStoredEntry, cause error) error {
	entry.Status = JournalEntryStatusFailed
	entry.ProcessingProgress = nil
	entry.Error = cause.Error()
	if err := s.updateJournalEntry(ctx, subject, entry); err != nil {
		return err
	}
	return s.releaseJournalContentHash(ctx, subject, entry.Id, entry.ContentSha256)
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

type journalSummaryCandidate struct {
	at       time.Time
	location *time.Location
}

var journalAggregatePeriods = []JournalSummaryPeriod{
	JournalSummaryPeriodDay,
	JournalSummaryPeriodWeek,
	JournalSummaryPeriodMonth,
	JournalSummaryPeriodYear,
	JournalSummaryPeriodJournal,
}

func (s *Server) refreshJournalSummariesForEntries(ctx context.Context, entries ...JournalStoredEntry) error {
	if s.journalCurationEnabled {
		return nil
	}
	s.journalHierarchyMu.Lock()
	defer s.journalHierarchyMu.Unlock()
	records, err := s.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		location, err := time.LoadLocation(entry.TimeZone)
		if err != nil {
			return err
		}
		for _, period := range journalAggregatePeriods {
			records, err = s.refreshJournalSummary(ctx, journalOwnerSubject, period, entry.RecordedAt, location, records)
			if err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Server) refreshJournalSummariesForEntry(ctx context.Context, entry JournalStoredEntry) error {
	return s.refreshJournalSummariesForEntries(ctx, entry)
}

// RefreshJournalSummaries backfills elapsed calendar periods and the current
// whole-journal overview without regenerating unchanged source material.
func (s *Server) RefreshJournalSummaries(ctx context.Context, now time.Time) error {
	if s.journalCurationEnabled {
		return s.RefreshJournalKnowledge(ctx, now)
	}
	s.journalHierarchyMu.Lock()
	defer s.journalHierarchyMu.Unlock()
	records, err := s.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		return err
	}
	candidates := make(map[JournalSummaryPeriod]map[string]journalSummaryCandidate, len(journalAggregatePeriods))
	for _, period := range journalAggregatePeriods {
		candidates[period] = map[string]journalSummaryCandidate{}
	}
	for _, record := range records {
		if record.Entry == nil || record.Entry.Status != JournalEntryStatusReady {
			continue
		}
		entry := record.Entry
		location, err := time.LoadLocation(entry.TimeZone)
		if err != nil {
			return err
		}
		for _, period := range journalAggregatePeriods {
			if period == JournalSummaryPeriodJournal {
				candidates[period]["journal"] = journalSummaryCandidate{at: entry.RecordedAt, location: location}
				continue
			}
			start, end := periodBounds(entry.RecordedAt, location, string(period))
			if now.Before(end) {
				continue
			}
			candidates[period][start.Format(time.RFC3339)] = journalSummaryCandidate{at: entry.RecordedAt, location: location}
		}
	}
	for _, period := range journalAggregatePeriods {
		keys := make([]string, 0, len(candidates[period]))
		for key := range candidates[period] {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			candidate := candidates[period][key]
			records, err = s.refreshJournalSummary(ctx, journalOwnerSubject, period, candidate.at, candidate.location, records)
			if err != nil {
				return err
			}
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
	records, err := s.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		return err
	}
	entry, err := s.findJournalEntry(records, entryID)
	if err != nil {
		return err
	}
	if entry.Status == JournalEntryStatusReady {
		return s.refreshJournalSummariesForEntry(ctx, *entry)
	}
	entry.ByteLength = size
	if size <= 0 || size > maxJournalAudioBytes {
		cause := fmt.Errorf("uploaded audio length %d is outside the allowed range of 1 byte to 256 MiB", size)
		_ = s.failJournalEntry(ctx, journalOwnerSubject, *entry, cause)
		return cause
	}
	contentSHA256, err := s.journalObjectSHA256(ctx, bucket, key, size)
	if err != nil {
		_ = s.failJournalEntry(ctx, journalOwnerSubject, *entry, err)
		return err
	}
	entry.ContentSha256 = contentSHA256
	owned, err := s.claimJournalContentHash(ctx, journalOwnerSubject, entry.Id, contentSHA256)
	if err != nil {
		_ = s.failJournalEntry(ctx, journalOwnerSubject, *entry, err)
		return err
	}
	if !owned {
		return s.deleteJournalEntry(ctx, journalOwnerSubject, *entry)
	}
	entry.Status = JournalEntryStatusProcessing
	entry.ProcessingProgress = &JournalProcessingProgress{Stage: JournalProcessingProgressStageTranscribing}
	entry.Error = ""
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, *entry); err != nil {
		return err
	}
	object, err := s.journalObjects.GetObject(ctx, &s3.GetObjectInput{
		Bucket: aws.String(bucket), Key: aws.String(key),
	})
	if err != nil {
		_ = s.failJournalEntry(ctx, journalOwnerSubject, *entry, err)
		return err
	}
	defer object.Body.Close()
	if object.ContentLength != nil && *object.ContentLength != size {
		cause := fmt.Errorf("downloaded audio length %d does not match S3 event length %d", *object.ContentLength, size)
		_ = s.failJournalEntry(ctx, journalOwnerSubject, *entry, cause)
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
			entry.ProcessingProgress = &JournalProcessingProgress{Stage: JournalProcessingProgressStageTranscribing, CompletedChunks: completed, TotalChunks: total}
			return s.updateJournalEntry(ctx, journalOwnerSubject, *entry)
		})
	} else {
		transcription, err = s.journalAI.Transcribe(ctx, audio, entry.ContentType)
	}
	embeddedRecordedAt, hasEmbeddedRecordedAt := finishMetadata()
	if err != nil {
		_ = s.failJournalEntry(ctx, journalOwnerSubject, *entry, err)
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
		return s.updateJournalEntry(ctx, journalOwnerSubject, *entry)
	} else {
		entry.ProcessingProgress.Stage = JournalProcessingProgressStageSummarizing
	}
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, *entry); err != nil {
		return err
	}
	sources := transcriptSources(entry.Id, transcription.Segments)
	analysis, err := s.journalAI.AnalyzeEntry(ctx, entry.RecordedAt, entry.TimeZone, sources)
	if err != nil {
		_ = s.failJournalEntry(ctx, journalOwnerSubject, *entry, err)
		return err
	}
	if analysis.RecordedDate != "" {
		entry.RecordedAt, err = journalTimestampOnLocalDate(entry.RecordedAt, entry.TimeZone, analysis.RecordedDate)
		if err != nil {
			_ = s.failJournalEntry(ctx, journalOwnerSubject, *entry, err)
			return err
		}
	}
	entry.Transcript = transcription.Segments
	sourceFingerprint, err := summarySourceFingerprint(sources)
	if err != nil {
		_ = s.failJournalEntry(ctx, journalOwnerSubject, *entry, err)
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
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, *entry); err != nil {
		return err
	}
	return s.refreshJournalSummariesForEntry(ctx, *entry)
}

func ptr[T any](value T) *T { return &value }
