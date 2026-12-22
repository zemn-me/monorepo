package apiserver

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"maps"
	"mime"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/aws/signer/v4"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	s3types "github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/aws/aws-sdk-go-v2/service/sts"
	"github.com/aws/smithy-go"
	smithyhttp "github.com/aws/smithy-go/transport/http"
	"github.com/zemn-me/monorepo/project/me/zemn/api/server/auth"
)

type fakeJournalObjects struct {
	abortErr       error
	uploads        map[string][]byte
	uploadMetadata map[string]map[string]string
	nextUpload     int
	objects        map[string][]byte
	metadata       map[string]map[string]string
}

type interruptedJournalDelete struct {
	JournalObjectStore
	key string
}

func (o interruptedJournalDelete) DeleteObject(ctx context.Context, in *s3.DeleteObjectInput, opts ...func(*s3.Options)) (*s3.DeleteObjectOutput, error) {
	if *in.Key == o.key {
		return nil, errors.New("interrupted deletion")
	}
	return o.JournalObjectStore.DeleteObject(ctx, in, opts...)
}

type deniedJournalHead struct {
	JournalObjectStore
	key string
}

func (o deniedJournalHead) HeadObject(ctx context.Context, in *s3.HeadObjectInput, opts ...func(*s3.Options)) (*s3.HeadObjectOutput, error) {
	if *in.Key == o.key {
		return nil, &smithyhttp.ResponseError{
			Response: &smithyhttp.Response{Response: &http.Response{StatusCode: http.StatusForbidden}},
			Err:      &smithy.GenericAPIError{Code: "Forbidden"},
		}
	}
	return o.JournalObjectStore.HeadObject(ctx, in, opts...)
}

func (f *fakeJournalObjects) CreateMultipartUpload(_ context.Context, in *s3.CreateMultipartUploadInput, _ ...func(*s3.Options)) (*s3.CreateMultipartUploadOutput, error) {
	if f.uploads == nil {
		f.uploads = map[string][]byte{}
	}
	if f.uploadMetadata == nil {
		f.uploadMetadata = map[string]map[string]string{}
	}
	f.nextUpload++
	id := fmt.Sprint(f.nextUpload)
	f.uploads[id] = nil
	f.uploadMetadata[id] = in.Metadata
	return &s3.CreateMultipartUploadOutput{UploadId: &id}, nil
}
func (f *fakeJournalObjects) UploadPart(_ context.Context, in *s3.UploadPartInput, _ ...func(*s3.Options)) (*s3.UploadPartOutput, error) {
	if _, ok := f.uploads[*in.UploadId]; !ok {
		return nil, &s3types.NoSuchUpload{}
	}
	data, err := io.ReadAll(in.Body)
	if err != nil {
		return nil, err
	}
	f.uploads[*in.UploadId] = data
	return &s3.UploadPartOutput{ETag: aws.String("part"), ChecksumCRC32: aws.String(base64.StdEncoding.EncodeToString(binary.BigEndian.AppendUint32(nil, crc32.ChecksumIEEE(data))))}, nil
}
func (f *fakeJournalObjects) CompleteMultipartUpload(_ context.Context, in *s3.CompleteMultipartUploadInput, _ ...func(*s3.Options)) (*s3.CompleteMultipartUploadOutput, error) {
	data, ok := f.uploads[*in.UploadId]
	if !ok {
		return nil, &s3types.NoSuchUpload{}
	}
	if _, exists := f.objects[*in.Key]; exists && in.IfNoneMatch != nil {
		return nil, &smithy.GenericAPIError{Code: "PreconditionFailed"}
	}
	if f.objects == nil {
		f.objects = map[string][]byte{}
	}
	f.objects[*in.Key] = data
	if f.metadata == nil {
		f.metadata = map[string]map[string]string{}
	}
	f.metadata[*in.Key] = f.uploadMetadata[*in.UploadId]
	delete(f.uploadMetadata, *in.UploadId)
	delete(f.uploads, *in.UploadId)
	return &s3.CompleteMultipartUploadOutput{}, nil
}
func TestPatchJournalDatePropagatesCleanupFailureAfterConditionalCompletion(t *testing.T) {
	s, _, ctx, entries, _ := journalKnowledgeFixture(t)
	entry := entries[0]
	store := s.journalObjects.(*fakeJournalObjects)
	key := "entries/" + entry.Id + "/metadata.json"
	delete(store.objects, key)
	store.abortErr = errors.New("multipart cleanup unavailable")
	s.journalObjects = &lifecycleObjects{JournalObjectStore: store, beforeComplete: func(object string) error {
		if key == object {
			return &smithy.GenericAPIError{Code: "PreconditionFailed"}
		}
		return nil
	}}
	response, err := s.PatchJournalEntriesEntryId(ctx, PatchJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(entry.Id), Body: &JournalEntryDateUpdate{RecordedDate: "2026-06-12"}})
	if response != nil || !errors.Is(err, store.abortErr) {
		t.Fatalf("failed cleanup = %T, %v", response, err)
	}
}

func TestPatchJournalDateClassifiesMissingUploadOnlyForRevokedSource(t *testing.T) {
	for _, tc := range []struct {
		name   string
		remove bool
	}{
		{"source deleted", true}, {"source still present", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, _, ctx, entries, _ := journalKnowledgeFixture(t)
			entry := entries[0]
			id := openapiUUID(entry.Id)
			store := s.journalObjects.(*fakeJournalObjects)
			key := "entries/" + entry.Id + "/metadata.json"
			delete(store.objects, key)
			mirror := &lifecycleObjects{JournalObjectStore: store}
			s.journalObjects = mirror
			mirror.beforeComplete = func(object string) error {
				if object != key {
					return nil
				}
				mirror.beforeComplete = nil
				if !tc.remove {
					return &s3types.NoSuchUpload{}
				}
				result, err := s.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: id})
				if _, ok := result.(DeleteJournalEntriesEntryId204Response); !ok || err != nil {
					t.Fatalf("delete = %T, %v", result, err)
				}
				return nil
			}
			result, err := s.PatchJournalEntriesEntryId(ctx, PatchJournalEntriesEntryIdRequestObject{EntryId: id, Body: &JournalEntryDateUpdate{RecordedDate: "2026-06-12"}})
			if tc.remove {
				if _, ok := result.(PatchJournalEntriesEntryId409JSONResponse); !ok || err != nil {
					t.Fatalf("superseded edit = %T, %v", result, err)
				}
				if _, exists := store.objects[key]; exists {
					t.Fatal("removed mirror was restored")
				}
			} else if result != nil || !journalMirrorUploadMissing(err) {
				t.Fatalf("lost upload for unchanged source = %T, %v", result, err)
			}
		})
	}
}

func (f *fakeJournalObjects) AbortMultipartUpload(_ context.Context, in *s3.AbortMultipartUploadInput, _ ...func(*s3.Options)) (*s3.AbortMultipartUploadOutput, error) {
	if f.abortErr != nil {
		return nil, f.abortErr
	}
	if _, ok := f.uploads[*in.UploadId]; !ok {
		return nil, &s3types.NoSuchUpload{}
	}
	delete(f.uploads, *in.UploadId)
	delete(f.uploadMetadata, *in.UploadId)
	return &s3.AbortMultipartUploadOutput{}, nil
}
func (f *fakeJournalObjects) ListParts(_ context.Context, in *s3.ListPartsInput, _ ...func(*s3.Options)) (*s3.ListPartsOutput, error) {
	if _, ok := f.uploads[*in.UploadId]; !ok {
		return nil, &smithy.GenericAPIError{Code: "NoSuchUpload"}
	}
	return &s3.ListPartsOutput{}, nil
}

func (f *fakeJournalObjects) DeleteObject(_ context.Context, input *s3.DeleteObjectInput, _ ...func(*s3.Options)) (*s3.DeleteObjectOutput, error) {
	if match := aws.ToString(input.IfMatch); match != "" {
		if old, ok := f.objects[*input.Key]; ok && match != fmt.Sprintf("%x", sha256.Sum256(old)) {
			return nil, &smithy.GenericAPIError{Code: "PreconditionFailed"}
		}
	}
	delete(f.objects, *input.Key)
	delete(f.metadata, *input.Key)
	return &s3.DeleteObjectOutput{}, nil
}

func (f *fakeJournalObjects) HeadObject(_ context.Context, in *s3.HeadObjectInput, _ ...func(*s3.Options)) (*s3.HeadObjectOutput, error) {
	body, ok := f.objects[*in.Key]
	if !ok {
		return nil, &s3types.NotFound{}
	}
	return &s3.HeadObjectOutput{Metadata: f.metadata[*in.Key], ContentLength: aws.Int64(int64(len(body))), ETag: aws.String(fmt.Sprintf("%x", sha256.Sum256(body)))}, nil
}

func (f *fakeJournalObjects) PutObject(_ context.Context, input *s3.PutObjectInput, _ ...func(*s3.Options)) (*s3.PutObjectOutput, error) {
	if f.objects == nil {
		f.objects = map[string][]byte{}
	}
	if _, exists := f.objects[*input.Key]; exists && aws.ToString(input.IfNoneMatch) == "*" {
		return nil, &smithy.GenericAPIError{Code: "PreconditionFailed"}
	}
	if input.IfMatch != nil {
		old, exists := f.objects[*input.Key]
		if !exists || *input.IfMatch != fmt.Sprintf("%x", sha256.Sum256(old)) {
			return nil, &smithy.GenericAPIError{Code: "PreconditionFailed"}
		}
	}
	body, err := io.ReadAll(input.Body)
	if err != nil {
		return nil, err
	}
	f.objects[*input.Key] = body
	if f.metadata == nil {
		f.metadata = map[string]map[string]string{}
	}
	f.metadata[*input.Key] = input.Metadata
	return &s3.PutObjectOutput{}, nil
}

func (f *fakeJournalObjects) GetObject(_ context.Context, input *s3.GetObjectInput, _ ...func(*s3.Options)) (*s3.GetObjectOutput, error) {
	body, ok := f.objects[*input.Key]
	if !ok {
		return nil, &s3types.NoSuchKey{}
	}
	length := int64(len(body))
	return &s3.GetObjectOutput{
		Body: io.NopCloser(strings.NewReader(string(body))), ContentLength: &length, ETag: aws.String(fmt.Sprintf("%x", sha256.Sum256(body))),
	}, nil
}

type fakeJournalPresigner struct{}

func (fakeJournalPresigner) PresignPutObject(_ context.Context, input *s3.PutObjectInput, _ ...func(*s3.PresignOptions)) (*v4.PresignedHTTPRequest, error) {
	return &v4.PresignedHTTPRequest{
		Method: http.MethodPut,
		URL:    "https://upload.invalid/" + *input.Key,
		SignedHeader: http.Header{
			"Content-Type":  []string{*input.ContentType},
			"If-None-Match": []string{*input.IfNoneMatch},
		},
	}, nil
}

func (fakeJournalPresigner) PresignGetObject(_ context.Context, input *s3.GetObjectInput, _ ...func(*s3.PresignOptions)) (*v4.PresignedHTTPRequest, error) {
	return &v4.PresignedHTTPRequest{Method: http.MethodGet, URL: "https://audio.invalid/" + *input.Key}, nil
}

type recordingJournalPresigner struct {
	fakeJournalPresigner
	getExpires time.Duration
	putExpires time.Duration
}

func (r *recordingJournalPresigner) PresignPutObject(ctx context.Context, input *s3.PutObjectInput, optionFunctions ...func(*s3.PresignOptions)) (*v4.PresignedHTTPRequest, error) {
	options := s3.PresignOptions{}
	for _, apply := range optionFunctions {
		apply(&options)
	}
	r.putExpires = options.Expires
	return r.fakeJournalPresigner.PresignPutObject(ctx, input)
}

func (r *recordingJournalPresigner) PresignGetObject(ctx context.Context, input *s3.GetObjectInput, optionFunctions ...func(*s3.PresignOptions)) (*v4.PresignedHTTPRequest, error) {
	options := s3.PresignOptions{}
	for _, apply := range optionFunctions {
		apply(&options)
	}
	r.getExpires = options.Expires
	return r.fakeJournalPresigner.PresignGetObject(ctx, input)
}

type fakeJournalAI struct{}

func (fakeJournalAI) Transcribe(_ context.Context, audio io.Reader, _ string) (JournalTranscriptionResult, error) {
	if _, err := io.Copy(io.Discard, audio); err != nil {
		return JournalTranscriptionResult{}, err
	}
	return JournalTranscriptionResult{
		DurationMs: 1750,
		Segments: []JournalTranscriptSegment{{
			Id: "s0", StartMs: 0, EndMs: 1500, Text: "Today I planted rosemary.",
		}},
	}, nil
}

func (ai fakeJournalAI) AnalyzeEntry(ctx context.Context, _ time.Time, _ string, sources []JournalSummarySource) (JournalEntryAnalysisResult, error) {
	summary, err := ai.Summarize(ctx, "entry", sources)
	return JournalEntryAnalysisResult{Summary: summary}, err
}

type inferredDateJournalAI struct {
	fakeJournalAI
	recordedDate string
}

