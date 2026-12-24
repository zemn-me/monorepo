package apiserver

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

// The pickup revision covers the heading and source text, including portions
// outside the selected slice. Curation fingerprints have a separate lifetime.
func journalPrintRecord(entry *JournalStoredEntry) JournalPrintedEntry {
	book := JournalPrintedEntry{Id: entry.Id, RecordedAt: entry.RecordedAt}
	if title := journalRecordingTitle(entry); title != nil {
		book.Title = *title
	}
	data, _ := json.Marshal(struct {
		Title      string
		Summary    string
		Transcript []JournalTranscriptSegment
	}{book.Title, plainSummaryText(entry.Summary), entry.Transcript})
	book.Revision = fmt.Sprintf("%x", sha256.Sum256(data))
	return book
}

func journalMeasurement(entry *JournalStoredEntry, record JournalPrintedEntry) JournalPrintMeasure {
	measure := JournalPrintMeasure{WordRuns: [][]int{}, Revision: record.Revision, Id: record.Id, RecordedAt: record.RecordedAt}
	for _, segment := range entry.Transcript {
		measure.WordRuns = append(measure.WordRuns, printWordRuns(segment.Text)...)
	}
	if summary := printWordRuns(plainSummaryText(entry.Summary)); len(summary) > 0 {
		measure.SummaryWordRuns = &summary
	}
	return measure
}

func printWordRuns(text string) [][]int {
	var words [][]int
	for _, word := range strings.Fields(text) {
		var runs []int
		for _, r := range word {
			unit := 1
			if r > 255 {
				unit = -1
			}
			last := len(runs) - 1
			if last < 0 || (runs[last] > 0) != (unit > 0) {
				runs = append(runs, unit)
			} else {
				runs[last] += unit
			}
		}
		words = append(words, runs)
	}
	return words
}

// Validate the same summary blocks as the journal UI, even when their evidence
// is on a different shelf. Only the selected records enter the print response.
func (s *Server) publishedPrintRecords(ctx context.Context, subject string, selected []JournalStoredRecord) ([]JournalStoredRecord, error) {
	generation, _, err := s.loadPublishedGeneration(ctx)
	if err != nil {
		return nil, err
	}
	present, cited := map[string]bool{}, map[string]bool{}
	collect := func(blocks []JournalSummaryBlock) {
		for _, block := range blocks {
			for _, citation := range block.Citations {
				cited[citation.EntryId] = true
			}
		}
	}
	for _, record := range selected {
		if entry := record.Entry; entry != nil {
			present[entry.Id] = true
			if entry.Summary != nil {
				collect(entry.Summary.Blocks)
			}
		}
	}
	// A surviving member can carry the day's summary after a deletion.
	needed := map[string]bool{}
	for _, ids := range generation.Days {
		for _, id := range ids {
			if present[id] {
				needed[ids[0]] = true
				break
			}
		}
	}
	for _, analysis := range generation.Result.Entries {
		if present[analysis.EntryId.String()] || needed[analysis.EntryId.String()] {
			collect(analysis.Blocks)
		}
	}
	for id := range present {
		delete(cited, id)
	}
	evidence, err := s.journalSourceRecords(ctx, subject, cited, false)
	if err != nil {
		return nil, err
	}
	records := append(selected, evidence...)
	validated := applyJournalGeneration(records, validatePublishedGeneration(generation, records))
	return validated[:len(selected)], nil
}

type inventoryDigest [sha256.Size]byte

func (digest inventoryDigest) add(edition JournalPrintedEntry) inventoryDigest {
	encoded, _ := json.Marshal(edition)
	return sha256.Sum256(append(digest[:], encoded...))
}

func volumeResponse(focus time.Time, zone string) GetJournal200JSONResponse {
	browse := JournalBrowse{TimeZone: zone, Focus: focus, Periods: []JournalBrowsePeriod{}, Sources: []JournalEntry{}, Locations: []JournalEntry{}}
	return GetJournal200JSONResponse{Browse: &browse, Entries: []JournalEntry{}, Summaries: []JournalSummary{}}
}

func readyRecordings(records []JournalStoredRecord) []*JournalStoredEntry {
	var entries []*JournalStoredEntry
	for _, record := range records {
		if record.Entry != nil && record.Entry.Status == JournalEntryStatusReady {
			entries = append(entries, record.Entry)
		}
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Id < entries[j].Id })
	return entries
}

// Accumulate in immutable storage-key order so a recording date correction
// cannot move an item behind a continuation. The client publishes only a
// complete inventory whose final digest matches the initial snapshot.
func inventoryPage(result GetJournal200JSONResponse, entries []*JournalStoredEntry, editions map[string]JournalPrintedEntry, digest inventoryDigest, nextID, revision string) GetJournalResponseObject {
	inventory := []JournalPrintMeasure{}
	result.Browse.InventoryRevision = &revision
	result.Browse.PrintInventory = &inventory
	remaining := 512 * 1024
	var consumed string
	for _, entry := range entries {
		edition, ok := editions[entry.Id]
		if !ok {
			edition = journalPrintRecord(entry)
		}
		measure := journalMeasurement(entry, edition)
		if len(measure.WordRuns) > 0 || measure.SummaryWordRuns != nil {
			encoded, _ := json.Marshal(measure)
			if len(inventory) > 0 && len(encoded)+1 > remaining {
				nextID = consumed
				break
			}
			inventory = append(inventory, measure)
			remaining -= len(encoded) + 1
		}
		consumed = entry.Id
		digest = digest.add(edition)
	}
	if nextID != "" {
		cursor := strings.Join([]string{nextID, hex.EncodeToString(digest[:]), result.Browse.TimeZone, result.Browse.Focus.Format(time.RFC3339Nano)}, "~")
		result.Browse.NextInventory = &cursor
	} else if hex.EncodeToString(digest[:]) != revision {
		return GetJournal409Response{}
	}
	return result
}

