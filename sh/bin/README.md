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
