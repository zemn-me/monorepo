package apiserver

import (
	"bytes"
	"context"
	"errors"
	"fmt"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	s3types "github.com/aws/aws-sdk-go-v2/service/s3/types"
	"github.com/aws/smithy-go"
)

// A content ETag also identifies its publication when the revision is part
// of the JSON body. Existing readers can decode the original document fields.
type journalMirrorPublication struct {
	MirrorRevision string `json:"mirrorRevision"`
}

type journalSummaryMirror struct {
	*JournalSummary
	journalMirrorPublication
}

type journalMirrorUpload struct {
	Partition string `dynamodbav:"id"`
	Upload    string `dynamodbav:"when"`
	Key       string `dynamodbav:"key"`
	Revision  string `dynamodbav:"revision,omitempty"`
}

func journalMirrorPartition(entryID string) string { return "MIRROR_UPLOAD#" + entryID }
func (s *Server) forgetJournalMirrorUpload(ctx context.Context, u journalMirrorUpload) error {
	_, err := s.ddb.DeleteItem(ctx, &dynamodb.DeleteItemInput{TableName: &s.journalTableName, Key: map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: u.Partition}, "when": &types.AttributeValueMemberS{Value: u.Upload}}})
	return err
}

// ListParts returns an unmodeled service error for a missing upload.
func journalMirrorUploadMissing(err error) bool {
	var serviceErr smithy.APIError
	return errors.As(err, &serviceErr) && serviceErr.ErrorCode() == "NoSuchUpload"
}

func (s *Server) abortJournalMirrorUpload(ctx context.Context, u journalMirrorUpload) error {
	_, err := s.journalObjects.AbortMultipartUpload(ctx, &s3.AbortMultipartUploadInput{Bucket: &s.journalBucketName, Key: &u.Key, UploadId: &u.Upload})
	if err != nil && !journalMirrorUploadMissing(err) {
		return err
	}
	if err == nil {
		parts, checkErr := s.journalObjects.ListParts(ctx, &s3.ListPartsInput{Bucket: &s.journalBucketName, Key: &u.Key, UploadId: &u.Upload, MaxParts: aws.Int32(1)})
		if checkErr != nil && !journalMirrorUploadMissing(checkErr) {
			return checkErr
		}
		if parts != nil && len(parts.Parts) > 0 {
			return errors.New("journal mirror upload still has in-flight parts")
		}
	}
	return s.forgetJournalMirrorUpload(ctx, u)
}

// Only first writes need a cancellable upload. It exposes no object until
// completion. Register the upload against the exact source before sending
// private bytes, so a successful deletion can revoke every outstanding writer.
func (s *Server) createJournalMirror(ctx context.Context, subject string, entry JournalStoredEntry, key string, value any, classifyWrite func(error) error) (err error) {
	source, err := s.journalEntryTransition(subject, entry, entry)
	if err != nil {
		return err
	}
	return s.uploadJournalMirror(ctx, journalMirrorUpload{Partition: journalMirrorPartition(entry.Id), Key: key}, value, types.TransactWriteItem{Put: source}, aws.String("*"), "", classifyWrite)
}

