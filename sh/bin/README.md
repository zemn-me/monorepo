sh/bin
------

This is intended to be a suite of tools that shadow the usual dev tools you have on your system
such as `go`, `python` so that you can add this to your PATH and use the latest versions
kept up to date in the monorepo and compatible with your architecture.

Run `sh/bin/freecad` to open the FreeCAD desktop app, or pass a document such as
`sh/bin/freecad 'parts/Mount plate.FCStd'`. The first launch downloads the
pinned upstream package for Linux or macOS (x86-64 and ARM64), or Windows
(x86-64, from Git Bash). Linux uses the AppImage. macOS and Windows unpack
the application into the user's cache on first use.

Run `sh/bin/blender` to open Blender, or use `sh/bin/blender --background
--factory-startup --python-exit-code 1 --python script.py` to run a script
headlessly. Both preserve the caller's working directory. Bazel rules can use
the executable `//sh/bin:blender` as a tool.

Renovate tracks Blender 4.5 LTS, which provides macOS builds for Intel and
Apple Silicon. The launcher unpacks the pinned upstream release on macOS,
Windows (x64 and ARM64), and x86-64 Linux. On ARM64 Linux, install the exact
pinned version from your distribution or source, then point
`BLENDER_NATIVE_BINARY` at the executable if it is outside `/usr/bin/blender`.
The launcher checks its version before running it.
