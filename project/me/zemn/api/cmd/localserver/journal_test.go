package main

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
	apiserver "github.com/zemn-me/monorepo/project/me/zemn/api/server"
)

func TestLocalJournalStoreUploadsProcessesAndServesAudio(t *testing.T) {
	store, err := newLocalJournalStore("", log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	server := httptest.NewServer(store)
	t.Cleanup(server.Close)
	store.baseURL = server.URL

	type processedUpload struct {
		bucket string
		key    string
		size   int64
	}
	processed := make(chan processedUpload, 1)
	store.SetUploadProcessor(func(_ context.Context, bucket, key string, size int64) error {
		processed <- processedUpload{bucket: bucket, key: key, size: size}
		return nil
	})

	bucket, key, contentType := "journal", "entries/entry/source", "audio/webm"
	presigned, err := store.PresignPutObject(t.Context(), &s3.PutObjectInput{
		Bucket: &bucket, Key: &key, ContentType: &contentType, IfNoneMatch: stringPointer("*"),
	})
	if err != nil {
		t.Fatal(err)
	}
	audio := bytes.Repeat([]byte("fragmented audio"), 4096)
	request, err := http.NewRequest(http.MethodPut, presigned.URL, &smallReads{source: bytes.NewReader(audio)})
	if err != nil {
		t.Fatal(err)
	}
	request.Header = presigned.SignedHeader
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusNoContent {
		t.Fatalf("upload status = %d, want %d", response.StatusCode, http.StatusNoContent)
	}

	select {
	case upload := <-processed:
		if upload.bucket != bucket || upload.key != key || upload.size != int64(len(audio)) {
			t.Fatalf("processed upload = %#v", upload)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("local upload was not processed")
	}

	playback, err := store.PresignGetObject(t.Context(), &s3.GetObjectInput{Bucket: &bucket, Key: &key})
	if err != nil {
		t.Fatal(err)
	}
	response, err = http.Get(playback.URL)
	if err != nil {
		t.Fatal(err)
	}
	played, err := io.ReadAll(response.Body)
	_ = response.Body.Close()
	if err != nil {
		t.Fatal(err)
	}
	if response.Header.Get("Content-Type") != contentType || !bytes.Equal(played, audio) {
		t.Fatalf("playback returned content type %q and %d bytes", response.Header.Get("Content-Type"), len(played))
	}

	headResponse, err := http.Head(playback.URL)
	if err != nil {
		t.Fatal(err)
	}
	_ = headResponse.Body.Close()
	if headResponse.StatusCode != http.StatusOK || headResponse.ContentLength != int64(len(audio)) || headResponse.Header.Get("ETag") == "" {
		t.Fatalf("HEAD response: status %d, length %d, ETag %q", headResponse.StatusCode, headResponse.ContentLength, headResponse.Header.Get("ETag"))
	}

	expiringPlayback, err := store.PresignGetObject(t.Context(), &s3.GetObjectInput{Bucket: &bucket, Key: &key}, func(opts *s3.PresignOptions) {
		opts.Expires = 5 * time.Millisecond
	})
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(20 * time.Millisecond)
	expiredResponse, err := http.Get(expiringPlayback.URL)
	if err != nil {
		t.Fatal(err)
	}
	_ = expiredResponse.Body.Close()
	if expiredResponse.StatusCode != http.StatusForbidden {
		t.Fatalf("expired playback status = %d, want %d", expiredResponse.StatusCode, http.StatusForbidden)
	}

	request, err = http.NewRequest(http.MethodPut, presigned.URL, strings.NewReader("replacement"))
	if err != nil {
		t.Fatal(err)
	}
	request.Header = presigned.SignedHeader
	response, err = http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	if response.StatusCode != http.StatusPreconditionFailed {
		t.Fatalf("replacement status = %d, want %d", response.StatusCode, http.StatusPreconditionFailed)
	}
}

func TestDevelopmentJournalFixturesProduceDistinctRealisticEntries(t *testing.T) {
	ai := localJournalAI{}
	seenAudio := map[string]struct{}{}
	for index, want := range developmentJournalFixtures {
		audio := developmentJournalWAV(index + 7)
		key := string(audio)
		if _, exists := seenAudio[key]; exists {
			t.Fatalf("fixture %d reused another fixture's audio", index)
		}
		seenAudio[key] = struct{}{}

		fixture := developmentJournalFixtureForByteLength(int64(len(audio)))
		if fixture != &developmentJournalFixtures[index] {
			t.Fatalf("audio %d selected fixture %#v, want %#v", index, fixture, want)
		}
		transcript, err := ai.Transcribe(t.Context(), bytes.NewReader(audio), "audio/wav")
		if err != nil {
			t.Fatalf("transcribe fixture %d: %v", index, err)
		}
		if len(transcript.Segments) != len(want.transcript) || transcript.Segments[0].Text != want.transcript[0] {
			t.Fatalf("fixture %d transcript = %#v", index, transcript.Segments)
		}
		summary, err := ai.Summarize(t.Context(), "entry", []apiserver.JournalSummarySource{{
			Text: transcript.Segments[0].Text,
		}})
		if err != nil {
			t.Fatalf("summarize fixture %d: %v", index, err)
		}
		if summary.Title != want.title || summary.Blocks[0].Markdown != want.summary {
			t.Fatalf("fixture %d summary = %#v", index, summary)
		}
	}
}

type smallReads struct {
	source io.Reader
}

func (r *smallReads) Read(buffer []byte) (int, error) {
	if len(buffer) > 11 {
		buffer = buffer[:11]
	}
	return r.source.Read(buffer)
}

func stringPointer(value string) *string { return &value }

func TestLocalJournalMultipartLifecycle(t *testing.T) {
	store, err := newLocalJournalStore("", log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	ctx := t.Context()
	bucket, key, ct := "journal", "entries/example/metadata.json", "application/json"
	_, err = store.HeadObject(ctx, &s3.HeadObjectInput{Bucket: &bucket, Key: &key})
	var absent *types.NotFound
	if !errors.As(err, &absent) {
		t.Fatalf("missing HEAD: %v", err)
	}
	newUpload := func() *string {
		out, err := store.CreateMultipartUpload(ctx, &s3.CreateMultipartUploadInput{Bucket: &bucket, Key: &key, ContentType: &ct, ChecksumAlgorithm: types.ChecksumAlgorithmCrc32, ChecksumType: types.ChecksumTypeComposite, Metadata: map[string]string{"revision": "publication"}})
		if err != nil {
			t.Fatal(err)
		}
		return out.UploadId
	}
	putPart := func(id *string, n int32, body string) types.CompletedPart {
		part, err := store.UploadPart(ctx, &s3.UploadPartInput{Bucket: &bucket, Key: &key, UploadId: id, PartNumber: &n, Body: strings.NewReader(body)})
		if err != nil {
			t.Fatal(err)
		}
		return types.CompletedPart{PartNumber: &n, ETag: part.ETag, ChecksumCRC32: part.ChecksumCRC32}
	}
	id := newUpload()
	_, err = store.UploadPart(ctx, &s3.UploadPartInput{Bucket: &bucket, Key: &key, UploadId: id, PartNumber: aws.Int32(1), ChecksumCRC32: aws.String("AAAAAA=="), Body: strings.NewReader("wrong checksum")})
	expectLocalS3Error(t, err, "BadDigest")
	tail := putPart(id, 2, "tail")
	prefix := strings.Repeat("p", 5<<20)
	first := putPart(id, 1, prefix)
	_, err = store.CompleteMultipartUpload(ctx, &s3.CompleteMultipartUploadInput{Bucket: &bucket, Key: &key, UploadId: id, MultipartUpload: &types.CompletedMultipartUpload{Parts: []types.CompletedPart{tail}}})
	expectLocalS3Error(t, err, "InvalidPartOrder")
	stale := tail
	tail = putPart(id, 2, "end")
	list := s3.ListPartsInput{Bucket: &bucket, Key: &key, UploadId: id, MaxParts: aws.Int32(1)}
	page, err := store.ListParts(ctx, &list)
	if err != nil || !aws.ToBool(page.IsTruncated) || len(page.Parts) != 1 || *page.Parts[0].PartNumber != 1 {
		t.Fatalf("first page = %+v, %v", page, err)
	}
	list.PartNumberMarker = page.NextPartNumberMarker
	page, err = store.ListParts(ctx, &list)
	if err != nil || aws.ToBool(page.IsTruncated) || len(page.Parts) != 1 || *page.Parts[0].ETag != *tail.ETag || *page.Parts[0].Size != 3 {
		t.Fatalf("last page = %+v, %v", page, err)
	}
	complete := s3.CompleteMultipartUploadInput{Bucket: &bucket, Key: &key, UploadId: id, IfNoneMatch: aws.String("*"), MultipartUpload: &types.CompletedMultipartUpload{Parts: []types.CompletedPart{first, stale}}}
	_, err = store.CompleteMultipartUpload(ctx, &complete)
	expectLocalS3Error(t, err, "InvalidPart")
	for _, invalid := range []*string{nil, aws.String("AAAAAA==")} {
		bad := tail
		bad.ChecksumCRC32 = invalid
		complete.MultipartUpload.Parts = []types.CompletedPart{first, bad}
		_, err = store.CompleteMultipartUpload(ctx, &complete)
		expectLocalS3Error(t, err, "InvalidPart")
	}
	complete.MultipartUpload.Parts = []types.CompletedPart{first, tail}
	done, err := store.CompleteMultipartUpload(ctx, &complete)
	if err != nil {
		t.Fatal(err)
	}
	obj, err := store.GetObject(ctx, &s3.GetObjectInput{Bucket: &bucket, Key: &key})
	if err != nil {
		t.Fatal(err)
	}
	raw, err := io.ReadAll(obj.Body)
	_ = obj.Body.Close()
	if err != nil || string(raw) != prefix+"end" {
		t.Fatal("completed object has incorrect bytes", err)
	}
	head, err := store.HeadObject(ctx, &s3.HeadObjectInput{Bucket: &bucket, Key: &key})
	if err != nil || head.Metadata["revision"] != "publication" || *head.ETag != *done.ETag || *obj.ETag != *head.ETag || *head.ContentType != ct || *head.ContentLength != int64(len(raw)) {
		t.Fatalf("object metadata = %+v, %v", head, err)
	}
	_, err = store.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &bucket, Key: &key, IfMatch: aws.String("stale")})
	expectLocalS3Error(t, err, "PreconditionFailed")
	_, err = store.ListParts(ctx, &list)
	expectLocalS3Error(t, err, "NoSuchUpload")
	id = newUpload()
	second := putPart(id, 1, "replacement")
	complete.UploadId = id
	complete.MultipartUpload.Parts = []types.CompletedPart{second}
	_, err = store.CompleteMultipartUpload(ctx, &complete)
	expectLocalS3Error(t, err, "PreconditionFailed")
	complete.IfNoneMatch = nil
	complete.IfMatch = aws.String("stale")
	_, err = store.CompleteMultipartUpload(ctx, &complete)
	expectLocalS3Error(t, err, "PreconditionFailed")
	complete.IfMatch = head.ETag
	replaced, err := store.CompleteMultipartUpload(ctx, &complete)
	if err != nil || *replaced.ETag == *head.ETag {
		t.Fatalf("conditional replacement = %+v, %v", replaced, err)
	}
	id = newUpload()
	putPart(id, 1, "cancel")
	_, err = store.AbortMultipartUpload(ctx, &s3.AbortMultipartUploadInput{Bucket: &bucket, Key: aws.String("other-key"), UploadId: id})
	expectLocalS3Error(t, err, "NoSuchUpload")
	_, err = store.AbortMultipartUpload(ctx, &s3.AbortMultipartUploadInput{Bucket: &bucket, Key: &key, UploadId: id})
	if err != nil {
		t.Fatal(err)
	}
	complete.UploadId = id
	_, err = store.CompleteMultipartUpload(ctx, &complete)
	expectLocalS3Error(t, err, "NoSuchUpload")
}

func expectLocalS3Error(t *testing.T, err error, code string) {
	t.Helper()
	var api interface{ ErrorCode() string }
	if !errors.As(err, &api) || api.ErrorCode() != code {
		t.Fatalf("got %v, want %s", err, code)
	}
}

func TestLocalJournalConditionalWriterRace(t *testing.T) {
	s, err := newLocalJournalStore("", log.New(io.Discard, "", 0))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	ctx := t.Context()
	bucket, key := "journal", "mirror"
	u, err := s.CreateMultipartUpload(ctx, &s3.CreateMultipartUploadInput{Bucket: &bucket, Key: &key})
	if err != nil {
		t.Fatal(err)
	}
	p, err := s.UploadPart(ctx, &s3.UploadPartInput{Bucket: &bucket, Key: &key, UploadId: u.UploadId, PartNumber: aws.Int32(1), Body: strings.NewReader("multipart")})
	if err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	result := make(chan error, 2)
	go func() {
		<-start
		_, err := s.PutObject(ctx, &s3.PutObjectInput{Bucket: &bucket, Key: &key, IfNoneMatch: aws.String("*"), Body: strings.NewReader("direct")})
		result <- err
	}()
	go func() {
		<-start
		_, err := s.CompleteMultipartUpload(ctx, &s3.CompleteMultipartUploadInput{Bucket: &bucket, Key: &key, UploadId: u.UploadId, IfNoneMatch: aws.String("*"), MultipartUpload: &types.CompletedMultipartUpload{Parts: []types.CompletedPart{{PartNumber: aws.Int32(1), ETag: p.ETag}}}})
		result <- err
	}()
	close(start)
	wins := 0
	for i := 0; i < 2; i++ {
		if err := <-result; err == nil {
			wins++
		} else {
			expectLocalS3Error(t, err, "PreconditionFailed")
		}
	}
	if wins != 1 {
		t.Fatalf("writers succeeded: %d", wins)
	}
	head, err := s.HeadObject(ctx, &s3.HeadObjectInput{Bucket: &bucket, Key: &key})
	if err != nil {
		t.Fatal(err)
	}
	in := s3.PutObjectInput{Bucket: &bucket, Key: &key, Body: strings.NewReader("updated"), IfMatch: head.ETag}
	if _, err = s.PutObject(ctx, &in); err != nil {
		t.Fatal(err)
	}
	in.Body = strings.NewReader("late")
	_, err = s.PutObject(ctx, &in)
	expectLocalS3Error(t, err, "PreconditionFailed")
}
