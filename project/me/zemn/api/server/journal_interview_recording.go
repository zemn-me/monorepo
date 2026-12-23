package apiserver

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/google/uuid"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func (s *Server) addInterviewRecordingTools(server *mcp.Server) {
	mcp.AddTool(server, &mcp.Tool{
		Name:        "request_interview_recording",
		Description: "When the user wants audio, give them the returned link to choose a tab and microphone. Opening the link alone does not record. Check interview_recording_status before the first question and periodically afterwards.",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: ptr(false), OpenWorldHint: ptr(false)},
	}, s.requestInterviewRecording)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "interview_recording_status",
		Description: "Check a requested interview recording. Only recording means recent audio chunks. mic_signal and tab_signal mean sound detected at least once, not speaker identity. Check both after a sound check. Warn about missing signals or unconfirmed capture. Stopped does not confirm upload.",
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: ptr(false)},
	}, s.interviewRecordingStatus)
	mcp.AddTool(server, &mcp.Tool{
		Name:        "stop_interview_recording",
		Description: "Request that this recorder stop and keep the captured audio. Use when going off record or ending the conversation. Check interview_recording_status until stopped. If unconfirmed, ask the user to stop sharing locally.",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: ptr(false), IdempotentHint: true, OpenWorldHint: ptr(false)},
	}, s.stopInterviewRecording)
}

type interviewRecordingID struct {
	RequestID string `json:"request_id"`
}

type interviewRecordingStatus struct {
	RequestID  string     `json:"request_id"`
	Session    int        `json:"session"`
	Status     string     `json:"status"`
	Link       string     `json:"link,omitempty"`
	Bytes      int        `json:"bytes"`
	MicSignal  bool       `json:"mic_signal"`
	TabSignal  bool       `json:"tab_signal"`
	LastReport *time.Time `json:"last_report,omitempty"`
}

// One bounded control record per owner. It contains no audio, URLs, tab titles
// or credentials. Its revision is independent of the spoken transcript.
type interviewRecorder struct {
	Revision                       int `dynamodbav:"revision"`
	RequestID, RecorderID, Phase   string
	Session, Bytes                 int
	Created, LastReport, LastChunk time.Time
	Stop, MicSignal, TabSignal     bool
}

func (r interviewRecorder) terminal() bool {
	return r.Phase == "stopped" || r.Phase == "discarded" || r.Phase == "failed"
}

func (r interviewRecorder) status(now time.Time) interviewRecordingStatus {
	result := interviewRecordingStatus{RequestID: r.RequestID, Session: r.Session, Status: r.Phase, Bytes: r.Bytes, MicSignal: r.MicSignal, TabSignal: r.TabSignal}
	if !r.LastReport.IsZero() {
		result.LastReport = &r.LastReport
	}
	switch {
	case r.terminal():
	case r.RecorderID == "":
		if r.Stop {
			result.Status = "cancelled"
		} else if now.Sub(r.Created) > 10*time.Minute {
			result.Status = "expired"
		} else {
			result.Link = frontendOrigin() + "/journal?recordInterview=" + r.RequestID
		}
	case now.Sub(r.LastReport) > 12*time.Second:
		result.Status = "unconfirmed"
	case r.Stop:
		result.Status = "stopping"
	case r.Phase == "recording" && (r.Bytes == 0 || now.Sub(r.LastChunk) > 12*time.Second):
		result.Status = "unconfirmed"
	}
	return result
}

func (s *Server) loadRecorder(ctx context.Context, subject string, head interviewState) (interviewRecorder, error) {
	var r interviewRecorder
	out, err := s.ddb.GetItem(ctx, &dynamodb.GetItemInput{TableName: &s.journalTableName, Key: interviewKey(subject, "RECORDER"), ConsistentRead: aws.Bool(true)})
	if err != nil || attributevalue.UnmarshalMap(out.Item, &r) != nil {
		return r, errInterviewStorage
	}
	// Closing the transcript also stops its recorder, even if the model
	// disconnects immediately after finish_interview returns.
	if head.Session > r.Session || (head.Session == r.Session && head.FinishedAt != nil) {
		r.Stop = true
	}
	return r, nil
}

var errRecorderChanged = errors.New("recording changed, check interview_recording_status")

func (s *Server) saveRecorder(ctx context.Context, subject string, r interviewRecorder) error {
	previous := r.Revision
	r.Revision++
	item, err := attributevalue.MarshalMap(r)
	if err != nil {
		return errInterviewStorage
	}
	maps.Copy(item, interviewKey(subject, "RECORDER"))
	in := &dynamodb.PutItemInput{TableName: &s.journalTableName, Item: item, ConditionExpression: aws.String("attribute_not_exists(id)")}
	if previous > 0 {
		in.ConditionExpression = aws.String("#revision = :expected")
		in.ExpressionAttributeNames = map[string]string{"#revision": "revision"}
		in.ExpressionAttributeValues = map[string]types.AttributeValue{":expected": &types.AttributeValueMemberN{Value: fmt.Sprint(previous)}}
	}
	_, err = s.ddb.PutItem(ctx, in)
	var conflict *types.ConditionalCheckFailedException
	if errors.As(err, &conflict) {
		return errRecorderChanged
	}
	if err != nil {
		return errInterviewStorage
	}
	return nil
}