func (ai inferredDateJournalAI) AnalyzeEntry(ctx context.Context, provisionalRecordedAt time.Time, timeZone string, sources []JournalSummarySource) (JournalEntryAnalysisResult, error) {
	analysis, err := ai.fakeJournalAI.AnalyzeEntry(ctx, provisionalRecordedAt, timeZone, sources)
	analysis.RecordedDate = ai.recordedDate
	return analysis, err
}

type recordingJournalAI struct {
	periods []string
}

func (*recordingJournalAI) Transcribe(ctx context.Context, audio io.Reader, contentType string) (JournalTranscriptionResult, error) {
	return (fakeJournalAI{}).Transcribe(ctx, audio, contentType)
}

func (f *recordingJournalAI) AnalyzeEntry(ctx context.Context, provisionalRecordedAt time.Time, timeZone string, sources []JournalSummarySource) (JournalEntryAnalysisResult, error) {
	f.periods = append(f.periods, "entry")
	return (fakeJournalAI{}).AnalyzeEntry(ctx, provisionalRecordedAt, timeZone, sources)
}

func (f *recordingJournalAI) Summarize(ctx context.Context, period string, sources []JournalSummarySource) (JournalSummaryResult, error) {
	f.periods = append(f.periods, period)
	return (fakeJournalAI{}).Summarize(ctx, period, sources)
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return f(request)
}

type fragmentedReader struct {
	source io.Reader
	reads  int
}

func (r *fragmentedReader) Read(buffer []byte) (int, error) {
	r.reads++
	if len(buffer) > 7 {
		buffer = buffer[:7]
	}
	return r.source.Read(buffer)
}

func testMP4Box(typ string, payload []byte) []byte {
	encoded := make([]byte, 8+len(payload))
	binary.BigEndian.PutUint32(encoded[:4], uint32(len(encoded)))
	copy(encoded[4:8], typ)
	copy(encoded[8:], payload)
	return encoded
}

func testMP4(recordedAt time.Time, version byte) []byte {
	seconds := uint64(recordedAt.Unix() + quickTimeUnixEpochOffset)
	movieHeader := make([]byte, 12)
	movieHeader[0] = version
	if version == 0 {
		binary.BigEndian.PutUint32(movieHeader[4:8], uint32(seconds))
	} else {
		binary.BigEndian.PutUint64(movieHeader[4:12], seconds)
	}
	return bytes.Join([][]byte{
		testMP4Box("ftyp", []byte("M4A ")),
		testMP4Box("mdat", []byte("voice note audio")),
		testMP4Box("moov", bytes.Join([][]byte{
			testMP4Box("free", []byte("padding")),
			testMP4Box("mvhd", movieHeader),
		}, nil)),
	}, nil)
}

func TestObserveQuickTimeCreationTimeStreamsAudio(t *testing.T) {
	recordedAt := time.Date(2024, time.March, 4, 5, 6, 7, 0, time.UTC)
	for _, version := range []byte{0, 1} {
		t.Run(fmt.Sprintf("version-%d", version), func(t *testing.T) {
			audio := testMP4(recordedAt, version)
			observed, finish := observeQuickTimeCreationTime(&fragmentedReader{source: bytes.NewReader(audio)})
			streamed, err := io.ReadAll(observed)
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(streamed, audio) {
				t.Fatal("metadata inspection changed the streamed audio")
			}
			got, ok := finish()
			if !ok || !got.Equal(recordedAt) {
				t.Fatalf("creation time = %v, %v; want %v, true", got, ok, recordedAt)
			}
		})
	}
}

type fakeJournalSTS struct {
	input *sts.GetWebIdentityTokenInput
	calls int
}

func (f *fakeJournalSTS) GetWebIdentityToken(_ context.Context, input *sts.GetWebIdentityTokenInput, _ ...func(*sts.Options)) (*sts.GetWebIdentityTokenOutput, error) {
	f.input = input
	f.calls++
	return &sts.GetWebIdentityTokenOutput{WebIdentityToken: aws.String("aws-subject-jwt")}, nil
}

func TestOpenAIWorkloadIdentityExchangesAWSIdentity(t *testing.T) {
	stsClient := &fakeJournalSTS{}
	tokenExchanges := 0
	apiRequests := 0
	client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		switch request.URL.Host {
		case "auth.openai.com":
			tokenExchanges++
			var payload map[string]string
			if err := json.NewDecoder(request.Body).Decode(&payload); err != nil {
				return nil, err
			}
			if payload["subject_token"] != "aws-subject-jwt" ||
				payload["identity_provider_id"] != "provider-id" ||
				payload["service_account_id"] != "service-account-id" {
				return nil, fmt.Errorf("unexpected token exchange payload: %#v", payload)
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Status:     "200 OK",
				Body:       io.NopCloser(strings.NewReader(`{"access_token":"openai-access-token","token_type":"Bearer","expires_in":3600}`)),
				Header:     make(http.Header),
			}, nil
		case "api.openai.com":
			apiRequests++
			if got := request.Header.Get("Authorization"); got != "Bearer openai-access-token" {
				return nil, fmt.Errorf("Authorization = %q", got)
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Status:     "200 OK",
				Body:       io.NopCloser(strings.NewReader(`{}`)),
				Header:     make(http.Header),
			}, nil
		default:
			return nil, fmt.Errorf("unexpected request host %q", request.URL.Host)
		}
	})}
	journalAI, err := newOpenAIJournalAIWithWorkloadIdentity("provider-id", "service-account-id", stsClient)
	if err != nil {
		t.Fatal(err)
	}
	ai := journalAI.(*openAIJournalAI)
	ai.client = client
	for range 2 {
		request, err := http.NewRequest(http.MethodGet, "https://api.openai.com/v1/models", nil)
		if err != nil {
			t.Fatal(err)
		}
		response, err := ai.request(context.Background(), request)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
	}
	if stsClient.calls != 1 || tokenExchanges != 1 || apiRequests != 2 {
		t.Fatalf("calls = STS %d/token exchange %d/API %d, want 1/1/2", stsClient.calls, tokenExchanges, apiRequests)
	}
	if got := stsClient.input.Audience; !slices.Equal(got, []string{openAIWorkloadAudience}) {
		t.Fatalf("STS audience = %v", got)
	}
	if got := aws.ToInt32(stsClient.input.DurationSeconds); got != 300 {
		t.Fatalf("STS duration = %d", got)
	}
	if got := aws.ToString(stsClient.input.SigningAlgorithm); got != "ES384" {
		t.Fatalf("STS signing algorithm = %q", got)
	}
}

func TestOpenAITranscriptionStreamsMultipartAudio(t *testing.T) {
	audio := strings.Repeat("arbitrary audio chunk", 4096)
	expectedHash := sha256.Sum256([]byte(audio))
	fragmented := &fragmentedReader{source: strings.NewReader(audio)}
	var receivedHash [sha256.Size]byte
	var receivedBytes int64
	receivedFields := map[string]string{}
	client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		mediaType, parameters, err := mime.ParseMediaType(request.Header.Get("Content-Type"))
		if err != nil || mediaType != "multipart/form-data" {
			return nil, fmt.Errorf("invalid multipart content type %q: %w", mediaType, err)
		}
		parts := multipart.NewReader(request.Body, parameters["boundary"])
		for {
			part, err := parts.NextPart()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				return nil, err
			}
			if part.FormName() != "file" {
				value, err := io.ReadAll(part)
				if err != nil {
					return nil, err
				}
				receivedFields[part.FormName()] = string(value)
				continue
			}
			hash := sha256.New()
			receivedBytes, err = io.Copy(hash, part)
			if err != nil {
				return nil, err
			}
			copy(receivedHash[:], hash.Sum(nil))
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Status:     "200 OK",
			Body: io.NopCloser(strings.NewReader(
				`{"duration":1.25,"segments":[{"id":0,"start":0,"end":1,"text":"streamed"}]}`,
			)),
			Header: make(http.Header),
		}, nil
	})}
	ai := &openAIJournalAI{apiKey: "test", client: client}
	transcription, err := ai.Transcribe(context.Background(), fragmented, "audio/mp4")
	if err != nil {
		t.Fatal(err)
	}
	if receivedBytes != int64(len(audio)) || receivedHash != expectedHash {
		t.Fatalf("received %d bytes with hash %x, want %d bytes with hash %x", receivedBytes, receivedHash, len(audio), expectedHash)
	}
	if fragmented.reads < 2 {
		t.Fatalf("audio source was read only %d time(s), want fragmented streaming reads", fragmented.reads)
	}
	if got := receivedFields["prompt"]; got != journalTranscriptionPrompt {
		t.Fatalf("transcription prompt = %q, want punctuation exemplar %q", got, journalTranscriptionPrompt)
	}
	if transcription.DurationMs != 1250 || len(transcription.Segments) != 1 || transcription.Segments[0].Text != "streamed" {
		t.Fatalf("transcription = %#v", transcription)
	}
}

func TestOpenAISummaryUsesGeneratedRequestAndResponseTypes(t *testing.T) {
	sources := []JournalSummarySource{{
		Label: "entry",
		Text:  "A real transcript segment.",
		Citations: []JournalCitation{{
			EntryId: "entry-1", SegmentId: "s0", Quote: "A real transcript segment.",
		}},
	}}
	client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		var payload map[string]any
		if err := json.NewDecoder(request.Body).Decode(&payload); err != nil {
			return nil, err
		}
		if payload["store"] != false {
			return nil, fmt.Errorf("store = %v, want false", payload["store"])
		}
		reasoning, ok := payload["reasoning"].(map[string]any)
		if !ok || reasoning["effort"] != "medium" {
			return nil, fmt.Errorf("reasoning = %v, want medium effort", payload["reasoning"])
		}
		if payload["model"] != journalSummaryModel {
			return nil, fmt.Errorf("model = %v, want %q", payload["model"], journalSummaryModel)
		}
		instructions, ok := payload["instructions"].(string)
		if !ok {
			return nil, fmt.Errorf("instructions = %T, want string", payload["instructions"])
		}
		if !strings.Contains(instructions, journalWritingInstructions) {
			return nil, errors.New("summary request omitted shared writing guidance")
		}
		if instructions != journalSummaryInstructions {
			return nil, errors.New("request did not use the journal narrative summary instructions")
		}
		if !strings.Contains(instructions, "[^1]") {
			return nil, fmt.Errorf("instructions do not require inline Markdown citations: %q", instructions)
		}
		if _, ok := payload["input"].(string); !ok {
			return nil, fmt.Errorf("input = %T, want string", payload["input"])
		}
		text, ok := payload["text"].(map[string]any)
		if !ok {
			return nil, fmt.Errorf("text = %T, want object", payload["text"])
		}
		format, ok := text["format"].(map[string]any)
		if !ok {
			return nil, fmt.Errorf("text.format = %T, want object", text["format"])
		}
		if format["type"] != "json_schema" || format["strict"] != true {
			return nil, fmt.Errorf("text.format = %#v, want strict JSON schema", format)
		}
		schema, ok := format["schema"].(map[string]any)
		if !ok {
			return nil, fmt.Errorf("text.format.schema = %T, want object", format["schema"])
		}
		properties, ok := schema["properties"].(map[string]any)
		if !ok {
			return nil, fmt.Errorf("schema.properties = %T, want object", schema["properties"])
		}
		for _, property := range []string{"blocks", "title"} {
			if _, ok := properties[property]; !ok {
				return nil, fmt.Errorf("schema is missing generated %q property", property)
			}
		}
		if _, ok := properties["themes"]; ok {
			return nil, errors.New("schema still contains generated themes")
		}
		if schema["additionalProperties"] != false {
			return nil, fmt.Errorf("schema.additionalProperties = %v, want false", schema["additionalProperties"])
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Status:     "200 OK",
			Body: io.NopCloser(strings.NewReader(`{
				"instructions": "Summarize a private voice journal.",
				"output": [
					{"type": "reasoning", "id": "reasoning-1", "summary": []},
					{
						"type": "message",
						"id": "message-1",
						"status": "completed",
						"role": "assistant",
						"content": [{
							"type": "output_text",
							"annotations": [],
							"logprobs": [],
							"text": "{\"title\":\"Generated title\",\"blocks\":[{\"markdown\":\"Grounded.[^1]\",\"citations\":[{\"entryId\":\"entry-1\",\"segmentId\":\"s0\",\"quote\":\"A real transcript segment.\"}]}]}"
						}]
					}
				]
			}`)),
			Header: make(http.Header),
		}, nil
	})}
	ai := &openAIJournalAI{apiKey: "test", client: client}
	summary, err := ai.Summarize(context.Background(), "entry", sources)
	if err != nil {
		t.Fatal(err)
	}
	if summary.Title != "Generated title" || len(summary.Blocks) != 1 || len(summary.Blocks[0].Citations) != 1 {
		t.Fatalf("summary = %#v", summary)
	}
}