func journalManifest(entries []*JournalStoredEntry, zone string) (inventoryDigest, string, map[string]JournalPrintedEntry) {
	seed := inventoryDigest(sha256.Sum256([]byte(zone)))
	manifest := seed
	editions := make(map[string]JournalPrintedEntry, len(entries))
	for _, entry := range entries {
		edition := journalPrintRecord(entry)
		editions[entry.Id] = edition
		manifest = manifest.add(edition)
	}
	return seed, hex.EncodeToString(manifest[:]), editions
}

func printedJournal(records []JournalStoredRecord, params GetJournalParams, now time.Time) GetJournalResponseObject {
	focus, zone := journalFocus(records, now)
	result := volumeResponse(focus, zone.String())
	browse := result.Browse
	entries := readyRecordings(records)
	seed, revision, editions := journalManifest(entries, browse.TimeZone)
	if params.InventoryRevision != nil && *params.InventoryRevision != revision {
		return GetJournal409Response{}
	}
	return inventoryPage(result, entries, editions, seed, "", revision)
}

// A full recording can approach the DynamoDB item limit. Keep both storage
// work and the size of the JSON response bounded on every continuation.
const pickupReadLimit = 4

func selectedJournalVolume(records []JournalStoredRecord, params GetJournalParams) GetJournalResponseObject {
	entries := make(map[string]*JournalStoredEntry, len(records))
	for _, record := range records {
		if entry := record.Entry; entry != nil && entry.Status == JournalEntryStatusReady {
			entries[entry.Id] = entry
		}
	}
	// Leave room for the response envelope and Lambda proxy JSON escaping.
	const targetBytes = 512 << 10
	const maxEntryBytes = 2 << 20
	bytesUsed := 0
	focus, zone := journalFocus(records, time.Now().UTC())
	result := volumeResponse(focus, zone.String())
	printed := []JournalPrintedEntry{}
	for index, recording := range *params.RecordingIds {
		id := recording.String()
		if index == pickupReadLimit {
			result.Browse.NextRecording = &id
			break
		}
		entry := entries[id]
		if entry == nil {
			return GetJournal409Response{}
		}
		from, until := 0, -1
		if index == 0 {
			from = *params.FirstCharacter
		}
		if index == len(*params.RecordingIds)-1 {
			until = *params.EndCharacter
		}
		segments := entry.Transcript
		if params.IncludeSummaries != nil && *params.IncludeSummaries {
			segments = append([]JournalTranscriptSegment{{Text: plainSummaryText(entry.Summary)}}, segments...)
		}
		paragraphs, valid := transcriptRange(segments, from, until)
		if !valid {
			return GetJournal409Response{}
		}
		book := journalPrintRecord(entry)
		book.Paragraphs = paragraphs
		encoded, err := json.Marshal(book)
		if err != nil {
			return GetJournal409Response{}
		}
		if len(printed) > 0 && bytesUsed+len(encoded)+1 > targetBytes {
			result.Browse.NextRecording = &id
			break
		}
		if len(encoded) > maxEntryBytes {
			// The printer lays out words, so a pathological whitespace run
			// need not make an otherwise ordinary volume too large to pick up.
			for i, p := range book.Paragraphs {
				book.Paragraphs[i] = strings.Join(strings.Fields(p), " ")
			}
			encoded, err = json.Marshal(book)
			if err != nil || len(encoded) > maxEntryBytes {
				return GetJournal413Response{}
			}
		}
		printed = append(printed, book)
		bytesUsed += len(encoded) + 1
	}
	result.Browse.PrintedEntries = &printed
	return result
}

// Offsets address text, independent of the client's font, paper or line breaks.
func transcriptRange(segments []JournalTranscriptSegment, from, until int) ([]string, bool) {
	if until >= 0 && from > until {
		return nil, false
	}
	paragraphs := []string{}
	position := 0
	for _, segment := range segments {
		startByte, endByte := -1, 0
		for offset, r := range segment.Text {
			if until >= 0 && position >= until {
				break
			}
			if unicode.IsSpace(r) {
				continue
			}
			if position >= from {
				if startByte < 0 {
					startByte = offset
				}
				endByte = offset + utf8.RuneLen(r)
			}
			position++
		}
		if startByte >= 0 {
			paragraphs = append(paragraphs, segment.Text[startByte:endByte])
		}
		if until >= 0 && position >= until {
			break
		}
	}
	return paragraphs, position >= from && (until < 0 || position >= until)
}
