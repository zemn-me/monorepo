package apiserver

import (
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const testWriteScopes = "journal_read journal_write"

func TestJournalInterview(t *testing.T) {
	s := newJournalMCPTestServer(t)
	client := oauthTestClient(t, s)
	form := oauthTestCodeForScope(t, s, client, strings.Repeat("x", 43), "")
	tokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, form.Encode(), ""), 200)
	if tokens["scope"] != testWriteScopes {
		t.Fatalf("default scope: %v", tokens["scope"])
	}
	session := journalMCPTestSession(t, s, tokens["access_token"].(string))
	prompt, err := session.GetPrompt(t.Context(), &mcp.GetPromptParams{Name: "journal_interview"})
	if err != nil || len(prompt.Messages) != 1 || prompt.Messages[0].Role != "user" {
		t.Fatalf("interview prompt: %v %v", prompt, err)
	}
	call := journalMCPCaller(t, session)
	first := interviewTurn{Speaker: "interviewer", Text: "What did the bell sound like?"}
	var receipt interviewReceipt
	call("start_interview", first, &receipt)
	if receipt.ID == "" || receipt.NextTurn != 2 {
		t.Fatalf("invalid receipt: %+v", receipt)
	}
	id := receipt.ID
	answer := interviewAppend{ID: id, Number: 2, interviewTurn: interviewTurn{Speaker: "user", Text: "Like a spoon on glass."}}
	gap := answer
	gap.Number++
	if !call("append_interview_turn", gap, nil).IsError {
		t.Fatal("accepted out-of-order turn")
	}
	current := &JournalLocation{Latitude: 0, Longitude: 0, AccuracyMeters: 12, CapturedAt: time.Now().UTC().Truncate(time.Second)}
	if !call("start_interview", interviewStart{interviewTurn: first, Place: "Example Town"}, nil).IsError {
		t.Fatal("started with an unmappable place")
	}
	for _, invalid := range []any{
		interviewPlace{ID: id, Place: "Example Town"},
		interviewPlace{ID: id, Location: &JournalLocation{Latitude: 91, CapturedAt: current.CapturedAt}},
		interviewPlace{ID: id, Location: &JournalLocation{Longitude: -181, CapturedAt: current.CapturedAt}},
		interviewPlace{ID: id, Location: &JournalLocation{AccuracyMeters: -1, CapturedAt: current.CapturedAt}},
		interviewPlace{ID: id, Location: &JournalLocation{AddressDerived: true, AccuracyMeters: 10, CapturedAt: current.CapturedAt}},
		interviewPlace{ID: id, Place: "Example Town", Location: &JournalLocation{AddressDerived: true, CapturedAt: current.CapturedAt}},
		map[string]any{"id": id, "location": map[string]any{"latitude": 0, "accuracyMeters": 12, "capturedAt": current.CapturedAt}},
	} {
		if !call("set_interview_place", invalid, nil).IsError {
			t.Fatalf("accepted invalid location: %+v", invalid)
		}
	}
	place := interviewPlace{ID: id, Place: "Example Town", Location: current}
	var saved interviewPlace
	call("set_interview_place", place, &saved)
	call("set_interview_place", place, &saved)
	if !call("set_interview_place", interviewPlace{ID: id, Place: "Elsewhere", Location: current}, nil).IsError {
		t.Fatal("overwrote saved place")
	}
	// Reproduce a pre-revision label-only record for the later amendment.
	for _, item := range s.ddb.(*oauthTestDDB).journal {
		if keyTableRecordWhen(item) == "TURN#"+id+"#PLACE" {
			delete(item, "Location")
			delete(item, "PlaceRevision")
		}
	}
	const invalidOffset = "2000-01-01T00:00:00+24:00"
	if !call("start_interview", map[string]any{"speaker": "user", "text": "On the record.", "modelTime": invalidOffset}, nil).IsError {
		t.Fatal("accepted an unencodable start time")
	}
	if !call("append_interview_turn", map[string]any{"id": id, "number": 2, "speaker": answer.Speaker, "text": answer.Text, "modelTime": invalidOffset}, nil).IsError {
		t.Fatal("accepted an unencodable append time")
	}
	if !call("set_interview_turn_time", map[string]any{"id": id, "number": 1, "modelTime": invalidOffset}, nil).IsError {
		t.Fatal("accepted an unencodable backfill time")
	}
	answer.ModelTime = ptr(time.Now().Add(-time.Hour).UTC().Truncate(time.Second))
	call("append_interview_turn", answer, &receipt)
	call("append_interview_turn", answer, &receipt)
	fill := interviewTurnTime{ID: id, Number: 1, ModelTime: answer.ModelTime.Add(-time.Minute)}
	var filled interviewTurnTime
	call("set_interview_turn_time", fill, &filled)
	call("set_interview_turn_time", fill, &filled)
	if !filled.ModelTime.Equal(fill.ModelTime) {
		t.Fatal("retry did not acknowledge the original time")
	}
	changedTime := answer
	changedTime.ModelTime = nil
	if !call("append_interview_turn", changedTime, nil).IsError {
		t.Fatal("retry omitted original time")
	}
	changedTime.ModelTime = ptr(answer.ModelTime.Add(-time.Second))
	if !call("append_interview_turn", changedTime, nil).IsError {
		t.Fatal("retry changed original time")
	}
	conflict := fill
	conflict.ModelTime = conflict.ModelTime.Add(time.Second)
	if !call("set_interview_turn_time", conflict, nil).IsError {
		t.Fatal("overwrote backfilled time")
	}
	conflict = fill
	conflict.Number = 2
	if !call("set_interview_turn_time", conflict, nil).IsError {
		t.Fatal("overwrote submitted time")
	}
	conflict.Number = 3
	if !call("set_interview_turn_time", conflict, nil).IsError {
		t.Fatal("filled nonexistent turn")
	}
	if receipt.NextTurn != 3 {
		t.Fatal("duplicated retry")
	}
	rewrite := answer
	rewrite.Text = "Changed"
	if !call("append_interview_turn", rewrite, nil).IsError {
		t.Fatal("changed words")
	}
	rewrite = answer
	rewrite.Speaker = "interviewer"
	if !call("append_interview_turn", rewrite, nil).IsError {
		t.Fatal("changed speaker")
	}
	for _, bad := range []interviewTurn{{Speaker: "system", Text: "not a speaker"}, {Speaker: "user", Text: "   "}, {Speaker: "user", Text: strings.Repeat("x", 16385)}} {
		if !call("start_interview", bad, nil).IsError {
			t.Fatal("accepted invalid first turn")
		}
	}

	for _, zone := range []string{"Europe/Unknown", "Factory", "./UTC", "posix/Europe/London", "Asia//Tokyo"} {
		if !call("start_interview", interviewStart{interviewTurn: first, TimeZone: zone}, nil).IsError {
			t.Fatalf("accepted invalid zone %q", zone)
		}
	}
	if !call("start_interview", interviewStart{interviewTurn: first, Location: &JournalLocation{Latitude: 91}}, nil).IsError {
		t.Fatal("accepted an invalid fix")
	}

	// The original connection can keep writing after token rotation.
	refresh := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {tokens["refresh_token"].(string)}, "client_id": {client}, "resource": {oauthURL(journalMCPPath)}}
	fresh := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, refresh.Encode(), ""), 200)
	if fresh["scope"] != testWriteScopes {
		t.Fatal("lost interview permission")
	}
	call = journalMCPCaller(t, journalMCPTestSession(t, s, fresh["access_token"].(string)))
	call("append_interview_turn", gap, &receipt)
	if !call("set_interview_turn_time", interviewTurnTime{ID: id, Number: 3, ModelTime: time.Now().Add(2 * time.Minute)}, nil).IsError {
		t.Fatal("accepted time later than receipt")
	}
	var newInterview interviewReceipt
	call("start_interview", interviewStart{interviewTurn: interviewTurn{Speaker: "user", Text: "A different day."}, ModelTime: answer.ModelTime}, &newInterview)
	var direct journalMCPEntry
	call("get_journal_entry", journalMCPTranscriptArgs{ID: newInterview.ID}, &direct)
	if len(direct.Conversation) != 1 || !equalInterviewModelTime(direct.Conversation[0].ModelTime, answer.ModelTime) {
		t.Fatal("first turn original time missing")
	}
	if newInterview.ID == id || newInterview.NextTurn != 2 {
		t.Fatal("reused prior interview")
	}
	fix := &JournalLocation{Latitude: 50.7, Longitude: -3.1, AccuracyMeters: 15, CapturedAt: time.Now().Add(-time.Hour).UTC().Truncate(time.Second)}
	if !call("set_interview_place", map[string]any{"id": newInterview.ID, "location": map[string]any{"latitude": 50.7, "longitude": -3.1, "accuracyMeters": 15, "capturedAt": invalidOffset}}, nil).IsError {
		t.Fatal("accepted an unencodable location capture time")
	}
	located := interviewPlace{ID: newInterview.ID, Location: fix}
	call("set_interview_place", located, &saved)
	call("set_interview_place", located, &saved)
	changed := *fix
	changed.Latitude++
	if !call("set_interview_place", interviewPlace{ID: newInterview.ID, Location: &changed}, nil).IsError {
		t.Fatal("changed historical fix")
	}
	var locatedEntry journalMCPEntry
	call("get_journal_entry", journalMCPTranscriptArgs{ID: newInterview.ID}, &locatedEntry)
	if !equalInterviewFix(locatedEntry.Location, fix) || !equalInterviewFix(locatedEntry.interviewRecord("test").Entry.Location, fix) {
		t.Fatal("historical fix not exposed")
	}
	if len(locatedEntry.Conversation) != 1 || !equalInterviewModelTime(locatedEntry.Conversation[0].ModelTime, answer.ModelTime) {
		t.Fatal("historical fix changed first turn original time")
	}
	var results journalMCPSearchResult
	call("search_journal", map[string]any{"query": "bell"}, &results)
	if len(results.Entries) != 1 || results.Entries[0].ID != id || !strings.Contains(results.Entries[0].Excerpt, "interviewer:") {
		t.Fatalf("search: %+v", results)
	}
	var entry journalMCPEntry
	call("get_journal_entry", journalMCPTranscriptArgs{ID: id}, &entry)
	if entry.Place != place.Place || entry.Title == nil || !strings.Contains(*entry.Title, place.Place) || entry.ClientID != client || len(entry.Transcript) != 0 || len(entry.Conversation) != 3 || entry.Conversation[0].interviewTurn != first || entry.Conversation[1].interviewTurn != answer.interviewTurn {
		t.Fatalf("conversation: %+v", entry)
	}

	if !entry.Conversation[0].SavedAt.Equal(entry.RecordedAt) || !entry.Conversation[1].SavedAt.After(entry.RecordedAt) {
		t.Fatalf("expected each turn’s original save time: %+v", entry.Conversation)
	}
	if !equalInterviewModelTime(entry.Conversation[0].ModelTime, &fill.ModelTime) || !equalInterviewModelTime(entry.Conversation[1].ModelTime, answer.ModelTime) || entry.Conversation[2].ModelTime != nil {
		t.Fatalf("original times: %+v", entry.Conversation)
	}
	record := entry.interviewRecord("test")
	for i, turn := range entry.Conversation {
		savedAt := record.Entry.Transcript[i].SavedAt
		if turn.SavedAt.IsZero() || savedAt == nil || !savedAt.Equal(turn.SavedAt) || !equalInterviewModelTime(record.Entry.Transcript[i].ModelTime, turn.ModelTime) {
			t.Fatalf("turn %d timestamp: %+v", i+1, savedAt)
		}
	}

	// Add a verified address pin without resubmitting the saved place.
	if entry.PlaceRevision != 1 || entry.Location != nil {
		t.Fatal("missing initial place revision")
	}
	pin := *fix
	pin.AddressDerived = true
	amend := interviewPlace{ID: id, ExpectedRevision: entry.PlaceRevision, Location: &pin}
	call("set_interview_place", amend, &saved)
	call("set_interview_place", amend, &saved)
	if saved.Place != place.Place || !equalInterviewFix(saved.Location, &pin) {
		t.Fatal("amendment lost the saved address or pin")
	}
	if !call("set_interview_place", interviewPlace{ID: id, ExpectedRevision: 1, Place: "Stale", Location: current}, nil).IsError {
		t.Fatal("competing edit replaced the pin")
	}
	var amended journalMCPEntry
	call("get_journal_entry", journalMCPTranscriptArgs{ID: id}, &amended)
	if amended.PlaceRevision != 2 || amended.Place != place.Place || !equalInterviewFix(amended.interviewRecord("test").Entry.Location, &pin) || len(amended.Conversation) != 3 {
		t.Fatal("amended location missing from journal")
	}
	if !call("set_interview_place", interviewPlace{ID: id, ExpectedRevision: 2, Place: "Moved"}, nil).IsError {
		t.Fatal("retained unrelated pin on a corrected address")
	}
	changed.AddressDerived = true
	call("set_interview_place", interviewPlace{ID: id, ExpectedRevision: 2, Place: "Corrected", Location: &changed}, &saved)
	call("set_interview_place", amend, &saved)
	var latest journalMCPEntry
	call("get_journal_entry", journalMCPTranscriptArgs{ID: id}, &latest)
	if latest.PlaceRevision != 3 || latest.Place != "Corrected" || !equalInterviewFix(latest.Location, &changed) {
		t.Fatal("retry reverted a later correction")
	}
	var atStart interviewReceipt
	call("start_interview", interviewStart{interviewTurn: first, Place: "Initial", Location: current}, &atStart)
	call("set_interview_place", interviewPlace{ID: atStart.ID, ExpectedRevision: 1, Place: "Revised", Location: current}, &saved)
	var revised journalMCPEntry
	call("get_journal_entry", journalMCPTranscriptArgs{ID: atStart.ID}, &revised)
	if revised.Place != "Revised" || revised.PlaceRevision != 2 || revised.Conversation[0].interviewTurn != first {
		t.Fatal("failed to correct a place supplied on the first turn")
	}

	// Leave a separate interview unlocated so a conflicting #PLACE row cannot
	// mask a missing original-grant authorisation check.
	var unlocated interviewReceipt
	call("start_interview", interviewTurn{Speaker: "user", Text: "Another day."}, &unlocated)

	// Reconsenting allows the same client to reference history but never write into it.
	again := func(client string) *mcp.ClientSession {
		form := oauthTestCodeForScope(t, s, client, strings.Repeat("z", 43), testWriteScopes)
		tokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, form.Encode(), ""), 200)
		return journalMCPTestSession(t, s, tokens["access_token"].(string))
	}
	reconnected := journalMCPCaller(t, again(client))
	if !reconnected("set_interview_place", interviewPlace{ID: id, ExpectedRevision: 3, Location: fix}, nil).IsError {
		t.Fatal("new grant amended a saved place")
	}
	if !reconnected("set_interview_place", interviewPlace{ID: unlocated.ID, Place: "Elsewhere", Location: current}, nil).IsError {
		t.Fatal("new grant located an existing interview")
	}
	if !reconnected("set_interview_place", interviewPlace{ID: unlocated.ID, Location: fix}, nil).IsError {
		t.Fatal("new grant supplied a historical fix")
	}
	if !reconnected("set_interview_turn_time", interviewTurnTime{ID: id, Number: 3, ModelTime: fill.ModelTime}, nil).IsError {
		t.Fatal("new grant filled time")
	}
	var past journalMCPEntry
	reconnected("get_journal_entry", journalMCPTranscriptArgs{ID: id}, &past)
	if len(past.Conversation) != 3 {
		t.Fatal("missing history")
	}
	gap.Number = 4
	if !reconnected("append_interview_turn", gap, nil).IsError {
		t.Fatal("a new grant could write into an old transcript")
	}
	for _, other := range []*mcp.ClientSession{again(oauthTestClient(t, s)), journalMCPTestSession(t, s, journalMCPTestToken(t, s, journalMCPTestClaims()))} {
		restricted := journalMCPCaller(t, other)
		var found journalMCPSearchResult
		restricted("search_journal", map[string]any{"query": "bell"}, &found)
		if len(found.Entries) != 0 || !restricted("get_journal_entry", journalMCPTranscriptArgs{ID: id}, nil).IsError {
			t.Fatal("interview disclosed outside its client")
		}
		result, err := other.CallTool(t.Context(), &mcp.CallToolParams{Name: "append_interview_turn", Arguments: gap})
		if err == nil && !result.IsError {
			t.Fatal("other client could append")
		}
	}
}

