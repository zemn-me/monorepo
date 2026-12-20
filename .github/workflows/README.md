# Deployment workflows

Presubmit runs checks on pull requests and merge groups. A successful
merge-group build publishes a deployment bundle and dispatches Staging
with its immutable artifact ID. Presubmit has no deployment step.

Staging verifies the candidate and pins main before acquiring the staging
lock. Under that lock it checks the queue ref, reads the staging backend,
deploys pinned main, then deploys the candidate. The two deployments use
the same staging stack.

Submit runs on pushes to main. It reuses the verified bundle for the exact
commit when available. After acquiring the production lock, it checks that
the commit still heads main before reading the production backend and
deploying. A superseded push skips deployment.

Staging and production can run concurrently. Each environment queues its
own updates and requires an existing [S3 stack](../../ci/deploy/pulumi-state.md).
To roll back a code change, revert it through the same review and deployment
workflow. Restoring a state checkpoint alone does not revert live resources.