func (s *Server) uploadJournalMirror(ctx context.Context, upload journalMirrorUpload, value any, guard types.TransactWriteItem, ifNoneMatch *string, publication string, classifyWrite func(error) error) (err error) {
	key := upload.Key
	body, err := encodeJournalJSON(value)
	if err != nil {
		return err
	}
	input := &s3.CreateMultipartUploadInput{
		Bucket: &s.journalBucketName, Key: &key, ContentType: aws.String("application/json"),
		ChecksumAlgorithm: s3types.ChecksumAlgorithmCrc32, ChecksumType: s3types.ChecksumTypeComposite,
	}
	if publication != "" {
		input.Metadata = map[string]string{"publication": publication}
	}
	created, err := s.journalObjects.CreateMultipartUpload(ctx, input)
	if err != nil {
		return err
	}
	if aws.ToString(created.UploadId) == "" {
		return errors.New("missing S3 upload identifier")
	}
	upload.Upload = *created.UploadId
	var guardErr error
	var writing bool
	defer func() {
		if err != nil {
			if cleanupErr := s.abortJournalMirrorUpload(ctx, upload); cleanupErr != nil {
				err = errors.Join(err, cleanupErr)
			} else if guardErr != nil {
				err = guardErr
			} else if ifNoneMatch == nil && journalMirrorUploadMissing(err) {
				if revisionErr := s.checkJournalAggregateRevision(ctx, journalOwnerSubject, upload.Revision); revisionErr != nil {
					err = revisionErr
				}
			} else if writing && classifyWrite != nil {
				err = classifyWrite(err)
			}
		}
	}()
	marker, err := attributevalue.MarshalMap(upload)
	if err != nil {
		return err
	}
	_, err = s.ddb.TransactWriteItems(ctx, &dynamodb.TransactWriteItemsInput{TransactItems: []types.TransactWriteItem{guard, {Put: &types.Put{TableName: &s.journalTableName, Item: marker}}}})
	if err != nil {
		// A first-write entry upload guards the recording in item zero.
		// Aggregate publications use a separate revision guard.
		if journalGuardRejected(err) {
			guardErr = errJournalAggregateChanged
			if ifNoneMatch != nil {
				guardErr = &types.ConditionalCheckFailedException{Message: aws.String("recording changed during mirror registration")}
			}
		}
		return err
	}
	part, err := s.journalObjects.UploadPart(ctx, &s3.UploadPartInput{
		Bucket: &s.journalBucketName, Key: &key, UploadId: &upload.Upload, PartNumber: aws.Int32(1),
		ChecksumAlgorithm: input.ChecksumAlgorithm, Body: bytes.NewReader(body),
	})
	if err != nil {
		writing = journalMirrorUploadMissing(err)
		return err
	}
	if aws.ToString(part.ChecksumCRC32) == "" {
		return errors.New("S3 did not return the requested part CRC32")
	}
	writing = true
	_, err = s.journalObjects.CompleteMultipartUpload(ctx, &s3.CompleteMultipartUploadInput{
		Bucket: &s.journalBucketName, Key: &key, UploadId: &upload.Upload, IfNoneMatch: ifNoneMatch,
		MultipartUpload: &s3types.CompletedMultipartUpload{Parts: []s3types.CompletedPart{
			{ETag: part.ETag, PartNumber: aws.Int32(1), ChecksumCRC32: part.ChecksumCRC32},
		}},
	})
	if err != nil {
		return err
	}
	writing = false
	return s.forgetJournalMirrorUpload(ctx, upload)
}

func (s *Server) cancelJournalMirrorUploads(ctx context.Context, entryID string) error {
	prefix := "entries/" + entryID + "/"
	return s.visitJournalMirrorUploads(ctx, journalMirrorPartition(entryID), func(job journalMirrorUpload) error {
		if job.Key != prefix+"metadata.json" && job.Key != prefix+"transcript.json" && job.Key != prefix+"summary.json" {
			return errors.New("invalid journal mirror key")
		}
		return s.abortJournalMirrorUpload(ctx, job)
	})
}

func (s *Server) visitJournalMirrorUploads(ctx context.Context, partition string, visit func(journalMirrorUpload) error) error {
	p := dynamodb.NewQueryPaginator(s.ddb, &dynamodb.QueryInput{TableName: &s.journalTableName, ConsistentRead: aws.Bool(true), KeyConditionExpression: aws.String("id = :id"), ExpressionAttributeValues: map[string]types.AttributeValue{":id": &types.AttributeValueMemberS{Value: partition}}})
	for p.HasMorePages() {
		page, err := p.NextPage(ctx)
		if err != nil {
			return err
		}
		var jobs []journalMirrorUpload
		if err := attributevalue.UnmarshalListOfMaps(page.Items, &jobs); err != nil {
			return err
		}
		for _, job := range jobs {
			if job.Partition != partition || job.Upload == "" {
				return fmt.Errorf("invalid journal mirror upload")
			}
			if err := visit(job); err != nil {
				return err
			}
		}
	}
	return nil
}
