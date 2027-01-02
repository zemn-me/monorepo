package apiserver

import (
	"fmt"
	"sort"
	"time"
)

func journalRecordingTitle(entry *JournalStoredEntry) *string {
	if entry.Title == nil && entry.Summary != nil {
		return &entry.Summary.Title
	}
	return entry.Title
}

// Project a civil date into the calendar's navigation zone without changing
// the real recording timestamp used for playback and citations.
func journalCalendarTime(e *JournalStoredEntry, location *time.Location) time.Time {
	at := e.RecordedAt.In(journalZone(e.TimeZone))
	return time.Date(at.Year(), at.Month(), at.Day(), 12, 0, 0, 0, location)
}

// Legacy daily aggregates are keyed by the UTC instant of a recording's
// local midnight. Recover the original date before changing calendar zones.
// A shared midnight can span two dates across the international date line.
func legacyJournalCalendarDays(records []JournalStoredRecord, calendar *time.Location) []JournalStoredRecord {
	dates := map[time.Time]time.Time{}
	for _, r := range records {
		e := r.Entry
		if e == nil || e.Status != JournalEntryStatusReady {
			continue
		}
		start, _ := periodBounds(e.RecordedAt, journalZone(e.TimeZone), "day")
		date := journalCalendarTime(e, calendar)
		if previous, ok := dates[start]; ok && !previous.Equal(date) {
			date = time.Time{}
		}
		dates[start] = date
	}
	result := make([]JournalStoredRecord, 0, len(records))
	for _, r := range records {
		if r.Summary != nil && r.Summary.Period == JournalSummaryPeriodDay {
			// Without a surviving midnight anchor, keep the original bounds
			// for the calendar's existing midpoint-based selection.
			if date, found := dates[r.Summary.Start.UTC()]; found {
				if date.IsZero() {
					continue
				}
				summary := *r.Summary
				summary.Start, summary.End = periodBounds(date, calendar, "day")
				r.Summary = &summary
			}
		}
		result = append(result, r)
	}
	return result
}

func journalFocus(records []JournalStoredRecord, now time.Time) (time.Time, *time.Location) {
	focus := now
	location := time.UTC
	var newest time.Time
	for _, record := range records {
		if entry := record.Entry; entry != nil && entry.Status != JournalEntryStatusFailed && journalEntryIsVisible(*entry, now) && entry.RecordedAt.After(newest) {
			newest = entry.RecordedAt
			focus = newest
			location = journalZone(entry.TimeZone)
		}
	}
	return focus, location
}

