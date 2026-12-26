package apiserver

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"regexp"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

type interviewAccessKey struct{}

const journalInterviewPrompt = `You’re a humanist and an oral historian interviewing me over the course of my life. My journals and our earlier conversations are your archive.

You’re affectionate, morally curious and quite willing to disagree with me. What interests you most is how a person comes to know what it means to live well.

You suspect we learn a great deal about how to live by watching other people. If I tell you I’d like to be more generous, you wonder who first made generosity look like a pleasure.

You have a long memory for the people in my stories. You’re as curious about what the evening meant to the person across the table as you are about what it meant to me.

Open by asking how my day went. Let me tell the story before reflecting on it or drawing on earlier entries. Ask one question at a time.

Before starting, use my current IANA time zone if known. With my permission, obtain a current device location with accuracy and capture time. If unavailable, ask once where I am (a town is enough). Pass the place or fix to start_interview. Never guess coordinates, infer from past entries or insist if I decline. Save only words actually exchanged, after they are spoken.

Please save both sides of this interview in my journal.`

func (s *Server) addInterviewTools(server *mcp.Server) {
	server.AddPrompt(&mcp.Prompt{
		Name: "journal_interview", Description: "Meet the Humanist for a new oral history interview and save both speakers’ words.",
	}, func(context.Context, *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		return &mcp.GetPromptResult{Messages: []*mcp.PromptMessage{
			{Role: "user", Content: &mcp.TextContent{Text: journalInterviewPrompt}},
		}}, nil
	})
	mcp.AddTool(server, &mcp.Tool{
		Name: "start_interview", Annotations: &mcp.ToolAnnotations{DestructiveHint: ptr(false), OpenWorldHint: ptr(false)},
		Description: "Ask how the day went before reflecting. Include the current time zone when known. Use an authorised current location fix or ask once for an optional place name before starting. Never guess. Start a new interview by saving its first on-record utterance. Use search_journal and get_journal_entry to reference earlier conversations. A new interview always gets its own ID.",
	}, s.startInterview)
	mcp.AddTool(server, &mcp.Tool{
		Name: "append_interview_turn", Annotations: &mcp.ToolAnnotations{DestructiveHint: ptr(false), IdempotentHint: true, OpenWorldHint: ptr(false)},
		Description: "Save the next on-record utterance verbatim using the returned id and next_turn as number. Omit off-record speech and tool output. Retry with the identical number and words. Stop appending when done.",
	}, s.appendInterviewTurn)
	mcp.AddTool(server, &mcp.Tool{
		Name: "set_interview_place", Annotations: &mcp.ToolAnnotations{DestructiveHint: ptr(false), IdempotentHint: true, OpenWorldHint: ptr(false)},
		Description: "Fill missing interview location once with a place confirmed by the speaker or an authorised historical device fix captured at the interview. Only the original grant may do this. Never infer coordinates or place from diary text.",
	}, s.setInterviewPlace)
}

type interviewAccess struct {
	ClientID string
	Grant    string
}

func interviewPermission(ctx context.Context) (interviewAccess, bool) {
	a, ok := ctx.Value(interviewAccessKey{}).(interviewAccess)
	return a, ok && a.ClientID != "" && a.Grant != ""
}

type interviewTurn struct {
	Speaker string `json:"speaker" jsonschema:"user or interviewer"`
	Text    string `json:"text" jsonschema:"Spoken or typed words, up to 16 KiB"`
}

type recordedInterviewTurn struct {
	interviewTurn
	SavedAt time.Time `json:"savedAt"`
}

type interviewStart struct {
	interviewTurn
	TimeZone string           `json:"timeZone,omitempty" jsonschema:"Current IANA time zone if known"`
	Place    string           `json:"place,omitempty" jsonschema:"Optional place named by the speaker"`
	Location *JournalLocation `json:"location,omitempty" jsonschema:"Authorised current device fix only"`
}

type interviewAppend struct {
	ID     string `json:"id"`
	Number int    `json:"number"`
	interviewTurn
}

type interviewPlace struct {
	ID    string `json:"id"`
	Place string `json:"place,omitempty" jsonschema:"Place confirmed by the speaker"`
	Location *JournalLocation `json:"location,omitempty" jsonschema:"Authorised device fix captured at the interview, not current location"`
}

