package main

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/aws/signer/v4"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/aws/smithy-go"
)

const (
	localJournalObjectPath  = "/__local/journal/object"
	localJournalRefreshPath = "/__local/journal/refresh"
	localJournalMaxBytes    = 25 * 1024 * 1024
)

type localJournalUploadProcessor func(context.Context, string, string, int64) error

// localJournalStore supplies the S3-shaped interface used by the API while
// keeping development data ephemeral and private to the dev-server process.
type localJournalStore struct {
	baseURL   string
	directory string
	logger    *log.Logger
	mu        sync.RWMutex
	objects   map[string]journalObject
	uploads   map[string]*journalMultipart
	processor localJournalUploadProcessor
}

func newLocalJournalStore(baseURL string, logger *log.Logger) (*localJournalStore, error) {
	directory, err := os.MkdirTemp("", "zemn-journal-dev-")
	if err != nil {
		return nil, err
	}
	return &localJournalStore{
		baseURL: baseURL, directory: directory, logger: logger, objects: map[string]journalObject{}, uploads: map[string]*journalMultipart{},
	}, nil
}

func (s *localJournalStore) Close() error {
	return os.RemoveAll(s.directory)
}

func (s *localJournalStore) SetUploadProcessor(processor localJournalUploadProcessor) {
	s.processor = processor
}

func localJournalObjectID(bucket, key string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(bucket+"\x00"+key)))
}

func (s *localJournalStore) objectURL(bucket, key string) string {
	values := url.Values{"bucket": {bucket}, "key": {key}}
	return s.baseURL + localJournalObjectPath + "?" + values.Encode()
}

type journalObject struct {
	contentType, etag string
	metadata          map[string]string
	size              int64
}

// The temporary file and its digest describe the same bytes even when the upload
// is overwritten concurrently. Only a completed stage can replace an object.
func (s *localJournalStore) stage(write func(io.Writer) (int64, error)) (string, journalObject, error) {
	tmp, err := os.CreateTemp(s.directory, ".upload-")
	if err != nil {
		return "", journalObject{}, err
	}
	hash := sha256.New()
	n, err := write(io.MultiWriter(tmp, hash))
	closeErr := tmp.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		_ = os.Remove(tmp.Name())
		return "", journalObject{}, err
	}
	return tmp.Name(), journalObject{size: n, etag: fmt.Sprintf("\"%x\"", hash.Sum(nil))}, nil
}

func (s *localJournalStore) publishLocked(id, path string, obj journalObject, match, none string) error {
	old, exists := s.objects[id]
	if (match != "" && (!exists || match != "*" && match != old.etag)) ||
		(none != "" && exists && (none == "*" || none == old.etag)) {
		return &smithy.GenericAPIError{Code: "PreconditionFailed", Message: "object write condition did not match"}
	}
	if err := os.Rename(path, filepath.Join(s.directory, id)); err != nil {
		return err
	}
	s.objects[id] = obj
	return nil
}

