# Provision Pulumi state storage

Deploy `pulumi-state.yml` as a separate CloudFormation stack for each
environment. This provisions S3 and KMS without interacting with either Pulumi
stack. Use an operator identity in the AWS deployment account.

From the repository root, run the following for `staging` and again for `prod`.

```bash
stack=staging
region=us-east-1
bootstrap="monorepo-pulumi-state-$stack"

aws cloudformation deploy --region "$region" --stack-name "$bootstrap" \
  --template-file ci/deploy/pulumi-state.yml
aws cloudformation update-termination-protection --region "$region" \
  --stack-name "$bootstrap" --enable-termination-protection

output() {
  aws cloudformation describe-stacks --region "$region" \
    --stack-name "$bootstrap" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" \
    --output text
}
backend_url=$(output BackendUrl)
secrets_provider=$(output SecretsProvider)
```

Record the two outputs per environment for the cutover. The bucket versioning
setting can take up to 15 minutes to propagate on first enablement. Allow for
that before writing a checkpoint.

The existing AWS deployment credentials require `s3:ListBucket` on the state
bucket and `s3:GetObject`, `s3:PutObject`, and `s3:DeleteObject` on its
`.pulumi/` objects. They also need `kms:Encrypt` and `kms:Decrypt` on the stack
secrets key. The key policy delegates access control to account IAM. Staging and
production currently share a deployment role. The separate buckets and keys
provide separate state and recovery histories.