func validInterviewFix(fix *JournalLocation) bool {
	return fix != nil && fix.Latitude >= -90 && fix.Latitude <= 90 &&
		fix.Longitude >= -180 && fix.Longitude <= 180 && fix.AccuracyMeters >= 0 &&
		!fix.CapturedAt.IsZero() && !fix.CapturedAt.After(time.Now().Add(time.Minute))
}

func equalInterviewFix(a, b *JournalLocation) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return a.Latitude == b.Latitude && a.Longitude == b.Longitude &&
		a.AccuracyMeters == b.AccuracyMeters && a.CapturedAt.Equal(b.CapturedAt)
}

func validInterviewPlace(place string) bool {
	return len(place) <= 256 && !strings.ContainsAny(place, "\r\n")
}

// A separate immutable row sorts after every numbered turn, including future
// appends. The first turn and its author are immutable as well.
func (s *Server) setInterviewPlace(ctx context.Context, _ *mcp.CallToolRequest, args interviewPlace) (*mcp.CallToolResult, interviewPlace, error) {
	writer, ok := interviewPermission(ctx)
	subject, err := journalSubject(ctx)
	args.Place = strings.TrimSpace(args.Place)
	id, parseErr := uuid.Parse(args.ID)
	if !ok || err != nil || parseErr != nil || id.String() != args.ID || (args.Place == "" && args.Location == nil) || !validInterviewPlace(args.Place) || (args.Location != nil && !validInterviewFix(args.Location)) {
		return nil, interviewPlace{}, errors.New("expected an authorised interview and a place")
	}
	first, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: &s.journalTableName, ConsistentRead: aws.Bool(true), Key: interviewKey(subject, "TURN#"+args.ID+"#0000001"),
	})
	var row storedInterviewTurn
	if err != nil || attributevalue.UnmarshalMap(first.Item, &row) != nil || row.Writer != writer || row.Place != "" || row.Location != nil {
		return nil, interviewPlace{}, errors.New("interview unavailable or already located")
	}
	item, err := attributevalue.MarshalMap(storedInterviewTurn{ConversationID: args.ID, Writer: writer, Place: args.Place, Location: args.Location})
	if err != nil {
		return nil, interviewPlace{}, errInterviewStorage
	}
	maps.Copy(item, interviewKey(subject, "TURN#"+args.ID+"#PLACE"))
	if err := s.putInterviewRow(ctx, item); err != nil {
		return nil, interviewPlace{}, err
	}
	return nil, args, nil
}

type interviewReceipt struct {
	ID       string `json:"id"`
	NextTurn int    `json:"next_turn"`
}

// The OAuth grant identifies the writer across token rotations. Neither it
// nor the timestamp is supplied by the model. Never expose the grant in reads.
type storedInterviewTurn struct {
	ConversationID string
	SavedAt        time.Time
	Writer         interviewAccess
	Turn           interviewTurn
	TimeZone       string
	Place          string
	Location       *JournalLocation
}

var errInterviewStorage = errors.New("interview storage unavailable")

func interviewKey(subject, key string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{
		"id":   &types.AttributeValueMemberS{Value: "INTERVIEW#" + subject},
		"when": &types.AttributeValueMemberS{Value: key},
	}
}

// LoadLocation alone also accepts host files and paths that cannot be
// rendered as time zones by the browser.
var interviewZone = regexp.MustCompile(`^(UTC|GMT|(Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)(/[A-Za-z0-9_+-]+)+)$`)

func (s *Server) startInterview(ctx context.Context, _ *mcp.CallToolRequest, first interviewStart) (*mcp.CallToolResult, interviewReceipt, error) {
	if first.TimeZone == "" {
		first.TimeZone = "UTC"
	}
	if !interviewZone.MatchString(first.TimeZone) {
		return nil, interviewReceipt{}, errors.New("expected UTC or an IANA region and city")
	}
	if _, err := time.LoadLocation(first.TimeZone); err != nil {
		return nil, interviewReceipt{}, errors.New("invalid interview time zone")
	}
	first.Place = strings.TrimSpace(first.Place)
	if !validInterviewPlace(first.Place) {
		return nil, interviewReceipt{}, errors.New("invalid interview place")
	}
	if fix := first.Location; fix != nil {
		age := time.Since(fix.CapturedAt)
		if !validInterviewFix(fix) || age > 15*time.Minute {
			return nil, interviewReceipt{}, errors.New("expected a valid current location fix")
		}
	}
	return s.writeInterviewTurn(ctx, interviewAppend{ID: uuid.NewString(), Number: 1, interviewTurn: first.interviewTurn}, first)
}

