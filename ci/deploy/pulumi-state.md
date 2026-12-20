# Pulumi state storage

Deployments use the existing stacks in the `monorepo-2` project. Each job
reads its backend URL from AWS Systems Manager Parameter Store in
`us-east-1` after acquiring its environment's deployment lock.

| Environment | Stack | Backend parameter | CloudFormation stack |
| --- | --- | --- | --- |
| Staging | `staging` | `/monorepo/pulumi/staging/backend` | `monorepo-pulumi-state-staging` |
| Production | `prod` | `/monorepo/pulumi/production/backend` | `monorepo-pulumi-state-prod` |

Use the complete parameter value. Staging uses the `recovered-50559047522`
prefix. Its bucket root contains an invalid historical checkpoint.
Production uses its bucket root. A missing or invalid route stops deployment.
The launcher selects an existing stack and reads the KMS secrets provider
from its checkpoint.

## Storage and recovery

The standalone CloudFormation stacks use `pulumi-state.yml`. Keep termination
protection, bucket versioning and KMS keys intact. The GitHub Actions role
needs list access to each bucket, read, write and delete access to the
active prefix's `.pulumi/` objects, and access to its KMS key for encryption
and decryption.

The presence of `/monorepo/pulumi/cutover` pauses new deployments in both
environments. In-flight jobs may already have read their routes. Let those
jobs finish before inspecting or restoring state. Preserve the current
object versions, verify the stack and prefix, and reconcile any pending
operations with live resources. Confirm a fresh refresh preview before
lifting the pause.
