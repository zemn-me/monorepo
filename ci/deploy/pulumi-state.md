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

## Reconcile the two migrated stacks

Staging uses the verified `recovered-50559047522` prefix. The original invalid
checkpoint remains at the bucket root. Run 50581814120 applied the production
checkpoint on S3 with all 1,218 resources unchanged. A live refresh then
found a missing Minecraft bridge rule and a shared CloudWatch Logs policy.
The production route remains unpublished.

The administrator-only `reconcile-production` operation requires the original
fence, the recovered staging route and no production route. It retains the
production policy when assigning a separate policy to staging and restricts
production repairs to the history policy and RCON egress rule. These repairs
can change AWS permissions. Each targets the existing S3 stack and uses a
saved plan. Do not repeat the migration.

Both stacks must pass a fresh zero-change refresh preview without a Cloud
token. The workflow reads back the production route and releases the fence
only on success. On failure the fence stays in place.
