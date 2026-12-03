#!/usr/bin/env bash
set -euo pipefail

runner=$1
"$runner" 0 >"$TEST_TMPDIR/stdout" 2>"$TEST_TMPDIR/stderr"
test ! -s "$TEST_TMPDIR/stdout"
test ! -s "$TEST_TMPDIR/stderr"

if "$runner" 37 >"$TEST_TMPDIR/stdout" 2>"$TEST_TMPDIR/stderr"; then
  exit 1
else
  test "$?" -eq 37
fi
test ! -s "$TEST_TMPDIR/stdout"
printf '%s\n' 'service startup output' 'dependent test diagnostic' >"$TEST_TMPDIR/expected"
diff "$TEST_TMPDIR/expected" "$TEST_TMPDIR/stderr"
