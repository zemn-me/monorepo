#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 3 ]]; then
  echo "Usage: $0 <staging|production> <pulumi-cloud-org> <verified-bundle-dir>" >&2
  exit 2
fi

environment=$1
org=$2
bundle=$3
case "$environment" in
  staging) stack=staging ;;
  production) stack=prod ;;
  *) echo "Unknown environment: $environment" >&2; exit 2 ;;
esac

: "${PULUMI_ACCESS_TOKEN:?Missing the Cloud checkpoint export token}"
: "${RUNNER_TEMP:?Missing the runner temp directory}"
if [[ "${PULUMI_CLOUD_WRITES_FENCED:-}" != true ]]; then
  echo "Fence and drain external Pulumi writers before dispatching the cutover." >&2
  exit 2
fi
if [[ ! "$org" =~ ^[a-zA-Z0-9_-]+$ ]]; then
  echo "Expected a Pulumi organization slug." >&2
  exit 2
fi

repo_root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo_root"
route="/monorepo/pulumi/$environment/backend"
fence=/monorepo/pulumi/cutover
old_backend=$(ci/deploy/pulumi-route.sh "$environment")
if [[ "$environment" == production && -z "$(ci/deploy/pulumi-route.sh staging)" ]]; then
  echo "Cut over staging before production." >&2
  exit 1
fi
if [[ -n "$old_backend" ]]; then
  echo "$environment already uses $old_backend" >&2
  exit 1
fi

output() {
  aws cloudformation describe-stacks --stack-name "monorepo-pulumi-state-$stack" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text
}
backend=$(output BackendUrl)
secrets_provider=$(output SecretsProvider)
if [[ "$backend" != s3://* || "$secrets_provider" != awskms://* ]]; then
  echo "Missing the provisioned S3 URL or KMS key for $environment." >&2
  exit 1
fi

work=$(mktemp -d)
marker="$work/update-started"
aws ssm put-parameter --name "$fence" --type String --no-overwrite \
  --value "$environment:$GITHUB_RUN_ID:$GITHUB_RUN_ATTEMPT" >/dev/null

finish() {
  local status=$?
  trap - EXIT
  if ((status != 0)) && [[ -e "$marker" ]]; then
    echo "S3 apply or routing may have started. The deploy fence remains at $fence." >&2
    echo "Reconcile the checkpoints and routing before unblocking deployments." >&2
    exit "$status"
  fi
  aws ssm delete-parameter --name "$fence" || exit 1
  rm -rf -- "$work"
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

PULUMI_BACKEND_URL="$backend" PULUMI_CUTOVER_SOURCE="$org/monorepo-2/$stack" \
  PULUMI_CUTOVER_SECRETS_PROVIDER="$secrets_provider" \
  ci/deploy/run.sh "$bundle" ci/deploy/deploy "cutover-$environment" "$marker"

aws ssm put-parameter --name "$route" --type String --no-overwrite --value "$backend" >/dev/null
[[ "$(aws ssm get-parameter --name "$route" --query Parameter.Value --output text)" == "$backend" ]]
echo "Verified S3 deployment and switched $environment to its new backend."