// Calendar choices carry no transcripts or summary bodies. Only the selected
// period is expanded; changing the URL requests a new bounded content window.
func journalBrowse(records []JournalStoredRecord, view string, at, localDate *time.Time, now time.Time) (JournalBrowse, time.Time, time.Time) {
	focus, location := journalFocus(records, now)
	if localDate != nil {
		focus = time.Date(localDate.Year(), localDate.Month(), localDate.Day(), 12, 0, 0, 0, location)
	} else if at != nil {
		focus = *at
		// Recording links carry an instant, but calendar membership uses the
		// civil date in the recording zone for every period.
		if view == "day" || view == "week" || view == "month" || view == "year" {
			for _, r := range records {
				if e := r.Entry; e != nil && e.RecordedAt.Equal(*at) {
					focus = journalCalendarTime(e, location)
					break
				}
			}
		}
	}
	start, end := periodBounds(focus, location, view)
	yearStart, yearEnd := periodBounds(focus, location, "year")
	monthStart, monthEnd := periodBounds(focus, location, "month")
	choices := map[string]JournalBrowsePeriod{}
	peers := map[time.Time]bool{}
	add := func(period string, when time.Time, title *string) {
		a, b := periodBounds(when, location, period)
		if period == view {
			peers[a] = true
		}
		if period == "month" && (a.Before(yearStart) || !a.Before(yearEnd)) {
			return
		}
		selectedWeekDay := view == "week" && period == "day" && a.Before(end) && b.After(start)
		if (period == "week" || period == "day") && (!a.Before(monthEnd) || !b.After(monthStart)) && !selectedWeekDay && !(period == view && !a.After(focus) && b.After(focus)) {
			return
		}
		id := fmt.Sprintf("%s:%s", period, a.UTC().Format(time.RFC3339))
		choice := choices[id]
		choice.Id, choice.Period, choice.Start, choice.End = id, JournalBrowsePeriodPeriod(period), a, b
		if title != nil {
			choice.Title = title
		}
		choices[id] = choice
	}
	recordingDays := map[string][]int{}
	seenDates := map[string]bool{}
	for _, record := range records {
		if entry := record.Entry; entry != nil && entry.Status != JournalEntryStatusFailed && journalEntryIsVisible(*entry, now) {
			local := journalCalendarTime(entry, location)
			date := local.Format(time.DateOnly)
			if !seenDates[date] {
				seenDates[date] = true
				month := local.Format("2006-01")
				recordingDays[month] = append(recordingDays[month], local.Day())
			}
			for _, period := range []string{"year", "month", "week", "day"} {
				var title *string
				if period == "day" {
					title = entry.Title
					if entry.Summary != nil {
						title = &entry.Summary.Title
					}
				}
				add(period, local, title)
			}
		}
		if summary := record.Summary; summary != nil && summary.Period != JournalSummaryPeriodEntry && summary.Period != JournalSummaryPeriodJournal {
			add(string(summary.Period), summary.Start.Add(summary.End.Sub(summary.Start)/2), &summary.Title)
		}
	}
	if view != "overview" {
		add(view, focus, nil)
	}
	for _, days := range recordingDays {
		sort.Ints(days)
	}
	result := JournalBrowse{RecordingDaysByMonth: &recordingDays, Focus: focus, TimeZone: location.String(), Periods: []JournalBrowsePeriod{}, Locations: []JournalEntry{}}
	if view == "overview" || view == "year" || view == "month" || view == "week" {
		for _, record := range records {
			entry := record.Entry
			if entry == nil || entry.Location == nil || !journalEntryIsVisible(*entry, now) {
				continue
			}
			local := journalCalendarTime(entry, location)
			if view != "overview" && (entry.Status != JournalEntryStatusReady || local.Before(start) || !local.Before(end)) {
				continue
			}
			result.Locations = append(result.Locations, JournalEntry{
				SchemaVersion: 1, Id: openapiUUID(entry.Id), RecordedAt: entry.RecordedAt,
				TimeZone: entry.TimeZone, ContentType: entry.ContentType, Status: JournalEntryStatus(entry.Status),
				Location: entry.Location, Title: journalRecordingTitle(entry), Transcript: []JournalTranscriptSegment{},
			})
		}
	}
	for _, choice := range choices {
		result.Periods = append(result.Periods, choice)
	}
	sort.Slice(result.Periods, func(i, j int) bool { return result.Periods[i].Start.After(result.Periods[j].Start) })
	for peer := range peers {
		if peer.Before(start) && (result.Previous == nil || peer.After(*result.Previous)) {
			value := peer
			result.Previous = &value
		}
		if peer.After(start) && (result.Next == nil || peer.Before(*result.Next)) {
			value := peer
			result.Next = &value
		}
	}
	return result, start, end
}

// Citation previews need only their cited segments. Unselected recordings do not
// acquire signed audio URLs or send their complete transcripts to the browser.
func journalBrowseSources(records []JournalStoredRecord, entries []JournalEntry, summaries []JournalSummary) []JournalEntry {
	loaded := map[string]bool{}
	for _, entry := range entries {
		loaded[entry.Id.String()] = len(entry.Transcript) > 0
		if entry.Summary != nil {
			summaries = append(summaries, *entry.Summary)
		}
	}
	needed := map[string]map[string]bool{}
	for _, summary := range summaries {
		for _, block := range summary.Blocks {
			for _, citation := range block.Citations {
				if loaded[citation.EntryId] {
					continue
				}
				if needed[citation.EntryId] == nil {
					needed[citation.EntryId] = map[string]bool{}
				}
				needed[citation.EntryId][citation.SegmentId] = true
			}
		}
	}
	result := []JournalEntry{}
	for _, record := range records {
		if record.Entry == nil {
			continue
		}
		segments := needed[record.Entry.Id]
		if len(segments) == 0 {
			continue
		}
		entry := journalEntryContent(*record.Entry)
		entry.Summary = nil
		entry.Transcript = []JournalTranscriptSegment{}
		for _, segment := range record.Entry.Transcript {
			if segments[segment.Id] {
				entry.Transcript = append(entry.Transcript, segment)
			}
		}
		result = append(result, entry)
	}
	return result
}
