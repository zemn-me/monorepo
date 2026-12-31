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

When the original time of a turn is known, supply it as modelTime; leave it absent rather than guessing. Save both sides of this interview in my journal. When saving several already-spoken turns, use append_interview_turns in batches of up to 100 instead of one call per utterance. Keep each complete encoded MCP request within 64 KiB, splitting into smaller batches as needed.`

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
		Description: "Save the next on-record utterance verbatim using the returned id and next_turn as number. Omit off-record speech and tool output. Retry with the identical number, speaker, words and modelTime (including omission). Stop appending when done.",
	}, s.appendInterviewTurn)
	mcp.AddTool(server, &mcp.Tool{
		Name: "append_interview_turns", Annotations: &mcp.ToolAnnotations{DestructiveHint: ptr(false), IdempotentHint: true, OpenWorldHint: ptr(false)},
		Description: "Save 1–100 consecutive on-record utterances atomically in order. Split batches to keep the complete encoded MCP request within 64 KiB. Set number to the returned next_turn, and turns to the ordered array of speaker/text pairs with optional modelTime for each original utterance time. Retry with the identical number, speakers, words and modelTime values (including omissions). Omit off-record speech and tool output.",
	}, s.appendInterviewTurns)
	mcp.AddTool(server, &mcp.Tool{
		Name: "set_interview_turn_time", Annotations: &mcp.ToolAnnotations{DestructiveHint: ptr(false), IdempotentHint: true, OpenWorldHint: ptr(false)},
		Description: "Fill a missing model-supplied original utterance time once. Only the original grant may do this. Never guess timestamps; server save time remains unchanged.",
	}, s.setInterviewTurnTime)
	mcp.AddTool(server, &mcp.Tool{
		Name: "set_interview_place", Annotations: &mcp.ToolAnnotations{DestructiveHint: ptr(false), IdempotentHint: true, OpenWorldHint: ptr(false)},
		Description: "Set or amend interview location with the original grant. For corrections read get_journal_entry first and pass its placeRevision as expectedRevision. Omitted fields keep their values. Use a speaker-confirmed place and either an authorised historical device fix or verified coordinates for that confirmed address with addressDerived=true and lookup time as capturedAt. Never guess or infer from diary text.",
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
	SavedAt   time.Time  `json:"savedAt"`
	ModelTime *time.Time `json:"modelTime,omitempty"`
}

type interviewStart struct {
	interviewTurn
	ModelTime *time.Time       `json:"modelTime,omitempty" jsonschema:"Original utterance time if known (RFC3339); not the submission time"`
	TimeZone  string           `json:"timeZone,omitempty" jsonschema:"Current IANA time zone if known"`
	Place     string           `json:"place,omitempty" jsonschema:"Optional place named by the speaker"`
	Location  *JournalLocation `json:"location,omitempty" jsonschema:"Authorised current device fix only"`
}

type interviewAppend struct {
	ID        string     `json:"id"`
	Number    int        `json:"number"`
	ModelTime *time.Time `json:"modelTime,omitempty" jsonschema:"Original utterance time if known (RFC3339); not the submission time"`
	interviewTurn
}

const maxInterviewBatch = 100

type interviewBatchTurn struct {
	interviewTurn
	ModelTime *time.Time `json:"modelTime,omitempty" jsonschema:"Original utterance time if known (RFC3339); not the submission time"`
}

type interviewBatch struct {
	ID     string               `json:"id"`
	Number int                  `json:"number" jsonschema:"First turn number (next_turn)"`
	Turns  []interviewBatchTurn `json:"turns" jsonschema:"1 to 100 consecutive utterances in order"`
}

type interviewTurnTime struct {
	ID        string    `json:"id"`
	Number    int       `json:"number"`
	ModelTime time.Time `json:"modelTime" jsonschema:"Original utterance time (RFC3339)"`
}

func validInterviewTimestamp(t *time.Time, reference time.Time) bool {
	if t == nil {
		return true
	}
	if t.IsZero() || t.After(reference.Add(time.Minute)) {
		return false
	}
	// The JSON decoder accepts some offsets its encoder cannot emit.
	// Reject those before writing data that a later read cannot encode.
	_, err := t.MarshalJSON()
	return err == nil
}

func equalInterviewModelTime(a, b *time.Time) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return a.Equal(*b)
}

// A metadata row immediately after its numbered turn fills an absent time
// without modifying either the original words or the server's receipt.
func (s *Server) setInterviewTurnTime(ctx context.Context, _ *mcp.CallToolRequest, args interviewTurnTime) (*mcp.CallToolResult, interviewTurnTime, error) {
	writer, ok := interviewPermission(ctx)
	subject, err := journalSubject(ctx)
	id, parseErr := uuid.Parse(args.ID)
	if !ok || err != nil || parseErr != nil || id.String() != args.ID || args.Number < 1 || args.Number > 1_000_000 || args.ModelTime.IsZero() {
		return nil, interviewTurnTime{}, errors.New("expected an authorised interview turn and original time")
	}
	key := fmt.Sprintf("TURN#%s#%07d", args.ID, args.Number)
	out, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{
		TableName: &s.journalTableName, ConsistentRead: aws.Bool(true), Key: interviewKey(subject, key),
	})
	var row storedInterviewTurn
	if err != nil || attributevalue.UnmarshalMap(out.Item, &row) != nil || row.Writer != writer || row.Turn.Speaker == "" {
		return nil, interviewTurnTime{}, errors.New("interview turn unavailable")
	}
	if !validInterviewTimestamp(&args.ModelTime, row.SavedAt) {
		return nil, interviewTurnTime{}, errors.New("invalid original utterance time")
	}
	if row.ModelTime != nil {
		if row.ModelTime.Equal(args.ModelTime) {
			return nil, args, nil
		}
		return nil, interviewTurnTime{}, errors.New("saved interview time cannot be changed")
	}
	item, err := attributevalue.MarshalMap(storedInterviewTurn{ConversationID: args.ID, Writer: writer, ModelTime: &args.ModelTime, TimeTurn: args.Number})
	if err != nil {
		return nil, interviewTurnTime{}, errInterviewStorage
	}
	maps.Copy(item, interviewKey(subject, key+"#TIME"))
	if err := s.putInterviewRow(ctx, item); err != nil {
		return nil, interviewTurnTime{}, err
	}
	return nil, args, nil
}

type interviewPlace struct {
	ExpectedRevision int              `json:"expectedRevision,omitempty" jsonschema:"Omit for initial write. To amend, supply the current placeRevision."`
	ID               string           `json:"id"`
	Place            string           `json:"place,omitempty" jsonschema:"Place confirmed by the speaker"`
	Location         *JournalLocation `json:"location,omitempty" jsonschema:"Historical device fix or verified address pin with addressDerived=true"`
}

func validInterviewFix(fix *JournalLocation) bool {
	return fix != nil && fix.Latitude >= -90 && fix.Latitude <= 90 &&
		fix.Longitude >= -180 && fix.Longitude <= 180 && fix.AccuracyMeters >= 0 &&
		validInterviewTimestamp(&fix.CapturedAt, time.Now())
}

func equalInterviewFix(a, b *JournalLocation) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return a.AddressDerived == b.AddressDerived && a.Latitude == b.Latitude && a.Longitude == b.Longitude &&
		a.AccuracyMeters == b.AccuracyMeters && a.CapturedAt.Equal(b.CapturedAt)
}

func validInterviewPlace(place string) bool {
	return len(place) <= 256 && !strings.ContainsAny(place, "\r\n")
}

// The first turn or the legacy #PLACE row supplies revision 1. Fixed-width
// successors sort after both. Conditional creation serializes competing edits
// without modifying the transcript or requiring a migration.
func interviewPlaceKey(id string, revision int) string {
	key := "TURN#" + id + "#PLACE"
	if revision > 1 {
		key += fmt.Sprintf("#%07d", revision)
	}
	return key
}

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
	if err != nil || attributevalue.UnmarshalMap(first.Item, &row) != nil || row.Writer != writer {
		return nil, interviewPlace{}, errors.New("interview unavailable")
	}
	revision := args.ExpectedRevision
	if revision < 0 || revision >= 1_000_000 {
		return nil, interviewPlace{}, errors.New("invalid place revision")
	}
	initial := row.Place != "" || row.Location != nil
	if revision == 0 && initial {
		return nil, interviewPlace{}, errors.New("interview already located")
	}
	if revision > 1 || (revision == 1 && !initial) {
		previous, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{
			TableName: &s.journalTableName, ConsistentRead: aws.Bool(true), Key: interviewKey(subject, interviewPlaceKey(args.ID, revision)),
		})
		row = storedInterviewTurn{}
		if err != nil || attributevalue.UnmarshalMap(previous.Item, &row) != nil || row.Writer != writer {
			return nil, interviewPlace{}, errors.New("place revision unavailable")
		}
	}
	if args.Place == "" {
		args.Place = row.Place
	}
	if args.Location == nil {
		if row.Location != nil && row.Location.AddressDerived && args.Place != row.Place {
			return nil, interviewPlace{}, errors.New("supply updated coordinates for the corrected address")
		}
		args.Location = row.Location
	}
	if args.Location != nil && args.Location.AddressDerived && (args.Place == "" || args.Location.AccuracyMeters <= 0) {
		return nil, interviewPlace{}, errors.New("address pins require a confirmed place and positive accuracy radius")
	}
	item, err := attributevalue.MarshalMap(storedInterviewTurn{ConversationID: args.ID, Writer: writer, Place: args.Place, Location: args.Location, PlaceRevision: revision + 1})
	if err != nil {
		return nil, interviewPlace{}, errInterviewStorage
	}
	maps.Copy(item, interviewKey(subject, interviewPlaceKey(args.ID, revision+1)))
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
// nor the receipt timestamp is supplied by the model. Never expose the grant in reads.
type storedInterviewTurn struct {
	PlaceRevision  int `dynamodbav:",omitempty"`
	ConversationID string
	SavedAt        time.Time
	ModelTime      *time.Time
	TimeTurn       int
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
		if fix.AddressDerived || !validInterviewFix(fix) || age > 15*time.Minute {
			return nil, interviewReceipt{}, errors.New("expected a valid current location fix")
		}
	}
	return s.writeInterviewTurn(ctx, interviewAppend{ID: uuid.NewString(), Number: 1, ModelTime: first.ModelTime, interviewTurn: first.interviewTurn}, first)
}

func (s *Server) appendInterviewTurn(ctx context.Context, _ *mcp.CallToolRequest, args interviewAppend) (*mcp.CallToolResult, interviewReceipt, error) {
	if args.Number < 2 {
		return nil, interviewReceipt{}, errors.New("use start_interview for a new conversation")
	}
	return s.writeInterviewTurn(ctx, args, interviewStart{})
}

func validInterviewTurn(turn interviewTurn) bool {
	return (turn.Speaker == "user" || turn.Speaker == "interviewer") && strings.TrimSpace(turn.Text) != "" && len(turn.Text) <= 16*1024
}

func numberedInterviewKey(subject, id string, number int) map[string]types.AttributeValue {
	return interviewKey(subject, fmt.Sprintf("TURN#%s#%07d", id, number))
}

func (s *Server) appendInterviewTurns(ctx context.Context, _ *mcp.CallToolRequest, args interviewBatch) (*mcp.CallToolResult, interviewReceipt, error) {
	var empty interviewReceipt
	writer, ok := interviewPermission(ctx)
	subject, err := journalSubject(ctx)
	if !ok || err != nil {
		return nil, empty, errors.New("interview permission required")
	}
	id, err := uuid.Parse(args.ID)
	if err != nil || args.ID != id.String() || len(args.Turns) == 0 || len(args.Turns) > maxInterviewBatch ||
		args.Number < 2 || args.Number > 1_000_000-len(args.Turns)+1 {
		return nil, empty, errors.New("invalid interview ID, turn number or batch size")
	}
	for _, turn := range args.Turns {
		if !validInterviewTurn(turn.interviewTurn) {
			return nil, empty, errors.New("expected user or interviewer and a nonblank turn up to 16 KiB")
		}
		if !validInterviewTimestamp(turn.ModelTime, time.Now()) {
			return nil, empty, errors.New("invalid original utterance time")
		}
	}
	read := func(number int) (storedInterviewTurn, bool, error) {
		out, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{
			TableName: &s.journalTableName, Key: numberedInterviewKey(subject, args.ID, number), ConsistentRead: aws.Bool(true),
		})
		var row storedInterviewTurn
		if err != nil || attributevalue.UnmarshalMap(out.Item, &row) != nil {
			return row, false, errInterviewStorage
		}
		return row, len(out.Item) != 0, nil
	}
	previous, exists, err := read(args.Number - 1)
	if err != nil {
		return nil, empty, err
	}
	if !exists || previous.Writer != writer {
		return nil, empty, errors.New("no preceding turn for this connection")
	}

	// Existing rows are immutable and numbered without gaps. A conditional
	// transaction inserts the entire missing suffix or none of it. Only after
	// a collision do we read the saved prefix, preserving its receipt times.
	writes := make([]types.TransactWriteItem, 0, len(args.Turns))
	for i, turn := range args.Turns {
		row := storedInterviewTurn{ConversationID: args.ID, SavedAt: time.Now().UTC(), ModelTime: turn.ModelTime, Writer: writer, Turn: turn.interviewTurn}
		item, err := attributevalue.MarshalMap(row)
		if err != nil {
			return nil, empty, errInterviewStorage
		}
		maps.Copy(item, numberedInterviewKey(subject, args.ID, args.Number+i))
		writes = append(writes, types.TransactWriteItem{Put: &types.Put{
			TableName: &s.journalTableName, Item: item, ConditionExpression: aws.String("attribute_not_exists(id)"),
		}})
	}
	saved := 0
	for saved < len(writes) {
		_, err := s.ddb.TransactWriteItems(ctx, &dynamodb.TransactWriteItemsInput{TransactItems: writes[saved:]})
		if err == nil {
			break
		}
		var cancelled *types.TransactionCanceledException
		if !errors.As(err, &cancelled) {
			return nil, empty, errInterviewStorage
		}
		before := saved
		for saved < len(writes) {
			row, exists, err := read(args.Number + saved)
			if err != nil {
				return nil, empty, err
			}
			if !exists {
				break
			}
			turn := args.Turns[saved]
			if row.Writer != writer || row.Turn != turn.interviewTurn || !equalInterviewModelTime(row.ModelTime, turn.ModelTime) {
				return nil, empty, errors.New("saved interview data cannot be changed")
			}
			saved++
		}
		if saved == before {
			// A transient transaction failure is safe to retry with the
			// original input, but must not spin indefinitely here.
			return nil, empty, errInterviewStorage
		}
	}
	return nil, interviewReceipt{ID: args.ID, NextTurn: args.Number + len(args.Turns)}, nil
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
	if !validInterviewTurn(args.interviewTurn) {
		return nil, empty, errors.New("expected user or interviewer and a nonblank turn up to 16 KiB")
	}
	if !validInterviewTimestamp(args.ModelTime, time.Now()) {
		return nil, empty, errors.New("invalid original utterance time")
	}
	key := func(number int) map[string]types.AttributeValue {
		return numberedInterviewKey(subject, args.ID, number)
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
	row := storedInterviewTurn{ConversationID: args.ID, SavedAt: time.Now().UTC(), ModelTime: args.ModelTime, Writer: writer, Turn: args.interviewTurn, TimeZone: start.TimeZone, Place: start.Place, Location: start.Location}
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
			original.Writer != requested.Writer || original.Turn != requested.Turn || original.Place != requested.Place ||
			original.TimeTurn != requested.TimeTurn || !equalInterviewModelTime(original.ModelTime, requested.ModelTime) ||
			!equalInterviewFix(original.Location, requested.Location) {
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
					if row.TimeTurn > 0 && row.TimeTurn == len(entry.Conversation) && entry.Conversation[row.TimeTurn-1].ModelTime == nil {
						entry.Conversation[row.TimeTurn-1].ModelTime = row.ModelTime
					}
					if row.Place != "" || row.Location != nil {
						entry.PlaceRevision = max(1, row.PlaceRevision)
					}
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
				if row.Place != "" || row.Location != nil {
					entry.PlaceRevision = 1
				}
			}
			entry.Conversation = append(entry.Conversation, recordedInterviewTurn{interviewTurn: row.Turn, SavedAt: row.SavedAt, ModelTime: row.ModelTime})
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
			Id: fmt.Sprintf("turn-%s-%d", turn.Speaker, i+1), Text: turn.Text, SavedAt: &turn.SavedAt, ModelTime: turn.ModelTime,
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
