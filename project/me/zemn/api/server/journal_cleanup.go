package apiserver

import (
	"context"
	"errors"
	"log"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/google/uuid"
)

// Separate from the diary owner's partition so browse/export never reads these jobs.
const journalCleanupPartition = "CURATION_CLEANUP"

type journalCleanupJob struct {
	ID         string `dynamodbav:"id"`
	RunID      string `dynamodbav:"when"`
	SessionID  string `dynamodbav:"session_id"`
	InputKey   string `dynamodbav:"input_key"`
	RetryAfter int64  `dynamodbav:"retry_after"`
}

func (s *Server) retireJournalRun(ctx context.Context, job journalCleanupJob) error {
	id, err := uuid.Parse(job.RunID)
	if err != nil || id == uuid.Nil || id.String() != job.RunID || (job.InputKey != "" && job.InputKey != journalCurationInputKey(job.RunID)) {
		return errors.New("refusing to clean an unexpected journal input key")
	}
	if err := s.journalCurator.Cleanup(ctx, job.RunID, job.SessionID); err != nil {
		return err
	}
	if job.InputKey == "" {
		return nil
	}
	_, err = s.journalObjects.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: aws.String(s.journalBucketName), Key: aws.String(job.InputKey)})
	return err
}

func (s *Server) scheduleJournalCleanup(ctx context.Context, job journalCleanupJob, now time.Time) error {
	job.RetryAfter = now.Add(time.Hour).Unix()
	item, err := attributevalue.MarshalMap(job)
	if err != nil {
		return err
	}
	_, err = s.ddb.PutItem(ctx, &dynamodb.PutItemInput{TableName: aws.String(s.journalTableName), Item: item})
	return err
}

// Retry at most one due retirement on an idle tick. Reserve its next retry
// before the external call so a timeout cannot turn into a tight retry loop.
func (s *Server) retryDeferredJournalCleanup(ctx context.Context, now time.Time) error {
	pages := dynamodb.NewQueryPaginator(s.ddb, &dynamodb.QueryInput{
		TableName: aws.String(s.journalTableName), ConsistentRead: aws.Bool(true), KeyConditionExpression: aws.String("id = :id"),
		ExpressionAttributeValues: map[string]types.AttributeValue{":id": &types.AttributeValueMemberS{Value: journalCleanupPartition}},
	})
	var oldest *journalCleanupJob
	for pages.HasMorePages() {
		page, err := pages.NextPage(ctx)
		if err != nil {
			return err
		}
		for _, item := range page.Items {
			var job journalCleanupJob
			if err := attributevalue.UnmarshalMap(item, &job); err != nil {
				log.Print("skipping malformed deferred journal cleanup record")
				continue
			}
			// UUID order is unrelated to age. Give the longest-waiting job
			// the slot, even if earlier pages contain permanently stuck jobs.
			if job.RetryAfter <= now.Unix() && (oldest == nil || job.RetryAfter < oldest.RetryAfter) {
				oldest = &job
			}
		}
	}
	if oldest == nil {
		return nil
	}
	if err := s.scheduleJournalCleanup(ctx, *oldest, now); err != nil {
		return err
	}
	if err := s.retireJournalRun(ctx, *oldest); err != nil {
		return err
	}
	_, err := s.ddb.DeleteItem(ctx, &dynamodb.DeleteItemInput{
		TableName: aws.String(s.journalTableName),
		Key:       map[string]types.AttributeValue{"id": &types.AttributeValueMemberS{Value: journalCleanupPartition}, "when": &types.AttributeValueMemberS{Value: oldest.RunID}},
	})
	return err
}