func (s *localJournalStore) writeObject(bucket, key, contentType string, body io.Reader, match, none string) (journalObject, error) {
	path, obj, err := s.stage(func(dst io.Writer) (int64, error) { return io.Copy(dst, body) })
	if err != nil {
		return obj, err
	}
	defer os.Remove(path)
	obj.contentType = contentType
	if obj.contentType == "" {
		obj.contentType = "application/octet-stream"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return obj, s.publishLocked(localJournalObjectID(bucket, key), path, obj, match, none)
}

func (s *localJournalStore) PutObject(_ context.Context, input *s3.PutObjectInput, _ ...func(*s3.Options)) (*s3.PutObjectOutput, error) {
	if input.Bucket == nil || input.Key == nil || input.Body == nil {
		return nil, errors.New("bucket, key, and body are required")
	}
	obj, err := s.writeObject(*input.Bucket, *input.Key, aws.ToString(input.ContentType), input.Body, aws.ToString(input.IfMatch), aws.ToString(input.IfNoneMatch))
	if err != nil {
		return nil, err
	}
	return &s3.PutObjectOutput{ETag: &obj.etag}, nil
}

func (s *localJournalStore) HeadObject(_ context.Context, in *s3.HeadObjectInput, _ ...func(*s3.Options)) (*s3.HeadObjectOutput, error) {
	if in.Bucket == nil || in.Key == nil {
		return nil, errors.New("bucket and key are required")
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	obj, ok := s.objects[localJournalObjectID(*in.Bucket, *in.Key)]
	if !ok {
		return nil, &types.NotFound{}
	}
	return &s3.HeadObjectOutput{ETag: &obj.etag, ContentLength: &obj.size, ContentType: &obj.contentType, Metadata: obj.metadata}, nil
}

func (s *localJournalStore) DeleteObject(_ context.Context, input *s3.DeleteObjectInput, _ ...func(*s3.Options)) (*s3.DeleteObjectOutput, error) {
	if input.Bucket == nil || input.Key == nil {
		return nil, errors.New("bucket and key are required")
	}
	id := localJournalObjectID(*input.Bucket, *input.Key)
	s.mu.Lock()
	defer s.mu.Unlock()
	if inMatch := aws.ToString(input.IfMatch); inMatch != "" {
		if obj, exists := s.objects[id]; exists && obj.etag != inMatch {
			return nil, &smithy.GenericAPIError{Code: "PreconditionFailed", Message: "object delete condition did not match"}
		}
	}
	if err := os.Remove(filepath.Join(s.directory, id)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	delete(s.objects, id)
	return &s3.DeleteObjectOutput{}, nil
}

func (s *localJournalStore) openObject(bucket, key string) (*os.File, journalObject, error) {
	id := localJournalObjectID(bucket, key)
	s.mu.RLock()
	file, err := os.Open(filepath.Join(s.directory, id))
	obj := s.objects[id]
	s.mu.RUnlock()
	return file, obj, err
}

func (s *localJournalStore) GetObject(_ context.Context, input *s3.GetObjectInput, _ ...func(*s3.Options)) (*s3.GetObjectOutput, error) {
	if input.Bucket == nil || input.Key == nil {
		return nil, errors.New("bucket and key are required")
	}
	file, obj, err := s.openObject(*input.Bucket, *input.Key)
	if errors.Is(err, os.ErrNotExist) {
		return nil, &types.NoSuchKey{}
	}
	if err != nil {
		return nil, err
	}
	return &s3.GetObjectOutput{Body: file, ETag: &obj.etag, ContentLength: &obj.size, ContentType: &obj.contentType, Metadata: obj.metadata}, nil
}

func (s *localJournalStore) PresignPutObject(_ context.Context, input *s3.PutObjectInput, _ ...func(*s3.PresignOptions)) (*v4.PresignedHTTPRequest, error) {
	if input.Bucket == nil || input.Key == nil {
		return nil, errors.New("bucket and key are required")
	}
	headers := http.Header{}
	if input.ContentType != nil {
		headers.Set("Content-Type", *input.ContentType)
	}
	if input.IfMatch != nil {
		headers.Set("If-Match", *input.IfMatch)
	}
	if input.IfNoneMatch != nil {
		headers.Set("If-None-Match", *input.IfNoneMatch)
	}
	return &v4.PresignedHTTPRequest{
		Method: http.MethodPut, URL: s.objectURL(*input.Bucket, *input.Key), SignedHeader: headers,
	}, nil
}

func (s *localJournalStore) PresignGetObject(_ context.Context, input *s3.GetObjectInput, optionFunctions ...func(*s3.PresignOptions)) (*v4.PresignedHTTPRequest, error) {
	if input.Bucket == nil || input.Key == nil {
		return nil, errors.New("bucket and key are required")
	}
	objectURL := s.objectURL(*input.Bucket, *input.Key)
	options := s3.PresignOptions{}
	for _, apply := range optionFunctions {
		apply(&options)
	}
	if options.Expires > 0 {
		objectURL += "&expiresAt=" + strconv.FormatInt(time.Now().Add(options.Expires).UnixMilli(), 10)
	}
	return &v4.PresignedHTTPRequest{
		Method: http.MethodGet, URL: objectURL, SignedHeader: http.Header{},
	}, nil
}

func (s *localJournalStore) ServeHTTP(response http.ResponseWriter, request *http.Request) {
	response.Header().Set("Access-Control-Allow-Origin", "*")
	response.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, PUT, OPTIONS")
	response.Header().Set("Access-Control-Allow-Headers", "Content-Type, If-Match, If-None-Match")
	if request.Method == http.MethodOptions {
		response.WriteHeader(http.StatusNoContent)
		return
	}
	bucket := request.URL.Query().Get("bucket")
	key := request.URL.Query().Get("key")
	if bucket == "" || key == "" {
		http.Error(response, "bucket and key are required", http.StatusBadRequest)
		return
	}
	switch request.Method {
	case http.MethodPut:
		body := http.MaxBytesReader(response, request.Body, localJournalMaxBytes)
		obj, err := s.writeObject(bucket, key, request.Header.Get("Content-Type"), body, request.Header.Get("If-Match"), request.Header.Get("If-None-Match"))
		var api smithy.APIError
		if errors.As(err, &api) && api.ErrorCode() == "PreconditionFailed" {
			http.Error(response, "object write condition did not match", http.StatusPreconditionFailed)
			return
		}
		if err != nil {
			http.Error(response, err.Error(), http.StatusBadRequest)
			return
		}
		response.Header().Set("ETag", obj.etag)
		response.WriteHeader(http.StatusNoContent)
		if s.processor != nil {
			go func() {
				ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
				defer cancel()
				if err := s.processor(ctx, bucket, key, obj.size); err != nil {
					s.logger.Printf("process local journal upload %q: %v", key, err)
				}
			}()
		}
	case http.MethodGet, http.MethodHead:
		if expiresAt, err := strconv.ParseInt(request.URL.Query().Get("expiresAt"), 10, 64); err == nil && time.Now().UnixMilli() >= expiresAt {
			http.Error(response, "presigned URL has expired", http.StatusForbidden)
			return
		}
		file, obj, err := s.openObject(bucket, key)
		if err != nil {
			http.NotFound(response, request)
			return
		}
		defer file.Close()
		response.Header().Set("Content-Type", obj.contentType)
		response.Header().Set("ETag", obj.etag)
		http.ServeContent(response, request, key, time.Time{}, file)
	default:
		response.Header().Set("Allow", "GET, HEAD, PUT, OPTIONS")
		http.Error(response, "method not allowed", http.StatusMethodNotAllowed)
	}
}