func TestOpenAIEntryAnalysisInfersExplicitEntryDate(t *testing.T) {
	sources := []JournalSummarySource{{
		Label: "entry",
		Text:  "This entry is from Thursday the 13th of August.",
		Citations: []JournalCitation{{
			EntryId: "entry-1", SegmentId: "s0", Quote: "This entry is from Thursday the 13th of August.",
		}},
	}}
	provisionalRecordedAt := time.Date(2026, time.August, 14, 23, 25, 0, 0, time.FixedZone("PDT", -7*60*60))
	client := &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		var payload map[string]any
		if err := json.NewDecoder(request.Body).Decode(&payload); err != nil {
			return nil, err
		}
		instructions, _ := payload["instructions"].(string)
		if !strings.Contains(instructions, journalWritingInstructions) {
			return nil, errors.New("entry analysis omitted shared writing guidance")
		}
		if payload["instructions"] != journalEntryAnalysisInstructions {
			return nil, errors.New("request did not use the journal entry date instructions")
		}
		input, ok := payload["input"].(string)
		if !ok || !strings.Contains(input, provisionalRecordedAt.Format(time.RFC3339)) || !strings.Contains(input, "America/Los_Angeles") {
			return nil, fmt.Errorf("entry analysis input lacks provisional date context: %#v", payload["input"])
		}
		text, ok := payload["text"].(map[string]any)
		if !ok {
			return nil, fmt.Errorf("text = %T, want object", payload["text"])
		}
		format, ok := text["format"].(map[string]any)
		if !ok {
			return nil, fmt.Errorf("text.format = %T, want object", text["format"])
		}
		schema, ok := format["schema"].(map[string]any)
		if !ok {
			return nil, fmt.Errorf("text.format.schema = %T, want object", format["schema"])
		}
		properties, ok := schema["properties"].(map[string]any)
		if !ok {
			return nil, fmt.Errorf("schema.properties = %T, want object", schema["properties"])
		}
		for _, property := range []string{"recordedDate", "summary"} {
			if _, ok := properties[property]; !ok {
				return nil, fmt.Errorf("entry analysis schema is missing %q", property)
			}
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Status:     "200 OK",
			Body: io.NopCloser(strings.NewReader(`{
				"output": [{
					"type": "message",
					"id": "message-1",
					"status": "completed",
					"role": "assistant",
					"content": [{
						"type": "output_text",
						"annotations": [],
						"logprobs": [],
						"text": "{\"summary\":{\"title\":\"Thursday reflection\",\"blocks\":[{\"markdown\":\"Assigned to Thursday.[^1]\",\"citations\":[{\"entryId\":\"entry-1\",\"segmentId\":\"s0\",\"quote\":\"This entry is from Thursday the 13th of August.\"}]}]},\"recordedDate\":\"2026-08-13\"}"
					}]
				}]
			}`)),
			Header: make(http.Header),
		}, nil
	})}
	analysis, err := (&openAIJournalAI{apiKey: "test", client: client}).AnalyzeEntry(
		context.Background(), provisionalRecordedAt, "America/Los_Angeles", sources,
	)
	if err != nil {
		t.Fatal(err)
	}
	if analysis.RecordedDate != "2026-08-13" || analysis.Summary.Title != "Thursday reflection" {
		t.Fatalf("analysis = %#v", analysis)
	}
}

func TestJournalSummaryInstructionsRequireNarrativeSynthesis(t *testing.T) {
	for _, requirement := range []string{
		"story of his life and thinking over time",
		"not a keyword sample or a list of themes",
		"Return a short title",
		"synthesize the development",
		"Preserve uncertainty",
		"Distinguish what Thomas directly said from interpretation",
		`Do not use generic headings or labels such as "Theme"`,
	} {
		if !strings.Contains(journalSummaryInstructions, requirement) {
			t.Errorf("journal summary instructions are missing %q", requirement)
		}
	}
	for _, removed := range []string{
		"short, specific generated title",
		"The title must name a specific subject or movement",
		"Be reflective, not diagnostic",
	} {
		if strings.Contains(journalSummaryInstructions, removed) {
			t.Errorf("journal summary instructions still contain %q", removed)
		}
	}
}

func TestJournalEntryAnalysisInstructionsRequireGroundedRecordingDate(t *testing.T) {
	for _, requirement := range []string{
		"explicitly assigns this recording or journal entry",
		`"this entry is from 13 August"`,
		"even if the audio file was created at a different time",
		"Do not require the speaker to say that the audio is being recorded on that date",
		"Do not mistake the date of a remembered, planned, or otherwise discussed event for the entry's date",
		"set recordedDate to an empty string",
	} {
		if !strings.Contains(journalEntryAnalysisInstructions, requirement) {
			t.Errorf("journal entry analysis instructions are missing %q", requirement)
		}
	}
}

func (fakeJournalAI) Summarize(_ context.Context, period string, sources []JournalSummarySource) (JournalSummaryResult, error) {
	var citations []JournalCitation
	for _, source := range sources {
		citations = append(citations, source.Citations...)
	}
	var references strings.Builder
	for index := range citations {
		fmt.Fprintf(&references, "[^%d]", index+1)
	}
	return JournalSummaryResult{
		Title: period + " narrative",
		Blocks: []JournalSummaryBlock{{
			Markdown:  "A reflection grounded in the transcript." + references.String(),
			Citations: citations,
		}},
	}, nil
}

func TestJournalPeriodBoundsUseRequestedTimeZone(t *testing.T) {
	location, err := time.LoadLocation("America/Los_Angeles")
	if err != nil {
		t.Fatal(err)
	}
	at := time.Date(2026, time.July, 26, 23, 30, 0, 0, time.UTC)
	start, end := periodBounds(at, location, "day")

	if got, want := start.Format(time.RFC3339), "2026-07-26T07:00:00Z"; got != want {
		t.Fatalf("day start = %s, want %s", got, want)
	}
	if got, want := end.Format(time.RFC3339), "2026-07-27T07:00:00Z"; got != want {
		t.Fatalf("day end = %s, want %s", got, want)
	}

	start, end = periodBounds(at, location, "week")
	if got, want := start.Format(time.RFC3339), "2026-07-20T07:00:00Z"; got != want {
		t.Fatalf("week start = %s, want %s", got, want)
	}
	if got, want := end.Format(time.RFC3339), "2026-07-27T07:00:00Z"; got != want {
		t.Fatalf("week end = %s, want %s", got, want)
	}
}

func TestValidateJournalSummaryRejectsInventedSegments(t *testing.T) {
	sources := []JournalSummarySource{{
		Label: "entry", Text: "A real transcript segment.",
		Citations: []JournalCitation{{EntryId: "entry-1", SegmentId: "s0", Quote: "Grounded source"}},
	}}
	valid := JournalSummaryResult{
		Title:  "Real",
		Blocks: []JournalSummaryBlock{{Markdown: "Grounded.[^1]", Citations: sources[0].Citations}},
	}
	if err := validateJournalSummary(valid, sources); err != nil {
		t.Fatalf("valid summary rejected: %v", err)
	}
	invalid := JournalSummaryResult{
		Title: "Invented",
		Blocks: []JournalSummaryBlock{{
			Markdown:  "Ungrounded.[^1]",
			Citations: []JournalCitation{{EntryId: "entry-1", SegmentId: "invented", Quote: "Invented source"}},
		}},
	}
	if err := validateJournalSummary(invalid, sources); err == nil {
		t.Fatal("invented citation was accepted")
	}
	tamperedQuote := JournalSummaryResult{
		Title: "Tampered quote",
		Blocks: []JournalSummaryBlock{{
			Markdown:  "Misquoted.[^1]",
			Citations: []JournalCitation{{EntryId: "entry-1", SegmentId: "s0", Quote: "Not what the transcript said"}},
		}},
	}
	if err := validateJournalSummary(tamperedQuote, sources); err == nil {
		t.Fatal("citation with a modified transcript quote was accepted")
	}
	missingReference := JournalSummaryResult{
		Title:  "Missing reference",
		Blocks: []JournalSummaryBlock{{Markdown: "Grounded.", Citations: sources[0].Citations}},
	}
	if err := validateJournalSummary(missingReference, sources); err == nil {
		t.Fatal("citation missing its inline Markdown reference was accepted")
	}
}

func TestSummaryTextOmitsChildCitationReferences(t *testing.T) {
	summary := JournalSummary{Blocks: []JournalSummaryBlock{
		{Markdown: "First claim.[^1]", Citations: []JournalCitation{{EntryId: "entry-1", SegmentId: "s0", Quote: "First source"}}},
		{Markdown: "Second **claim**.[^1][^2]", Citations: []JournalCitation{{EntryId: "entry-1", SegmentId: "s1", Quote: "Second source"}, {EntryId: "entry-2", SegmentId: "s0", Quote: "Third source"}}},
	}}
	if got, want := summaryText(summary), "First claim.\n\nSecond **claim**."; got != want {
		t.Fatalf("summary text = %q, want %q", got, want)
	}
}

func TestJournalIsRestrictedToThomasIndependentOfScope(t *testing.T) {
	ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
		Issuer: "https://api.zemn.me", Subject: "someone-else",
	})
	if _, err := journalSubject(ctx); err == nil {
		t.Fatal("non-owner subject was allowed to address the journal")
	}
}

func TestLocalJournalSubjectUsesOwnerStoragePartition(t *testing.T) {
	ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
		Issuer: "http://localhost", Subject: journalLocalOwnerSubject,
	})
	subject, err := journalSubject(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if subject != journalOwnerSubject {
		t.Fatalf("local journal subject = %q, want %q", subject, journalOwnerSubject)
	}
}

func TestJournalScopesAreReservedForThomas(t *testing.T) {
	ownerScopes := ensureReservedScopes(journalOwnerSubject, []string{"profile"})
	if !slices.Contains(ownerScopes, "journal_read") || !slices.Contains(ownerScopes, "journal_write") {
		t.Fatalf("owner scopes = %v, want both journal scopes", ownerScopes)
	}
	nonOwnerScopes := ensureReservedScopes("someone-else", []string{"profile", "journal_read", "journal_write"})
	if slices.Contains(nonOwnerScopes, "journal_read") || slices.Contains(nonOwnerScopes, "journal_write") {
		t.Fatalf("non-owner retained reserved journal scopes: %v", nonOwnerScopes)
	}
}

func TestProcessJournalUploadUsesSpokenDateOverContainerMetadata(t *testing.T) {
	fallbackRecordedAt := time.Date(2026, time.August, 14, 18, 25, 0, 0, time.UTC)
	embeddedRecordedAt := time.Date(2026, time.August, 12, 19, 16, 0, 0, time.UTC)
	for _, test := range []struct {
		name        string
		contentType string
		audio       []byte
		want        time.Time
	}{
		{
			name:        "fallback timestamp",
			contentType: "audio/wav",
			audio:       []byte("audio without creation metadata"),
			want:        time.Date(2026, time.August, 13, 18, 25, 0, 0, time.UTC),
		},
		{
			name:        "embedded timestamp",
			contentType: "audio/mp4",
			audio:       testMP4(embeddedRecordedAt, 0),
			want:        time.Date(2026, time.August, 13, 19, 16, 0, 0, time.UTC),
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			db := &inMemoryDDB{}
			objects := &fakeJournalObjects{}
			server := &Server{
				ddb: db, journalTableName: "journal", journalBucketName: "journal-audio",
				journalObjects: objects, journalPresigner: fakeJournalPresigner{},
				journalAI: inferredDateJournalAI{recordedDate: "2026-08-13"},
			}
			ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
				Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
			})
			response, err := server.PostJournalEntries(ctx, PostJournalEntriesRequestObject{
				Body: &JournalEntryCreate{
					ContentType: JournalEntryCreateContentType(test.contentType),
					RecordedAt:  fallbackRecordedAt,
					TimeZone:    "America/Los_Angeles",
				},
			})
			if err != nil {
				t.Fatal(err)
			}
			entryID := response.(PostJournalEntries201JSONResponse).Entry.Id.String()
			objects.objects[journalEntryKey(entryID)] = test.audio
			if err := server.ProcessJournalUpload(ctx, "journal-audio", journalEntryKey(entryID), int64(len(test.audio))); err != nil {
				t.Fatal(err)
			}
			journalResponse, err := server.GetJournal(ctx, GetJournalRequestObject{})
			if err != nil {
				t.Fatal(err)
			}
			entry := journalResponse.(GetJournal200JSONResponse).Entries[0]
			if !entry.RecordedAt.Equal(test.want) {
				t.Fatalf("recordedAt = %v, want %v", entry.RecordedAt, test.want)
			}
			if entry.Summary == nil || !entry.Summary.Start.Equal(test.want) {
				t.Fatalf("entry summary = %#v, want start %v", entry.Summary, test.want)
			}
		})
	}
}