func (s *Server) requestInterviewRecording(ctx context.Context, _ *mcp.CallToolRequest, _ struct{}) (*mcp.CallToolResult, interviewRecordingStatus, error) {
	subject, head, err := s.interviewHead(ctx, 0)
	if err != nil {
		return nil, interviewRecordingStatus{}, err
	}
	r, err := s.loadRecorder(ctx, subject, head)
	if err != nil {
		return nil, interviewRecordingStatus{}, err
	}
	now := time.Now().UTC()
	status := r.status(now)
	if status.Link != "" || (r.RecorderID != "" && !r.terminal() && now.Sub(r.LastReport) < time.Minute) {
		return nil, status, nil
	}
	session := head.Session
	if session == 0 || head.FinishedAt != nil {
		session++
	}
	r = interviewRecorder{Revision: r.Revision, RequestID: uuid.NewString(), Phase: "waiting", Session: session, Created: now}
	if err := s.saveRecorder(ctx, subject, r); err != nil {
		return nil, interviewRecordingStatus{}, err
	}
	return nil, r.status(now), nil
}

func (s *Server) interviewRecordingStatus(ctx context.Context, _ *mcp.CallToolRequest, id interviewRecordingID) (*mcp.CallToolResult, interviewRecordingStatus, error) {
	return s.recorderCommand(ctx, id, false)
}

func (s *Server) stopInterviewRecording(ctx context.Context, _ *mcp.CallToolRequest, id interviewRecordingID) (*mcp.CallToolResult, interviewRecordingStatus, error) {
	return s.recorderCommand(ctx, id, true)
}

func (s *Server) recorderCommand(ctx context.Context, id interviewRecordingID, stop bool) (*mcp.CallToolResult, interviewRecordingStatus, error) {
	subject, head, err := s.interviewHead(ctx, 0)
	if err != nil {
		return nil, interviewRecordingStatus{}, err
	}
	for range 3 {
		r, err := s.loadRecorder(ctx, subject, head)
		if err != nil {
			return nil, interviewRecordingStatus{}, err
		}
		if id.RequestID == "" || r.RequestID != id.RequestID {
			return nil, interviewRecordingStatus{}, errors.New("unknown recording request")
		}
		if stop && !r.Stop && !r.terminal() {
			r.Stop = true
			if err := s.saveRecorder(ctx, subject, r); err != nil {
				if errors.Is(err, errRecorderChanged) {
					continue
				}
				return nil, interviewRecordingStatus{}, err
			}
		}
		return nil, r.status(time.Now().UTC()), nil
	}
	return nil, interviewRecordingStatus{}, errRecorderChanged
}

// Only the authenticated website can claim a request or attest to capture.
// A stop is sticky across heartbeats and requires a final browser acknowledgement.
func (s *Server) PostJournalInterviewRecorder(ctx context.Context, req PostJournalInterviewRecorderRequestObject) (PostJournalInterviewRecorderResponseObject, error) {
	subject, err := journalSubject(ctx)
	if err != nil {
		return nil, err
	}
	body := req.Body
	conflict := PostJournalInterviewRecorder409Response{}
	if body == nil || body.RecorderId == uuid.Nil || body.Bytes < 0 {
		return conflict, nil
	}
	_, head, err := s.readInterviewHead(ctx, subject, 0)
	if err != nil {
		return nil, err
	}
	for range 3 {
		r, err := s.loadRecorder(ctx, subject, head)
		if err != nil {
			return nil, err
		}
		now := time.Now().UTC()
		if r.RequestID != body.RequestId.String() || r.terminal() || body.Bytes < r.Bytes {
			return conflict, nil
		}
		if r.RecorderID == "" {
			if r.status(now).Link == "" || body.Phase != "starting" {
				return conflict, nil
			}
			r.RecorderID = body.RecorderId.String()
		} else if r.RecorderID != body.RecorderId.String() {
			return conflict, nil
		}
		if body.Bytes > r.Bytes {
			r.LastChunk = now
		}
		r.LastReport, r.Phase, r.Bytes = now, string(body.Phase), body.Bytes
		r.MicSignal, r.TabSignal = r.MicSignal || body.MicSignal, r.TabSignal || body.TabSignal
		if err := s.saveRecorder(ctx, subject, r); err != nil {
			if errors.Is(err, errRecorderChanged) {
				continue
			}
			return nil, err
		}
		return PostJournalInterviewRecorder200JSONResponse(r.Stop), nil
	}
	return conflict, nil
}
