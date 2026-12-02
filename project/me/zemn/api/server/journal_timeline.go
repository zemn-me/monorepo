package apiserver

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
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

func timelinePreview(entry *JournalStoredEntry) JournalTimelineEntry {
	preview := JournalTimelineEntry{
		Id: openapiUUID(entry.Id), RecordedAt: entry.RecordedAt,
		TimeZone: entry.TimeZone, Title: journalRecordingTitle(entry),
	}
	const maxRunes = 360
	excerpt := make([]rune, 0, maxRunes+1)
	for _, segment := range entry.Transcript {
		for word := range strings.FieldsSeq(segment.Text) {
			preview.WordCount++
			if len(excerpt) > maxRunes {
				continue
			}
			if len(excerpt) > 0 {
				excerpt = append(excerpt, ' ')
			}
			for _, character := range word {
				if len(excerpt) > maxRunes {
					break
				}
				excerpt = append(excerpt, character)
			}
		}
	}
	if len(excerpt) > maxRunes {
		excerpt[maxRunes] = '…'
	}
	preview.Excerpt = string(excerpt)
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
