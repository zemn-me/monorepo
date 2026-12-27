"""Check native Cycles transport against a Lambertian plane of known albedo."""

import hashlib
import json
import math
import struct
import subprocess
import sys
import tempfile
from pathlib import Path


def main(blender, baker, stairs, surfaces, receivers):
    # At a unit distance from the plane, a unit-intensity point light gives
    # radiance cos(theta)^3 / pi. Integrating it over this probe's sphere
    # yields 1/8 for white, including the pi factor used by the runtime.
    lamp = dict(centre=[0.5, 0.5, 0.5], radius=0, power=1)
    model = dict(
        grid=dict(west=0, bottom=0, south=0, width=4, height=4, depth=4),
        lamps=[dict(lamp, colour=[1, 0.5, 0.25]), dict(lamp, power=0, colour=[1, 1, 1]),
               dict(sun=[0, 1, 0]), dict(sun=[0, -1, 0])],
    )
    vertices = [(-100, -0.5, -100), (-100, -0.5, 100), (100, -0.5, 100), (100, -0.5, -100)]
    with tempfile.TemporaryDirectory() as scratch:
        scene, mesh, output = [Path(scratch) / name for name in ("scene.json", "plane.bin", "result.bin")]
        scene.write_text(json.dumps(model))
        mesh.write_bytes(b"".join(
            struct.pack("<12f", *vertices[a], *vertices[b], *vertices[c], 1, 1, 1)
            for a, b, c in [(0, 1, 2), (0, 2, 3)]
        ))
        def render():
            subprocess.run([blender, "-b", "--factory-startup", "--python-exit-code", "1",
                        "--python", baker, "--", scene, mesh, output], check=True)
            return output.read_bytes()

        values = render()
        # For a closed Lambertian sphere, each bounce returns fraction rho
        # of the previous one. A short path-depth cap misses half this energy.
        def point(ring, sector):
            theta = math.pi * ring / 32
            phi = 2 * math.pi * sector / 64
            return (0.5 + 2 * math.sin(theta) * math.cos(phi),
                    0.5 + 2 * math.cos(theta),
                    0.5 + 2 * math.sin(theta) * math.sin(phi))

        triangles = []
        for ring in range(32):
            for sector in range(64):
                a, b = point(ring, sector), point(ring, sector + 1)
                c, d = point(ring + 1, sector + 1), point(ring + 1, sector)
                if ring > 0:
                    triangles.append((a, b, c))
                if ring < 31:
                    triangles.append((a, c, d))
        rho = 0.84
        mesh.write_bytes(b"".join(struct.pack("<12f", *a, *b, *c, rho, rho, rho)
                                  for a, b, c in triangles))
        returned = struct.unpack_from("<f", render())[0]
        assert math.isclose(returned, rho / (math.pi * 4 * (1 - rho)), rel_tol=0.07), returned
        # A sheet halfway to the bulb screens the left half of the receiver.
        # Check both the penumbra and the order the browser reads its texels.
        model["scale"] = 16
        model["walls"] = [dict(width=48, height=16, start=0, line=0,
                               sign=1, alongZ=False, lights=[0])]
        model["lamps"] = [dict(centre=[1.5, 0.5, 2], radius=0.25, power=1)]
        scene.write_text(json.dumps(model))
        vertices = [(-5, -4, 1), (1.5, -4, 1), (1.5, 4, 1), (-5, 4, 1)]
        mesh.write_bytes(b"".join(struct.pack("<12f", *vertices[a], *vertices[b], *vertices[c], 1, 1, 1)
                                  for a, b, c in [(0, 1, 2), (0, 2, 3)]))
        subprocess.run([blender, "-b", "--factory-startup", "--python-exit-code", "1",
                        "--python", stairs, "--", scene, mesh, output], check=True)
        direct = output.read_bytes()
        assert struct.unpack_from("<i", direct, len(direct)-4)[0] == -202613
        row = [struct.unpack_from("<f", direct, 16*(48*8+x))[0] for x in range(48)]
        assert row[0] == 0 and row[-1] > 0, row
        assert len(set(row[24:])) > 12, row
        # No named walls or tables. A sheet on the negative Y axis must
        # appear at three quarters longitude, at its actual distance.
        scene.write_text(json.dumps(dict(projections=[lamp])))
        vertices = [(-2, -1.5, -2), (-2, -1.5, 3), (3, -1.5, 3), (3, -1.5, -2)]
        mesh.write_bytes(b"".join(struct.pack("<12f", *vertices[a], *vertices[b], *vertices[c], 1, 1, 1)
                                  for a, b, c in [(0, 1, 2), (0, 2, 3)]))
        maps = Path(scratch) / "maps"
        subprocess.run([blender, "-b", "--factory-startup", "--python-exit-code", "1",
                        "--python", surfaces, "--", scene, mesh, "--publish", maps, output], check=True)
        payload = next(maps.glob("*.bin")).read_bytes()
        assert len(payload) == 2048 * 1024 * 4
        assert "/sha256/" + hashlib.sha256(payload).hexdigest() + ".bin" in output.read_text()
        visibility, depth = struct.unpack_from("<ee", payload, 4 * (512 * 2048 + 1536))
        assert abs(depth - 2) < .01 and visibility > .95, (depth, visibility)
        assert struct.unpack_from("<ee", payload, 4 * (512 * 2048 + 512)) == (0, 0)
        # Two opposing emitters must not share samples through the sheet.
        # The intervening edge blocks the centre of the extended source
        # at x=.48 but leaves part of its luminous surface visible.
        def sheet(left, right, z):
            points = [(left, .1, z), (right, .1, z), (right, .9, z), (left, .9, z)]
            return b"".join(struct.pack("<12f", *points[a], *points[b], *points[c], 1, 1, 1)
                            for a, b, c in [(0, 1, 2), (0, 2, 3)])

        mesh.write_bytes(sheet(.1, .9, .25)+sheet(.1, .5, .75))
        scene.write_text(json.dumps(dict(projections=[
            dict(centre=[.5, .5, 1.25], radius=.15),
            dict(centre=[.5, .5, -.75], radius=0),
        ])))
        subprocess.run([blender, "-b", "--factory-startup", "--python-exit-code", "1",
                        "--python", receivers, "--", scene, mesh, maps, output], check=True)

        def asset(url):
            data = (maps / Path(url).name).read_bytes()
            assert hashlib.sha256(data).hexdigest() == Path(url).stem
            return data

        sectors = json.loads(asset(output.read_text().split('"')[1]))
        pages = json.loads(asset(sectors[0][-1]))
        def sample(lamp, x, side):
            key = x+80*(40+80*(20+80*side))
            entry = next(page for page in pages if page[3] == lamp and page[4] <= key <= page[5])
            return dict(struct.iter_unpack("<ff", asset(entry[-1])))[key]

        assert sample(0, 12, 4) == 0
        assert 0 < sample(0, 38, 4) < sample(0, 58, 4)
        assert sample(1, 40, 4) == 0
        assert math.isclose(sample(1, 40, 5), 1/math.pi, rel_tol=.05)
    # The white plane fills almost half the sky at the first probe.
    # Reversing the solar direction must extinguish the reflected light.
    assert len(values) == 4 * 64 * 12
    overhead = struct.unpack_from("<3f", values, 2 * 64 * 12)
    below = struct.unpack_from("<3f", values, 3 * 64 * 12)
    assert all(math.isclose(v * math.pi, 0.5, rel_tol=0.04) for v in overhead), overhead
    assert max(below) < 1e-6, below
    for group, expected in enumerate([(0.125, 0.0625, 0.03125), (0, 0, 0)]):
        measured = struct.unpack_from("<3f", values, group * 64 * 12)
        for actual, want in zip(measured, expected):
            assert math.isclose(actual * math.pi, want, rel_tol=0.04, abs_tol=1e-6), (measured, expected)


if __name__ == "__main__":
    main(*sys.argv[1:])
