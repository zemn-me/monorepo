"""Launch the selected upstream FreeCAD release with the caller's arguments."""

import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from python.runfiles import runfiles


def unpack(archive: Path, staging: Path) -> None:
    if sys.platform == "darwin":
        mount = staging.parent / "mount"
        mount.mkdir()
        subprocess.run(
            [
                "hdiutil",
                "attach",
                "-readonly",
                "-nobrowse",
                "-mountpoint",
                mount,
                archive,
            ],
            check=True,
        )
        try:
            subprocess.run(
                ["ditto", mount / "FreeCAD.app", staging / "FreeCAD.app"], check=True
            )
        finally:
            subprocess.run(["hdiutil", "detach", mount], check=True)
    else:
        # Windows ships bsdtar, which can unpack the portable 7z release.
        tar = Path(os.environ["SystemRoot"]) / "System32" / "tar.exe"
        subprocess.run([tar, "-xf", archive, "-C", staging], check=True)


def executable(archive: Path) -> Path:
    if sys.platform.startswith("linux"):
        return archive

    if sys.platform == "darwin":
        cache_root = Path.home() / "Library/Caches"
        entry = Path("FreeCAD.app/Contents/MacOS/FreeCAD")
    else:
        cache_root = Path(os.environ["LOCALAPPDATA"])
        entry = Path(archive.stem) / "FreeCAD.exe"

    cache = cache_root / "FreeCAD-launcher" / archive.name
    installed = cache / entry
    if installed.is_file():
        return installed

    cache.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=cache.parent) as temp:
        staging = Path(temp) / "app"
        staging.mkdir()
        unpack(archive, staging)
        if not (staging / entry).is_file():
            raise FileNotFoundError(f"{entry} is missing from {archive.name}")
        try:
            staging.rename(cache)
        except OSError:
            # Another launch may have published the complete installation first.
            if not installed.is_file():
                raise
    return installed


def main() -> int:
    bundle = runfiles.Create().Rlocation(os.environ["FREECAD_RELEASE"])
    program = executable(Path(bundle).resolve())
    directory = os.environ.get("FREECAD_LAUNCH_DIRECTORY") or os.environ.get(
        "BUILD_WORKING_DIRECTORY"
    )
    if directory:
        os.chdir(directory)
    if os.name == "nt":
        return subprocess.call([program, *sys.argv[1:]])
    os.execv(program, [str(program), *sys.argv[1:]])


if __name__ == "__main__":
    sys.exit(main())
