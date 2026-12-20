#!/usr/bin/env bash
set -euo pipefail
umask 077

bundle=${1:?Supply the verified main bundle}
: "${PULUMI_ACCESS_TOKEN:?Missing the Cloud checkpoint export token}"
cd "$(dirname "$0")/../.."
fence=/monorepo/pulumi/cutover
recovery=false
owner="cutover:$GITHUB_RUN_ID:$GITHUB_RUN_ATTEMPT"
check_owner() {
  local actual
  actual=$(aws ssm get-parameter --name "$fence" --query Parameter.Value --output text)
  if [[ "$actual" != "$owner" ]]; then
    echo 'Unexpected cutover fence. Refusing to change routing or release it.' >&2
    exit 1
  fi
}

output() {
  aws cloudformation describe-stacks --stack-name "monorepo-pulumi-state-$1" \
    --query "Stacks[0].Outputs[?OutputKey=='$2'].OutputValue | [0]" --output text
}
cutover_stack() {
  local environment=$1 stack=$2 current=$3 backend secrets_provider route recovery_checkpoint=
  route="/monorepo/pulumi/$environment/backend"
  backend=$(output "$stack" BackendUrl)
  secrets_provider=$(output "$stack" SecretsProvider)
  if [[ "$backend" != s3://* || "$secrets_provider" != awskms://* ]]; then
    echo "Missing the provisioned S3 URL or KMS key for $environment." >&2
    exit 1
  fi
  # Preserve the invalid staging checkpoint from 50559047522 for inspection.
  # The clean prefix shares the bucket's versioning and KMS configuration.
  if [[ "$environment" == staging ]]; then
    [[ "$backend" == *'?'* || "$recovery" == false ]] || exit 1
    local clean="${backend%%\?*}/recovered-50559047522?${backend#*\?}"
    if [[ "$recovery" == true ]]; then
      # Run 50566961105 applied the saved plan with all 1,151 unchanged.
      # Resume that unrouted copy only after checking it against Cloud again.
      backend=$clean
      recovery_checkpoint="$work/recovered.json"
      aws s3 cp "${backend%%\?*}/.pulumi/stacks/monorepo-2/staging.json" "$recovery_checkpoint" --only-show-errors
    elif [[ "$current" == "$clean" ]]; then
      backend=$clean
    fi
  fi
  marker="$work/$environment-update-started"
  if [[ -n "$current" ]]; then
    if [[ "$current" != "$backend" ]]; then
      echo "Unexpected existing route for $environment." >&2
      exit 1
    fi
    echo "Rechecking $environment on its existing S3 backend."
  else
    PULUMI_RECOVERY_CHECKPOINT="$recovery_checkpoint" \
      PULUMI_BACKEND_URL="$backend" PULUMI_CUTOVER_SOURCE="Zemnmez/monorepo-2/$stack" \
      PULUMI_CUTOVER_SECRETS_PROVIDER="$secrets_provider" \
      ci/deploy/run.sh "$bundle" ci/deploy/deploy "cutover-$environment" "$marker"
    test -e "$marker"
  fi

  # Repeat from a fresh workspace with only the credentials used after migration.
  env -u PULUMI_ACCESS_TOKEN PULUMI_BACKEND_URL="$backend" \
    ci/deploy/run.sh "$bundle" ci/deploy/deploy "verify-$environment"
  if [[ -z "$current" ]]; then
    check_owner
    aws ssm put-parameter --name "$route" --type String --no-overwrite --value "$backend" >/dev/null
    [[ "$(aws ssm get-parameter --name "$route" --query Parameter.Value --output text)" == "$backend" ]]
  fi
  echo "Verified $environment on S3."
}

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
if [[ "${CUTOVER_OPERATION:-cutover}" == recover-staging ]]; then
  # Only this failed attempt stopped before either route was published.
  recovery=true
  owner=cutover:50559047522:1
  check_owner
  routes=$(aws ssm get-parameters --names /monorepo/pulumi/{staging,production}/backend \
    --query 'length(Parameters)' --output text)
  [[ "$routes" == 0 ]] || { echo 'Recovery requires both routes to be absent.' >&2; exit 1; }
  staging_backend=
  production_backend=
else
  staging_backend=$(ci/deploy/pulumi-route.sh staging)
  production_backend=$(ci/deploy/pulumi-route.sh production)
  aws ssm put-parameter --name "$fence" --type String --no-overwrite --value "$owner" >/dev/null
fi
marker=
finish() {
  local status=$?
  trap - EXIT
  local started=false
  if [[ -e "$marker" ]]; then started=true; fi
  rm -rf -- "$work"
  if ((status != 0)) && [[ "$recovery" == true || "$started" == true ]]; then
    echo "S3 apply or routing may have started. The deploy fence remains at $fence." >&2
    echo "Reconcile the checkpoints and routing before unblocking deployments." >&2
    exit "$status"
  fi
  check_owner
  aws ssm delete-parameter --name "$fence"
  echo "Released the deployment fence."
  exit "$status"
}
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

cutover_stack staging staging "$staging_backend"
cutover_stack production prod "$production_backend"
