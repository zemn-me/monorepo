package apiserver

import (
	"context"
	"errors"
	"fmt"
	"maps"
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

Please save both sides of this interview in my journal.`

func (s *Server) addInterviewTools(server *mcp.Server) {
	s.addInterviewRecordingTools(server)
	server.AddPrompt(&mcp.Prompt{
		Name: "journal_interview", Description: "Meet the Humanist for a new oral history interview and save both speakers’ words.",
	}, func(context.Context, *mcp.GetPromptRequest) (*mcp.GetPromptResult, error) {
		return &mcp.GetPromptResult{Messages: []*mcp.PromptMessage{
			{Role: "user", Content: &mcp.TextContent{Text: journalInterviewPrompt}},
		}}, nil
	})
	mcp.AddTool(server, &mcp.Tool{
		Name: "start_interview", Annotations: &mcp.ToolAnnotations{DestructiveHint: ptr(false), OpenWorldHint: ptr(false)},
		Description: "Start a new interview by saving its first on-record utterance. Use search_journal and get_journal_entry to reference earlier conversations. A new interview always gets its own ID.",
	}, s.startInterview)
	mcp.AddTool(server, &mcp.Tool{
		Name: "append_interview_turn", Annotations: &mcp.ToolAnnotations{DestructiveHint: ptr(false), IdempotentHint: true, OpenWorldHint: ptr(false)},
		Description: "Save the next on-record utterance verbatim using the returned id and next_turn as number. Omit off-record speech and tool output. Retry with the identical number and words. Stop appending when done. For paired audio, also call stop_interview_recording and check for acknowledgement.",
	}, s.appendInterviewTurn)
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

type interviewAppend struct {
	ID     string `json:"id"`
	Number int    `json:"number"`
	interviewTurn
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
}

var errInterviewStorage = errors.New("interview storage unavailable")

func interviewKey(subject, key string) map[string]types.AttributeValue {
	return map[string]types.AttributeValue{
		"id":   &types.AttributeValueMemberS{Value: "INTERVIEW#" + subject},
		"when": &types.AttributeValueMemberS{Value: key},
	}
}

func (s *Server) startInterview(ctx context.Context, _ *mcp.CallToolRequest, first interviewTurn) (*mcp.CallToolResult, interviewReceipt, error) {
	return s.writeInterviewTurn(ctx, interviewAppend{ID: uuid.NewString(), Number: 1, interviewTurn: first})
}

func (s *Server) appendInterviewTurn(ctx context.Context, _ *mcp.CallToolRequest, args interviewAppend) (*mcp.CallToolResult, interviewReceipt, error) {
	if args.Number < 2 {
		return nil, interviewReceipt{}, errors.New("use start_interview for a new conversation")
	}
	return s.writeInterviewTurn(ctx, args)
}

func (s *Server) writeInterviewTurn(ctx context.Context, args interviewAppend) (*mcp.CallToolResult, interviewReceipt, error) {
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
	row := storedInterviewTurn{ConversationID: args.ID, SavedAt: time.Now().UTC(), Writer: writer, Turn: args.interviewTurn}
	item, err := attributevalue.MarshalMap(row)
	if err != nil {
		return nil, empty, errInterviewStorage
	}
	maps.Copy(item, key(args.Number))
	_, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{TableName: &s.journalTableName, Item: item,
		ConditionExpression:                 aws.String("attribute_not_exists(id)"),
		ReturnValuesOnConditionCheckFailure: types.ReturnValuesOnConditionCheckFailureAllOld})
	var conflict *types.ConditionalCheckFailedException
	if errors.As(err, &conflict) {
		var original storedInterviewTurn
		if attributevalue.UnmarshalMap(conflict.Item, &original) != nil || original.Writer != writer || original.Turn != args.interviewTurn {
			return nil, empty, errors.New("this turn is already saved and cannot be changed")
		}
	} else if err != nil {
		return nil, empty, errInterviewStorage
	}
	return nil, interviewReceipt{ID: args.ID, NextTurn: args.Number + 1}, nil
}

// Search and retrieval share the normal journal tools, but an interview
// never becomes a recording or a source for the voice diary curator.
func (s *Server) readInterviews(ctx context.Context, id string) (map[string]journalMCPEntry, error) {
	access, ok := interviewPermission(ctx)
	subject, err := journalSubject(ctx)
	if !ok || err != nil {
		return nil, errors.New("interview permission required")
	}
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
			if row.Writer.ClientID != access.ClientID {
				continue
			}
			entry, found := results[row.ConversationID]
			if !found {
				entry = journalMCPEntry{ID: row.ConversationID, Title: ptr("Interview"), RecordedAt: row.SavedAt, TimeZone: "UTC", ClientID: row.Writer.ClientID, Transcript: []JournalTranscriptSegment{}}
			}
			entry.Conversation = append(entry.Conversation, row.Turn)
			results[entry.ID] = entry
		}
		if len(out.LastEvaluatedKey) == 0 {
			return results, nil
		}
		input.ExclusiveStartKey = out.LastEvaluatedKey
	}
}
