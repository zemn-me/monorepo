# Repository guidance

Keep AGENTS.md notes short, durable, and specific to this repo. Put local
knowledge in the nearest relevant AGENTS.md; add notes only when they will
save future work, not as a changelog. Code comments should explain lasting
intent rather than edit history.

## Workflow and completion

Use a branch and pull request unless the user explicitly requests a direct
write to the default branch. This checkout is Sapling-backed: use `sl amend`
for amendments; `git commit --amend` can leave `.git/sl` pointing at a Git
node Sapling has not imported.

Carry requested changes through implementation, relevant validation, and
fixes for failures they cause. Routine local edits and affected checks do
not need separate approval. Once those checks pass, report the result and
any remaining blockers; broaden testing when the change or a failure calls
for it. Publishing, merging, and deploying follow the user's requested scope.

When monitoring CI or a merge queue to ensure a PR merges, check every five
to ten minutes rather than polling constantly. Use scheduled follow-ups or
automation when the agent supports them.

When a pre-existing flaky test fails a PR's CI, open a separate fix PR against
main. If the change introduced the flake, fix it in the original PR.
For the separate fix, rerun every affected Bazel test target with the same
tag filters as the failing CI job.

```sh
./sh/bin/bazel test --runs_per_test=10 --nocache_test_results \
  --flaky_test_attempts=1 --noruns_per_test_detects_flakes //pkg:affected_test
```

Require all ten runs of each target to pass. Record the command and results
in the fix PR and enable auto-merge after review.

When staging fails because a component is misconfigured (for example, an invalid
AWS resource name or deployment archive), fix the configuration and follow up
with a separate PR adding a regression test to the normal presubmit checks.
Prefer shared validation across affected component types and both staging and
production, and verify that the test rejects the configuration that failed.
Run the affected checks and enable auto-merge on the follow-up PR; do not bypass
required checks. Record the failure class and test coverage in its description.

## PR submission and review

Before merging a PR or setting it to automerge, engage in a review process. This process involves an "amender", and a number of "critics". If the number of critics is five, the diff will be put to the first sub-agent critic, which has an otherwise clear context. If the first critic disapproves, the feedback goes back to the amender, and the process begins again from critic one. If the critic approves, critic two is asked in the same independent manner; and so on until all five have given approval in this turn (of course, if one vetoes, an amendment is made, and we go back to critic one following amendments). One all five approve, the PR can be set to merge or automerge.

The number of critics is five.

Critics should review for (1) correctness; (2) DRY and vestigial code removal; (3) abstraction quality; (4) security and safety; (5) privacy; (6) test quality and superfluous test removal; and (7) obviation.

## Independent and dependent changes

If changes are dependent, they should be merged using a native GitHub merge stack. If changes are independent, they should be queued separately and independently.

## Build and test

- This is a Bazel monorepo. Use the wrappers in `sh/bin` (on `$PATH`);
  `bazel` maps to `./sh/bin/bazel`. Pass absolute file paths such as
  `$(pwd)/path/to/file` to tools launched through Bazel.
- Run `./sh/bin/gazelle` to update BUILD metadata before submitting.
  Prefer patching the Gazelle language extension, using the canonical
  source layout, or adding a targeted `# gazelle:resolve` directive over
  disabling Gazelle or adding `# keep` directives.
  Prefer narrow Gazelle directives or explicit BUILD metadata over
  `# gazelle:ignore` for new code. Bazel lint bans `# keep`. Use the canonical
  layout, a targeted `# gazelle:resolve` or fix the language extension.
  Remove BUILD files whose only target is a `bazel_lint` that checks just
  that same file. Packages that lint reusable `.bzl` files are fine.
- Validate affected packages with `bazel test //path/to/changes/...`.
  Use `bazel query` to select narrower relevant targets when needed;
  let slow Bazel runs finish or time out naturally.
- Drive integration-test delays with virtual clocks or observable completion;
  do not add wall-clock sleeps. Keep measurements of native scheduling or
  throughput in explicit, opt-in performance targets.
