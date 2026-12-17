package apiserver

import (
	"encoding/json"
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

// Preserve the page counts and facing leaves of books already bound by the
// deployed calendar-based client. The volumes client lays out its own pages.
func legacyPrintedJournal(records []JournalStoredRecord, calendar JournalBrowse, view string, start, end time.Time) GetJournalResponseObject {
	result := volumeResponse(calendar.Focus, calendar.TimeZone)
	zone, _ := time.LoadLocation(calendar.TimeZone)
	days := map[string]int{}
	printed := []JournalPrintedEntry{}
	// Encoded entry strings account for the second layer of escaping in the
	// Lambda proxy response. Reserve room for its headers and JSON envelope.
	remaining := (6 << 20) - (16 << 10)
	charge := func(value any) error {
		wire, err := json.Marshal(value)
		if err != nil {
			return err
		}
		proxy, _ := json.Marshal(string(wire))
		remaining -= len(proxy) + 1
		return nil
	}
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
		var pages [][]string
		if journalPrintPages(entry, func(page []string) { pages = append(pages, page) }) == 0 {
			continue
		}
		book := journalPrintRecord(entry)
		book.Paragraphs = []string{}
		book.Pages = &pages
		if err := charge(book); err != nil {
			return GetJournal409Response{}
		}
		if remaining < 0 {
			return GetJournal413Response{}
		}
		printed = append(printed, book)
	}
	if view == "overview" {
		if err := charge(days); err != nil {
			return GetJournal409Response{}
		}
		if remaining < 0 {
			return GetJournal413Response{}
		}
		result.Browse.PrintedDays = &days
	} else {
		result.Browse.PrintedEntries = &printed
	}
	return result
}
