#!/usr/bin/env bash
set -eu
if [[ "$(uname -s)" == Darwin ]]; then
    exec /usr/bin/safaridriver "$@"
fi
exec /usr/bin/WebKitWebDriver "$@"
