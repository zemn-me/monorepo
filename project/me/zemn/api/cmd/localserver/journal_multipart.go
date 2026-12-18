package main

import (
	"context"
	"encoding/base64"
	"errors"
	"hash/crc32"
	"io"
	"os"
	"sort"
	"strconv"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/aws/smithy-go"
	"github.com/google/uuid"
)

type journalPart struct {
	path          string
	checksumCRC32 *string
	obj           journalObject
}

type journalMultipart struct {
	bucket, key, contentType string
	checksumAlgorithm        types.ChecksumAlgorithm
	metadata                 map[string]string
	parts                    map[int32]journalPart
}

func (s *localJournalStore) uploadLocked(bucket, key, id *string) (*journalMultipart, error) {
	u := s.uploads[aws.ToString(id)]
	if u == nil || u.bucket != aws.ToString(bucket) || u.key != aws.ToString(key) {
		return nil, &types.NoSuchUpload{}
	}
	return u, nil
}

func (s *localJournalStore) CreateMultipartUpload(_ context.Context, in *s3.CreateMultipartUploadInput, _ ...func(*s3.Options)) (*s3.CreateMultipartUploadOutput, error) {
	if aws.ToString(in.Bucket) == "" || aws.ToString(in.Key) == "" {
		return nil, errors.New("bucket and key required")
	}
	if in.ChecksumAlgorithm != "" && in.ChecksumAlgorithm != types.ChecksumAlgorithmCrc32 || in.ChecksumType != "" && in.ChecksumType != types.ChecksumTypeComposite {
		return nil, errors.New("local journal multipart supports composite CRC32 checksums")
	}
	id := uuid.NewString()
	ct := aws.ToString(in.ContentType)
	if ct == "" {
		ct = "application/octet-stream"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.uploads[id] = &journalMultipart{bucket: *in.Bucket, key: *in.Key, contentType: ct, checksumAlgorithm: in.ChecksumAlgorithm, metadata: in.Metadata, parts: map[int32]journalPart{}}
	return &s3.CreateMultipartUploadOutput{UploadId: &id, Bucket: in.Bucket, Key: in.Key}, nil
}

func (s *localJournalStore) UploadPart(_ context.Context, in *s3.UploadPartInput, _ ...func(*s3.Options)) (*s3.UploadPartOutput, error) {
	n := aws.ToInt32(in.PartNumber)
	if n < 1 || n > 10000 || in.Body == nil {
		return nil, errors.New("body and part number from 1 to 10000 required")
	}
	digest := crc32.NewIEEE()
	path, obj, err := s.stage(func(dst io.Writer) (int64, error) { return io.Copy(io.MultiWriter(dst, digest), in.Body) })
	if err != nil {
		return nil, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	u, err := s.uploadLocked(in.Bucket, in.Key, in.UploadId)
	if err != nil {
		_ = os.Remove(path)
		return nil, err
	}
	var checksum *string
	if in.ChecksumAlgorithm != "" && in.ChecksumAlgorithm != u.checksumAlgorithm {
		_ = os.Remove(path)
		return nil, &smithy.GenericAPIError{Code: "InvalidRequest", Message: "part checksum algorithm differs from multipart upload"}
	}
	if u.checksumAlgorithm == types.ChecksumAlgorithmCrc32 || in.ChecksumCRC32 != nil {
		sum := base64.StdEncoding.EncodeToString(digest.Sum(nil))
		if in.ChecksumCRC32 != nil && *in.ChecksumCRC32 != sum {
			_ = os.Remove(path)
			return nil, &smithy.GenericAPIError{Code: "BadDigest", Message: "part CRC32 does not match its body"}
		}
		checksum = &sum
	}
	if old, ok := u.parts[n]; ok {
		_ = os.Remove(old.path)
	}
	u.parts[n] = journalPart{path: path, obj: obj, checksumCRC32: checksum}
	return &s3.UploadPartOutput{ETag: &obj.etag, ChecksumCRC32: checksum}, nil
}

func (s *localJournalStore) ListParts(_ context.Context, in *s3.ListPartsInput, _ ...func(*s3.Options)) (*s3.ListPartsOutput, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	u, err := s.uploadLocked(in.Bucket, in.Key, in.UploadId)
	if err != nil {
		return nil, err
	}
	marker := int32(0)
	if in.PartNumberMarker != nil {
		n, err := strconv.ParseInt(*in.PartNumberMarker, 10, 32)
		if err != nil || n < 0 {
			return nil, errors.New("invalid part number marker")
		}
		marker = int32(n)
	}
	max := int32(1000)
	if in.MaxParts != nil && *in.MaxParts < max {
		max = *in.MaxParts
	}
	if max < 0 {
		return nil, errors.New("negative maximum number of parts")
	}
	var numbers []int32
	for n := range u.parts {
		if n > marker {
			numbers = append(numbers, n)
		}
	}
	sort.Slice(numbers, func(i, j int) bool { return numbers[i] < numbers[j] })
	truncated := len(numbers) > int(max)
	out := &s3.ListPartsOutput{Bucket: in.Bucket, Key: in.Key, UploadId: in.UploadId, PartNumberMarker: in.PartNumberMarker, MaxParts: &max, IsTruncated: &truncated}
	if truncated {
		numbers = numbers[:max]
		if len(numbers) > 0 {
			out.NextPartNumberMarker = aws.String(strconv.Itoa(int(numbers[len(numbers)-1])))
		}
	}
	for _, n := range numbers {
		p := u.parts[n]
		out.Parts = append(out.Parts, types.Part{PartNumber: aws.Int32(n), ETag: &p.obj.etag, Size: &p.obj.size, ChecksumCRC32: p.checksumCRC32})
	}
	return out, nil
}

func (s *localJournalStore) forgetUploadLocked(id string, u *journalMultipart) {
	for _, p := range u.parts {
		_ = os.Remove(p.path)
	}
	delete(s.uploads, id)
}

func (s *localJournalStore) AbortMultipartUpload(_ context.Context, in *s3.AbortMultipartUploadInput, _ ...func(*s3.Options)) (*s3.AbortMultipartUploadOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, err := s.uploadLocked(in.Bucket, in.Key, in.UploadId)
	if err != nil {
		return nil, err
	}
	s.forgetUploadLocked(*in.UploadId, u)
	return &s3.AbortMultipartUploadOutput{}, nil
}

func (s *localJournalStore) CompleteMultipartUpload(_ context.Context, in *s3.CompleteMultipartUploadInput, _ ...func(*s3.Options)) (*s3.CompleteMultipartUploadOutput, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, err := s.uploadLocked(in.Bucket, in.Key, in.UploadId)
	if err != nil {
		return nil, err
	}
	if in.MultipartUpload == nil || len(in.MultipartUpload.Parts) == 0 {
		return nil, errors.New("completed parts required")
	}
	var last int32
	var paths []string
	for i, part := range in.MultipartUpload.Parts {
		n := aws.ToInt32(part.PartNumber)
		p, ok := u.parts[n]
		if !ok || aws.ToString(part.ETag) != p.obj.etag {
			return nil, &smithy.GenericAPIError{Code: "InvalidPart", Message: "unknown part or stale ETag"}
		}
		if (u.checksumAlgorithm == types.ChecksumAlgorithmCrc32 || part.ChecksumCRC32 != nil) && (part.ChecksumCRC32 == nil || p.checksumCRC32 == nil || *part.ChecksumCRC32 != *p.checksumCRC32) {
			return nil, &smithy.GenericAPIError{Code: "InvalidPart", Message: "part CRC32 does not match"}
		}
		if n <= last || (u.checksumAlgorithm == types.ChecksumAlgorithmCrc32 && n != int32(i+1)) {
			return nil, &smithy.GenericAPIError{Code: "InvalidPartOrder", Message: "parts must be ordered and composite checksums require consecutive part numbers from one"}
		}
		if i < len(in.MultipartUpload.Parts)-1 && p.obj.size < 5<<20 {
			return nil, &smithy.GenericAPIError{Code: "EntityTooSmall", Message: "non-final parts must be at least 5 MiB"}
		}
		last = n
		paths = append(paths, p.path)
	}
	path, obj, err := s.stage(func(dst io.Writer) (int64, error) {
		var total int64
		for _, name := range paths {
			file, err := os.Open(name)
			if err != nil {
				return 0, err
			}
			n, err := io.Copy(dst, file)
			_ = file.Close()
			if err != nil {
				return 0, err
			}
			total += n
		}
		return total, nil
	})
	if err != nil {
		return nil, err
	}
	defer os.Remove(path)
	obj.contentType = u.contentType
	obj.metadata = u.metadata
	if err := s.publishLocked(localJournalObjectID(u.bucket, u.key), path, obj, aws.ToString(in.IfMatch), aws.ToString(in.IfNoneMatch)); err != nil {
		return nil, err
	}
	s.forgetUploadLocked(*in.UploadId, u)
	return &s3.CompleteMultipartUploadOutput{Bucket: in.Bucket, Key: in.Key, ETag: &obj.etag}, nil
}
