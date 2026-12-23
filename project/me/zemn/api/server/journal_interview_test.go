package apiserver

import (
	"net/url"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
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
	var empty interviewPage
	call("resume_interview", interviewRead{}, &empty)
	if empty.State.Revision != 0 || len(empty.Turns) != 0 {
		t.Fatalf("initial interview: %+v", empty)
	}
	var state interviewState
	question := interviewAppend{Speaker: "interviewer", Text: "What did the bell sound like?"}
	call("append_interview_turn", question, &state)
	if !call("append_interview_turn", question, nil).IsError {
		t.Fatal("replayed turn accepted")
	}
	if !call("append_interview_turn", interviewAppend{Revision: state.Revision, Speaker: "system", Text: "wrong speaker"}, nil).IsError {
		t.Fatal("invalid speaker accepted")
	}
	call("append_interview_turn", interviewAppend{Revision: state.Revision, Speaker: "user", Text: "Like a spoon on glass."}, &state)
	call("update_interview_memory", interviewNotes{Revision: state.Revision, Notes: "Possibly a school bell", OpenThread: "Where was it?"}, &state)

	// A new client, using the rotated credential, can pick up the same thread.
	refresh := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {tokens["refresh_token"].(string)}, "client_id": {client}, "resource": {oauthURL(journalMCPPath)}}
	fresh := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, refresh.Encode(), ""), 200)
	if fresh["scope"] != testInterviewScopes {
		t.Fatal("lost interview permission")
	}
	call = journalMCPCaller(t, journalMCPTestSession(t, s, fresh["access_token"].(string)))
	var page interviewPage
	call("resume_interview", interviewRead{}, &page)
	if page.State.Revision != 3 || page.State.OpenThread != "Where was it?" || len(page.Turns) != 2 || page.Turns[0].Speaker != "interviewer" || page.Turns[1].Speaker != "user" || page.Turns[1].Text != "Like a spoon on glass." {
		t.Fatalf("resumed: %+v", page)
	}
	var results journalMCPSearchResult
	call("search_journal", map[string]any{"query": "bell"}, &results)
	if len(results.Entries) != 0 {
		t.Fatal("interviewer appeared in primary evidence")
	}
	call("finish_interview", interviewFinish{Revision: page.State.Revision}, &state)
	if state.FinishedAt == nil {
		t.Fatal("missing finish time")
	}
	if !call("update_interview_memory", interviewNotes{Revision: state.Revision}, nil).IsError {
		t.Fatal("changed an archive")
	}

	var next interviewState
	for range 7 {
		call("append_interview_turn", interviewAppend{Revision: state.Revision, Speaker: "user", Text: "Another detail."}, &next)
		state = next
	}
	var recent, older, archive interviewPage
	call("resume_interview", interviewRead{}, &recent)
	call("resume_interview", interviewRead{Before: recent.NextBefore}, &older)
	if recent.State.Session != 2 || recent.State.FinishedAt != nil || recent.State.OpenThread != "Where was it?" || len(recent.Turns) != 6 || recent.Turns[0].Number != 2 || len(older.Turns) != 1 || older.Turns[0].Number != 1 {
		t.Fatalf("paging: %+v %+v", recent, older)
	}
	call("resume_interview", interviewRead{Session: 1}, &archive)
	if archive.State.FinishedAt == nil || len(archive.Turns) != 2 || archive.Turns[0].Text != question.Text {
		t.Fatalf("archive: %+v", archive)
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
	for _, method := range []string{"resume_interview", "append_interview_turn", "update_interview_memory", "finish_interview"} {
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: method, Arguments: map[string]any{"revision": 0, "speaker": "user", "text": "private"}})
		if err == nil && !result.IsError {
			t.Fatalf("read-only grant could call %s", method)
		}
	}
}
