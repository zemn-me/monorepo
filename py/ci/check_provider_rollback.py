"""Pin main and check that it can reopen a checkpoint written by the candidate."""

import json
import os
import subprocess


CHECKPOINTS = "bzl/pulumi_providers/checkpoint_versions.json"


def providers_at(repository, commit):
    def read(path):
        return json.loads(subprocess.check_output([
            "gh", "api", "--method", "GET", f"{repository}/contents/{path}",
            "-f", f"ref={commit}", "-H", "Accept: application/vnd.github.raw+json",
        ]))

    package = read("package.json")
    sdk = package["devDependencies"] | package["dependencies"]
    return {name: (sdk[f"@pulumi/{name}"], retained) for name, retained in read(CHECKPOINTS).items()}


def check_rollback(main, candidate):
    # This check covers SDK changes for providers already bundled on both sides.
    for name in sorted(main.keys() & candidate.keys()):
        old, retained = main[name]
        incoming, _ = candidate[name]
        if incoming != old and incoming not in retained:
            raise ValueError(
                f"Staging rollback to main cannot load {name}@{incoming}. "
                f"Merge a preparation PR adding {incoming} to {name} in {CHECKPOINTS} before changing the SDK."
            )


if __name__ == "__main__":
    repo = f"repos/{os.environ['GITHUB_REPOSITORY']}"
    main_commit = subprocess.check_output(
        ["gh", "api", f"{repo}/git/ref/heads/main", "--jq", ".object.sha"], text=True
    ).strip()
    check_rollback(providers_at(repo, main_commit), providers_at(repo, os.environ["GITHUB_SHA"]))
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        print(f"commit={main_commit}", file=output)
