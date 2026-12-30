package apiserver

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/go-jose/go-jose/v4/jwt"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/xeipuuv/gojsonschema"
)

func newJournalMCPTestServer(t *testing.T) *Server {
	t.Helper()
	t.Setenv("ASSIGNED_PORTS", "")
	s, err := NewServer(t.Context(), NewServerOptions{})
	if err != nil {
		t.Fatal(err)
	}
	s.ddb = &oauthTestDDB{inMemoryDDB: &inMemoryDDB{}}
	s.oauthTableName = "oauth"
	s.journalTableName = "journal"
	s.usersTableName = ""
	return s
}

func journalMCPTestClaims() jwt.Claims {
	return jwt.Claims{Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
		Audience: jwt.Audience{oauthURL(journalMCPPath)}, Expiry: jwt.NewNumericDate(time.Now().Add(time.Hour)),
	}
}

func journalMCPTestToken(t *testing.T, s *Server, claims jwt.Claims) string {
	t.Helper()
	grantID := oauthRandom()
	if err := s.oauthPut(t.Context(), "grant", grantID, oauthGrant{ClientID: "test", Subject: claims.Subject, Expires: time.Now().Add(time.Hour)}, time.Now().Add(time.Hour), ""); err != nil {
		t.Fatal(err)
	}
	token, err := s.IssueJWT(t.Context(), oauthTokenClaims{Claims: claims, ClientID: "test", Grant: grantID, Scope: "journal_read", Use: "access"})
	if err != nil {
		t.Fatal(err)
	}
	return token
}

