#!/usr/bin/env bash
set -euo pipefail

# Callers hold the deployment job's concurrency group before reading the route.
case "${1:-}" in
  staging|production) environment=$1 ;;
  *) echo "Expected staging or production" >&2; exit 2 ;;
esac
prefix=/monorepo/pulumi
fence="$prefix/cutover"
route="$prefix/$environment/backend"
# GetParameters omits absent entries from Parameters. An API failure propagates
# through set -e and prevents the caller from falling back to Pulumi Cloud.
parameters=$(aws ssm get-parameters --names "$fence" "$route" \
  --query 'Parameters[*].[Name,Value]' --output text)
backend=
while IFS=$'\t' read -r name value; do
  case "$name" in
    "$fence")
      echo "Pulumi is fenced. Resolve the interrupted cutover before deploying." >&2
      exit 1 ;;
    "$route")
      if [[ -z "$value" ]]; then
        echo "Empty backend URL stored in $route" >&2
        exit 1
      fi
      backend=$value ;;
  esac
done <<< "$parameters"

case "$backend" in
  ''|s3://*) printf '%s\n' "$backend" ;;
  *) echo "Unexpected backend URL stored in $route" >&2; exit 1 ;;
esac
