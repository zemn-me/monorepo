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
# Read the emergency stop and the route together. A missing route must fail closed.
parameters=$(aws ssm get-parameters --names "$fence" "$route" \
  --query 'Parameters[*].[Name,Value]' --output text)
backend=
while IFS=$'\t' read -r name value; do
  case "$name" in
    "$fence")
      echo "Pulumi deployments are paused by the SSM fence." >&2
      exit 1 ;;
    "$route")
      backend=$value ;;
  esac
done <<< "$parameters"

if [[ ! "$backend" =~ ^s3://[a-z0-9.-]+(/[a-zA-Z0-9_./-]+)?\?region=us-east-1$ ]]; then
  echo "Missing or invalid S3 backend in $route" >&2
  exit 1
fi
printf '%s\n' "$backend"
