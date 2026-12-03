package apiserver

import (
	"context"
	"html"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/russross/blackfriday/v2"
)

// A timestamp and immutable ID give equal-time entries distinct positions.
// The boundary remains usable if its recording is deleted between requests.
func sortJournalRecords(records []JournalStoredRecord) {
	sort.SliceStable(records, func(i, j int) bool {
		a, b := records[i].Entry, records[j].Entry
		if a == nil {
			return false
		}
		if b == nil {
			return true
		}
		if a.RecordedAt.Equal(b.RecordedAt) {
			return a.Id < b.Id
		}
		return a.RecordedAt.After(b.RecordedAt)
	})
}

// The entire tile links to the recording. Use the visible labels of any wiki
// links in its summary, and leave the citations in the full entry.
func timelineSummaryText(summary JournalSummary) string {
	var text strings.Builder
	doc := blackfriday.New(blackfriday.WithExtensions(blackfriday.CommonExtensions)).Parse([]byte(summaryText(summary)))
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

func timelinePreview(entry *JournalStoredEntry) JournalTimelineEntry {
	preview := JournalTimelineEntry{
		Id: openapiUUID(entry.Id), RecordedAt: entry.RecordedAt,
		TimeZone: entry.TimeZone, Title: journalRecordingTitle(entry),
	}
	for _, segment := range entry.Transcript {
		for range strings.FieldsSeq(segment.Text) {
			preview.WordCount++
		}
	}
	if entry.Summary != nil {
		preview.Excerpt = timelineSummaryText(*entry.Summary)
	}
	return preview
}

func timelinePage(records []JournalStoredRecord, before time.Time, beforeID string) JournalTimelinePage {
	page := JournalTimelinePage{Entries: []JournalTimelineEntry{}}
	const pageSize = 24
	for _, record := range records {
		entry := record.Entry
		if entry == nil || entry.Status != JournalEntryStatusReady {
			continue
		}
		if beforeID != "" && (entry.RecordedAt.After(before) || entry.RecordedAt.Equal(before) && entry.Id <= beforeID) {
			continue
		}
		if len(page.Entries) == pageSize {
			last := page.Entries[pageSize-1]
			cursor := last.RecordedAt.UTC().Format(time.RFC3339Nano) + "~" + last.Id.String()
			page.Next = &cursor
			break
		}
		page.Entries = append(page.Entries, timelinePreview(entry))
	}
	return page
}

func (s *Server) GetJournalTimeline(ctx context.Context, request GetJournalTimelineRequestObject) (GetJournalTimelineResponseObject, error) {
	timestamp, id, _ := strings.Cut(request.Params.Before, "~")
	before, err := time.Parse(time.RFC3339Nano, timestamp)
	if err != nil || uuid.Validate(id) != nil {
		return GetJournalTimeline400Response{}, nil
	}
	records, _, _, err := s.publishedJournalRecords(ctx)
	if err != nil {
		return nil, err
	}
	sortJournalRecords(records)
	return GetJournalTimeline200JSONResponse(timelinePage(records, before, id)), nil
}