func TestProcessJournalUploadPreservesBrowserRecordingStart(t *testing.T) {
	fallbackRecordedAt := time.Date(2026, time.August, 14, 18, 25, 0, 0, time.UTC)
	embeddedRecordedAt := time.Date(2026, time.August, 12, 19, 16, 0, 0, time.UTC)
	for _, test := range []struct {
		name        string
		contentType string
		audio       []byte
		want        time.Time
	}{
		{
			name:        "fallback timestamp",
			contentType: "audio/wav",
			audio:       []byte("audio without creation metadata"),
			want:        fallbackRecordedAt,
		},
		{
			name:        "embedded timestamp",
			contentType: "audio/mp4",
			audio:       testMP4(embeddedRecordedAt, 0),
			want:        fallbackRecordedAt,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			db := &inMemoryDDB{}
			objects := &fakeJournalObjects{}
			server := &Server{
				ddb: db, journalTableName: "journal", journalBucketName: "journal-audio",
				journalObjects: objects, journalPresigner: fakeJournalPresigner{},
				journalAI: fakeJournalAI{},
			}
			ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
				Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
			})
			response, err := server.PostJournalEntries(ctx, PostJournalEntriesRequestObject{
				Body: &JournalEntryCreate{
					ContentType:        JournalEntryCreateContentType(test.contentType),
					RecordedAt:         time.Now(),
					RecordingStartedAt: &fallbackRecordedAt,
					TimeZone:           "America/Los_Angeles",
				},
			})
			if err != nil {
				t.Fatal(err)
			}
			entryID := response.(PostJournalEntries201JSONResponse).Entry.Id.String()
			objects.objects[journalEntryKey(entryID)] = test.audio
			if err := server.ProcessJournalUpload(ctx, "journal-audio", journalEntryKey(entryID), int64(len(test.audio))); err != nil {
				t.Fatal(err)
			}
			journalResponse, err := server.GetJournal(ctx, GetJournalRequestObject{})
			if err != nil {
				t.Fatal(err)
			}
			entry := journalResponse.(GetJournal200JSONResponse).Entries[0]
			if !entry.RecordedAt.Equal(test.want) {
				t.Fatalf("recordedAt = %v, want %v", entry.RecordedAt, test.want)
			}
			if entry.Summary == nil || !entry.Summary.Start.Equal(test.want) {
				t.Fatalf("entry summary = %#v, want start %v", entry.Summary, test.want)
			}
		})
	}
}

