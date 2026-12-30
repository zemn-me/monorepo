package apiserver

import (
	"net/url"
	"strings"
	"testing"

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
	place := interviewPlace{ID: id, Place: "Example Town"}
	var saved interviewPlace
	call("set_interview_place", place, &saved)
	call("set_interview_place", place, &saved)
	if !call("set_interview_place", interviewPlace{ID: id, Place: "Elsewhere"}, nil).IsError {
		t.Fatal("overwrote saved place")
	}
	call("append_interview_turn", answer, &receipt)
	call("append_interview_turn", answer, &receipt)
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
	var newInterview interviewReceipt
	call("start_interview", interviewTurn{Speaker: "user", Text: "A different day."}, &newInterview)
	if newInterview.ID == id || newInterview.NextTurn != 2 {
		t.Fatal("reused prior interview")
	}
	var results journalMCPSearchResult
	call("search_journal", map[string]any{"query": "bell"}, &results)
	if len(results.Entries) != 1 || results.Entries[0].ID != id || !strings.Contains(results.Entries[0].Excerpt, "interviewer:") {
		t.Fatalf("search: %+v", results)
	}
	var entry journalMCPEntry
	call("get_journal_entry", journalMCPTranscriptArgs{ID: id}, &entry)
	if entry.Title == nil || !strings.Contains(*entry.Title, place.Place) || entry.ClientID != client || len(entry.Transcript) != 0 || len(entry.Conversation) != 3 || entry.Conversation[0].interviewTurn != first || entry.Conversation[1].interviewTurn != answer.interviewTurn {
		t.Fatalf("conversation: %+v", entry)
	}

	if !entry.Conversation[0].SavedAt.Equal(entry.RecordedAt) || !entry.Conversation[1].SavedAt.After(entry.RecordedAt) {
		t.Fatalf("expected each turn’s original save time: %+v", entry.Conversation)
	}
	record := entry.interviewRecord("test")
	for i, turn := range entry.Conversation {
		savedAt := record.Entry.Transcript[i].SavedAt
		if turn.SavedAt.IsZero() || savedAt == nil || !savedAt.Equal(turn.SavedAt) {
			t.Fatalf("turn %d timestamp: %+v", i+1, savedAt)
		}
	}

	// Reconsenting allows the same client to reference history but never write into it.
	again := func(client string) *mcp.ClientSession {
		form := oauthTestCodeForScope(t, s, client, strings.Repeat("z", 43), testWriteScopes)
		tokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, form.Encode(), ""), 200)
		return journalMCPTestSession(t, s, tokens["access_token"].(string))
	}
	reconnected := journalMCPCaller(t, again(client))
	if !reconnected("set_interview_place", interviewPlace{ID: newInterview.ID, Place: "Elsewhere"}, nil).IsError {
		t.Fatal("new grant located an existing interview")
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
	first := interviewTurn{Speaker: "interviewer", Text: "Second."}
	second := interviewTurn{Speaker: "user", Text: "Third."}
	batch := interviewBatch{ID: id, Number: 2, Turns: []interviewTurn{first, second}}
	gap := batch
	gap.Number = 3
	if !call("append_interview_turns", gap, nil).IsError {
		t.Fatal("accepted a gap")
	}
	invalid := interviewBatch{ID: id, Number: 2, Turns: []interviewTurn{first, {Speaker: "system", Text: "Invalid."}}}
	if !call("append_interview_turns", invalid, nil).IsError {
		t.Fatal("accepted an invalid turn")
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
	if len(entry.Conversation) != 3 || entry.Conversation[1].interviewTurn != first || entry.Conversation[2].interviewTurn != second {
		t.Fatalf("unexpected conversation: %+v", entry.Conversation)
	}
	original := entry.Conversation[1].SavedAt
	call("append_interview_turns", batch, &receipt)
	if receipt.NextTurn != 4 {
		t.Fatal("incorrect retry receipt")
	}
	conflict := interviewBatch{ID: id, Number: 3, Turns: []interviewTurn{{Speaker: "user", Text: "Changed."}, {Speaker: "interviewer", Text: "Not saved."}}}
	if !call("append_interview_turns", conflict, nil).IsError {
		t.Fatal("accepted conflicting replay")
	}
	entry = journalMCPEntry{}
	call("get_journal_entry", journalMCPTranscriptArgs{ID: id}, &entry)
	if len(entry.Conversation) != 3 || !entry.Conversation[1].SavedAt.Equal(original) {
		t.Fatal("retry or conflict changed stored turns")
	}
	fourth := interviewTurn{Speaker: "interviewer", Text: "Fourth."}
	call("append_interview_turns", interviewBatch{ID: id, Number: 3, Turns: []interviewTurn{second, fourth}}, &receipt)
	if receipt.NextTurn != 5 {
		t.Fatal("overlapping retry did not append its missing suffix")
	}
	entry = journalMCPEntry{}
	call("get_journal_entry", journalMCPTranscriptArgs{ID: id}, &entry)
	if len(entry.Conversation) != 4 || entry.Conversation[3].interviewTurn != fourth {
		t.Fatalf("unexpected overlapping replay: %+v", entry.Conversation)
	}
	otherForm := oauthTestCodeForScope(t, s, client, strings.Repeat("z", 43), testWriteScopes)
	otherTokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, otherForm.Encode(), ""), 200)
	other := journalMCPCaller(t, journalMCPTestSession(t, s, otherTokens["access_token"].(string)))
	if !other("append_interview_turns", interviewBatch{ID: id, Number: 5, Turns: []interviewTurn{second}}, nil).IsError {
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
