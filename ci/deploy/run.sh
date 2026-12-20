#!/usr/bin/env bash
set -euo pipefail

# Pulumi records some runfile paths in resource inputs. Give both revisions
# the same location and extract into an empty tree so removed files stay gone.
directory="$RUNNER_TEMP/pulumi-program"
mkdir "$directory"
trap 'rm -rf -- "$directory"' EXIT
tar -xf "$1/layers_bundle.tar.gz" -C "$directory"
tar -xf "$1/runfile_aliases.tar" -C "$directory"
# Keep registry credentials private to this invocation. The command provider
# records DOCKER_CONFIG in state, so its path must survive credential rotation.
export PULUMI_OCI_AUTH_DIR="$directory/oci-auth"
mkdir -m 700 "$PULUMI_OCI_AUTH_DIR"
program="$directory/$2"
shift 2
launcher="$directory/ci/deploy/deploy"
export PULUMI_DEPLOY_LAUNCHER="$launcher"
export RUNFILES_DIR="$launcher.runfiles"
cd "$RUNFILES_DIR/_main"
"$program" "$@"
