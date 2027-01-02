"""Check native Cycles transport against a Lambertian plane of known albedo."""

import base64
import zlib
import hashlib
import json
import math
import struct
import subprocess
import sys
import tempfile
from pathlib import Path


def main(blender, baker, surfaces, receivers, regressions):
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
        # The same plane should return less light when dyed dark. Test
        # the actual Principled graph, not just the serialised properties.
        finishes = [dict(kind="fabric", sheen=.25, roughness=.9)]
        scene.write_text(json.dumps(dict(model, finishes=finishes, ranges=[[0, 2, 0]])))
        plane = mesh.read_bytes()
        mesh.write_bytes(b"".join(plane[i:i+36] + struct.pack("<3f", .12, .05, .02)
                                  for i in (0, 48)))
        r, g, b = struct.unpack_from("<3f", render())
        assert 0 < b < g < r < struct.unpack_from("<f", values)[0] * .5, (r, g, b)
        mesh.write_bytes(plane)
        # A fully transparent cutout must erase the plane.
        def packed(data):
            return base64.b64encode(zlib.compress(data)).decode()
        cutout = dict(finishes=[dict(kind="foliage", mask=0, cutoff=.5)], ranges=[[0, 2, 0]],
                      masks=[dict(width=1, height=1, pixels=packed(bytes(1)))],
                      uvBlocks=[packed(bytes(48))])
        scene.write_text(json.dumps(dict(model, **cutout)))
        assert struct.unpack_from("<f", render())[0] == 0
        # Exercise the actual optical node graphs in the indirect pass.
        # A linen sheet above the white plane scatters more red than blue.
        with mesh.open("ab") as out:
            for a, b, c in [(0, 1, 2), (0, 2, 3)]:
                top = [(x, 0, z) for x, _, z in vertices]
                out.write(struct.pack("<12f", *top[a], *top[b], *top[c], 1, 1, 1))
        scene.write_text(json.dumps(dict(model, optical=[[2, 4, 0, {"kind": "linen"}]])))
        red, green, blue = struct.unpack_from("<3f", render())
        assert red > 2*green > 4*blue > 0, (red, green, blue)
        # Exercise the rolled-glass normal graph and the other optical
        # slots without changing the probe's reference plane.
        specs = [{"kind": name, "ior": 1.52} for name in
                 ("glass", "thin", "green", "opal", "amber", "ruby", "lantern")]
        specs.append(dict(kind="water", ior=1.333, roughness=.04))
        specs.append(dict(kind="reeded", ior=1.52, pitch=.012, relief=.00048))
        with mesh.open("ab") as out:
            for i in range(len(specs)):
                out.write(struct.pack("<12f", 3, i, 3, 3, i, 4, 3, i+.5, 3, 1, 1, 1))
        finishes = [dict(kind="wood", coat=.3, coatRoughness=.2), dict(kind="ceramic", coat=.65),
                    dict(kind="metal", metalness=.8), dict(kind="mirror", metalness=1, roughness=.01)]
        scene.write_text(json.dumps(dict(model, optical=[[4+i, 5+i, 0, spec] for i, spec in enumerate(specs)],
                                        finishes=finishes, ranges=[[i, i+1, i] for i in range(4)])))
        assert struct.unpack_from("<f", render())[0] > 0
        scene.write_text(json.dumps(model))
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
        # Published maps store planar bytes of zigzag deltas per scanline.
        def surface_sample(x):
            visibility = depth = 0
            plane = 2048 * 1024
            for i in range(512 * 2048, 512 * 2048 + x + 1):
                v = payload[i] | payload[i + plane] << 8
                d = payload[i + 2*plane] | payload[i + 3*plane] << 8
                visibility += (v >> 1) ^ -(v & 1)
                depth += (d >> 1) ^ -(d & 1)
            return (math.sin(visibility * math.pi / 50)**2,
                    math.expm1((depth - 1) / 800) / .16 if depth else 0)

        visibility, depth = surface_sample(1536)
        assert abs(depth - 2) < .01 and visibility > .95, (depth, visibility)
        assert surface_sample(512) == (0, 0)
        # The measuring ray must see the wall through the linen, while
        # the returning shadow ray loses the measured fraction of light.
        screen = [(x, -.5, z) for x, y, z in vertices]
        with mesh.open("ab") as out:
            for a, b, c in [(0, 1, 2), (0, 2, 3)]:
                out.write(struct.pack("<12f", *screen[a], *screen[b], *screen[c], 1, 1, 1))
        scene.write_text(json.dumps(dict(projections=[lamp], optical=[[2, 4, 0, {"kind": "linen"}]])))
        subprocess.run([blender, "-b", "--factory-startup", "--python-exit-code", "1",
                        "--python", surfaces, "--", scene, mesh, "--publish", maps, output], check=True)
        payload = (maps / json.loads(output.read_text().split(" = ")[1].rstrip(";\n"))[0]["url"].split("/")[-1]).read_bytes()
        visibility, depth = surface_sample(1536)
        assert abs(depth - 2) < .01 and abs(visibility - .54) < .04, (depth, visibility)
        # Two opposing emitters must not share samples through the sheet.
        # The intervening edge blocks the centre of the extended source
        # at x=.48 but leaves part of its luminous surface visible.
        def sheet(left, right, z):
            points = [(left, .1, z), (right, .1, z), (right, .9, z), (left, .9, z)]
            return b"".join(struct.pack("<12f", *points[a], *points[b], *points[c], 1, 1, 1)
                            for a, b, c in [(0, 1, 2), (0, 2, 3)])

        # Put the blocker and lamp across the 4 m streaming boundary.
        # Tracing must see the blocker even though its page loads separately.
        mesh.write_bytes(sheet(.1, .9, 3.75)+sheet(.1, .5, 4.25))
        scene.write_text(json.dumps(dict(projections=[
            dict(centre=[.5, .5, 4.75], radius=.15),
            dict(centre=[.5, .5, 2.75], radius=0),
        ])))
        # Use the same on-disk boundary as the parallel production build.
        survey = [Path(scratch) / name for name in ("survey.bin", "survey.json")]
        subprocess.run([blender, "-b", "--factory-startup", "--python-exit-code", "1",
                        "--python", regressions, "--python", receivers, "--", scene, mesh,
                        *survey, "survey", "0", "1"], check=True)
        pieces = []
        for shard in range(2):
            piece = [Path(scratch) / f"part{shard}{ext}" for ext in ("", ".json")]
            subprocess.run([blender, "-b", "--factory-startup", "--python-exit-code", "1",
                            "--python", receivers, "--", scene, mesh, *piece, "fit", str(shard),
                            "2", *survey], check=True)
            pieces.extend(piece)
        sys.path.insert(0, str(Path(receivers).parent))
        from merge_receivers import merge
        merge(maps, output, *pieces)

        def asset(url):
            data = (maps / Path(url).name).read_bytes()
            assert hashlib.sha256(data).hexdigest() == Path(url).stem
            return data

        sectors = json.loads(asset(output.read_text().split('"')[1]))
        assert {tuple(s[:3]) for s in sectors} == {(0, 0, 0), (0, 0, 1)}
        pages = json.loads(asset(next(s[-1] for s in sectors if s[2] == 0)))
        def sample(lamp, x, side):
            point = [(x+.5)/80, .50625, .75]
            code = side
            for level in range(1, 8):
                code = 8*code+sum((int(v*2**level)&1)<<i for i, v in enumerate(point))
            entry = next(page for page in pages if page[3] == lamp and page[4] <= code <= page[5])
            assert entry[7] == 2
            data = asset(entry[6])
            count = len(data)//4
            words = struct.unpack("<"+"f"*count, bytes(data[j*count+i] for i in range(count) for j in range(4)))
            address = int(words[side])
            for level in range(1, 12):
                assert address > 0
                index = sum((int(v*2**level)&1)<<i for i, v in enumerate(point))
                address = int(words[4*address+index])
                if address < 0:
                    c, a, b, high = words[-4*address:-4*address+4]
                    return max(0, min(high, c+a*((point[0]*2**level)%1-.5)+b*((point[1]*2**level)%1-.5)))
            raise AssertionError("Missing leaf")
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
