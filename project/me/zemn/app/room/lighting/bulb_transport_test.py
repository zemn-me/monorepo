"""A floor lamp's clear envelope must not become a noisy depth blocker."""
import json
import math
from pathlib import Path
import struct
import subprocess
import sys
import tempfile


def check(blender, baker):
    with tempfile.TemporaryDirectory() as scratch:
        scene, mesh, output = [Path(scratch) / name for name in ("scene.json", "planes.bin", "raw.bin")]
        # Restrict the fixture to a narrow cone around -Y. The receiver is
        # two metres away, with opal and clear glass between it and the bulb.
        with mesh.open("wb") as stream:
            for distance in (2, .08, .03):
                w = distance * .25
                vertices = [(-w, -distance, -w), (-w, -distance, w),
                            (w, -distance, w), (w, -distance, -w)]
                for a, b, c in [(0, 1, 2), (0, 2, 3)]:
                    stream.write(struct.pack("<12f", *vertices[a], *vertices[b], *vertices[c], 1, 1, 1))
        scene.write_text(json.dumps(dict(
            projections=[dict(centre=[0, 0, 0], radius=.001)],
            optical=[[2, 4, 0, dict(kind="opal")], [4, 6, 0, dict(kind="glass", ior=1.52)]],
        )))
        subprocess.run([blender, "-b", "--factory-startup", "--python-exit-code", "1",
                        "--python", baker, "--", scene, mesh, output], check=True)
        data = output.read_bytes()
        height = math.isqrt(len(data) // 8)
        width = 2 * height
        assert height >= 128 and len(data) == width * height * 4
        expected = .52 * (1 - ((1.52 - 1) / (1.52 + 1)) ** 2)
        for y in range(height // 2 - 10, height // 2 + 10):
            for x in range(3 * width // 4 - 10, 3 * width // 4 + 10):
                depth, visibility = struct.unpack_from("<ee", data, 4 * (y * width + x))
                assert 1.99 <= depth < 2.15, (x, y, depth)
                assert abs(visibility - expected) < .04, (x, y, visibility)


if __name__ == "__main__":
    check(*sys.argv[1:])
