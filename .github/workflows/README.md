Submit Project
==============

At the time of commit, the monorepo works as such:

1. Commits come in to 'main', and are merged as all tests
   except those marked DO_NOT_RUN_ON_MAIN pass.

2. Every day, commits from main are copied from 'main' to 'versioned'.
   A janky bash script runs to perform 'automatic fixes' to perform extra
   actions such as bumping versions.

3. Once the copy is complete, a postsubmit runs which performs a 'deploy',
   'npx @bazel/bazelisk run //deploy'. This uploads NPM packages and performs
   a pulumi deploy.

This has a few issues.

1. **Remote resources**. Since the pulumi up is not performed until (3), lots of
   commits can land which break the pulumi build. The same goes for NPM.

2. **Branch deletion**. The main / versioned branch thing is just weird. Occasionally,
   I delete the 'versioned' branch, and this results in everything not working.

Proposal
--------

```
+-----------------------------+
| 1.       PRESUBMIT          |
+-----------------------------+
  |  
  | All offline tests succeed.
  |
  |   - bazel test //...
  v
+-----------------------------+
| 2.  AUTHORIZATION CHECK     |
+-----------------------------+
  | The next step will not run
  | until one of the repo owners
  | approves the commits.
  |
  v
+-----------------------------+
| 3.        SUBMIT            |
+-----------------------------+
  | Deploy actions that can
  | be rolled back performed.
  |
  |  - Pulumi up
  v
+-----------------------------+
| 3a.       ROLLBACK          |
+-----------------------------+
  | Upon failure of step 3,
  | checkout origin/main,
  | and re-perform SUBMIT.
  x
+-----------------------------+
| 4.      POSTSUBMIT          |
+-----------------------------+
  | When (3) succeeds,
  |
  | Deploy actions that cannot
  | be rolled back performed.
  |
  |  - Creating a GitHub release
  |  - Uploading NPM packages
  v
+-----------------------------+
| 5.         MERGE            |
+-----------------------------+

```

**The wanted end-state *must settle* before merging.**

 - Remove the CRON based deploy process.
 - Run _all bazel tests_ on all PRs. This means no DO_NOT_RUN_ON_MAIN.
 - This will necessitate elimination of the need for this step.
  - There will neeed to be a single command that can be used to fix commits
     that previously were part of the DO_NOT_RUN_ON_MAIN flow.

**Pulumi rollbacks**

- Part of our issue is that Pulumi does not have a 'rollback' feature. If I 'pulumi up' a partially
  broken infra, we can only 'roll back' by 'pulumi up'-ing a known good build.

- This is mostly okay in this workflow, as each PR that fails final merge
  will be overridden by the next that does not.

- I am concerned about if I attempt submit of a PR and it fails and there is no other PR attempting
  a submit. In this case, there is no second attempt at 'pulumi up' to roll back.

Todo list
---------

1. [ ] Introduce a PRESUBMIT
2. [ ] and SUBMIT script in `//` that are source of truth for their relevant step
3. [ ] Introduce a FIX script in `//` that automatically performs necessary fixes including
   (1) rust deps fix (repinning); (2) version bumping; (3) automatic lint fixes.
4. [ ] Introduce a POSTSUBMIT script in `//` that performs tasks after submission is complete.
       This is necessary because several actions do not have state entirely internal to the repo
       (e.g. github release versions, npm release versions).

       Eventually, it might be potentially possible to make these presubmit e.g. by adding a version
       list to the repo and having pulumi deploy versions.

    a. Split out 'deploy' into 'presubmit' and 'postsubmit' phases, where 'presubmit' includes stuff
       that does not break stuff or can roll back (pulumi), and 'postsubmit' is stuff that
       can't reasonably be rolled back, like github version publications.
5. [ ] Alter the merge workflow to require a green 'SUBMIT' script run. This workflow
       will necessarily be privileged, so will need allowlisting for the renovate bot.
## Cut over Pulumi state to S3

Provision the [state backends](../../ci/deploy/pulumi-state.md) first. Land this
workflow and verify a normal Cloud-backed deployment before the staging cutover.
Keep `PULUMI_PARALLEL_DEPLOYS` unset until both stacks are on S3.

### Fence writers