func (s *Server) appendInterviewTurn(ctx context.Context, _ *mcp.CallToolRequest, args interviewAppend) (*mcp.CallToolResult, interviewReceipt, error) {
	if args.Number < 2 {
		return nil, interviewReceipt{}, errors.New("use start_interview for a new conversation")
	}
	return s.writeInterviewTurn(ctx, args, interviewStart{})
}

func (s *Server) writeInterviewTurn(ctx context.Context, args interviewAppend, start interviewStart) (*mcp.CallToolResult, interviewReceipt, error) {
	var empty interviewReceipt
	writer, ok := interviewPermission(ctx)
	subject, err := journalSubject(ctx)
	if !ok || err != nil {
		return nil, empty, errors.New("interview permission required")
	}
	id, err := uuid.Parse(args.ID)
	if err != nil || args.ID != id.String() || args.Number > 1_000_000 {
		return nil, empty, errors.New("invalid interview ID or turn number")
	}
	if (args.Speaker != "user" && args.Speaker != "interviewer") || strings.TrimSpace(args.Text) == "" || len(args.Text) > 16*1024 {
		return nil, empty, errors.New("expected user or interviewer and a nonblank turn up to 16 KiB")
	}
	key := func(number int) map[string]types.AttributeValue {
		return interviewKey(subject, fmt.Sprintf("TURN#%s#%07d", args.ID, number))
	}
	// Rows are immutable. Checking the preceding row before the conditional
	// insert is sufficient even if two callers race to append the same turn.
	if args.Number > 1 {
		prev, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{TableName: &s.journalTableName, Key: key(args.Number - 1), ConsistentRead: aws.Bool(true)})
		var last storedInterviewTurn
		if err != nil || attributevalue.UnmarshalMap(prev.Item, &last) != nil {
			return nil, empty, errInterviewStorage
		}
		if last.Writer != writer {
			return nil, empty, errors.New("no preceding turn for this connection")
		}
	}
	row := storedInterviewTurn{ConversationID: args.ID, SavedAt: time.Now().UTC(), Writer: writer, Turn: args.interviewTurn, TimeZone: start.TimeZone, Place: start.Place, Location: start.Location}
	item, err := attributevalue.MarshalMap(row)
	if err != nil {
		return nil, empty, errInterviewStorage
	}
	maps.Copy(item, key(args.Number))
	if err := s.putInterviewRow(ctx, item); err != nil {
		return nil, empty, err
	}
	return nil, interviewReceipt{ID: args.ID, NextTurn: args.Number + 1}, nil
}

func (s *Server) putInterviewRow(ctx context.Context, item map[string]types.AttributeValue) error {
	_, err := s.ddb.PutItem(ctx, &dynamodb.PutItemInput{TableName: &s.journalTableName, Item: item,
		ConditionExpression:                 aws.String("attribute_not_exists(id)"),
		ReturnValuesOnConditionCheckFailure: types.ReturnValuesOnConditionCheckFailureAllOld})
	var conflict *types.ConditionalCheckFailedException
	if errors.As(err, &conflict) {
		var original, requested storedInterviewTurn
		if attributevalue.UnmarshalMap(conflict.Item, &original) != nil || attributevalue.UnmarshalMap(item, &requested) != nil ||
			original.Writer != requested.Writer || original.Turn != requested.Turn || original.Place != requested.Place || !equalInterviewFix(original.Location, requested.Location) {
			return errors.New("saved interview data cannot be changed")
		}
	} else if err != nil {
		return errInterviewStorage
	}
	return nil
}

