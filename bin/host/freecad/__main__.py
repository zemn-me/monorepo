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


def run_batch(archive: Path, script: str, args: list[str]) -> int:
    """Run a build script inside the pinned FreeCAD release without a desktop."""
    with TemporaryDirectory() as temporary:
        work = Path(temporary)
        staging = work / "app"
        staging.mkdir()
        profile = work / "profile"
        profile.mkdir()
        # Raising a notification offscreen emits a Qt warning that re-enters
        # FreeCAD's notification handler while it holds its mutex.
        # Fit the camera immediately: animated fits repaint without a GL context.
        user_config = profile / "user.cfg"
        user_config.write_text(
            '<FCParameters><FCParamGroup Name="Root">\n'
            '  <FCParamGroup Name="BaseApp"><FCParamGroup Name="Preferences">\n'
            '    <FCParamGroup Name="NotificationArea">\n'
            '      <FCBool Name="NotificationAreaEnabled" Value="0"/>\n'
            '    </FCParamGroup>\n'
            '    <FCParamGroup Name="View">\n'
            '      <FCBool Name="UseNavigationAnimations" Value="0"/>\n'
            '    </FCParamGroup>\n'
            '  </FCParamGroup></FCParamGroup>\n'
            '</FCParamGroup></FCParameters>\n',
            encoding="utf-8",
        )
        env = {
            **os.environ,
            "FREECAD_USER_HOME": str(profile),
            "HOME": str(profile),
            "QT_QPA_PLATFORM": "offscreen",
            "XDG_CACHE_HOME": str(profile / "cache"),
            "XDG_CONFIG_HOME": str(profile / "config"),
            "XDG_DATA_HOME": str(profile / "share"),
        }
        if sys.platform.startswith("linux"):
            # AppRun forces xcb. Extract without FUSE and start the binary directly.
            subprocess.run(
                [archive, "--appimage-extract"], cwd=staging,
                stdout=subprocess.DEVNULL, check=True,
            )
            prefix = staging / "squashfs-root/usr"
            program = prefix / "bin/freecad"
            env.update(PYTHONHOME=str(prefix), PATH_TO_FREECAD_LIBDIR=str(prefix / "lib"))
        else:
            unpack(archive, staging)
            if sys.platform == "darwin":
                program = staging / "FreeCAD.app/Contents/MacOS/FreeCAD"
            else:
                program = staging / archive.stem / "bin/freecad.exe"

        # FreeCAD normally catches macro exceptions and leaves the GUI running.
        # Propagate success or failure to Bazel and close this isolated process.
        arguments = [str(Path(arg).resolve()) for arg in [script, *args]]
        bootstrap = work / "Batch.FCMacro"
        bootstrap.write_text(
            "import os, sys, traceback\n"
            f"sys.argv = {arguments!r}\n"
            "try:\n"
            # Document restoration pumps Qt events. Suppress viewport paints
            # because the offscreen platform has no OpenGL context.
            "    import FreeCADGui\n"
            "    FreeCADGui.getMainWindow().setUpdatesEnabled(False)\n"
            "    with open(sys.argv[0], 'rb') as src:\n"
            "        code = compile(src.read(), sys.argv[0], 'exec')\n"
            "    exec(code, {'__name__': '__main__', '__file__': sys.argv[0]})\n"
            "except BaseException:\n"
            "    traceback.print_exc()\n"
            "    sys.stderr.flush()\n"
            "    os._exit(1)\n"
            "os._exit(0)\n",
            encoding="utf-8",
        )
        return subprocess.call(
            [program, "-u", user_config, bootstrap], cwd=work, env=env
        )


def main() -> int:
    if sys.argv[1:2] == ["--batch-script"]:
        archive, script, *args = sys.argv[2:]
        return run_batch(Path(archive).resolve(), script, args)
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
