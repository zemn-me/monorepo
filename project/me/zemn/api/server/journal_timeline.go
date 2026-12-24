package apiserver

import (
	"context"
	"sort"
	"strings"
	"time"
)

// Break ties deterministically when two recordings have the same timestamp.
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

func timelinePreview(entries []*JournalStoredEntry, summary *JournalSummary) JournalTimelineEntry {
	latest := entries[0]
	preview := JournalTimelineEntry{
		Id: openapiUUID(latest.Id), RecordedAt: latest.RecordedAt,
		TimeZone: latest.TimeZone, RecordingCount: len(entries),
	}
	if summary != nil {
		preview.Title = &summary.Title
	} else if len(entries) == 1 {
		// Older journals can have a recording summary but no daily narrative.
		preview.Title = journalRecordingTitle(latest)
		summary = latest.Summary
	}
	preview.Excerpt = plainSummaryText(summary)
	for _, entry := range entries {
		for _, segment := range entry.Transcript {
			for range strings.FieldsSeq(segment.Text) {
				preview.WordCount++
			}
		}
	}
	return preview
}

// Group before paging. Travel can interleave local dates in timestamp order,
// and a late recording must not move a day across a page boundary.
func timelinePage(records []JournalStoredRecord, calendar *time.Location, before string) JournalTimelinePage {
	days := map[string][]*JournalStoredEntry{}
	summaries := map[string]*JournalSummary{}
	var dates []string
	for _, record := range records {
		if summary := record.Summary; summary != nil && summary.Period == JournalSummaryPeriodDay {
			midpoint := summary.Start.Add(summary.End.Sub(summary.Start) / 2)
			date := midpoint.In(calendar).Format(time.DateOnly)
			// Several legacy aggregates can cover parts of a single travel day.
			if _, duplicate := summaries[date]; duplicate {
				summary = nil
			}
			summaries[date] = summary
		}
		entry := record.Entry
		if entry == nil || entry.Status != JournalEntryStatusReady {
			continue
		}
		day := journalDay(entry.RecordedAt, entry.TimeZone)
		if before != "" && day >= before {
			continue
		}
		if len(days[day]) == 0 {
			dates = append(dates, day)
		}
		days[day] = append(days[day], entry)
	}
	sort.Sort(sort.Reverse(sort.StringSlice(dates)))
	const pageSize = 24
	page := JournalTimelinePage{Entries: []JournalTimelineEntry{}}
	if len(dates) > pageSize {
		page.Next = &dates[pageSize-1]
		dates = dates[:pageSize]
	}
	for _, day := range dates {
		page.Entries = append(page.Entries, timelinePreview(days[day], summaries[day]))
	}
	return page
}

func (s *Server) GetJournalTimeline(ctx context.Context, request GetJournalTimelineRequestObject) (GetJournalTimelineResponseObject, error) {
	before := request.Params.Before
	if _, err := time.Parse(time.DateOnly, before); err != nil {
		return GetJournalTimeline400Response{}, nil
	}
	records, generation, _, err := s.publishedJournalRecords(ctx, true)
	if err != nil {
		return nil, err
	}
	_, calendar := journalFocus(records, time.Now().UTC())
	records = journalCalendarRecords(records, generation, calendar)
	sortJournalRecords(records)
	return GetJournalTimeline200JSONResponse(timelinePage(records, calendar, before)), nil
}
