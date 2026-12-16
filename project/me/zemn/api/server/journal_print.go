package apiserver

import (
	"strings"
	"time"
)

func printCharacterWidth(r rune) int {
	if r > 255 {
		return 2
	}
	return 1
}

// Both the bindery's page count and the reader's pages use this same setting:
// fourteen lines per page, with room for 30 Latin or 15 wide characters per line.
func journalPrintPages(entry *JournalStoredEntry, emit func([]string)) int {
	var lines []string
	lineCount := 0
	var line []rune
	width, count := 0, 0
	finishLine := func() {
		if emit != nil {
			lines = append(lines, string(line))
		}
		lineCount++
		line, width = line[:0], 0
		if lineCount == 14 {
			lineCount = 0
			if emit != nil {
				emit(lines)
			}
			lines = nil
			count++
		}
	}
	for _, segment := range entry.Transcript {
		for _, word := range strings.Fields(segment.Text) {
			size := 0
			for _, r := range word {
				size += printCharacterWidth(r)
			}
			if width > 0 {
				if width+1+size > 30 {
					finishLine()
				} else {
					line = append(line, ' ')
					width++
				}
			}
			for _, r := range word {
				units := printCharacterWidth(r)
				if width+units > 30 {
					finishLine()
				}
				line = append(line, r)
				width += units
			}
		}
	}
	if width > 0 {
		finishLine()
	}
	if lineCount > 0 {
		if emit != nil {
			emit(lines)
		}
		count++
	}
	// Each recording begins on a fresh spread so its title applies to both pages.
	if count%2 != 0 {
		if emit != nil {
			emit([]string{})
		}
		count++
	}
	return count
}

func printedJournal(records []JournalStoredRecord, calendar JournalBrowse, view string, start, end time.Time) GetJournal200JSONResponse {
	zone, _ := time.LoadLocation(calendar.TimeZone)
	browse := JournalBrowse{TimeZone: calendar.TimeZone, Focus: calendar.Focus, Periods: []JournalBrowsePeriod{}, Sources: []JournalEntry{}, Locations: []JournalEntry{}}
	days := map[string]int{}
	printed := []JournalPrintedEntry{}
	for _, record := range records {
		entry := record.Entry
		if entry == nil || entry.Status != JournalEntryStatusReady {
			continue
		}
		if view == "overview" {
			if n := journalPrintPages(entry, nil); n > 0 {
				days[entry.RecordedAt.In(zone).Format(time.DateOnly)] += n
			}
			continue
		}
		if entry.RecordedAt.Before(start) || !entry.RecordedAt.Before(end) {
			continue
		}
		book := JournalPrintedEntry{RecordedAt: entry.RecordedAt}
		if title := journalRecordingTitle(entry); title != nil {
			book.Title = *title
		}
		journalPrintPages(entry, func(page []string) { book.Pages = append(book.Pages, page) })
		if len(book.Pages) > 0 {
			printed = append(printed, book)
		}
	}
	if view == "overview" {
		browse.PrintedDays = &days
	} else {
		browse.PrintedEntries = &printed
	}
	return GetJournal200JSONResponse{Browse: &browse, Entries: []JournalEntry{}, Summaries: []JournalSummary{}}
}
