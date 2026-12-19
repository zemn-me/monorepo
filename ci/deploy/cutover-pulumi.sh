#!/usr/bin/env bash
set -euo pipefail
umask 077

bundle=${1:?Supply the verified main bundle}
: "${PULUMI_ACCESS_TOKEN:?Missing the Cloud checkpoint export token}"
cd "$(dirname "$0")/../.."
fence=/monorepo/pulumi/cutover

output() {
  aws cloudformation describe-stacks --stack-name "monorepo-pulumi-state-$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue | [0]" --output text
}
cutover_stack() {
  local environment=$1 stack=$2 current=$3 backend secrets_provider route
  route="/monorepo/pulumi/$environment/backend"
  backend=$(output "$stack" BackendUrl)
  secrets_provider=$(output "$stack" SecretsProvider)
  if [[ "$backend" != s3://* || "$secrets_provider" != awskms://* ]]; then
    echo "Missing the provisioned S3 URL or KMS key for $environment." >&2
    exit 1
  fi
  marker="$work/$environment-update-started"
  if [[ -n "$current" ]]; then
    if [[ "$current" != "$backend" ]]; then
      echo "Unexpected existing route for $environment." >&2
      exit 1
    fi
    echo "Rechecking $environment on its existing S3 backend."
  else
    PULUMI_BACKEND_URL="$backend" PULUMI_CUTOVER_SOURCE="Zemnmez/monorepo-2/$stack" \
      PULUMI_CUTOVER_SECRETS_PROVIDER="$secrets_provider" \
      ci/deploy/run.sh "$bundle" ci/deploy/deploy "cutover-$environment" "$marker"
    test -e "$marker"
  fi

  # Repeat from a fresh workspace with only the credentials used after migration.
  env -u PULUMI_ACCESS_TOKEN PULUMI_BACKEND_URL="$backend" \
    ci/deploy/run.sh "$bundle" ci/deploy/deploy "verify-$environment"
  if [[ -z "$current" ]]; then
    aws ssm put-parameter --name "$route" --type String --no-overwrite --value "$backend" >/dev/null
    [[ "$(aws ssm get-parameter --name "$route" --query Parameter.Value --output text)" == "$backend" ]]
  fi
  echo "Verified $environment on S3."
}

staging_backend=$(ci/deploy/pulumi-route.sh staging)
production_backend=$(ci/deploy/pulumi-route.sh production)
work=$(mktemp -d)
aws ssm put-parameter --name "$fence" --type String --no-overwrite \
  --value "cutover:$GITHUB_RUN_ID:$GITHUB_RUN_ATTEMPT" >/dev/null
marker=
finish() {
  local status=$?
  trap - EXIT
  if ((status != 0)) && [[ -e "$marker" ]]; then
    echo "S3 apply or routing may have started. The deploy fence remains at $fence." >&2
    echo "Reconcile the checkpoints and routing before unblocking deployments." >&2
    exit "$status"
  fi
  aws ssm delete-parameter --name "$fence"
  rm -rf -- "$work"
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cutover_stack staging staging "$staging_backend"
cutover_stack production prod "$production_backend"
