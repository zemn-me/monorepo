"""Build the freestanding engine with scene hooks at its rendering boundaries."""

from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory


# Keep the original engine used by the scanline player unchanged. A mismatch
# here requires reviewing the renderer boundaries when moving the upstream pin.
HOOKS = {
    "r_main.c": [
        ("R_SetupFrame(player);", "R_SetupFrame(player);\n  svg_begin();"),
        ("  R_DrawPlanes();", "  svg_clear_view();"),
    ],
    "r_bsp.c": [
        ("  sscount++;", "  svg_leaf(num);\n  sscount++;"),
    ],
    # Keep drawseg clipping for sprites and fences, but bypass software wall painting.
    "r_segs.c": [
        (f"dc_source = R_GetColumn({tier}, texturecolumn);\n{indent}colfunc();", "")
        for tier, indent in (("midtexture", "      "), ("toptexture", "          "), ("bottomtexture", "          "))
    ],
    "r_things.c": [
        ("      colfunc();", "      svg_mask_column();\n      colfunc();"),
    ],
}


def main():
    clang, linker, source_marker, bridge, output = map(Path, sys.argv[1:])
    src = source_marker.parent / "src"
    with TemporaryDirectory() as temporary:
        units = []
        for original in sorted(src.glob("*.c")):
            name = original.name
            if name not in HOOKS:
                units.append(original)
                continue
            code = original.read_text()
            for before, after in HOOKS[name]:
                if code.count(before) != 1:
                    raise ValueError(f"Review geometry hook in {name}: {before}")
                code = code.replace(before, after)
            modified = Path(temporary) / name
            modified.write_text("void svg_begin(void), svg_clear_view(void), svg_leaf(int), svg_mask_column(void);\n" + code)
            units.append(modified)
        subprocess.run([
            clang, "--target=wasm32-unknown-unknown", "-std=c17", "-O2",
            "-ffreestanding", "-fno-builtin", "-fwrapv", "-fno-strict-aliasing",
            "-DNORMALUNIX", "-DLINUX", "-Wno-everything",
            "-I", src, "-include", src / "wd_libc.h", "-nostdlib",
            "--ld-path=" + str(linker.absolute()), "-Wl,--no-entry,--export-memory",
            "-Wl,-z,stack-size=1048576", *units, bridge, "-o", output,
        ], check=True)


if __name__ == "__main__":
    main()
