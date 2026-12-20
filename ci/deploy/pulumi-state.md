# Provision Pulumi state storage

The Submit cutover dispatch provisions both backends automatically.

The workflow uses GitHub OIDC to deploy `pulumi-state.yml` as two standalone
CloudFormation stacks in `us-east-1`. It enables termination protection on
`monorepo-pulumi-state-staging` and `monorepo-pulumi-state-prod`. The
CloudFormation outputs provide the backend URL and secrets provider used by
the cutover job. The bucket versioning setting can take up to 15 minutes to
propagate after first enablement. Allow for that before writing a checkpoint.

The existing AWS deployment credentials require `s3:ListBucket` on the state
bucket and `s3:GetObject`, `s3:PutObject`, and `s3:DeleteObject` on its
`.pulumi/` objects. They also need `kms:Encrypt` and `kms:Decrypt` on the stack
secrets key. The key policy delegates access control to account IAM. Staging and
production currently share a deployment role. The separate buckets and keys
provide separate state and recovery histories.

## Finish production after staging recovery

Run 50577473448 verified and routed staging at the `recovered-50559047522`
prefix in its bucket. The earlier invalid checkpoint remains at the bucket
root. Production failed its preview before apply. The original fence remains.

Use `gh workflow run submit.yml --ref main -f operation=finish-production`.
This admin-only operation requires the original fence, the exact staging
route and no production route. It rechecks staging in a fresh process before
migrating production. Preview and apply run in separate processes with a
shared saved plan. Both S3 stacks must pass a fresh refresh preview without
a Cloud token before the job releases the fence. Recovery failures keep it.
