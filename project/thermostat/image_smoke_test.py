"""Run the SDK checks with the published image's Python and dependencies."""

import json
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile


def smoke_test(layout: Path, checks: Path):
    def blob(descriptor):
        algorithm, digest = descriptor["digest"].split(":", 1)
        return layout / "blobs" / algorithm / digest

    index = json.loads((layout / "index.json").read_bytes())
    manifest = json.loads(blob(index["manifests"][0]).read_bytes())
    config = json.loads(blob(manifest["config"]).read_bytes())["config"]
    assert config["User"] == "65532:65532"
    assert config["Cmd"] == ["-m", "project.thermostat.relay"]

    # Relocate the runfiles into an empty directory so remote workers can
    # exercise the packaged interpreter and imports without a Docker daemon.
    with tempfile.TemporaryDirectory() as root:
        for layer in manifest["layers"]:
            with tarfile.open(blob(layer)) as archive:
                for member in archive:
                    if member.isfile() and member.name.startswith("project/"):
                        archive.extract(member, root, filter="data")

        python, *flags = config["Entrypoint"]
        env = dict(item.split("=", 1) for item in config["Env"])
        imports = [root + path for path in env["PYTHONPATH"].split(":")]
        subprocess.run(
            [root + python, *flags, "-"],
            input=checks.read_bytes(),
            cwd=root,
            env={"PYTHONPATH": ":".join(imports)},
            check=True,
        )


if __name__ == "__main__":
    smoke_test(Path(sys.argv[1]), Path(sys.argv[2]))
