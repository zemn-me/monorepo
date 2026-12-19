#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 5 ]]; then
  echo "Usage: $0 <staging|production> <cloud-stack> <s3-url> <kms-provider> <verified-bundle-dir>" >&2
  exit 2
fi

environment=$1
source_stack=$2
backend_url=$3
secrets_provider=$4
bundle=$5
case "$environment" in
  staging) stack=staging; route=PULUMI_STAGING_BACKEND_URL ;;
  production) stack=prod; route=PULUMI_PRODUCTION_BACKEND_URL ;;
  *) echo "Unknown environment: $environment" >&2; exit 2 ;;
esac

if [[ "$source_stack" != */monorepo-2/"$stack" || "$backend_url" != s3://* ||
      "$secrets_provider" != awskms://* || "$bundle" != /* ||
      ! -f "$bundle/layers_bundle.tar.gz" || ! -f "$bundle/runfile_aliases.tar" ]]; then
  echo "Check the source stack, state backend, KMS provider, and verified bundle." >&2
  exit 2
fi

: "${PULUMI_ACCESS_TOKEN:?Export an operator token authorized to read the fenced Cloud stack}"
: "${RUNNER_TEMP:?Use the same absolute path as the deploy runner}"
if [[ "${PULUMI_CLOUD_WRITES_FENCED:-}" != true ]]; then
  echo "Fence and drain external Pulumi writers for both stacks, then set PULUMI_CLOUD_WRITES_FENCED=true." >&2
  exit 2
fi

repo=zemn-me/monorepo
api="repos/$repo/actions"
lock=PULUMI_CUTOVER_LOCK
cloud=https://api.pulumi.com
repo_root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$repo_root"

variable_value() {
  gh api --paginate "repos/$repo/actions/variables" \
    --jq ".variables[] | select(.name == \"$1\") | .value"
}

work=$(mktemp -d)
marker="$work/update-started"
workflows=(staging.yml submit.yml)
disabled=()
committed=false
migrated=false

finish() {
  local status=$?
  trap - EXIT
  if ((status != 0)) && [[ -e "$marker" || "$committed" == true ]]; then
    echo "An S3 update or routing change may have started. Deployment is still fenced." >&2
    echo "Keep both workflows paused. See the cutover recovery instructions. Private files: $work" >&2
    exit "$status"
  fi
  if ((status != 0)) && [[ "$migrated" == true ]]; then
    echo "Cloud is still authoritative. The unused S3 checkpoint was retained for diagnosis." >&2
    echo "Use the runbook to clear it before retrying." >&2
  fi
  for workflow in "${disabled[@]}"; do
    if ! gh api --method PUT "$api/workflows/$workflow/enable" --silent; then
      echo "Could not re-enable $workflow. The cutover lock remains set." >&2
      exit 1
    fi
  done
  gh variable delete "$lock" --repo "$repo" || exit 1
  rm -rf -- "$work"
  exit "$status"
}

# This create-only request arbitrates cutovers even across operator machines.
gh api --method POST "repos/$repo/actions/variables" -f name="$lock" \
  -f value="$environment" --silent
trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

old_route=$(variable_value "$route")
if [[ -n "$old_route" ]]; then
  echo "$route is already configured. Resolve the existing cutover before retrying." >&2
  exit 1
fi

for workflow in "${workflows[@]}"; do
  state=$(gh api "$api/workflows/$workflow" --jq .state)
  case "$state" in
    active)
      disabled+=("$workflow")
      printf '%s\n' "$workflow" >> "$work/previously-active"
      gh api --method PUT "$api/workflows/$workflow/disable" --silent
      ;;
    disabled_manually) ;;
    *) echo "Unexpected state for $workflow: $state" >&2; exit 1 ;;
  esac
done

# Never cancel an in-flight update. Require a fresh, empty run list for both
# workflows after disabling dispatch. The lock also gates their deploy jobs.
for attempt in {1..60}; do
  active=
  for workflow in "${workflows[@]}"; do
    for status in in_progress queued pending requested waiting action_required; do
      runs=$(gh api "$api/workflows/$workflow/runs?status=$status&per_page=1" \
        --jq '.workflow_runs[].html_url')
      [[ -z "$runs" ]] || active+="$runs"$'\n'
    done
  done
  [[ -n "$active" ]] || break
  if ((attempt == 60)); then
    echo "Deployment workflows did not drain: $active" >&2
    exit 1
  fi
  sleep 5
done

mkdir "$work/project"
cp ts/pulumi/Pulumi.yaml "$work/project/"
export_source() {
  PULUMI_BACKEND_URL="$cloud" pulumi -C "$work/project" stack export \
    --stack "$source_stack" --file "$1"
}
export_source "$work/source.json"
jq -e '(.deployment.resources | length) > 0 and ((.deployment.pending_operations // []) | length) == 0' \
  "$work/source.json" >/dev/null

PULUMI_BACKEND_URL="$backend_url" pulumi -C "$work/project" stack migrate \
  "$cloud" "$source_stack" --target "$stack" --secrets-provider "$secrets_provider" --yes
migrated=true

# First deploy uses the pinned bundle, a no-change saved plan, and S3 only.
env -u PULUMI_ACCESS_TOKEN PULUMI_BACKEND_URL="$backend_url" \
  ci/deploy/run.sh "$bundle" ci/deploy/deploy "cutover-$environment" "$marker"

export_source "$work/source-at-handoff.json"
if ! cmp -s "$work/source.json" "$work/source-at-handoff.json"; then
  echo "The Cloud checkpoint changed during cutover. Reconcile it before routing to S3." >&2
  exit 1
fi

# Keep the lock on any ambiguity from this point, including a failed API
# response after GitHub may have stored the new route.
committed=true
gh variable set "$route" --repo "$repo" --body "$backend_url"
[[ "$(variable_value "$route")" == "$backend_url" ]]
echo "Verified S3 deployment and switched $environment to its new backend."
