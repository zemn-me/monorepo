"""Verify a dispatched artifact before staging can acquire deployment credentials."""

import os
import re

from py.ci.find_deploy_bundle import candidate_run, github_api


def producer_run(api, artifact_id, ref, sha):
    if not ref.startswith("refs/heads/gh-readonly-queue/"):
        raise ValueError("Staging requires a merge-queue branch")
    if not re.fullmatch(r"[1-9][0-9]*", artifact_id):
        raise ValueError("Expected a numeric candidate artifact ID")

    return candidate_run(api, api(f"artifacts/{artifact_id}"), ref, sha)


if __name__ == "__main__":
    run = producer_run(
        github_api, os.environ["ARTIFACT_ID"], os.environ["GITHUB_REF"], os.environ["GITHUB_SHA"]
    )
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print(f"run-id={run}", file=output)
