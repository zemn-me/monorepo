"""Package a native SVG player, its campaign, and their redistribution notices."""

import base64
import gzip
import hashlib
import io
from pathlib import Path
import struct
import sys
import zipfile
from xml.sax.saxutils import escape


def encoded(data):
    return base64.b64encode(data).decode("ascii")


def source_zip(root, local_sources, freedoom_notice):
    # Stable metadata makes independently generated SVGs byte-identical.
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        def add(name, file):
            info = zipfile.ZipInfo(name)
            archive.writestr(info, file.read_bytes(), zipfile.ZIP_DEFLATED)

        for file in sorted(root.rglob("*")):
            if file.is_file() and (file.relative_to(root).parts[0] in {"src", "lib", "web"}
                                   or file.name in {"LICENSE", "README.md", "build.zig", "mise.lock"}
                                   or file.suffix == ".toml"):
                add("wasmdoom/" + file.relative_to(root).as_posix(), file)
        for file in local_sources:
            if file.name.endswith("_test.ts"):
                continue
            add(file.as_posix() if file.parts[0] == "ts" else "svg/" + file.name, file)
        if freedoom_notice:
            for name in ("COPYING.txt", "CREDITS.txt", "CREDITS-MUSIC.txt"):
                add("freedoom/" + name, freedoom_notice.parent / name)
    return out.getvalue()


def identify_campaign(data):
    signature, count, offset = struct.unpack_from("<4sII", data)
    if signature != b"IWAD" or offset + count * 16 > len(data):
        raise ValueError("Expected a DOOM IWAD with a complete lump directory")
    lumps = {name.rstrip(b"\0") for _, _, name in
             struct.iter_unpack("<II8s", memoryview(data)[offset:offset + count * 16])}
    freedoom = b"FREEDOOM" in lumps
    if b"MAP01" in lumps:
        return "commercial", "Freedoom: Phase 2" if freedoom else "DOOM II", freedoom
    if b"E1M1" not in lumps:
        raise ValueError("No DOOM opening map found in the IWAD")
    mode = "retail" if b"E4M1" in lumps else "registered" if b"E2M1" in lumps else "shareware"
    return mode, "Freedoom: Phase 1" if freedoom else "DOOM", freedoom


def main():
    output, script, engine, synth, wad, license_path, build, *sources = map(Path, sys.argv[1:])
    controls = [("ArrowLeft", "↶"), ("KeyW", "↑"), ("ArrowRight", "↷"),
                ("KeyS", "↓"), ("KeyE", "Use"), ("Space", "Fire")]
    buttons = "".join(
        f'<g data-key="{key}" transform="translate({i * 106} 543)"><rect width="102" height="48"/>'
        f'<text x="51" y="31" text-anchor="middle">{label}</text></g>'
        for i, (key, label) in enumerate(controls)
    )
    data = wad.read_bytes()
    mode, title, freedoom = identify_campaign(data)
    if freedoom:
        title = "DOOM · " + title
    if output.name == "doom-geometry.svg":
        title += " · Geometry"
    source = encoded(source_zip(build.parent, sources, license_path if freedoom else None))
    notice = escape(license_path.read_text()) if freedoom else ""
    save_id = hashlib.sha256(data).hexdigest()
    runtime = script.read_text().replace("]]>", "]]]]><![CDATA[>")
    output.write_text(f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 600" aria-labelledby="title">
<title id="title">{title}</title>
<desc>WASD moves, left and right arrows turn, Space fires, E uses, and Escape opens the menu.</desc>
<metadata><assets xmlns="urn:wasmdoom:assets">
<notice>DOOM engine: id Software and wasmdoom contributors, GPL-2.0. Source and licenses are embedded below.
{notice}</notice>
<binary id="engine">{encoded(engine.read_bytes())}</binary>
<binary id="music">{encoded(synth.read_bytes())}</binary>
<binary id="campaign" data-mode="{mode}" data-save-id="{save_id}">{encoded(gzip.compress(data, compresslevel=9, mtime=0))}</binary>
</assets></metadata>
<style>
:root {{ background: #111; color: #eee; }}
text {{ fill: currentColor; font: 16px system-ui,sans-serif; }}
#screenshot {{ cursor: pointer; }}
#screenshot rect {{ fill: #262626; }}
#screenshot:hover rect, #screenshot:focus-visible rect {{ fill: #454545; }}
#screenshot text {{ font-size: 12px; }}
#status {{ font-variant-numeric: tabular-nums; }}
#pad {{ display: none; touch-action: none; user-select: none; }}
#pad rect {{ fill: #262626; }} #pad g:active rect {{ fill: #454545; }}
@media (pointer: coarse) {{ #pad {{ display: inline; }} #keys {{ display: none; }} }}
</style>
<rect width="640" height="600" fill="#111"/>
<svg y="0" width="640" height="480" viewBox="0 0 320 200" preserveAspectRatio="none">
<g id="screen" fill="none" stroke-linecap="butt" shape-rendering="crispEdges"/>
</svg>
<text x="6" y="509">{title}</text>
<text id="status" x="634" y="509" text-anchor="end">Loading…</text>
<text id="keys" x="6" y="549">WASD move · ← → turn · Space fire · E use · Esc menu</text>
<g id="screenshot" role="button" aria-label="Download screenshot as SVG" tabindex="0" visibility="hidden" transform="translate(428 517)">
<rect width="88" height="24" rx="3"/><text x="44" y="16" text-anchor="middle">Screenshot</text></g>
<a id="source" href="data:application/zip;base64,{source}" download="doom-svg-source.zip" aria-label="Download source and licenses">
<text x="634" y="536" text-anchor="end" style="font-size:12px;text-decoration:underline">Source &amp; licenses</text></a>
<g id="pad">{buttons}</g>
<script><![CDATA[{runtime}]]></script>
</svg>''', encoding="utf-8")


if __name__ == "__main__":
    main()
