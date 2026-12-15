"""Find an unexpired, verified deployment bundle for a main commit."""

import json
import os
import re
import subprocess


def candidate_run(api, artifact, ref, sha):
    """Verify a candidate against its producing workflow attempt."""
    if not ref.startswith("refs/heads/gh-readonly-queue/"):
        raise ValueError("Expected a merge-queue branch")
    match = re.fullmatch(r"staging-candidate-([1-9][0-9]*)", artifact["name"])
    if not match or artifact["expired"]:
        raise ValueError("Expected an unexpired staging candidate")

    run_id = artifact["workflow_run"]["id"]
    attempt = int(match[1])
    path = f"runs/{run_id}/attempts/{attempt}"
    run = api(path)
    if (
        run["event"] != "merge_group"
        or run["path"] != ".github/workflows/presubmit.yml"
        or run["head_sha"] != sha
        or run["head_branch"] != ref.removeprefix("refs/heads/")
        or run["run_attempt"] != attempt
    ):
        raise ValueError("Candidate did not come from Presubmit on this merge-group ref and SHA")

    jobs = api(f"{path}/jobs", per_page=100)["jobs"]
    if not any(job["name"] == "Build candidate" and job["conclusion"] == "success" for job in jobs):
        raise ValueError("The candidate build did not succeed in this attempt")
    return run_id


def published_bundle(api, sha):
    # Prefer the merge queue's tested artefact over a second build of the same SHA.
    runs = api(
        "workflows/presubmit.yml/runs", event="merge_group", head_sha=sha,
    )["workflow_runs"]
    for run in runs:
        branch = run["head_branch"]
        if not branch.startswith("gh-readonly-queue/main/"):
            continue
        for artifact in api(f"runs/{run['id']}/artifacts")["artifacts"]:
            if not artifact["name"].startswith("staging-candidate-"):
                continue
            if artifact["workflow_run"]["id"] != run["id"]:
                continue
            try:
                run_id = candidate_run(api, artifact, f"refs/heads/{branch}", sha)
            except ValueError:
                continue
            return run_id, artifact["id"]

    runs = api(
        "workflows/submit.yml/runs", branch="main", event="push", head_sha=sha,
    )["workflow_runs"]
    name = f"deploy-v2-main-{sha}"
    for run in runs:
        artifacts = api(f"runs/{run['id']}/artifacts", name=name)["artifacts"]
        for artifact in artifacts:
            if artifact["name"] == name and not artifact["expired"]:
                return run["id"], artifact["id"]
    return None


def github_api(path, **query):
    endpoint = f"repos/{os.environ['GITHUB_REPOSITORY']}/actions/{path}"
    command = ["gh", "api", "--method", "GET", endpoint]
    for key, value in query.items():
        command.extend(["-f", f"{key}={value}"])
    return json.loads(subprocess.check_output(command))


if __name__ == "__main__":
    bundle = published_bundle(github_api, os.environ["MAIN_SHA"])
    if bundle is not None:
        run_id, artifact_id = bundle
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print(f"run-id={run_id}", file=output)
            print(f"artifact-id={artifact_id}", file=output)