- Add or update a test when it catches a plausible, consequential regression
  that existing tests, types, or lint would miss. If those checks already cover
  the failure, skip the new test. For a bug fix, verify the regression test
  fails with the bug present where practical.
- Assert observable behaviour through a public interface. Avoid tests that
  only check that exports or elements exist, pin incidental copy or dependency
  versions, inspect source text, or repeat the implementation in expectations.
  Check for presence when it is itself a meaningful contract, such as an
  accessible control needed to complete a flow.
- Use the cheapest test that can reproduce the failure. Use browser and service
  integration tests for failures that depend on those boundaries. Reuse a
  suitable scenario before adding another expensive setup, and keep screenshot
  capture for visual review opt-in.
  See [Testing on the Toilet](https://testing.googleblog.com/2014/04/testing-on-toilet-test-behaviors-not.html).
- Keep each test's inputs, action, and expected results easy to read together.
  Prefer explicit examples and modest duplication over shared fixtures,
  loops, or helpers that hide what the scenario proves.
- Prefer real dependencies when practical, then maintained fakes at the
  lowest external boundary. Check a fake against the real API's contract
  (ideally with shared contract tests); retain integration coverage of the
  real implementation.
- In Python tests, inject the needed callable or dependency rather than
  replacing shared built-ins or module functions process-wide; unrelated
  code must keep its normal behaviour.
- Give tests isolated temporary paths and database namespaces, with explicit
  fixture setup and cleanup. Do not assume shared files or services are empty
  or safe from concurrent tests; use Bazel's test temporary directory where
  applicable.
- For background test services, use `rules_itest` and `inject_iservice` with
  auto-assigned ports from `ASSIGNED_PORTS` (for example, a struct field
  tagged `json:"@@//path:service"`), not hard-coded addresses.

## Dependency and tooling changes

- When changing `MODULE.bazel`, run `./sh/bin/bazel test //:bazel_lint`
  and fix buildifier output.
- When bumping `GO_VERSION`, keep `golang.org/x/tools/gopls` compatible;
  stale `x/tools/internal/tokeninternal` can fail on Go's private
  `go/token.FileSet` layout.
- Keep TypeScript 7 as the canonical `typescript` package. Legacy compiler
  API consumers (currently Pulumi) need a package-local TypeScript 5 peer
  via pnpm `packageExtensions`.
- For Renovate-managed `http_archive` checksums, put `# auto-integrity`
  immediately before `url`/`urls` so post-upgrade refreshes the checksum.
  Use immutable archive URLs; for FFmpeg binaries, pin BtbN dated monthly
  autobuild tags because their last monthly build is retained.
- For Biome safe lint fixes and import sorting, run
  `./sh/bin/biome check --write --formatter-enabled=false --linter-enabled=true --assist-enabled=true --enforce-assist=true --config-path=$(pwd)/biome.json --no-errors-on-unmatched $(pwd)/path/to/file-or-dir`.

## Code design and boundaries

- Use guard clauses and early returns to keep error handling near its check
  and the main path shallow. Extract a focused function when nested loops or
  branches obscure the operation.
- Add abstractions, extension points, parameters, and flags only for current
  requirements. Keep APIs as private as practical and avoid options whose
  callers always use the same value.
- Name booleans and flags positively (for example, `enabled` or `hasAccess`)
  and prefer positive conditions in `if`/`else` branches. Keep negative guard
  clauses when they make early exits clearer; avoid double negatives.
- Bazel generates outputs; do not commit generated files. `//:base_defs`
  generates CSS module `.d.ts` types.
- Write new code for JavaScript runtimes in TypeScript (`.ts`, or `.tsx`
  for JSX). Do not add hand-written `.js`, `.mjs`, or `.cjs` source files.
  Use the repository's TypeScript/Bazel rules to type-check sources and
  compile any required JavaScript.
- Code under `project/` should not import another project unless the logic
  is specific to that project (for example, the shared zemn.me API client).
  Put broadly reusable code in `ts/...` or another shared language root.
- For timezone-aware TypeScript calendar math, use `Temporal.ZonedDateTime`
  from `temporal-polyfill` rather than custom offset or `Intl.formatToParts`
  arithmetic.