func TestCreateAndProcessJournalUploadOmitsSingletonAggregates(t *testing.T) {
	db := &inMemoryDDB{}
	objects := &fakeJournalObjects{}
	presigner := &recordingJournalPresigner{}
	server := &Server{
		ddb: db, journalTableName: "journal", journalBucketName: "journal-audio",
		journalObjects: objects, journalPresigner: presigner, journalAI: fakeJournalAI{},
	}
	ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
		Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
	})
	fallbackRecordedAt := time.Date(2026, time.July, 26, 20, 0, 0, 0, time.UTC)
	audioRecordedAt := time.Date(2026, time.July, 25, 10, 15, 0, 0, time.UTC)
	response, err := server.PostJournalEntries(ctx, PostJournalEntriesRequestObject{
		Body: &JournalEntryCreate{
			ContentType: JournalEntryCreateContentType("audio/mp4"),
			RecordedAt:  fallbackRecordedAt,
			Location:    &JournalLocation{Latitude: 40.7, Longitude: -74, AccuracyMeters: 25, CapturedAt: fallbackRecordedAt},
			TimeZone:    "America/Los_Angeles",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	created, ok := response.(PostJournalEntries201JSONResponse)
	if !ok {
		t.Fatalf("unexpected create response: %#v", response)
	}
	if created.Entry.Status != JournalEntryStatus("awaiting_upload") {
		t.Fatalf("status = %q, want awaiting_upload", created.Entry.Status)
	}
	if created.Entry.ByteLength != 0 || created.Entry.DurationMs != 0 {
		t.Fatalf("unprocessed entry has derived audio metadata: %#v", created.Entry)
	}
	pendingJSON, err := json.Marshal(created.Entry)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(pendingJSON, []byte(`"byteLength"`)) || bytes.Contains(pendingJSON, []byte(`"durationMs"`)) {
		t.Fatalf("pending entry serialized unknown audio metadata: %s", pendingJSON)
	}
	if got := created.Upload.Headers["If-None-Match"]; got != "*" {
		t.Fatalf("If-None-Match = %q, want upload overwrite protection", got)
	}
	if presigner.putExpires != journalUploadURLLifetime {
		t.Fatalf("upload URL lifetime = %v, want %v", presigner.putExpires, journalUploadURLLifetime)
	}
	entryID := created.Entry.Id.String()
	audio := testMP4(audioRecordedAt, 0)
	objects.objects[journalEntryKey(entryID)] = audio
	if err := server.ProcessJournalUpload(ctx, "journal-audio", journalEntryKey(entryID), int64(len(audio))); err != nil {
		t.Fatal(err)
	}
	if err := server.ProcessJournalUpload(ctx, "journal-audio", journalEntryKey(entryID), int64(len(audio))); err != nil {
		t.Fatalf("repeated upload notification: %v", err)
	}

	journalResponse, err := server.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal, ok := journalResponse.(GetJournal200JSONResponse)
	if !ok {
		t.Fatalf("unexpected journal response: %#v", journalResponse)
	}
	if len(journal.Entries) != 1 || journal.Entries[0].Status != JournalEntryStatus("ready") {
		t.Fatalf("entries = %#v, want one ready entry", journal.Entries)
	}
	if journal.Entries[0].ByteLength != int64(len(audio)) || journal.Entries[0].DurationMs != 1750 {
		t.Fatalf("derived audio metadata = %d bytes/%d ms, want %d bytes/1750 ms", journal.Entries[0].ByteLength, journal.Entries[0].DurationMs, len(audio))
	}
	if !journal.Entries[0].RecordedAt.Equal(audioRecordedAt) {
		t.Fatalf("recordedAt = %v, want embedded audio creation time %v", journal.Entries[0].RecordedAt, audioRecordedAt)
	}
	if journal.Entries[0].Summary == nil || len(journal.Entries[0].Summary.Blocks[0].Citations) != 1 {
		t.Fatalf("entry summary citations = %#v", journal.Entries[0].Summary)
	}
	if len(journal.Summaries) != 0 {
		t.Fatalf("single upload generated %d aggregate summaries", len(journal.Summaries))
	}
	if presigner.getExpires != journalPlaybackURLLifetime {
		t.Fatalf("playback URL lifetime = %v, want %v", presigner.getExpires, journalPlaybackURLLifetime)
	}
	location, err := time.LoadLocation("America/Los_Angeles")
	if err != nil {
		t.Fatal(err)
	}
	legacyResult := JournalSummaryResult{
		Title:  "Legacy singleton",
		Blocks: journal.Entries[0].Summary.Blocks,
	}
	for _, period := range journalAggregatePeriods {
		start, end := periodBounds(audioRecordedAt, location, string(period))
		if period == JournalSummaryPeriodJournal {
			start, end = journalBounds([]JournalStoredRecord{{Entry: &JournalStoredEntry{
				Status: JournalEntryStatusReady, RecordedAt: audioRecordedAt, Summary: journal.Entries[0].Summary,
			}}})
		}
		summary := summaryRecord(string(period)+":"+start.Format(time.RFC3339), period, start, end, legacyResult, "legacy-singleton")
		if err := server.putJournalRecord(ctx, JournalStoredRecord{
			Id: journalOwnerSubject, When: journalSummaryRecordKey(period, start),
			Kind: JournalStoredRecordKindSummary, Summary: &summary,
		}); err != nil {
			t.Fatal(err)
		}
		objects.objects[journalAggregateObjectKey(period, start)] = []byte("legacy singleton")
	}
	if err := server.RefreshJournalSummaries(ctx, time.Date(2027, time.January, 1, 8, 5, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	journalResponse, err = server.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal = journalResponse.(GetJournal200JSONResponse)
	if len(journal.Summaries) != 0 {
		t.Fatalf("scheduled refresh generated %d singleton aggregate summaries", len(journal.Summaries))
	}
	for _, key := range []string{
		"entries/" + entryID + "/metadata.json",
		"entries/" + entryID + "/transcript.json",
		"entries/" + entryID + "/summary.json",
	} {
		if _, ok := objects.objects[key]; !ok {
			t.Errorf("missing canonical S3 object %s", key)
		}
	}
	for key := range objects.objects {
		if strings.HasPrefix(key, "aggregates/") {
			t.Errorf("single entry wrote redundant aggregate object %s", key)
		}
	}
	var metadata JournalEntryMetadata
	if err := json.Unmarshal(objects.objects["entries/"+entryID+"/metadata.json"], &metadata); err != nil {
		t.Fatal(err)
	}
	if metadata.Location == nil || metadata.Location.Latitude != 40.7 || journal.Entries[0].Location == nil || journal.Entries[0].Location.Longitude != -74 {
		t.Fatalf("recording location did not survive processing: metadata=%+v, entry=%+v", metadata.Location, journal.Entries[0].Location)
	}
	if metadata.Id != entryID || metadata.Status != JournalEntryStatusReady || !metadata.RecordedAt.Equal(audioRecordedAt) {
		t.Fatalf("metadata = %#v, want ready entry %s", metadata, entryID)
	}
	wantContentSHA256 := fmt.Sprintf("%x", sha256.Sum256(audio))
	if metadata.ContentSha256 != wantContentSHA256 {
		t.Fatalf("metadata content hash = %q, want %q", metadata.ContentSha256, wantContentSHA256)
	}
	var transcript JournalTranscriptFile
	if err := json.Unmarshal(objects.objects["entries/"+entryID+"/transcript.json"], &transcript); err != nil {
		t.Fatal(err)
	}
	if transcript.EntryId != entryID || len(transcript.Segments) != 1 {
		t.Fatalf("transcript = %#v, want one segment for %s", transcript, entryID)
	}
}

func TestJournalSummariesRefreshMeaningfulHierarchyAfterEachUpload(t *testing.T) {
	db := &inMemoryDDB{}
	objects := &fakeJournalObjects{}
	ai := &recordingJournalAI{}
	server := &Server{
		ddb: db, journalTableName: "journal", journalBucketName: "journal-audio",
		journalObjects: objects, journalPresigner: fakeJournalPresigner{}, journalAI: ai,
	}
	ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
		Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
	})
	upload := func(index int, recordedAt time.Time) {
		t.Helper()
		response, err := server.PostJournalEntries(ctx, PostJournalEntriesRequestObject{
			Body: &JournalEntryCreate{
				ContentType: JournalEntryCreateContentType("audio/mp4"),
				RecordedAt:  recordedAt,
				TimeZone:    "America/Los_Angeles",
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		created, ok := response.(PostJournalEntries201JSONResponse)
		if !ok {
			t.Fatalf("create response %d = %#v", index, response)
		}
		entryID := created.Entry.Id.String()
		audio := fmt.Appendf(nil, "voice-%d", index)
		objects.objects[journalEntryKey(entryID)] = audio
		if err := server.ProcessJournalUpload(ctx, "journal-audio", journalEntryKey(entryID), int64(len(audio))); err != nil {
			t.Fatalf("process entry %d: %v", index, err)
		}
	}
	counts := func() map[string]int {
		result := map[string]int{}
		for _, period := range ai.periods {
			result[period]++
		}
		return result
	}
	assertCounts := func(want map[string]int) {
		t.Helper()
		got := counts()
		for _, period := range []string{"entry", "day", "week", "month", "year", "journal"} {
			if got[period] != want[period] {
				t.Errorf("%s summary calls = %d, want %d; all calls: %v", period, got[period], want[period], got)
			}
		}
	}

	// A second entry makes its day meaningful, but the containing week,
	// month, and year still contain only one child unit.
	upload(0, time.Date(2026, time.July, 25, 20, 0, 0, 0, time.UTC))
	assertCounts(map[string]int{"entry": 1})
	upload(1, time.Date(2026, time.July, 25, 21, 0, 0, 0, time.UTC))
	assertCounts(map[string]int{"entry": 2, "day": 1, "journal": 1})

	// A singleton entry on a second day is passed through to its parents,
	// allowing the week and month to summarize two days without creating a
	// redundant summary for that singleton day.
	upload(2, time.Date(2026, time.July, 26, 20, 0, 0, 0, time.UTC))
	assertCounts(map[string]int{"entry": 3, "day": 1, "week": 1, "month": 1, "journal": 2})

	// A singleton entry in a second month similarly makes the year useful.
	upload(3, time.Date(2026, time.August, 2, 20, 0, 0, 0, time.UTC))
	assertCounts(map[string]int{"entry": 4, "day": 1, "week": 1, "month": 1, "year": 1, "journal": 3})

	// Adding another entry to an existing day refreshes every meaningful
	// ancestor because each source fingerprint changes in hierarchy order.
	upload(4, time.Date(2026, time.July, 25, 22, 0, 0, 0, time.UTC))
	assertCounts(map[string]int{"entry": 5, "day": 2, "week": 2, "month": 2, "year": 2, "journal": 4})

	beforeScheduledRefresh := counts()
	if err := server.RefreshJournalSummaries(ctx, time.Date(2027, time.January, 1, 8, 5, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	if got := counts(); !maps.Equal(got, beforeScheduledRefresh) {
		t.Fatalf("scheduled backfill regenerated current summaries: got %v, want %v", got, beforeScheduledRefresh)
	}

	response, err := server.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal, ok := response.(GetJournal200JSONResponse)
	if !ok {
		t.Fatalf("journal response = %#v", response)
	}
	if len(journal.Entries) != 5 {
		t.Fatalf("entries = %d, want 5", len(journal.Entries))
	}
	if len(journal.Summaries) != 5 {
		t.Fatalf("summaries = %d, want day/week/month/year/journal", len(journal.Summaries))
	}
	wantCitations := map[JournalSummaryPeriod]int{
		JournalSummaryPeriodDay: 3, JournalSummaryPeriodWeek: 4,
		JournalSummaryPeriodMonth: 4, JournalSummaryPeriodYear: 5,
		JournalSummaryPeriodJournal: 5,
	}
	for _, summary := range journal.Summaries {
		if got, want := len(summary.Blocks[0].Citations), wantCitations[summary.Period]; got != want {
			t.Errorf("%s summary citations = %d, want %d", summary.Period, got, want)
		}
		if summary.SourceFingerprint == "" {
			t.Errorf("%s summary has no source fingerprint", summary.Period)
		}
	}
}

func TestJournalDuplicateAudioHashKeepsSingleEntry(t *testing.T) {
	db := &inMemoryDDB{}
	objects := &fakeJournalObjects{}
	ai := &recordingJournalAI{}
	server := &Server{
		ddb: db, journalTableName: "journal", journalBucketName: "journal-audio",
		journalObjects: objects, journalPresigner: fakeJournalPresigner{}, journalAI: ai,
	}
	ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
		Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
	})
	audio := []byte("the exact same voice note")
	entryIDs := make([]string, 0, 2)
	for index := range 2 {
		response, err := server.PostJournalEntries(ctx, PostJournalEntriesRequestObject{
			Body: &JournalEntryCreate{
				ContentType: JournalEntryCreateContentType("audio/wav"),
				RecordedAt:  time.Date(2026, time.August, 13, 12+index, 0, 0, 0, time.UTC),
				TimeZone:    "America/Los_Angeles",
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		entryID := response.(PostJournalEntries201JSONResponse).Entry.Id.String()
		entryIDs = append(entryIDs, entryID)
		objects.objects[journalEntryKey(entryID)] = append([]byte(nil), audio...)
		if err := server.ProcessJournalUpload(ctx, "journal-audio", journalEntryKey(entryID), int64(len(audio))); err != nil {
			t.Fatalf("process upload %d: %v", index, err)
		}
	}

	response, err := server.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal := response.(GetJournal200JSONResponse)
	if len(journal.Entries) != 1 || journal.Entries[0].Id.String() != entryIDs[0] {
		t.Fatalf("entries = %#v, want only the first copy %s", journal.Entries, entryIDs[0])
	}
	if journal.Entries[0].ContentSha256 != fmt.Sprintf("%x", sha256.Sum256(audio)) {
		t.Fatal("completed entry did not expose its audio hash for duplicate reconciliation")
	}
	if got := len(ai.periods); got != 1 || ai.periods[0] != "entry" {
		t.Fatalf("AI summary calls = %v, want one entry call", ai.periods)
	}
	if body, ok := objects.objects[journalEntryKey(entryIDs[1])]; !ok || len(body) != 0 {
		t.Fatal("duplicate recording did not leave an empty source fence")
	}
	for _, suffix := range []string{"metadata.json", "transcript.json", "summary.json"} {
		key := "entries/" + entryIDs[1] + "/" + suffix
		if _, ok := objects.objects[key]; ok {
			t.Errorf("duplicate object %s was not removed", key)
		}
	}
}

func TestJournalUploadSizeComesFromObjectEvent(t *testing.T) {
	db := &inMemoryDDB{}
	server := &Server{
		ddb: db, journalTableName: "journal", journalBucketName: "journal-audio",
		journalObjects: &fakeJournalObjects{}, journalPresigner: fakeJournalPresigner{}, journalAI: fakeJournalAI{},
	}
	ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
		Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
	})
	response, err := server.PostJournalEntries(ctx, PostJournalEntriesRequestObject{
		Body: &JournalEntryCreate{
			ContentType: JournalEntryCreateContentType("audio/mp4"),
			RecordedAt:  time.Date(2026, time.July, 26, 20, 0, 0, 0, time.UTC),
			TimeZone:    "America/Los_Angeles",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	created := response.(PostJournalEntries201JSONResponse)
	size := int64(maxJournalAudioBytes + 1)
	if err := server.ProcessJournalUpload(ctx, "journal-audio", journalEntryKey(created.Entry.Id.String()), size); err == nil {
		t.Fatal("oversized S3 object was accepted")
	}

	journalResponse, err := server.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal := journalResponse.(GetJournal200JSONResponse)
	if len(journal.Entries) != 1 || journal.Entries[0].Status != JournalEntryStatusFailed || journal.Entries[0].Error == nil || !strings.Contains(*journal.Entries[0].Error, "outside the allowed range") {
		t.Fatalf("journal entries = %#v, want failed upload with its error", journal.Entries)
	}
	records, err := server.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		t.Fatal(err)
	}
	entry, err := server.findJournalEntry(records, created.Entry.Id.String())
	if err != nil {
		t.Fatal(err)
	}
	if entry.Status != JournalEntryStatusFailed || entry.ByteLength != size {
		t.Fatalf("stored failed upload = %#v, want authoritative size %d", entry, size)
	}
}

func TestGetJournalShowsReadyActiveAndFailedEntries(t *testing.T) {
	db := &inMemoryDDB{}
	server := &Server{ddb: db, journalTableName: "journal"}
	ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
		Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
	})
	now := time.Now().UTC()
	activeExpiry := now.Add(time.Minute)
	expired := now.Add(-time.Minute)
	entries := []JournalStoredEntry{
		{SchemaVersion: 1, Id: "00000000-0000-4000-8000-000000000011", RecordedAt: now, TimeZone: "UTC", ContentType: "audio/mp4", AudioKey: "ready", Status: JournalEntryStatusReady, Transcript: []JournalTranscriptSegment{}},
		{SchemaVersion: 1, Id: "00000000-0000-4000-8000-000000000012", RecordedAt: now, TimeZone: "UTC", ContentType: "audio/mp4", AudioKey: "processing", Status: JournalEntryStatusProcessing, Transcript: []JournalTranscriptSegment{}},
		{SchemaVersion: 1, Id: "00000000-0000-4000-8000-000000000013", RecordedAt: now, TimeZone: "UTC", ContentType: "audio/mp4", AudioKey: "uploading", Status: JournalEntryStatusAwaitingUpload, UploadExpiresAt: &activeExpiry, Transcript: []JournalTranscriptSegment{}},
		{SchemaVersion: 1, Id: "00000000-0000-4000-8000-000000000014", RecordedAt: now, TimeZone: "UTC", ContentType: "audio/mp4", AudioKey: "failed", Status: JournalEntryStatusFailed, Transcript: []JournalTranscriptSegment{}},
		{SchemaVersion: 1, Id: "00000000-0000-4000-8000-000000000015", RecordedAt: now, TimeZone: "UTC", ContentType: "audio/mp4", AudioKey: "expired", Status: JournalEntryStatusAwaitingUpload, UploadExpiresAt: &expired, Transcript: []JournalTranscriptSegment{}},
		{SchemaVersion: 1, Id: "00000000-0000-4000-8000-000000000016", RecordedAt: now, TimeZone: "UTC", ContentType: "audio/mp4", AudioKey: "legacy", Status: JournalEntryStatusAwaitingUpload, Transcript: []JournalTranscriptSegment{}},
	}
	for _, entry := range entries {
		if err := server.putJournalRecord(ctx, JournalStoredRecord{
			Id: journalOwnerSubject, When: journalEntryRecordKey(entry.Id), Kind: JournalStoredRecordKindEntry, Entry: &entry,
		}); err != nil {
			t.Fatal(err)
		}
	}

	response, err := server.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal := response.(GetJournal200JSONResponse)
	got := make([]string, 0, len(journal.Entries))
	for _, entry := range journal.Entries {
		got = append(got, entry.Id.String())
	}
	slices.Sort(got)
	if want := []string{
		"00000000-0000-4000-8000-000000000011",
		"00000000-0000-4000-8000-000000000012",
		"00000000-0000-4000-8000-000000000013",
		"00000000-0000-4000-8000-000000000014",
	}; !slices.Equal(got, want) {
		t.Fatalf("visible entry IDs = %v, want %v", got, want)
	}
}

func TestDeleteJournalEntryDeletesAwaitingUpload(t *testing.T) {
	db := &inMemoryDDB{}
	objects := &fakeJournalObjects{}
	server := &Server{
		ddb: db, journalTableName: "journal", journalBucketName: "journal-audio",
		journalObjects: objects, journalPresigner: fakeJournalPresigner{},
	}
	ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
		Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
	})
	createdResponse, err := server.PostJournalEntries(ctx, PostJournalEntriesRequestObject{
		Body: &JournalEntryCreate{
			ContentType: JournalEntryCreateContentType("audio/mp4"),
			RecordedAt:  time.Now().UTC(),
			TimeZone:    "America/Los_Angeles",
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	created := createdResponse.(PostJournalEntries201JSONResponse)
	response, err := server.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{
		EntryId: created.Entry.Id,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := response.(DeleteJournalEntriesEntryId204Response); !ok {
		t.Fatalf("delete response = %#v, want 204", response)
	}
	records, err := server.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 0 {
		t.Fatalf("records after abandoning upload = %#v, want none", records)
	}
	key := journalEntryKey(created.Entry.Id.String())
	if body, ok := objects.objects[key]; !ok || len(body) != 0 || len(objects.objects) != 1 {
		t.Fatalf("objects after abandoning upload = %#v, want only the empty source fence", objects.objects)
	}
	// The browser can still hold its upload request when DELETE completes.
	precondition := created.Upload.Headers["If-None-Match"]
	_, err = objects.PutObject(ctx, &s3.PutObjectInput{Key: &key, IfNoneMatch: &precondition, Body: strings.NewReader("late audio")})
	var serviceErr smithy.APIError
	if !errors.As(err, &serviceErr) || serviceErr.ErrorCode() != "PreconditionFailed" {
		t.Fatalf("late upload: %v, want PreconditionFailed", err)
	}
	for _, size := range []int64{0, 10} {
		if err := server.ProcessJournalUpload(ctx, server.journalBucketName, key, size); err != nil {
			t.Fatalf("redelivery with size %d: %v", size, err)
		}
	}
}

func TestDeleteJournalEntryRejectsProcessingEntry(t *testing.T) {
	db := &inMemoryDDB{}
	server := &Server{ddb: db, journalTableName: "journal"}
	ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
		Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
	})
	entry := JournalStoredEntry{
		SchemaVersion: 1,
		Id:            "00000000-0000-4000-8000-000000000017",
		RecordedAt:    time.Now().UTC(),
		TimeZone:      "America/Los_Angeles",
		ContentType:   "audio/mp4",
		AudioKey:      "entries/00000000-0000-4000-8000-000000000017/source",
		Status:        JournalEntryStatusProcessing,
		Transcript:    []JournalTranscriptSegment{},
	}
	if err := server.putJournalRecord(ctx, JournalStoredRecord{
		Id: journalOwnerSubject, When: journalEntryRecordKey(entry.Id), Kind: JournalStoredRecordKindEntry, Entry: &entry,
	}); err != nil {
		t.Fatal(err)
	}
	response, err := server.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{
		EntryId: openapiUUID(entry.Id),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := response.(DeleteJournalEntriesEntryId409JSONResponse); !ok {
		t.Fatalf("delete response = %#v, want 409", response)
	}
	records, err := server.listJournalRecords(ctx, journalOwnerSubject)
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 1 || records[0].Entry == nil || records[0].Entry.Id != entry.Id {
		t.Fatalf("records after rejected deletion = %#v, want processing entry", records)
	}
}

func TestPatchJournalEntryDateMovesEntryAndRebuildsDaySummaries(t *testing.T) {
	db := &inMemoryDDB{}
	objects := &fakeJournalObjects{}
	server := &Server{
		ddb: db, journalTableName: "journal", journalBucketName: "journal-audio",
		journalObjects: objects, journalPresigner: fakeJournalPresigner{}, journalAI: &recordingJournalAI{},
	}
	ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
		Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
	})
	recordedTimes := []time.Time{
		time.Date(2026, time.August, 13, 19, 16, 0, 0, time.UTC),
		time.Date(2026, time.August, 13, 20, 16, 0, 0, time.UTC),
		time.Date(2026, time.August, 20, 19, 16, 0, 0, time.UTC),
	}
	entryIDs := make([]string, 0, len(recordedTimes))
	for index, recordedAt := range recordedTimes {
		createdResponse, err := server.PostJournalEntries(ctx, PostJournalEntriesRequestObject{
			Body: &JournalEntryCreate{
				ContentType: JournalEntryCreateContentType("audio/mp4"),
				RecordedAt:  recordedAt,
				TimeZone:    "America/Los_Angeles",
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		entryID := createdResponse.(PostJournalEntries201JSONResponse).Entry.Id.String()
		entryIDs = append(entryIDs, entryID)
		audio := fmt.Appendf(nil, "change-date-%d", index)
		objects.objects[journalEntryKey(entryID)] = audio
		if err := server.ProcessJournalUpload(ctx, "journal-audio", journalEntryKey(entryID), int64(len(audio))); err != nil {
			t.Fatal(err)
		}
	}

	server.journalObjects = &interruptedPublicationObjects{JournalObjectStore: objects, failSuffix: "/metadata.json"}
	handler := Handler(NewStrictHandler(server, nil))
	patch := func() *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPatch, "/journal/entries/"+entryIDs[1], strings.NewReader(`{"recordedDate":"2026-08-20"}`)).WithContext(ctx)
		req.Header.Set("Content-Type", "application/json")
		handler.ServeHTTP(w, req)
		return w
	}
	if first := patch(); first.Code < 500 {
		t.Fatalf("interrupted PATCH returned %d", first.Code)
	}
	// A later worker shares durable stores, with no request or process state
	// from the interrupted edit. The new calendar day has not yet elapsed.
	server = &Server{
		ddb: db, journalTableName: "journal", journalBucketName: "journal-audio",
		journalObjects: objects, journalPresigner: fakeJournalPresigner{}, journalAI: &recordingJournalAI{},
	}
	worker := JournalWorker{server: server}
	if err := worker.RefreshSummaries(t.Context(), recordedTimes[2]); err != nil {
		t.Fatal(err)
	}
	updated, _, err := server.journalEntryForWrite(ctx, journalOwnerSubject, entryIDs[1])
	if err != nil || updated == nil {
		t.Fatalf("corrected source missing after scheduled recovery: %v", err)
	}
	var meta JournalEntryMetadata
	var sum JournalSummary
	if err := json.Unmarshal(objects.objects["entries/"+entryIDs[1]+"/metadata.json"], &meta); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(objects.objects["entries/"+entryIDs[1]+"/summary.json"], &sum); err != nil {
		t.Fatal(err)
	}
	if !updated.RecordedAt.Equal(meta.RecordedAt) || !updated.RecordedAt.Equal(sum.Start) {
		t.Fatal("scheduled recovery left a stale S3 mirror")
	}
	wantRecordedAt := time.Date(2026, time.August, 20, 20, 16, 0, 0, time.UTC)
	if !updated.RecordedAt.Equal(wantRecordedAt) {
		t.Fatalf("recordedAt = %v, want %v", updated.RecordedAt, wantRecordedAt)
	}
	if updated.Summary == nil || !updated.Summary.Start.Equal(wantRecordedAt) {
		t.Fatalf("entry summary = %#v, want timestamps moved with entry", updated.Summary)
	}

	journalResponse, err := server.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal := journalResponse.(GetJournal200JSONResponse)
	var daySummaries []JournalSummary
	for _, summary := range journal.Summaries {
		if summary.Period == JournalSummaryPeriodDay {
			daySummaries = append(daySummaries, summary)
		}
	}
	if len(daySummaries) != 1 || daySummaries[0].Start.Day() != 20 {
		t.Fatalf("day summaries after move = %#v, want only August 20", daySummaries)
	}
	if _, ok := objects.objects[journalAggregateObjectKey(JournalSummaryPeriodDay, recordedTimes[0])]; ok {
		t.Error("old day aggregate object remains after its source count became one")
	}
	if _, ok := objects.objects[journalAggregateObjectKey(JournalSummaryPeriodDay, wantRecordedAt)]; !ok {
		t.Error("new day aggregate object was not written after its source count became two")
	}

	// Once acknowledged, the next schedule must not republish the recording.
	metadataKey := "entries/" + entryIDs[1] + "/metadata.json"
	repaired := objects.objects[metadataKey]
	if err := worker.RefreshSummaries(t.Context(), recordedTimes[2]); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(repaired, objects.objects[metadataKey]) {
		t.Fatal("scheduled refresh republished an already repaired recording")
	}
}

func TestDeleteReadyJournalEntryRemovesFilesHashAndAggregateSummary(t *testing.T) {
	db := &inMemoryDDB{}
	objects := &fakeJournalObjects{}
	server := &Server{
		ddb: db, journalTableName: "journal", journalBucketName: "journal-audio",
		journalObjects: objects, journalPresigner: fakeJournalPresigner{}, journalAI: &recordingJournalAI{},
	}
	ctx := context.WithValue(context.Background(), auth.IDTokenKey, &auth.IDToken{
		Issuer: "https://api.zemn.me", Subject: journalOwnerSubject,
	})
	recordedAt := time.Date(2026, time.August, 13, 19, 16, 0, 0, time.UTC)
	for index := range 2 {
		createdResponse, err := server.PostJournalEntries(ctx, PostJournalEntriesRequestObject{
			Body: &JournalEntryCreate{
				ContentType: JournalEntryCreateContentType("audio/mp4"),
				RecordedAt:  recordedAt.Add(time.Duration(index) * time.Hour),
				TimeZone:    "America/Los_Angeles",
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		entryID := createdResponse.(PostJournalEntries201JSONResponse).Entry.Id.String()
		audio := fmt.Appendf(nil, "delete-ready-%d", index)
		objects.objects[journalEntryKey(entryID)] = audio
		if err := server.ProcessJournalUpload(ctx, "journal-audio", journalEntryKey(entryID), int64(len(audio))); err != nil {
			t.Fatal(err)
		}
	}

	response, err := server.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal := response.(GetJournal200JSONResponse)
	if len(journal.Entries) != 2 || len(journal.Summaries) != 2 {
		t.Fatalf("journal before deletion = %#v, want two entries plus day and journal summaries", journal)
	}
	periods := map[JournalSummaryPeriod]bool{}
	for _, summary := range journal.Summaries {
		periods[summary.Period] = true
	}
	if !periods[JournalSummaryPeriodDay] || !periods[JournalSummaryPeriodJournal] {
		t.Fatalf("summary periods before deletion = %v, want day and journal", periods)
	}
	deleted := journal.Entries[0]
	var deletedContentSHA256 string
	for _, record := range db.journal {
		var stored JournalStoredRecord
		if err := attributevalue.UnmarshalMap(record, &stored); err != nil {
			t.Fatal(err)
		}
		if stored.Entry != nil && stored.Entry.Id == deleted.Id.String() {
			deletedContentSHA256 = stored.Entry.ContentSha256
		}
	}
	if deletedContentSHA256 == "" {
		t.Fatal("ready entry has no stored content hash")
	}
	request := DeleteJournalEntriesEntryIdRequestObject{EntryId: deleted.Id}
	server.journalObjects = interruptedJournalDelete{objects, journalAggregateObjectKey(JournalSummaryPeriodDay, recordedAt)}
	if _, err := server.DeleteJournalEntriesEntryId(ctx, request); err == nil {
		t.Fatal("expected interrupted aggregate deletion")
	}
	key := journalAggregateObjectKey(JournalSummaryPeriodDay, recordedAt)
	server.journalObjects = deniedJournalHead{objects, key}
	if _, err := server.DeleteJournalEntriesEntryId(ctx, request); err == nil {
		t.Fatal("delete acknowledged while the aggregate could not be inspected")
	}
	if _, exists := objects.objects[key]; !exists {
		t.Fatal("aggregate disappeared during a denied read")
	}
	server.journalObjects = &lifecycleObjects{JournalObjectStore: objects, beforePut: func(key string) error {
		if key == journalEntryKey(deleted.Id.String()) {
			t.Fatal("handling the fence notification emitted another source PUT")
		}
		return nil
	}}
	if err := server.ProcessJournalUpload(ctx, server.journalBucketName, journalEntryKey(deleted.Id.String()), 0); err != nil {
		t.Fatal(err)
	}

	response, err = server.GetJournal(ctx, GetJournalRequestObject{})
	if err != nil {
		t.Fatal(err)
	}
	journal = response.(GetJournal200JSONResponse)
	if len(journal.Entries) != 1 || journal.Entries[0].Id == deleted.Id {
		t.Fatalf("entries after deletion = %#v, want only the other entry", journal.Entries)
	}
	if len(journal.Summaries) != 0 {
		t.Fatalf("summaries after deletion = %#v, want no singleton aggregate", journal.Summaries)
	}
	if body, ok := objects.objects[journalEntryKey(deleted.Id.String())]; !ok || len(body) != 0 {
		t.Fatal("completed recording still contains audio or allows another upload")
	}
	for _, key := range []string{
		"entries/" + deleted.Id.String() + "/metadata.json",
		"entries/" + deleted.Id.String() + "/transcript.json",
		"entries/" + deleted.Id.String() + "/summary.json",
	} {
		if _, ok := objects.objects[key]; ok {
			t.Errorf("deleted entry object %q remains", key)
		}
	}
	for _, record := range db.journal {
		if strings.Contains(keyTableRecordID(record), deletedContentSHA256) || keyTableRecordWhen(record) == journalEntryRecordKey(deleted.Id.String()) {
			t.Errorf("deleted entry record remains: %#v", record)
		}
	}
	if _, ok := objects.objects[journalAggregateObjectKey(JournalSummaryPeriodDay, recordedAt)]; ok {
		t.Error("deleted day aggregate object remains")
	}

	responseObject, err := server.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{
		EntryId: deleted.Id,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := responseObject.(DeleteJournalEntriesEntryId204Response); !ok {
		t.Fatalf("repeated delete response = %#v, want idempotent 204", responseObject)
	}
}

type pausedAggregateAI struct {
	fakeJournalAI
	beforeSummary func()
}

func (ai pausedAggregateAI) Summarize(ctx context.Context, period string, sources []JournalSummarySource) (JournalSummaryResult, error) {
	ai.beforeSummary()
	return ai.fakeJournalAI.Summarize(ctx, period, sources)
}

func TestDeletedJournalSourceCannotReturnThroughLegacyAggregate(t *testing.T) {
	for _, boundary := range []string{"summarization", "revision read", "mirror registration", "mirror completion", "orphaned legacy mirror"} {
		t.Run(boundary, func(t *testing.T) {
			api, _, ctx, entries, now := journalKnowledgeFixture(t)
			api.journalCurationEnabled = false
			for i := range entries {
				entry := &entries[i]
				entry.RecordedAt = now.Add(-48 * time.Hour)
				entry.Summary = &JournalSummary{Id: "entry:" + entry.Id, Title: entry.Transcript[0].Text, Blocks: []JournalSummaryBlock{{Markdown: entry.Transcript[0].Text, Citations: []JournalCitation{{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text}}}}}
				if err := api.updateJournalEntry(ctx, journalOwnerSubject, *entry); err != nil {
					t.Fatal(err)
				}
			}
			store := api.journalObjects.(*fakeJournalObjects)
			worker := &Server{ddb: api.ddb, journalTableName: api.journalTableName, journalBucketName: api.journalBucketName, journalObjects: store, journalAI: fakeJournalAI{}}
			deleted := false
			remove := func() {
				if deleted {
					t.Fatal("unexpected second deletion")
				}
				response, err := api.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(entries[0].Id)})
				if _, ok := response.(DeleteJournalEntriesEntryId204Response); !ok || err != nil {
					t.Fatalf("delete: %T, %v", response, err)
				}
				deleted = true
			}
			key := journalAggregateObjectKey(JournalSummaryPeriodDay, entries[0].RecordedAt)
			switch boundary {
			case "summarization":
				worker.journalAI = pausedAggregateAI{beforeSummary: remove}
			case "revision read":
				worker.journalObjects = &editBeforeDateHead{JournalObjectStore: store, edit: func() error { remove(); return nil }}
			case "mirror registration":
				worker.journalObjects = &lifecycleObjects{JournalObjectStore: store, afterCreate: func(name string) {
					if name == key {
						remove()
					}
				}}
			case "mirror completion":
				worker.journalObjects = &lifecycleObjects{JournalObjectStore: store, beforeComplete: func(name string) error {
					if key == name {
						remove()
					}
					return nil
				}}
			case "orphaned legacy mirror":
				// Older writers put S3 first. A failed DynamoDB write left no day row.
				if err := api.putJournalJSON(ctx, key, entries[0].Summary); err != nil {
					t.Fatal(err)
				}
				remove()
			}
			if !deleted {
				if err := worker.RefreshJournalSummaries(ctx, now); err != nil {
					t.Fatalf("worker failed to reconcile the new snapshot: %v", err)
				}
			}
			if !deleted {
				t.Fatal("worker did not reach deletion")
			}
			response, err := api.GetJournal(ctx, GetJournalRequestObject{})
			if err != nil {
				t.Fatal(err)
			}
			journal := response.(GetJournal200JSONResponse)
			if len(journal.Entries) != 1 || len(journal.Summaries) != 0 {
				t.Fatalf("live journal has %d entries and %d summaries", len(journal.Entries), len(journal.Summaries))
			}
			for name := range store.objects {
				if strings.HasPrefix(name, "aggregates/") {
					t.Fatalf("live aggregate remains at %s", name)
				}
			}
		})
	}
}

func TestDepartedJournalDayCleansOrphanedLegacyMirror(t *testing.T) {
	for _, action := range []string{"delete", "change date"} {
		t.Run(action, func(t *testing.T) {
			api, _, ctx, entries, _ := journalKnowledgeFixture(t)
			api.journalCurationEnabled = false
			entries[0].RecordedAt = time.Date(2026, 1, 2, 1, 0, 0, 0, time.UTC)
			entries[0].TimeZone = "Australia/Sydney"
			entries[1].RecordedAt = time.Date(2026, 1, 2, 10, 0, 0, 0, time.UTC)
			entries[1].TimeZone = "America/Los_Angeles"
			for _, entry := range entries {
				if err := api.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
					t.Fatal(err)
				}
			}
			// Both recordings fell on January 2 in Sydney. Its day began on
			// January 1 UTC, whereas the surviving Los Angeles day began January 2 UTC.
			const oldKey = "aggregates/day/2026-01-01.json"
			if err := api.putJournalJSON(ctx, oldKey, JournalSummary{Title: entries[0].Transcript[0].Text}); err != nil {
				t.Fatal(err)
			}
			id := openapiUUID(entries[0].Id)
			if action == "delete" {
				response, err := api.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: id})
				if _, ok := response.(DeleteJournalEntriesEntryId204Response); !ok || err != nil {
					t.Fatalf("delete: %T, %v", response, err)
				}
			} else {
				response, err := api.PatchJournalEntriesEntryId(ctx, PatchJournalEntriesEntryIdRequestObject{EntryId: id, Body: &JournalEntryDateUpdate{RecordedDate: "2026-01-04"}})
				if _, ok := response.(PatchJournalEntriesEntryId200JSONResponse); !ok || err != nil {
					t.Fatalf("change date: %T, %v", response, err)
				}
			}
			if _, present := api.journalObjects.(*fakeJournalObjects).objects[oldKey]; present {
				t.Fatalf("old Sydney day is still available at %s", oldKey)
			}
		})
	}
}

func TestScheduledJournalRefreshKeepsUnchangedHistoricalObjectVersions(t *testing.T) {
	api, _, ctx, entries, now := journalKnowledgeFixture(t)
	api.journalCurationEnabled = false
	at := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	for i := range entries {
		entry := &entries[i]
		entry.RecordedAt = at.Add(time.Duration(i) * time.Hour)
		entry.Summary = &JournalSummary{Title: entry.Id, Blocks: []JournalSummaryBlock{{Markdown: entry.Transcript[0].Text,
			Citations: []JournalCitation{{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text}}}}}
		if err := api.updateJournalEntry(ctx, journalOwnerSubject, *entry); err != nil {
			t.Fatal(err)
		}
	}
	store := api.journalObjects.(*fakeJournalObjects)
	const exact = "aggregates/day/2026-01-01T00:00:00Z.json"
	const alias = "aggregates/day/2026-01-01.json"
	interrupted := errors.New("interrupted alias publication")
	api.journalObjects = &lifecycleObjects{JournalObjectStore: store, beforeComplete: func(key string) error {
		if key == alias {
			return interrupted
		}
		return nil
	}}
	worker := JournalWorker{server: api}
	if err := worker.RefreshSummaries(t.Context(), now); !errors.Is(err, interrupted) {
		t.Fatalf("expected interrupted alias publication: %v", err)
	}
	exactVersion := store.objects[exact]
	if len(exactVersion) == 0 || len(store.objects[alias]) != 0 {
		t.Fatal("expected only the exact mirror")
	}
	var writes []string
	api.journalObjects = &lifecycleObjects{JournalObjectStore: store, beforeComplete: func(key string) error {
		if key == exact || key == alias {
			writes = append(writes, key)
		}
		return nil
	}}
	if err := worker.RefreshSummaries(t.Context(), now); err != nil {
		t.Fatal(err)
	}
	aliasVersion := store.objects[alias]
	if !slices.Equal(writes, []string{alias}) || len(aliasVersion) == 0 {
		t.Fatal("retry must repair only the missing alias")
	}
	writes = nil
	// This source changes the global revision without changing the old day.
	if _, err := api.PostJournalEntries(ctx, PostJournalEntriesRequestObject{Body: &JournalEntryCreate{
		ContentType: "audio/wav", RecordedAt: now, TimeZone: "UTC",
	}}); err != nil {
		t.Fatal(err)
	}
	if err := worker.RefreshSummaries(t.Context(), now); err != nil {
		t.Fatal(err)
	}
	if len(writes) != 0 {
		t.Fatal("an unrelated source change published another version of the historical day")
	}

	// Recreating even identical prose is a new canonical publication. A delete
	// holding the old ETag must be unable to remove the recreated object.
	if err := api.deleteJournalEntry(ctx, journalOwnerSubject, entries[1]); err != nil {
		t.Fatal(err)
	}
	if len(store.objects[exact]) != 0 || len(store.objects[alias]) != 0 {
		t.Fatal("retired day still has a mirror")
	}
	if err := api.updateJournalEntry(ctx, journalOwnerSubject, entries[1]); err != nil {
		t.Fatal(err)
	}
	if err := worker.RefreshSummaries(t.Context(), now); err != nil {
		t.Fatal(err)
	}
	for key, previous := range map[string][]byte{exact: exactVersion, alias: aliasVersion} {
		if len(store.objects[key]) == 0 || bytes.Equal(previous, store.objects[key]) {
			t.Fatalf("recreated day lacks a fresh ETag at %s", key)
		}
	}
}

func TestMixedZoneJournalAggregateMirrors(t *testing.T) {
	api, _, ctx, entries, _ := journalKnowledgeFixture(t)
	api.journalCurationEnabled = false
	store := api.journalObjects.(*fakeJournalObjects)
	day := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	save := func(entry JournalStoredEntry, hours int, zone string) JournalStoredEntry {
		t.Helper()
		entry.RecordedAt, entry.TimeZone = day.Add(time.Duration(hours)*time.Hour), zone
		entry.AudioKey = journalEntryKey(entry.Id)
		entry.Summary = &JournalSummary{Id: "entry:" + entry.Id, Title: entry.Id, Blocks: []JournalSummaryBlock{{Markdown: entry.Transcript[0].Text, Citations: []JournalCitation{{EntryId: entry.Id, SegmentId: "s0", Quote: entry.Transcript[0].Text}}}}}
		if err := api.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
			t.Fatal(err)
		}
		if err := api.refreshJournalSummariesForEntry(ctx, entry); err != nil {
			key := journalAggregateObjectKey(JournalSummaryPeriodDay, entry.RecordedAt)
			_, present := store.objects[key]
			t.Fatalf("refresh %s in %s: %v (%s present: %v)", entry.RecordedAt, zone, err, key, present)
		}
		return entry
	}
	check := func(path string, ids ...string) {
		t.Helper()
		data, exists := store.objects["aggregates/day/"+path+".json"]
		if len(ids) == 0 {
			if exists {
				t.Fatalf("unexpected day mirror %s", path)
			}
			return
		}
		var summary JournalSummary
		if err := json.Unmarshal(data, &summary); err != nil {
			t.Fatalf("day mirror %s: %v", path, err)
		}
		got := map[string]bool{}
		for _, block := range summary.Blocks {
			for _, citation := range block.Citations {
				got[citation.EntryId] = true
			}
		}
		if len(got) != len(ids) {
			t.Fatalf("%s cites %v, want %v", path, got, ids)
		}
		for _, id := range ids {
			if !got[id] {
				t.Fatalf("%s omitted %s", path, id)
			}
		}
	}
	first := save(entries[0], 1, "UTC")
	second := save(entries[1], 2, "UTC")
	add := func(hours int, zone string) JournalStoredEntry {
		entry := entries[0]
		entry.Id = fmt.Sprintf("00000000-0000-4000-8000-%012d", hours)
		return save(entry, hours, zone)
	}
	west := add(20, "America/Los_Angeles")
	check("2026-01-01", first.Id, second.Id, west.Id)
	check("2026-01-01T08:00:00Z")
	next := add(25, "UTC")
	check("2026-01-01T00:00:00Z", first.Id, second.Id, west.Id)
	check("2026-01-01T08:00:00Z", west.Id, next.Id)
	third := add(68, "America/Los_Angeles")
	edit := PatchJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(next.Id), Body: &JournalEntryDateUpdate{RecordedDate: "2026-01-04"}}
	api.journalObjects = interruptedJournalDelete{store, "aggregates/day/2026-01-01T08:00:00Z.json"}
	if _, err := api.PatchJournalEntriesEntryId(ctx, edit); err == nil {
		t.Fatal("expected interrupted old-date mirror removal")
	}
	api.journalObjects = store
	response, err := api.PatchJournalEntriesEntryId(ctx, edit)
	if _, ok := response.(PatchJournalEntriesEntryId200JSONResponse); !ok || err != nil {
		t.Fatalf("date edit: %T, %v", response, err)
	}
	check("2026-01-01T08:00:00Z")
	check("2026-01-01", first.Id, second.Id, west.Id)
	check("2026-01-03T08:00:00Z", third.Id, next.Id)
	check("2026-01-03", third.Id, next.Id)
	remove := func(entry JournalStoredEntry) {
		t.Helper()
		deleted, err := api.DeleteJournalEntriesEntryId(ctx, DeleteJournalEntriesEntryIdRequestObject{EntryId: openapiUUID(entry.Id)})
		if _, ok := deleted.(DeleteJournalEntriesEntryId204Response); !ok || err != nil {
			t.Fatalf("delete: %T, %v", deleted, err)
		}
	}
	remove(next)
	check("2026-01-03T08:00:00Z")
	check("2026-01-03")
	check("2026-01-01", first.Id, second.Id, west.Id)
	for key, data := range store.objects {
		if strings.HasPrefix(key, "aggregates/") && bytes.Contains(data, []byte(next.Id)) {
			t.Fatalf("deleted citation in %s", key)
		}
	}
	// The date-only direct reader follows the remaining Los Angeles period
	// when the earlier UTC summary falls below its two-source threshold.
	late := add(26, "UTC")
	remove(first)
	remove(second)
	check("2026-01-01T00:00:00Z")
	check("2026-01-01T08:00:00Z", west.Id, late.Id)
	check("2026-01-01", west.Id, late.Id)

}

func TestJournalDayWithSharedMidnightAcrossDST(t *testing.T) {
	start := time.Date(2026, 3, 8, 7, 0, 0, 0, time.UTC)
	denverEnd, phoenixEnd := start.Add(23*time.Hour), start.Add(24*time.Hour)
	for _, first := range []string{"Denver", "Phoenix"} {
		t.Run(first+"First", func(t *testing.T) {
			objects := &fakeJournalObjects{}
			s := &Server{ddb: &inMemoryDDB{}, journalTableName: "journal", journalBucketName: "journal", journalObjects: objects, journalAI: fakeJournalAI{}}
			ctx := t.Context()
			makeEntry := func(index int, zone string, at time.Time) JournalStoredEntry {
				id := fmt.Sprintf("00000000-0000-4000-8000-%012d", index)
				return JournalStoredEntry{Id: id, RecordedAt: at, TimeZone: "America/" + zone, Status: JournalEntryStatusReady,
					AudioKey: journalEntryKey(id), Summary: &JournalSummary{Id: "entry:" + id, Blocks: []JournalSummaryBlock{{Markdown: id, Citations: []JournalCitation{{EntryId: id}}}}}}
			}
			save := func(entry JournalStoredEntry) {
				t.Helper()
				if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
					t.Fatal(err)
				}
				if err := s.refreshJournalSummariesForEntry(ctx, entry); err != nil {
					t.Fatal(err)
				}
			}
			check := func(end time.Time, entries ...JournalStoredEntry) string {
				t.Helper()
				var published JournalSummary
				for _, key := range []string{"aggregates/day/2026-03-08.json", "aggregates/day/2026-03-08T07:00:00Z.json"} {
					if err := json.Unmarshal(objects.objects[key], &published); err != nil {
						t.Fatalf("%s: %v", key, err)
					}
					got := map[string]int{}
					for _, citation := range summaryCitations(published) {
						got[citation.EntryId]++
					}
					want := map[string]int{}
					for _, entry := range entries {
						want[entry.Id]++
					}
					if !published.Start.Equal(start) || !published.End.Equal(end) || !maps.Equal(got, want) {
						t.Fatalf("%s: period [%v, %v) citations %v, want [%v, %v) citations %v", key, published.Start, published.End, got, start, end, want)
					}
				}
				return published.SourceFingerprint
			}
			daytime := makeEntry(2, "Denver", start.Add(9*time.Hour))
			denverID, phoenixID := 1, 3
			if first == "Phoenix" {
				denverID, phoenixID = phoenixID, denverID
			}
			denver := makeEntry(denverID, "Denver", start.Add(12*time.Hour))
			phoenix := makeEntry(phoenixID, "Phoenix", denverEnd.Add(30*time.Minute))
			save(daytime)
			if first == "Denver" {
				save(denver)
				check(denverEnd, daytime, denver)
				save(phoenix)
			} else {
				save(phoenix)
				save(denver)
			}
			check(phoenixEnd, daytime, denver, phoenix)
			if err := s.RefreshJournalSummaries(ctx, phoenixEnd.AddDate(1, 0, 0)); err != nil {
				t.Fatal(err)
			}
			check(phoenixEnd, daytime, denver, phoenix)
			if err := s.deleteJournalEntry(ctx, journalOwnerSubject, phoenix); err != nil {
				t.Fatal(err)
			}
			fingerprint := check(denverEnd, daytime, denver)
			daytime.TimeZone = "America/Phoenix"
			save(daytime)
			if got := check(phoenixEnd, daytime, denver); got != fingerprint {
				t.Fatalf("same evidence acquired a new fingerprint: %s, want %s", got, fingerprint)
			}
		})
	}
}

func TestProcessJournalUploadIgnoresSidecarNotifications(t *testing.T) {
	server := &Server{journalBucketName: "journal-audio"}
	if err := server.ProcessJournalUpload(context.Background(), "journal-audio", "entries/id/metadata.json", 1); err != nil {
		t.Fatal(err)
	}
}

type progressInspectingJournalAI struct {
	fakeJournalAI
	inspect func() error
	fail    bool
}

func (ai progressInspectingJournalAI) AnalyzeEntry(ctx context.Context, at time.Time, zone string, sources []JournalSummarySource) (JournalEntryAnalysisResult, error) {
	if err := ai.inspect(); err != nil {
		return JournalEntryAnalysisResult{}, err
	}
	if ai.fail {
		return JournalEntryAnalysisResult{}, errors.New("summary failed")
	}
	return ai.fakeJournalAI.AnalyzeEntry(ctx, at, zone, sources)
}

func TestJournalProcessingProgressLifecycle(t *testing.T) {
	for _, fail := range []bool{false, true} {
		t.Run(fmt.Sprintf("summary_failure_%v", fail), func(t *testing.T) {
			objects := &fakeJournalObjects{}
			server := &Server{ddb: &inMemoryDDB{}, journalTableName: "journal", journalBucketName: "journal-audio", journalObjects: objects, journalPresigner: fakeJournalPresigner{}}
			ctx := context.WithValue(t.Context(), auth.IDTokenKey, &auth.IDToken{Issuer: "https://api.zemn.me", Subject: journalOwnerSubject})
			inspected := false
			server.journalAI = progressInspectingJournalAI{fail: fail, inspect: func() error {
				response, err := server.GetJournal(ctx, GetJournalRequestObject{})
				if err != nil {
					return err
				}
				entry := response.(GetJournal200JSONResponse).Entries[0]
				if entry.ProcessingProgress == nil || entry.ProcessingProgress.Stage != JournalProcessingProgressStageSummarizing || len(entry.Transcript) == 0 {
					return fmt.Errorf("transcript/summary stage not published: %+v", entry)
				}
				inspected = true
				return nil
			}}
			response, err := server.PostJournalEntries(ctx, PostJournalEntriesRequestObject{Body: &JournalEntryCreate{ContentType: "audio/wav", RecordedAt: time.Now(), TimeZone: "UTC"}})
			if err != nil {
				t.Fatal(err)
			}
			id := response.(PostJournalEntries201JSONResponse).Entry.Id.String()
			objects.objects[journalEntryKey(id)] = []byte("audio")
			err = server.ProcessJournalUpload(ctx, "journal-audio", journalEntryKey(id), 5)
			if (err != nil) != fail || !inspected {
				t.Fatalf("processing error=%v, inspected=%v", err, inspected)
			}
			records, err := server.listJournalRecords(ctx, journalOwnerSubject)
			if err != nil {
				t.Fatal(err)
			}
			for _, record := range records {
				if record.Entry != nil && record.Entry.ProcessingProgress != nil {
					t.Fatal("finished entry retained stale progress")
				}
			}
		})
	}
}

func TestJournalTimelineLegacyDayAfterTravel(t *testing.T) {
	s, _, ctx, entries, now := journalKnowledgeFixture(t)
	tokyo := journalZone("Asia/Tokyo")
	start := time.Date(2026, 9, 28, 0, 0, 0, 0, tokyo)
	var citations []JournalCitation
	for i, entry := range entries {
		entry.TimeZone = "Asia/Tokyo"
		entry.RecordedAt = start.Add(time.Duration(8+i) * time.Hour).UTC()
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
			t.Fatal(err)
		}
		segment := entry.Transcript[0]
		citations = append(citations, JournalCitation{EntryId: entry.Id, SegmentId: segment.Id, Quote: segment.Text})
	}
	for i, at := range []time.Time{now.AddDate(0, 0, -2), now} {
		note := entries[0]
		note.Id = fmt.Sprintf("00000000-0000-4000-8000-%012d", i)
		note.RecordedAt, note.TimeZone = at, "America/Los_Angeles"
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, note); err != nil {
			t.Fatal(err)
		}
	}
	summary := JournalSummary{
		Id: "day:" + start.UTC().Format(time.RFC3339), Period: JournalSummaryPeriodDay,
		Start: start.UTC(), End: start.AddDate(0, 0, 1).UTC(), Title: "Tokyo",
		Blocks: []JournalSummaryBlock{{Markdown: "A move.[^1][^2]", Citations: citations}},
	}
	if err := s.putJournalRecord(ctx, JournalStoredRecord{
		Id: journalOwnerSubject, When: journalSummaryRecordKey(summary.Period, summary.Start),
		Kind: JournalStoredRecordKindSummary, Summary: &summary,
	}); err != nil {
		t.Fatal(err)
	}
	view := GetJournalParamsView("overview")
	response, err := s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &view}})
	if err != nil {
		t.Fatal(err)
	}
	days := response.(GetJournal200JSONResponse).Browse.Timeline.Entries
	if len(days) != 3 || days[1].RecordingCount != 2 || days[1].Title == nil || *days[1].Title != "Tokyo" || days[2].Title != nil {
		t.Fatalf("Tokyo summary moved to the previous date in Los Angeles: %+v", days)
	}
}