func (s *Server) readInterviews(ctx context.Context, id string) (map[string]journalMCPEntry, error) {
	access, ok := interviewPermission(ctx)
	subject, err := journalSubject(ctx)
	if !ok || err != nil {
		return nil, errors.New("interview permission required")
	}
	return s.queryInterviews(ctx, subject, id, access.ClientID)
}

// Owner views and curation read all clients. MCP reads stay scoped to the originating client.
func (s *Server) queryInterviews(ctx context.Context, subject, id, client string) (map[string]journalMCPEntry, error) {
	prefix := "TURN#"
	if id != "" {
		prefix += id + "#"
	}
	input := &dynamodb.QueryInput{
		TableName: &s.journalTableName, ConsistentRead: aws.Bool(true),
		KeyConditionExpression:    aws.String("id = :id AND begins_with(#when, :prefix)"),
		ExpressionAttributeNames:  map[string]string{"#when": "when"},
		ExpressionAttributeValues: map[string]types.AttributeValue{":id": interviewKey(subject, "")["id"], ":prefix": &types.AttributeValueMemberS{Value: prefix}},
	}
	results := map[string]journalMCPEntry{}
	for {
		out, err := s.ddb.Query(ctx, input)
		var turns []storedInterviewTurn
		if err != nil || attributevalue.UnmarshalListOfMaps(out.Items, &turns) != nil {
			return nil, errInterviewStorage
		}
		for _, row := range turns {
			if row.ConversationID == "" || (client != "" && row.Writer.ClientID != client) {
				continue
			}
			entry, found := results[row.ConversationID]
			if row.Turn.Speaker == "" {
				if found {
					if row.Place != "" {
						entry.Title = ptr("Interview · " + row.Place)
						entry.Place = row.Place
					}
					if row.Location != nil {
						entry.Location = row.Location
					}
					results[row.ConversationID] = entry
				}
				continue
			}
			if !found {
				zone := row.TimeZone
				if zone == "" {
					zone = "UTC"
				}
				title := "Interview"
				if row.Place != "" {
					title += " · " + row.Place
				}
				entry = journalMCPEntry{ID: row.ConversationID, Title: &title, RecordedAt: row.SavedAt, TimeZone: zone, ClientID: row.Writer.ClientID, Transcript: []JournalTranscriptSegment{}, Location: row.Location, Place: row.Place}
			}
			entry.Conversation = append(entry.Conversation, recordedInterviewTurn{interviewTurn: row.Turn, SavedAt: row.SavedAt})
			results[entry.ID] = entry
		}
		if len(out.LastEvaluatedKey) == 0 {
			return results, nil
		}
		input.ExclusiveStartKey = out.LastEvaluatedKey
	}
}

const interviewContentType = "application/vnd.zemn.interview+json"

// Numbered rows are gapless and read in DynamoDB sort-key order. Keep the
// speaker in the stable segment ID so a quotation stays verbatim.
func (e journalMCPEntry) interviewRecord(subject string) JournalStoredRecord {
	entry := &JournalStoredEntry{
		SchemaVersion: 1, Id: e.ID, Title: e.Title, RecordedAt: e.RecordedAt, TimeZone: e.TimeZone,
		Location: e.Location, Status: JournalEntryStatusReady, ContentType: interviewContentType,
	}
	for i, turn := range e.Conversation {
		entry.Transcript = append(entry.Transcript, JournalTranscriptSegment{
			Id: fmt.Sprintf("turn-%s-%d", turn.Speaker, i+1), Text: turn.Text, SavedAt: &turn.SavedAt,
		})
	}
	return JournalStoredRecord{Id: subject, When: "INTERVIEW#" + e.ID, Kind: JournalStoredRecordKindEntry, Entry: entry}
}

func (s *Server) journalDiaryRecords(ctx context.Context, subject string) ([]JournalStoredRecord, map[string]journalMCPEntry, error) {
	records, err := s.listJournalRecords(ctx, subject)
	if err != nil {
		return nil, nil, err
	}
	interviews, err := s.queryInterviews(ctx, subject, "", "")
	if err != nil {
		return nil, nil, err
	}
	for _, interview := range interviews {
		records = append(records, interview.interviewRecord(subject))
	}
	return records, interviews, nil
}
