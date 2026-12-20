#!/usr/bin/env bash
set -euo pipefail

# The inline Pulumi runtime can log an uncaught exception and let Node exit 0.
# Keep that listener present even when the launcher rejects an invalid backend before startup.
listener="$TEST_TMPDIR/pulumi-listener.cjs"
echo 'process.on("uncaughtException", error => console.error(error))' > "$listener"
export NODE_OPTIONS="--require=\"$listener\""
export HOME="$TEST_TMPDIR" PULUMI_SKIP_UPDATE_CHECK=true
unset PULUMI_BACKEND_URL

failed=0
for revision in main candidate production; do
  if [[ "$revision" == production ]]; then
    export PULUMI_BACKEND_URL=https://example.invalid
  fi
  status=0
  "$@" "$revision" > "$TEST_TMPDIR/output" 2>&1 || status=$?
  if ! grep -Fq 'An explicit S3 Pulumi backend is required' "$TEST_TMPDIR/output"; then
    cat "$TEST_TMPDIR/output" >&2
    exit 1
  fi
  if [[ "$status" != 1 ]]; then
    echo "Pulumi failed during $revision, but the deploy command exited $status" >&2
    failed=1
  fi
done
exit "$failed"
