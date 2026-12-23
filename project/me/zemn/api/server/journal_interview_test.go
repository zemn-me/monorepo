package apiserver

import (
	"context"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/zemn-me/monorepo/project/me/zemn/api/server/auth"
)

const testInterviewScopes = "journal_read journal_interview"

func TestJournalInterview(t *testing.T) {
	s := newJournalMCPTestServer(t)
	client := oauthTestClient(t, s)
	form := oauthTestCodeForScope(t, s, client, strings.Repeat("x", 43), testInterviewScopes)
	tokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, form.Encode(), ""), 200)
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

	// The original connection can keep writing after token rotation.
	refresh := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {tokens["refresh_token"].(string)}, "client_id": {client}, "resource": {oauthURL(journalMCPPath)}}
	fresh := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, refresh.Encode(), ""), 200)
	if fresh["scope"] != testInterviewScopes {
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
	if entry.ClientID != client || len(entry.Transcript) != 0 || len(entry.Conversation) != 3 || entry.Conversation[0] != first || entry.Conversation[1] != answer.interviewTurn {
		t.Fatalf("conversation: %+v", entry)
	}

	// Reconsenting allows the same client to reference history but never write into it.
	again := func(client string) *mcp.ClientSession {
		form := oauthTestCodeForScope(t, s, client, strings.Repeat("z", 43), testInterviewScopes)
		tokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, form.Encode(), ""), 200)
		return journalMCPTestSession(t, s, tokens["access_token"].(string))
	}
	reconnected := journalMCPCaller(t, again(client))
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

func TestJournalInterviewRequiresConsent(t *testing.T) {
	s := newJournalMCPTestServer(t)
	client := oauthTestClient(t, s)
	code := oauthTestCode(t, s, client, strings.Repeat("q", 43))
	code.Set("scope", testInterviewScopes)
	oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, code.Encode(), ""), 400)
	code.Del("scope")
	tokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, code.Encode(), ""), 200)
	refresh := url.Values{"grant_type": {"refresh_token"}, "scope": {testInterviewScopes}, "refresh_token": {tokens["refresh_token"].(string)}, "client_id": {client}, "resource": {oauthURL(journalMCPPath)}}
	oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, refresh.Encode(), ""), 400)
	session := journalMCPTestSession(t, s, tokens["access_token"].(string))
	if _, err := session.GetPrompt(t.Context(), &mcp.GetPromptParams{Name: "journal_interview"}); err == nil {
		t.Fatal("read-only grant offered recording prompt")
	}
	tools, err := session.ListTools(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, tool := range tools.Tools {
		if tool.Name == "start_interview" || tool.Name == "append_interview_turn" || strings.Contains(tool.Name, "interview_recording") {
			t.Fatal("interview tool exposed to read-only client")
		}
	}
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "start_interview", Arguments: interviewTurn{Speaker: "user", Text: "On the record."}})
	if err == nil && !result.IsError {
		t.Fatal("read-only grant started interview")
	}
}

func TestInterviewRecordingControl(t *testing.T) {
	t.Setenv("OAUTH_FRONTEND_ORIGIN", "https://staging.zemn.me")
	s := newJournalMCPTestServer(t)
	form := oauthTestCodeForScope(t, s, oauthTestClient(t, s), strings.Repeat("z", 43), testInterviewScopes)
	tokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, form.Encode(), ""), 200)
	call := journalMCPCaller(t, journalMCPTestSession(t, s, tokens["access_token"].(string)))
	ctx := context.WithValue(t.Context(), auth.IDTokenKey, &auth.IDToken{Issuer: "https://api.zemn.me", Subject: journalOwnerSubject})
	var status interviewRecordingStatus
	call("request_interview_recording", struct{}{}, &status)
	if status.Status != "waiting" || status.Link != "https://staging.zemn.me/journal?recordInterview="+status.RequestID {
		t.Fatalf("request: %+v", status)
	}
	id := interviewRecordingID{RequestID: status.RequestID}
	body := InterviewRecorderReport{RequestId: uuid.MustParse(id.RequestID), RecorderId: uuid.New(), Phase: "starting"}
	report := func(b InterviewRecorderReport) PostJournalInterviewRecorderResponseObject {
		t.Helper()
		r, err := s.PostJournalInterviewRecorder(ctx, PostJournalInterviewRecorderRequestObject{Body: &b})
		if err != nil {
			t.Fatal(err)
		}
		return r
	}
	if report(body) != PostJournalInterviewRecorder200JSONResponse(false) {
		t.Fatal("could not pair")
	}
	other := body
	other.RecorderId = uuid.New()
	if report(other) != (PostJournalInterviewRecorder409Response{}) {
		t.Fatal("second recorder took over")
	}
	body.Phase = "recording"
	body.Bytes = 8192
	body.MicSignal = true
	if report(body) != PostJournalInterviewRecorder200JSONResponse(false) {
		t.Fatal("heartbeat failed")
	}
	call("interview_recording_status", id, &status)
	if status.Status != "recording" || !status.MicSignal || status.TabSignal || status.Bytes != 8192 {
		t.Fatalf("unexpected status: %+v", status)
	}
	call("stop_interview_recording", id, &status)
	if status.Status != "stopping" || report(body) != PostJournalInterviewRecorder200JSONResponse(true) {
		t.Fatal("stop lost or acknowledged too early")
	}
	body.Phase = "stopped"
	report(body)
	call("interview_recording_status", id, &status)
	if status.Status != "stopped" || report(body) != (PostJournalInterviewRecorder409Response{}) {
		t.Fatal("terminal state not retained")
	}
	call("request_interview_recording", struct{}{}, &status)
	if status.RequestID == id.RequestID || !call("stop_interview_recording", id, nil).IsError {
		t.Fatal("stale stop affected next recording")
	}
	body = InterviewRecorderReport{RequestId: uuid.MustParse(status.RequestID), RecorderId: uuid.New(), Phase: "starting"}
	if report(body) != PostJournalInterviewRecorder200JSONResponse(false) {
		t.Fatal("second pairing failed")
	}
	otherForm := oauthTestCodeForScope(t, s, oauthTestClient(t, s), strings.Repeat("k", 43), testInterviewScopes)
	otherTokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, otherForm.Encode(), ""), 200)
	otherCall := journalMCPCaller(t, journalMCPTestSession(t, s, otherTokens["access_token"].(string)))
	id = interviewRecordingID{RequestID: status.RequestID}
	if !otherCall("request_interview_recording", struct{}{}, nil).IsError || !otherCall("interview_recording_status", id, nil).IsError || !otherCall("stop_interview_recording", id, nil).IsError {
		t.Fatal("another grant could monitor or control the recorder")
	}
	call("stop_interview_recording", id, &status)
	if report(body) != PostJournalInterviewRecorder200JSONResponse(true) {
		t.Fatal("paired stop ignored")
	}
}

func TestInterviewRecordingExpiry(t *testing.T) {
	now := time.Now()
	r := interviewRecorder{Created: now.Add(-11 * time.Minute), Phase: "waiting"}
	if status := r.status(now); status.Status != "expired" || status.Link != "" {
		t.Fatal("expired pairing link is usable")
	}
	r.RecorderID = "paired"
	r.Phase = "recording"
	r.LastReport = now
	r.Bytes = 1
	r.LastChunk = now.Add(-time.Minute)
	if r.status(now).Status != "unconfirmed" {
		t.Fatal("reported stalled encoder as recording")
	}
	r.LastChunk = now
	r.LastReport = now.Add(-time.Minute)
	if r.status(now).Status != "unconfirmed" {
		t.Fatal("reported disconnected recorder as recording")
	}
}
