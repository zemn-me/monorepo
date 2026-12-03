#!/usr/bin/env bash

# --- begin runfiles.bash initialization v3 ---
# Copy-pasted from the Bazel Bash runfiles library v3.
set -uo pipefail; set +e; f=bazel_tools/tools/bash/runfiles/runfiles.bash
# shellcheck disable=SC1090
source "${RUNFILES_DIR:-/dev/null}/$f" 2>/dev/null || \
  source "$(grep -sm1 "^$f " "${RUNFILES_MANIFEST_FILE:-/dev/null}" | cut -f2- -d' ')" 2>/dev/null || \
  source "$0.runfiles/$f" 2>/dev/null || \
  source "$(grep -sm1 "^$f " "$0.runfiles_manifest" | cut -f2- -d' ')" 2>/dev/null || \
  source "$(grep -sm1 "^$f " "$0.exe.runfiles_manifest" | cut -f2- -d' ')" 2>/dev/null || \
  { echo>&2 "ERROR: cannot find $f"; exit 1; }; f=; set -e
# --- end runfiles.bash initialization v3 ---

runner="$(rlocation "$TEST_WORKSPACE/@@RUNNER@@")"
# Interactive service runs need live output while waiting for a reload or a signal.
if [[ "${IBAZEL_NOTIFY_CHANGES:-}" == y || "${SVCINIT_KEEP_SERVICES_UP:-}" == True ]]; then
  exec "$runner" "$@"
fi
# A hard kill can interrupt replay. Bazel can still collect the unfinished log.
log="$(mktemp "${TEST_UNDECLARED_OUTPUTS_DIR:-$TEST_TMPDIR}/service-test.XXXXXXXX")"
trap 'rm -f -- "$log"' EXIT

"$runner" "$@" <&0 >"$log" 2>&1 &
child=$!

interrupt() {
  trap - HUP INT TERM
  kill -s "$1" "$child" 2>/dev/null || true
  wait "$child" || true
  cat "$log" >&2
  exit "$2"
}
trap 'interrupt HUP 129' HUP
trap 'interrupt INT 130' INT
trap 'interrupt TERM 143' TERM

if wait "$child"; then
  exit 0
else
  status=$?
  cat "$log" >&2
  exit "$status"
fi