func TestJournalTimelinePagesByLocalDay(t *testing.T) {
	s, _, ctx, original, now := journalKnowledgeFixture(t)
	for i := range 25 {
		entry := original[0]
		entry.Id = fmt.Sprintf("00000000-0000-4000-8000-%012d", i)
		entry.RecordedAt = now.AddDate(0, 0, 24-i)
		entry.Transcript = []JournalTranscriptSegment{{Id: "s0", Text: "  two\nwords "}, {Id: "s1", Text: "spoken words"}}
		if i == 0 || i == 24 {
			citation := JournalCitation{EntryId: entry.Id, SegmentId: "s1", Quote: "spoken words"}
			entry.Summary = &JournalSummary{Blocks: []JournalSummaryBlock{
				{Markdown: "**Coffee** with [Jo](/journal?wiki=jo).[^1]", Citations: []JournalCitation{citation}},
				{Markdown: strings.Repeat("é", 365) + "[^1]", Citations: []JournalCitation{citation}},
			}}
		}
		if err := s.updateJournalEntry(ctx, journalOwnerSubject, entry); err != nil {
			t.Fatal(err)
		}
	}
	view := GetJournalParamsView("overview")
	response, err := s.GetJournal(ctx, GetJournalRequestObject{Params: GetJournalParams{View: &view}})
	if err != nil {
		t.Fatal(err)
	}
	page := response.(GetJournal200JSONResponse).Browse.Timeline
	if page == nil || len(page.Entries) != 24 || page.Next == nil {
		t.Fatalf("missing initial timeline page: %#v", page)
	}
	first := page.Entries[0]
	wantExcerpt := "Coffee with Jo. " + strings.Repeat("é", 365)
	if first.RecordingCount != 1 || first.WordCount != 4 || first.Excerpt != wantExcerpt {
		t.Fatalf("incorrect word count or excerpt: %#v", first)
	}
	if unsummarized := page.Entries[1]; unsummarized.Excerpt != "" || unsummarized.WordCount != 4 {
		t.Fatalf("unexpected preview for an entry awaiting its summary: %#v", unsummarized)
	}
	// A late note on the boundary day belongs to the first page even if
	// its timestamp is older than the note which previously closed it.
	late := original[0]
	late.Id = "00000000-0000-4000-8000-000000000025"
	late.RecordedAt = now.AddDate(0, 0, 1).Add(-time.Hour)
	if err := s.updateJournalEntry(ctx, journalOwnerSubject, late); err != nil {
		t.Fatal(err)
	}
	older, err := s.GetJournalTimeline(ctx, GetJournalTimelineRequestObject{Params: GetJournalTimelineParams{Before: *page.Next}})
	if err != nil {
		t.Fatal(err)
	}
	last := older.(GetJournalTimeline200JSONResponse)
	if len(last.Entries) != 3 || last.Next != nil || last.Entries[0].Id.String() != "00000000-0000-4000-8000-000000000024" || last.Entries[2].Id.String() != original[0].Id {
		t.Fatalf("timeline lost its position among recording days: %#v", last)
	}
	if last.Entries[0].Excerpt != wantExcerpt {
		t.Fatalf("older page summary = %q, want %q", last.Entries[0].Excerpt, wantExcerpt)
	}
}

