#!/bin/sh
set -eu

case "$TEST_TARGET" in
    *testing/journal:journal_test)
        exec "$@" '-test.run=^TestJournal(RecordingLocationMaps|EndToEnd|DuplicateUploadClearsLocalCopy)$' -test.v ;;
    *testing:testing)
        exec "$@" '--testNamePattern=restores a shared Astrological Chart|hydrates structured data' ;;
    *) echo "Unexpected test target $TEST_TARGET" >&2; exit 2 ;;
esac