func TestJournalMCPAuthentication(t *testing.T) {
	s := newJournalMCPTestServer(t)
	// Even an account explicitly granted journal_read must pass the owner check.
	s.usersTableName = "users"
	db := s.ddb.(*oauthTestDDB).inMemoryDDB
	db.users = map[string]userRecord{"other": {Id: "other", Scopes: []string{"journal_read"}}}
	otherSigner := newJournalMCPTestServer(t)
	for _, test := range []struct {
		name   string
		mutate func(*jwt.Claims)
		raw    string
		signer *Server
		status int
	}{
		{name: "missing", status: 401},
		{name: "malformed", raw: "Bearer not-a-jwt", status: 401},
		{name: "wrong signature", signer: otherSigner, status: 401},
		{name: "wrong issuer", mutate: func(c *jwt.Claims) { c.Issuer = "https://attacker.invalid" }, status: 401},
		{name: "wrong audience", mutate: func(c *jwt.Claims) { c.Audience = jwt.Audience{"other-service"} }, status: 401},
		{name: "expired", mutate: func(c *jwt.Claims) { c.Expiry = jwt.NewNumericDate(time.Now().Add(-time.Hour)) }, status: 401},
		{name: "missing expiry", mutate: func(c *jwt.Claims) { c.Expiry = nil }, status: 401},
		{name: "not yet valid", mutate: func(c *jwt.Claims) { c.NotBefore = jwt.NewNumericDate(time.Now().Add(time.Hour)) }, status: 401},
		{name: "missing subject", mutate: func(c *jwt.Claims) { c.Subject = "" }, status: 401},
		{name: "missing scope", mutate: func(c *jwt.Claims) { c.Subject = "keng" }, status: 403},
		{name: "non-owner with scope", mutate: func(c *jwt.Claims) { c.Subject = "other" }, status: 403},
	} {
		t.Run(test.name, func(t *testing.T) {
			authorization := test.raw
			if test.mutate != nil || test.signer != nil {
				claims := journalMCPTestClaims()
				if test.mutate != nil {
					test.mutate(&claims)
				}
				signer := test.signer
				if signer == nil {
					signer = s
				}
				authorization = "Bearer " + journalMCPTestToken(t, signer, claims)
			}
			for _, method := range []string{http.MethodPost, http.MethodGet, http.MethodDelete} {
				req := httptest.NewRequest(method, journalMCPPath, strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
				req.Header.Set("Authorization", authorization)
				req.Header.Set("Content-Type", "application/json")
				req.Header.Set("Accept", "application/json, text/event-stream")
				// Session identifiers must never substitute for a valid bearer token.
				req.Header.Set("Mcp-Session-Id", "previous-session")
				recorder := httptest.NewRecorder()
				s.ServeHTTP(recorder, req)
				if recorder.Code != test.status {
					t.Fatalf("%s: status %d: %s", method, recorder.Code, recorder.Body.String())
				}
				if recorder.Header().Get("Cache-Control") != "private, no-store" {
					t.Fatal("private response is cacheable")
				}
				wantScope := `scope="journal_read"`
				if test.status == http.StatusUnauthorized {
					wantScope = `scope="journal_read journal_write"`
				}
				challenge := recorder.Header().Get("WWW-Authenticate")
				if !strings.HasPrefix(challenge, "Bearer ") || !strings.Contains(challenge, wantScope) {
					t.Fatalf("%s: expected bearer challenge with %s, got %q", method, wantScope, challenge)
				}
			}
		})
	}
}

func TestJournalMCPClient(t *testing.T) {
	s := newJournalMCPTestServer(t)
	now := time.Date(2026, 9, 1, 12, 0, 0, 0, time.UTC)
	firstID := "10000000-0000-4000-8000-000000000001"
	secondID := "10000000-0000-4000-8000-000000000002"
	summary := JournalSummary{SchemaVersion: 1, Id: "day:2026-09-01", Period: JournalSummaryPeriodDay, Start: now, End: now.Add(24 * time.Hour), Title: "Garden", Blocks: []JournalSummaryBlock{{Markdown: "Planted rosemary.[^1]", Citations: []JournalCitation{{EntryId: firstID, SegmentId: "s0", Quote: "Planted rosemary today"}}}}}
	for _, item := range []struct {
		id, subject, text string
		status            JournalEntryStatus
		at                time.Time
	}{
		{firstID, journalOwnerSubject, "Planted rosemary today", JournalEntryStatusReady, now},
		{secondID, journalOwnerSubject, "Watered the garden", JournalEntryStatusReady, now.Add(-time.Hour)},
		{"10000000-0000-4000-8000-000000000003", "other", "Private rosemary", JournalEntryStatusReady, now},
		{"10000000-0000-4000-8000-000000000004", journalOwnerSubject, "Unfinished rosemary", JournalEntryStatusProcessing, now},
	} {
		entry := JournalStoredEntry{Id: item.id, Status: item.status, RecordedAt: item.at, TimeZone: "UTC", Transcript: []JournalTranscriptSegment{{Id: "s0", Text: item.text}}}
		if item.id == firstID {
			entry.Summary = &summary
		}
		if err := s.putJournalRecord(t.Context(), JournalStoredRecord{Id: item.subject, When: journalEntryRecordKey(item.id), Kind: JournalStoredRecordKindEntry, Entry: &entry}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.putJournalRecord(t.Context(), JournalStoredRecord{Id: journalOwnerSubject, When: "SUMMARY#day", Kind: JournalStoredRecordKindSummary, Summary: &summary}); err != nil {
		t.Fatal(err)
	}
	token := journalMCPTestToken(t, s, journalMCPTestClaims())
	session := journalMCPTestSession(t, s, token)
	tools, err := session.ListTools(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(tools.Tools) != 8 {
		t.Fatalf("tools: %+v", tools.Tools)
	}
	for _, tool := range tools.Tools {
		writes := tool.Name == "start_interview" || tool.Name == "append_interview_turn" || tool.Name == "set_interview_place"
		if tool.Annotations == nil || tool.Annotations.ReadOnlyHint == writes {
			t.Fatalf("incorrect read-only annotation: %s", tool.Name)
		}
	}
	call := journalMCPCaller(t, session)
	var matches journalMCPSearchResult
	call("search_journal", map[string]any{"query": "ROSEMARY"}, &matches)
	if len(matches.Entries) != 1 || matches.Entries[0].ID != firstID {
		t.Fatalf("search returned %+v", matches)
	}
	call("search_journal", map[string]any{"limit": 1}, &matches)
	if len(matches.Entries) != 1 || matches.Entries[0].ID != firstID || matches.NextOffset == nil || *matches.NextOffset != 1 {
		t.Fatalf("page: %+v", matches)
	}
	matches = journalMCPSearchResult{}
	call("search_journal", map[string]any{"limit": 1, "offset": 1}, &matches)
	if len(matches.Entries) != 1 || matches.Entries[0].ID != secondID || matches.NextOffset != nil {
		t.Fatalf("second page: %+v", matches)
	}
	call("search_journal", map[string]any{"start": now.Format(time.RFC3339), "end": now.Add(time.Hour).Format(time.RFC3339)}, &matches)
	if len(matches.Entries) != 1 || matches.Entries[0].ID != firstID {
		t.Fatalf("time filter: %+v", matches)
	}
	var entry journalMCPEntry
	result := call("get_journal_entry", map[string]any{"id": firstID}, &entry)
	if entry.ID != firstID || entry.Transcript[0].Text != "Planted rosemary today" || !reflect.DeepEqual(entry.Summary, &summary) {
		t.Fatalf("entry: %+v", entry)
	}
	encoded, _ := json.Marshal(result)
	if strings.Contains(string(encoded), "audioUrl") || strings.Contains(string(encoded), "audioKey") {
		t.Fatal("MCP exposed private audio credentials")
	}
	var summaries JournalMCPSummaries
	call("list_journal_summaries", map[string]any{"period": "day"}, &summaries)
	if len(summaries.Summaries) != 1 || !reflect.DeepEqual(summaries.Summaries[0], summary) {
		t.Fatalf("summaries: %+v", summaries)
	}
	for _, invalid := range []struct {
		name string
		args any
	}{
		{"search_journal", map[string]any{"start": "invalid"}},
		{"search_journal", map[string]any{"offset": -1}},
		{"search_journal", map[string]any{"limit": 51}},
		{"get_journal_entry", map[string]any{"id": "invalid"}},
		{"get_journal_entry", map[string]any{"id": "10000000-0000-4000-8000-000000000003"}},
		{"get_journal_entry", map[string]any{"id": "10000000-0000-4000-8000-000000000004"}},
		{"list_journal_summaries", map[string]any{"period": "invalid"}},
	} {
		if !call(invalid.name, invalid.args, nil).IsError {
			t.Fatalf("accepted invalid tool input: %+v", invalid)
		}
	}
	// Revoking the grant after initialization must deny the next call.
	if _, failure := s.oauthRevoke(t.Context(), MCPOAuthRevocation{Token: token, ClientId: "test"}); failure != nil {
		t.Fatal(failure)
	}
	if _, err := session.ListTools(t.Context(), nil); err == nil {
		t.Fatal("MCP session bypassed authentication")
	}
}

func TestJournalMCPRejectsCrossOrigin(t *testing.T) {
	s := newJournalMCPTestServer(t)
	req := httptest.NewRequest(http.MethodPost, "https://api.zemn.me"+journalMCPPath, strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`))
	req.Header.Set("Authorization", "Bearer "+journalMCPTestToken(t, s, journalMCPTestClaims()))
	req.Header.Set("Origin", "https://attacker.invalid")
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	recorder := httptest.NewRecorder()
	s.ServeHTTP(recorder, req)
	if recorder.Code != 403 {
		t.Fatalf("status %d: %s", recorder.Code, recorder.Body.String())
	}
}

type paginatedJournalDDB struct {
	*inMemoryDDB
	calls int
}

func (db *paginatedJournalDDB) Query(_ context.Context, input *dynamodb.QueryInput, _ ...func(*dynamodb.Options)) (*dynamodb.QueryOutput, error) {
	db.calls++
	index := 0
	if len(input.ExclusiveStartKey) > 0 {
		index = 1
	}
	entry := JournalStoredRecord{Id: journalOwnerSubject, When: []string{"first", "second"}[index]}
	item, err := attributevalue.MarshalMap(entry)
	if err != nil {
		return nil, err
	}
	out := &dynamodb.QueryOutput{Items: []map[string]types.AttributeValue{item}}
	if index == 0 {
		out.LastEvaluatedKey = map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: journalOwnerSubject}, "when": &types.AttributeValueMemberS{Value: "first"}}
	}
	if aws.ToString(input.TableName) != "journal" {
		panic("wrong table")
	}
	return out, nil
}
func TestJournalReadsAllDynamoDBPages(t *testing.T) {
	db := &paginatedJournalDDB{inMemoryDDB: &inMemoryDDB{}}
	s := &Server{ddb: db, journalTableName: "journal"}
	records, err := s.listJournalRecords(t.Context(), journalOwnerSubject)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 2 || records[1].When != "second" || db.calls != 2 {
		t.Fatalf("records=%+v calls=%d", records, db.calls)
	}
}

func journalMCPTestSession(t *testing.T, s *Server, token string) *mcp.ClientSession {
	t.Helper()
	endpoint := httptest.NewServer(s)
	t.Cleanup(endpoint.Close)
	httpClient := &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		clone := req.Clone(req.Context())
		clone.Header.Set("Authorization", "Bearer "+token)
		return http.DefaultTransport.RoundTrip(clone)
	})}
	client := mcp.NewClient(&mcp.Implementation{Name: "journal-test", Version: "1"}, nil)
	session, err := client.Connect(t.Context(), &mcp.StreamableClientTransport{Endpoint: endpoint.URL + journalMCPPath, HTTPClient: httpClient, DisableStandaloneSSE: true}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { session.Close() })
	return session
}

func journalMCPCaller(t *testing.T, session *mcp.ClientSession) func(string, any, any) *mcp.CallToolResult {
	t.Helper()
	return func(name string, args any, dest any) *mcp.CallToolResult {
		t.Helper()
		result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: name, Arguments: args})
		if err != nil {
			t.Fatal(err)
		}
		if dest != nil {
			if result.IsError {
				t.Fatalf("%s: %+v", name, result.Content)
			}
			data, err := json.Marshal(result.StructuredContent)
			if err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(data, dest); err != nil {
				t.Fatal(err)
			}
		}
		return result
	}
}

// Validate the contracts as received by an MCP client, independently of the
// SDK's server-side validation. Exercise nonempty results and follow the IDs
// returned over the wire so UUID encoding and nested citations are covered.
func TestJournalMCPContracts(t *testing.T) {
	fixture, curator, ctx, entries, now := journalKnowledgeFixture(t)
	if err := fixture.RefreshJournalKnowledge(ctx, now); err != nil {
		t.Fatal(err)
	}
	published := journalKnowledgeResult(entries)
	curator.result = &published
	if err := fixture.RefreshJournalKnowledge(ctx, now.Add(10*time.Minute)); err != nil {
		t.Fatal(err)
	}

	s := newJournalMCPTestServer(t)
	s.ddb = &oauthTestDDB{inMemoryDDB: fixture.ddb.(*inMemoryDDB)}
	s.journalObjects = fixture.journalObjects
	s.journalBucketName = fixture.journalBucketName
	s.journalCurationEnabled = true
	form := oauthTestCodeForScope(t, s, oauthTestClient(t, s), strings.Repeat("x", 43), testWriteScopes)
	tokens := oauthTestJSON(t, oauthTestRequest(s, "POST", oauthTokenPath, form.Encode(), ""), 200)
	session := journalMCPTestSession(t, s, tokens["access_token"].(string))
	listed, err := session.ListTools(t.Context(), nil)
	if err != nil {
		t.Fatal(err)
	}
	tools := map[string]*mcp.Tool{}
	for _, tool := range listed.Tools {
		tools[tool.Name] = tool
	}
	validate := func(name string, schema, value any, want bool) {
		t.Helper()
		if schema == nil {
			t.Fatalf("%s: missing schema", name)
		}
		result, err := gojsonschema.Validate(gojsonschema.NewGoLoader(schema), gojsonschema.NewGoLoader(value))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if result.Valid() != want {
			t.Fatalf("%s: expected valid=%t, errors=%v", name, want, result.Errors())
		}
	}
	invoke := journalMCPCaller(t, session)
	covered := map[string]bool{}
	call := func(name string, args, dest any) {
		t.Helper()
		tool := tools[name]
		if tool == nil {
			t.Fatalf("missing tool %s", name)
		}
		validate(name, tool.InputSchema, args, true)
		result := invoke(name, args, dest)
		validate(name, tool.OutputSchema, result.StructuredContent, true)
		covered[name] = true
	}
	var matches journalMCPSearchResult
	call("search_journal", map[string]any{"limit": 1}, &matches)
	if len(matches.Entries) != 1 || matches.NextOffset == nil {
		t.Fatal("expected paged search results")
	}
	var entry journalMCPEntry
	call("get_journal_entry", journalMCPTranscriptArgs{ID: matches.Entries[0].ID}, &entry)
	var summaries JournalMCPSummaries
	call("list_journal_summaries", map[string]any{"period": "day"}, &summaries)
	if len(summaries.Summaries) == 0 {
		t.Fatal("expected daily summaries")
	}
	var wiki JournalMCPWikiResults
	call("search_journal_wiki", map[string]any{"query": "Cass"}, &wiki)
	if len(wiki.Pages) != 1 {
		t.Fatal("expected a published wiki page")
	}
	var page JournalWikiPage
	call("get_journal_wiki_page", journalMCPEntryArgs{ID: wiki.Pages[0].Id.String()}, &page)
	if !reflect.DeepEqual(page, published.Pages[0]) {
		t.Fatal("wiki page did not round-trip")
	}
	var receipt interviewReceipt
	call("start_interview", interviewTurn{Speaker: "interviewer", Text: "How was the day?"}, &receipt)
	call("append_interview_turn", interviewAppend{ID: receipt.ID, Number: receipt.NextTurn, interviewTurn: interviewTurn{Speaker: "user", Text: "Sunny."}}, &receipt)
	var saved interviewPlace
	call("set_interview_place", interviewPlace{ID: receipt.ID, Place: "Example Town"}, &saved)
	var interview journalMCPEntry
	call("get_journal_entry", journalMCPTranscriptArgs{ID: receipt.ID}, &interview)
	if len(interview.Conversation) != 2 {
		t.Fatal("expected interview turns")
	}
	for name := range tools {
		if !covered[name] {
			t.Errorf("missing contract fixture for %s", name)
		}
	}

	// A permissive schema would also accept the happy path.
	validate("search_journal", tools["search_journal"].InputSchema, map[string]any{"limit": 51}, false)
	validate("start_interview", tools["start_interview"].InputSchema, interviewTurn{Speaker: "system", Text: "Hello"}, false)
	badID := map[string]any{"id": "invalid"}
	validate("get_journal_wiki_page", tools["get_journal_wiki_page"].InputSchema, badID, false)
	page.Kind = "unexpected"
	validate("get_journal_wiki_page", tools["get_journal_wiki_page"].OutputSchema, page, false)
}