func (s *Server) updateJournalEntry(ctx context.Context, subject string, entry JournalStoredEntry) error {
	if err := s.putJournalRecord(ctx, JournalStoredRecord{
		Id: subject, When: journalEntryRecordKey(entry.Id), Kind: JournalStoredRecordKindEntry, Entry: &entry,
	}); err != nil {
		return err
	}
	return s.writeJournalEntryFiles(ctx, entry)
}

func (s *Server) writeJournalEntryFiles(ctx context.Context, entry JournalStoredEntry) error {
	prefix := "entries/" + entry.Id + "/"
	if err := s.putJournalJSON(ctx, prefix+"metadata.json", journalEntryMetadata(entry)); err != nil {
		return err
	}
	if len(entry.Transcript) > 0 {
		if err := s.putJournalJSON(ctx, prefix+"transcript.json", JournalTranscriptFile{
			SchemaVersion: 1,
			EntryId:       entry.Id,
			Segments:      entry.Transcript,
		}); err != nil {
			return err
		}
	}
	if entry.Summary != nil {
		if err := s.putJournalJSON(ctx, prefix+"summary.json", entry.Summary); err != nil {
			return err
		}
	}
	return nil
}

func TestJournalMirrorMultipartS3WireChecksum(t *testing.T) {
	server, _, ctx, entries, _ := journalKnowledgeFixture(t)
	var checksum string
	const etag = `"part-etag"`
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.Header.Get("Authorization"), "AWS4-HMAC-SHA256 ") {
			t.Error("unsigned S3 request")
		}
		query := r.URL.Query()
		switch {
		case r.Method == "POST" && query.Has("uploads"):
			algorithm, mode := r.Header.Get("X-Amz-Checksum-Algorithm"), r.Header.Get("X-Amz-Checksum-Type")
			t.Logf("CreateMultipartUpload algorithm=%q mode=%q", algorithm, mode)
			if algorithm != "CRC32" || mode != "COMPOSITE" {
				t.Errorf("unexpected initiation algorithm %q mode %q", algorithm, mode)
			}
			io.WriteString(w, "<InitiateMultipartUploadResult><UploadId>local</UploadId></InitiateMultipartUploadResult>")
		case r.Method == "PUT" && query.Get("partNumber") == "1":
			data, err := io.ReadAll(r.Body)
			if err != nil {
				t.Error(err)
				return
			}
			checksum = base64.StdEncoding.EncodeToString(binary.BigEndian.AppendUint32(nil, crc32.ChecksumIEEE(data)))
			got := r.Header.Get("X-Amz-Checksum-Crc32")
			t.Logf("UploadPart algorithm=%q CRC32=%q computed=%q", r.Header.Get("X-Amz-Sdk-Checksum-Algorithm"), got, checksum)
			if got != checksum {
				t.Errorf("uploaded bytes have checksum %q, header %q", checksum, got)
			}
			w.Header().Set("ETag", etag)
			w.Header().Set("X-Amz-Checksum-Crc32", checksum)
		case r.Method == "POST" && query.Get("uploadId") == "local":
			var manifest struct {
				Parts []struct {
					Number int    `xml:"PartNumber"`
					ETag   string `xml:"ETag"`
					CRC32  string `xml:"ChecksumCRC32"`
				} `xml:"Part"`
			}
			if err := xml.NewDecoder(r.Body).Decode(&manifest); err != nil {
				t.Error(err)
				return
			}
			t.Logf("CompleteMultipartUpload parts=%+v", manifest.Parts)
			if len(manifest.Parts) != 1 || manifest.Parts[0].Number != 1 || manifest.Parts[0].ETag != etag || manifest.Parts[0].CRC32 != checksum || checksum == "" {
				w.WriteHeader(http.StatusBadRequest)
				io.WriteString(w, "<Error><Code>InvalidPart</Code><Message>Wrong part checksum</Message></Error>")
				return
			}
			io.WriteString(w, "<CompleteMultipartUploadResult><ETag>done</ETag></CompleteMultipartUploadResult>")
		case r.Method == "DELETE":
			w.WriteHeader(http.StatusNoContent)
		case r.Method == "GET":
			w.WriteHeader(http.StatusNotFound)
			io.WriteString(w, "<Error><Code>NoSuchUpload</Code></Error>")
		default:
			t.Errorf("unexpected S3 request %s %s", r.Method, r.URL)
			w.WriteHeader(http.StatusBadRequest)
		}
	}))
	defer endpoint.Close()
	cfg, err := config.LoadDefaultConfig(ctx, config.WithRegion("us-east-1"), config.WithSharedConfigFiles([]string{}), config.WithSharedCredentialsFiles([]string{}), config.WithCredentialsProvider(aws.CredentialsProviderFunc(func(context.Context) (aws.Credentials, error) {
		return aws.Credentials{AccessKeyID: "local", SecretAccessKey: "test-only"}, nil
	})))
	if err != nil {
		t.Fatal(err)
	}
	server.journalObjects = s3.NewFromConfig(cfg, func(o *s3.Options) { o.BaseEndpoint = &endpoint.URL; o.UsePathStyle = true })
	entry := entries[0]
	if err := server.createJournalMirror(ctx, journalOwnerSubject, entry, "entries/"+entry.Id+"/metadata.json", journalEntryMetadata(entry), nil); err != nil {
		t.Fatal(err)
	}
}
