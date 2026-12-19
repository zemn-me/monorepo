# Provision Pulumi state storage

As a repository administrator, dispatch the **Submit** workflow on `main`
from the repository root.

```bash
gh workflow run submit.yml --ref main -f operation=provision-backends
```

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
