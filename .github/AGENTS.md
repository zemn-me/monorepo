# GitHub Actions notes

CI secrets live in GCP Secret Manager via GitHub OIDC/WIF. Do not assume Azure Key Vault for this repo.

PR Presubmit uses the separate `github-presubmit-cache` WIF pool, granted only
its BuildBuddy key. The key must have CAS-write permission for execution inputs
and no action-cache-write permission. Keep PR identities out of the deployment
pool and service-account impersonation grants. Cached artifacts and this key
are accessible to PR code; cache only non-sensitive outputs. The main merge
queue has a distinct WIF scope for the writable cache key and uses `ci`,
warming the cache during its required build instead of after merge. Ordinary
PRs and other queues use `ci-presubmit` (read-only action cache); main falls back
to it if its writable key is unavailable. Jobs without a key use `ci-local`.
Keep the new scope out of service-account impersonation and deployment grants.

Production and staging reuse the verified main merge-queue candidate by exact
SHA and immutable artifact ID. Fall back to a matching Submit push bundle or
build outside the deploy lock when neither is available.
Under that lock, production checks the SHA is still current before deploying.
Staging holds one lock for its main and candidate deployments. The locks are
shared until both stacks use S3 and parallel deploys are enabled. Submit on
main owns the cutover dispatch. Regular deploy jobs read the SSM fence and
route after acquiring their concurrency group.
Recheck the merge-group ref on acquiring the lock because cleanup preserves
Staging runs already in progress.
Keep `cancel-obsolete-staging.yml` outside the lock and execute only trusted
workflow code through Bazel with its Actions write token. Cleanup also cancels
obsolete running Presubmits, which only run checks.

Renovate's container entrypoint installs bootstrap tools as root, then runs the
bot as `ubuntu`. Keep post-upgrade checksum repair before Bazel and refresh stale
branches explicitly: merge queues make Renovate's automatic rebase policy leave
non-conflicting failed branches on old tooling.

Let `pip-compile` own `requirements.txt`; direct edits of transitive pins can
violate parent constraints. Its manager needs an explicit file pattern and a
pip-compile command in the generated header. Keep that header aligned with the
`CUSTOM_COMPILE_COMMAND` on the Bazel requirements target.
Keep supported lower bounds on direct Python dependencies; unbounded inputs
can resolve to obsolete tools to accommodate newer transitive packages.

`package.json#packageManager` pins pnpm for both Bazel and Renovate. Keep pnpm
out of dependency sections, which override Renovate's tool selection. The
workflow reads its Renovate version from the tested devDependency.
The pnpm bootstrap refreshes `bzl/pnpm/integrity.json` before Bazel starts,
so new pnpm releases do not depend on rules_js's bundled version table.

Validate workflow changes with `bazel test //.github/workflows/...`; actionlint
checks expression contexts and workflow semantics alongside YAML lint.
