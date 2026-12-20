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

## Recovery for staging run 50559047522

The first staging apply reused resources cached by its inline preview. Pulumi
rejected a deletion and saved an invalid checkpoint. Run the administrator-only
Submit operation `recover-staging` on main with the original fence intact.
It requires that exact attempt's fence and two absent routes. It compares
physical IDs and pending operations with Cloud and retains the original S3
objects. The replacement staging backend uses the `recovered-50559047522`
prefix in the same bucket. Run 50566961105 applied this copy with zero changes.
Recovery now reuses and verifies it without overwriting it from Cloud or
removing it on preview failure. Production uses its original bucket root.

The launcher runs preview and apply in separate processes with a shared saved
plan. Each new route requires a fresh credential-independent S3 verification
and readback. Any recovery failure retains the fence for inspection.
