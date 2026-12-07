"""Launch the pinned desktop application, including its headless Python runtime."""

import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from python.runfiles import runfiles

from bin.host.blender.release_info import ARCHIVE, LINUX_RUNTIME


def launch() -> int:
    files = runfiles.Create()
    archive = Path(files.Rlocation(ARCHIVE)).resolve()
    env = os.environ.copy()
    if LINUX_RUNTIME:
        root = Path(files.Rlocation(LINUX_RUNTIME)).resolve()
        libdirs = [
            str(root / "usr/lib/x86_64-linux-gnu"),
            str(root / "lib/x86_64-linux-gnu"),
        ]
        if inherited := env.get("LD_LIBRARY_PATH"):
            libdirs.append(inherited)
        env["LD_LIBRARY_PATH"] = os.pathsep.join(libdirs)
    directory = os.environ.get("BLENDER_LAUNCH_DIRECTORY") or os.environ.get(
        "BUILD_WORKING_DIRECTORY"
    )
    if directory:
        os.chdir(directory)

    if archive.suffix == ".sha256":
        # Upstream publishes no Linux ARM64 binary. Distro and source builds
        # can run the same workflows if their Blender version matches the pin.
        native = Path(os.environ.get("BLENDER_NATIVE_BINARY", "/usr/bin/blender"))
        expected = archive.stem.removeprefix("blender-")
        if not native.is_absolute() or not native.is_file():
            sys.exit(f"Set BLENDER_NATIVE_BINARY to an absolute path to Blender {expected}.")
        reported = subprocess.check_output([native, "--version"], text=True).splitlines()
        if not reported or reported[0].split()[:2] != ["Blender", expected]:
            sys.exit(f"Expected Blender {expected} at {native}.")
        program = native
    elif not directory:
        # Build actions may have a read-only home. Keep their unpacked release
        # private to this invocation and remove it after Blender exits.
        with TemporaryDirectory(dir=os.environ.get("TEST_TMPDIR")) as temp:
            program = unpack(archive, Path(temp))
            return subprocess.call([program, *sys.argv[1:]], env=env)
    else:
        program = installed_program(archive)
    if os.name == "nt":
        return subprocess.call([program, *sys.argv[1:]], env=env)
    os.execve(program, [str(program), *sys.argv[1:]], env)


def entrypoint(archive: Path) -> Path:
    if sys.platform == "darwin":
        return Path("Blender.app/Contents/MacOS/Blender")
    if os.name == "nt":
        return Path(archive.stem) / "blender.exe"
    return Path(archive.name.removesuffix(".tar.xz")) / "blender"


def unpack(archive: Path, staging: Path) -> Path:
    if sys.platform == "darwin":
        with TemporaryDirectory(dir=staging.parent) as temp:
            # DiskImages can reject a second mount of the same image. Give each
            # Bazel action its own inode; cp -c uses copy-on-write on APFS.
            image = Path(temp) / archive.name
            subprocess.run(["/bin/cp", "-c", archive, image], check=True)
            mount = Path(temp) / "mount"
            mount.mkdir()
            subprocess.run(
                ["hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, image],
                check=True,
                stdout=subprocess.DEVNULL,
            )
            try:
                subprocess.run(
                    ["ditto", Path(mount) / "Blender.app", staging / "Blender.app"],
                    check=True,
                )
            finally:
                subprocess.run(
                    ["hdiutil", "detach", mount], check=True, stdout=subprocess.DEVNULL
                )
    else:
        tar = Path(os.environ["SystemRoot"]) / "System32/tar.exe" if os.name == "nt" else "tar"
        subprocess.run([tar, "-xf", archive, "-C", staging], check=True)
    program = staging / entrypoint(archive)
    if not program.is_file():
        raise FileNotFoundError(f"{program.relative_to(staging)} is missing from {archive.name}")
    return program


def installed_program(archive: Path) -> Path:
    if sys.platform == "darwin":
        cache_root = Path.home() / "Library/Caches"
    elif os.name == "nt":
        cache_root = Path(os.environ["LOCALAPPDATA"])
    else:
        cache_root = Path(os.environ.get("XDG_CACHE_HOME", Path.home() / ".cache"))

    cache = cache_root / "blender-launcher" / archive.name
    program = cache / entrypoint(archive)
    if program.is_file():
        return program
    cache.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=cache.parent) as temp:
        staging = Path(temp) / "install"
        staging.mkdir()
        unpack(archive, staging)
        try:
            staging.rename(cache)
        except OSError:
            if not program.is_file():
                raise
    return program


if __name__ == "__main__":
    sys.exit(launch())