Use an operator session with GitHub repository administration, Pulumi Cloud
stack export access, and AWS/GCP credentials for the deployment. Supply the
same runtime secrets as the existing deploy job. Use the Pulumi and provider
versions pinned by the deploy bundle.

The cutover command disables Staging and Submit and waits for their existing
runs to drain. It also takes a repository-wide lock variable which gates both
deploy jobs. GitHub cannot block direct Pulumi CLI calls or Pulumi Cloud
Deployments. Before running the command, use the Pulumi Cloud admin account to
pause schedules and automatic deployments for **both** stacks. Remove write
access from other people, teams, and automation where your Cloud plan supports
it, including inherited grants. Check effective permissions and wait for any
in-flight Cloud operations. Keep the operator session as the sole writer. If
another administrator or token can still write, coordinate a freeze with its
owner before proceeding. Record the previous grants and trigger settings for
recovery.

Export the migration token as `PULUMI_ACCESS_TOKEN` in the operator shell.
Use a temporary token with stack read, export, and decryption access where
available. The deploy bundle gets AWS/GCP credentials and runs without the
Cloud token.

### Stage the handoff

Use the verified Linux x86-64 deployment bundle for the last successfully
deployed revision, including the changes that introduced the cutover entry
point. Start with staging. The bundle directory must contain
`layers_bundle.tar.gz` and `runfile_aliases.tar`. Use the same absolute
`RUNNER_TEMP` path as the normal deploy runner because some resource inputs
include runfile paths.

```bash
export RUNNER_TEMP=/home/runner/work/_temp
export PULUMI_CLOUD_WRITES_FENCED=true
ci/deploy/cutover-pulumi.sh staging '<pulumi-org>/monorepo-2/staging' \
  "$backend_url" "$secrets_provider" /absolute/path/to/verified/bundle
```

The command exports the source checkpoint privately for validation, copies it
to S3 with the stack name unchanged, and runs a saved no-change plan against
S3 using the Bazel bundle. Only after the deployment succeeds does it set
`PULUMI_STAGING_BACKEND_URL` and restore the prior Actions workflow enablement.
The Cloud checkpoint remains frozen. Keep the exported checkpoint, temporary
stack settings, and plan data out of Git. Audit any extra Pulumi stack config
or ESC imports before migration. The bundled program currently sets
`aws:region` itself.

Verify a normal Staging job uses S3 and completes both updates. Repeat with
`production`, the `<pulumi-org>/monorepo-2/prod` source, the production bundle,
and its own backend and key. The command sets `PULUMI_PRODUCTION_BACKEND_URL`
after its deployment succeeds.

Once both stacks have deployed successfully, check that they can update their
resources independently. Drain both workflows again and set the repository
variable `PULUMI_PARALLEL_DEPLOYS=true` so new jobs use separate queues.
Re-enable only the triggers that should use S3. Keep old Cloud writers fenced.

### Rollback and interrupted cutovers

- **Before apply starts:** The route remains on Cloud. The command restores
  both workflows to their previous enablement and releases the GitHub lock.
  Restore the relevant Cloud grants and triggers if you want to resume those
  writers. If a copy reached S3, keep it for diagnosis. Before retrying, verify
  that no S3 update ran and remove or archive the unused destination checkpoint,
  or bootstrap a fresh backend. Never run `pulumi destroy` for this.
- **After apply starts, or if the route is uncertain:** The command preserves
  the lock, prior workflow enablement list, and private checkpoint files. Keep
  the workflows and external writers fenced. Inspect both backends, pending
  operations, the live resources, and the repository route. If the S3
  deployment succeeded and another no-change preview passes, finish setting
  the route to S3. If S3 may have changed infrastructure, reconcile the latest
  S3 checkpoint and finish forward, or migrate that checkpoint back to a
  fresh Cloud stack with the original stack name after archiving the frozen
  Cloud stack. Adjust any stack references for the recovery path. Clearing the
  route alone can leave Cloud using stale state.
- **Release the fence after recovery:** While writers are still paused, check
  the active backend and verify a no-change preview for the selected
  checkpoint. Restore only workflow enablements recorded in
  `previously-active`, then remove the `PULUMI_CUTOVER_LOCK` repository
  variable. Restore Pulumi Cloud write grants only for a stack that is
  returning to Cloud. Remove temporary operator credentials after confirming
  the deployment path is healthy.