func TestJournalInterviewBatch(t *testing.T) {
	s := newJournalMCPTestServer(t)
	client := oauthTestClient(t, s)
	form := oauthTestCodeForScope(t, s, client, strings.Repeat("x", 43), testWriteScopes)
	tokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, form.Encode(), ""), 200)
	call := journalMCPCaller(t, journalMCPTestSession(t, s, tokens["access_token"].(string)))
	var receipt interviewReceipt
	call("start_interview", interviewTurn{Speaker: "user", Text: "First."}, &receipt)
	id := receipt.ID
	first := interviewBatchTurn{
		interviewTurn: interviewTurn{Speaker: "interviewer", Text: "Second."},
		ModelTime:     ptr(time.Now().Add(-time.Hour).UTC().Truncate(time.Second)),
	}
	second := interviewBatchTurn{interviewTurn: interviewTurn{Speaker: "user", Text: "Third."}}
	batch := interviewBatch{ID: id, Number: 2, Turns: []interviewBatchTurn{first, second}}
	gap := batch
	gap.Number = 3
	if !call("append_interview_turns", gap, nil).IsError {
		t.Fatal("accepted a gap")
	}
	invalid := interviewBatch{ID: id, Number: 2, Turns: []interviewBatchTurn{first, {interviewTurn: interviewTurn{Speaker: "system", Text: "Invalid."}}}}
	if !call("append_interview_turns", invalid, nil).IsError {
		t.Fatal("accepted an invalid turn")
	}
	if !call("append_interview_turns", map[string]any{
		"id": id, "number": 2, "turns": []any{first, map[string]any{
			"speaker": "user", "text": "Invalid timestamp.", "modelTime": "2000-01-01T00:00:00+24:00",
		}},
	}, nil).IsError {
		t.Fatal("accepted an unencodable timestamp in a batch")
	}
	var entry journalMCPEntry
	call("get_journal_entry", journalMCPTranscriptArgs{ID: id}, &entry)
	if len(entry.Conversation) != 1 {
		t.Fatal("invalid batch partially saved")
	}
	call("append_interview_turns", batch, &receipt)
	if receipt.NextTurn != 4 {
		t.Fatalf("unexpected receipt: %+v", receipt)
	}
	call("get_journal_entry", journalMCPTranscriptArgs{ID: id}, &entry)
	if len(entry.Conversation) != 3 || entry.Conversation[1].interviewTurn != first.interviewTurn || entry.Conversation[2].interviewTurn != second.interviewTurn || !equalInterviewModelTime(entry.Conversation[1].ModelTime, first.ModelTime) || entry.Conversation[2].ModelTime != nil {
		t.Fatalf("unexpected conversation: %+v", entry.Conversation)
	}
	original := entry.Conversation[1].SavedAt
	secondReceipt := entry.Conversation[2].SavedAt
	call("append_interview_turns", batch, &receipt)
	if receipt.NextTurn != 4 {
		t.Fatal("incorrect retry receipt")
	}
	conflict := interviewBatch{ID: id, Number: 3, Turns: []interviewBatchTurn{
		{interviewTurn: interviewTurn{Speaker: "user", Text: "Changed."}},
		{interviewTurn: interviewTurn{Speaker: "interviewer", Text: "Not saved."}},
	}}
	if !call("append_interview_turns", conflict, nil).IsError {
		t.Fatal("accepted conflicting replay")
	}
	for _, changedTime := range []*time.Time{nil, ptr(first.ModelTime.Add(-time.Second))} {
		changed := first
		changed.ModelTime = changedTime
		if !call("append_interview_turns", interviewBatch{ID: id, Number: 2, Turns: []interviewBatchTurn{changed, second}}, nil).IsError {
			t.Fatal("accepted changed or omitted original time")
		}
	}
	changed := second
	changed.ModelTime = first.ModelTime
	if !call("append_interview_turns", interviewBatch{ID: id, Number: 3, Turns: []interviewBatchTurn{changed, conflict.Turns[1]}}, nil).IsError {
		t.Fatal("accepted an original time on a previously untimed turn")
	}
	entry = journalMCPEntry{}
	call("get_journal_entry", journalMCPTranscriptArgs{ID: id}, &entry)
	if len(entry.Conversation) != 3 || !entry.Conversation[1].SavedAt.Equal(original) || !entry.Conversation[2].SavedAt.Equal(secondReceipt) || !equalInterviewModelTime(entry.Conversation[1].ModelTime, first.ModelTime) || entry.Conversation[2].ModelTime != nil {
		t.Fatal("retry or conflict changed stored turns")
	}
	fill := interviewTurnTime{ID: id, Number: 3, ModelTime: first.ModelTime.Add(time.Minute)}
	var filled interviewTurnTime
	call("set_interview_turn_time", fill, &filled)
	fourth := interviewBatchTurn{
		interviewTurn: interviewTurn{Speaker: "interviewer", Text: "Fourth."},
		ModelTime:     ptr(fill.ModelTime.Add(time.Minute)),
	}
	call("append_interview_turns", interviewBatch{ID: id, Number: 3, Turns: []interviewBatchTurn{second, fourth}}, &receipt)
	if receipt.NextTurn != 5 {
		t.Fatal("overlapping retry did not append its missing suffix")
	}
	entry = journalMCPEntry{}
	call("get_journal_entry", journalMCPTranscriptArgs{ID: id}, &entry)
	if len(entry.Conversation) != 4 || entry.Conversation[3].interviewTurn != fourth.interviewTurn || !equalInterviewModelTime(entry.Conversation[3].ModelTime, fourth.ModelTime) || !equalInterviewModelTime(entry.Conversation[2].ModelTime, &fill.ModelTime) || !entry.Conversation[2].SavedAt.Equal(secondReceipt) {
		t.Fatalf("unexpected overlapping replay: %+v", entry.Conversation)
	}
	otherForm := oauthTestCodeForScope(t, s, client, strings.Repeat("z", 43), testWriteScopes)
	otherTokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, otherForm.Encode(), ""), 200)
	other := journalMCPCaller(t, journalMCPTestSession(t, s, otherTokens["access_token"].(string)))
	if !other("append_interview_turns", interviewBatch{ID: id, Number: 5, Turns: []interviewBatchTurn{second}}, nil).IsError {
		t.Fatal("a new grant could append to an existing transcript")
	}
}

func TestJournalReadIncludesInterviews(t *testing.T) {
	s := newJournalMCPTestServer(t)
	client := oauthTestClient(t, s)
	code := oauthTestCode(t, s, client, strings.Repeat("q", 43))
	code.Set("scope", testWriteScopes)
	oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, code.Encode(), ""), 400)
	code.Del("scope")
	tokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, code.Encode(), ""), 200)
	refresh := url.Values{"grant_type": {"refresh_token"}, "scope": {testWriteScopes}, "refresh_token": {tokens["refresh_token"].(string)}, "client_id": {client}, "resource": {oauthURL(journalMCPPath)}}
	oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, refresh.Encode(), ""), 400)
	refresh.Del("scope")
	renewed := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, refresh.Encode(), ""), 200)
	if tokens["scope"] != "journal_read" || renewed["scope"] != "journal_read" {
		t.Fatal("unexpected change to issued scope")
	}
	session := journalMCPTestSession(t, s, tokens["access_token"].(string))
	var receipt interviewReceipt
	journalMCPCaller(t, session)("start_interview", interviewTurn{Speaker: "user", Text: "On the record."}, &receipt)
	if receipt.ID == "" {
		t.Fatal("missing interview receipt")
	}
}
