"""Build the lettered, circular engraving and simulate its impression at full closure."""

import json
from math import sqrt
from pathlib import Path
import sys
from xml.etree import ElementTree

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build
import circle_studies
import crest_model
import tooling

CREST_MM = 0.28
RAY_MM = 0.090
LETTER_MM = 0.105
CORD_MM = 0.18
HALO_MM = 4.7
EDGE_MM = 0.005  # Relief threshold for measuring feature boundaries.
SVG = "{http://www.w3.org/2000/svg}"


def distances_to(mask, limit):
    """Distance to the nearest occupied grid cell, saturated at limit (mm)."""
    distances = np.full(mask.shape, limit, dtype=float)
    cells = int(np.ceil(limit / tooling.PITCH))
    for j in range(-cells, cells + 1):
        for i in range(-cells, cells + 1):
            distance = np.hypot(i, j) * tooling.PITCH
            if distance <= limit:
                occupied = np.roll(mask, (j, i), axis=(0, 1))
                distances[occupied] = np.minimum(distances[occupied], distance)
    return distances


def crest_and_gateway():
    master = bpy.data.scenes["01 • Editable crest master"]
    bpy.context.window.scene = master
    groups = bpy.data.collections["Crest sculpture"].children
    bird, gate, wreath, key = [
        build.project_sculpture(list(build.sculpture_surfaces(groups[name])))
        for name in ("Raven", "Gateway", "Wreath", "Key")
    ]
    original = np.maximum.reduce([bird, gate, wreath, key])

    def profile(surface):
        calibrated = np.rint(surface * (65535 / original.max())) / 65535
        return CREST_MM * (np.rint(tooling.shoulder(calibrated) * 65535) / 65535)

    # Recede the tail behind the front battlements, retaining the original
    # punch calibration and the full relief of the stone.
    distance = distances_to(gate > 0, 0.50)
    fade = np.clip((distance - 0.17) / (0.50 - 0.17), 0, 1)
    feathers = bird * (0.12 + 0.88 * fade**2 * (3 - 2 * fade))
    revised = np.maximum.reduce([feathers, gate, wreath, key])
    # Match the workshop's float32 Blender mesh precision on the new grid.
    baseline = profile(original)
    punch = np.clip(
        baseline.astype(np.float32).astype(float) + (profile(revised) - baseline),
        0,
        CREST_MM,
    )

    stone = (gate > 0) | (wreath > 0)
    under_gate = np.maximum.accumulate(stone[::-1], axis=0)[::-1]
    tail_joint = (distance < 0.50) & (bird > 0)
    return punch, under_gate | tail_joint


def initial(polygon, x, y):
    # Scan the closed SVG outline at the same sample centres as the sculpture.
    points = np.array(
        [tuple(map(float, pair.split(","))) for pair in polygon.get("points").split()]
    )
    points[:, 1] *= -1
    mask = np.zeros(x.shape, dtype=bool)
    rows = np.flatnonzero(
        (y[:, 0] >= points[:, 1].min()) & (y[:, 0] <= points[:, 1].max())
    )
    cols = np.flatnonzero((x[0] >= points[:, 0].min()) & (x[0] <= points[:, 0].max()))
    box = np.s_[rows[0] : rows[-1] + 1, cols[0] : cols[-1] + 1]
    x, y = x[box], y[box]
    for (ax, ay), (bx, by) in zip(points, np.roll(points, -1, axis=0)):
        if ay != by:
            mask[box] ^= ((ay > y) != (by > y)) & (
                x < ax + (y - ay) * (bx - ax) / (by - ay)
            )
    return LETTER_MM * tooling.shoulder(mask)


def ray_strokes(group, axis):
    half_width = float(group.get("stroke-width")) / 2
    shape = np.zeros((len(axis), len(axis)))
    for line in group.findall(SVG + "line"):
        x0, y0, x1, y1 = (float(line.get(k)) for k in ("x1", "y1", "x2", "y2"))
        y0, y1 = -y0, -y1
        left, right = np.searchsorted(
            axis, [min(x0, x1) - half_width, max(x0, x1) + half_width]
        )
        bottom, top = np.searchsorted(
            axis, [min(y0, y1) - half_width, max(y0, y1) + half_width]
        )
        x, y = np.meshgrid(axis[left:right], axis[bottom:top])
        dx, dy = x1 - x0, y1 - y0
        t = np.clip(((x - x0) * dx + (y - y0) * dy) / (dx**2 + dy**2), 0, 1)
        distance = np.hypot((x - x0) - t * dx, (y - y0) - t * dy)
        stroke = 0.5 * (1 + np.cos(np.pi * np.minimum(distance / half_width, 1)))
        region = shape[bottom:top, left:right]
        np.maximum(region, stroke, out=region)
    return shape


def seal_relief(layout):
    punch, gate_clearance = crest_and_gateway()
    axis = (np.arange(len(punch)) - (len(punch) - 1) / 2) * tooling.PITCH
    x, y = np.meshgrid(axis, axis)
    # Centre the cord on the visible ends of the battlements.
    columns = np.flatnonzero(
        (punch[(axis >= -8.8) & (axis <= -4.45)] > EDGE_MM).any(axis=0)
    )
    centre = (float(axis[columns[[0, -1]]].mean()), 0.32)
    radius = np.hypot(x - centre[0], y - centre[1])
    angle = np.arctan2(y - centre[1], x - centre[0])
    cord = CORD_MM * tooling.shoulder(circle_studies.twisted_cord(radius, angle))
    foreground = punch.copy()
    nearest_letter = np.full_like(x, np.inf)
    for polygon in layout.find(f"{SVG}g[@id='initials']").findall(SVG + "polygon"):
        mark = initial(polygon, x, y)
        visible = mark > EDGE_MM
        xs, ys = x[visible], y[visible]
        distance = np.hypot(
            x - (xs.min() + xs.max()) / 2, y - (ys.min() + ys.max()) / 2
        )
        nearest_letter = np.minimum(nearest_letter, distance)
        foreground = np.maximum(foreground, mark)

    dx = 0.36
    dy = sqrt(1 - dx**2)
    ox, oy, _ = crest_model.xyz(68 + dx * 28 - dy * 19, 31 + dy * 28 + dx * 19, 0)
    cord_radii = radius[cord > EDGE_MM]
    outer_stop = cord_radii.min() - 0.9
    available = (
        (~gate_clearance) & (np.hypot(x - ox, y - oy) >= 2.55) & (radius <= outer_stop)
    )
    art = foreground > 0.001
    # Grow the silhouette before rounding the rays, then trim their soft shoulders.
    margin = distances_to(art, 0.22 + tooling.PITCH) > 0.22
    shape = ray_strokes(layout.find(f"{SVG}g[@id='rays']"), axis)
    rays = RAY_MM * tooling.shoulder(shape * margin * available)
    rays[art | ~available] = 0
    fade = np.clip((nearest_letter - HALO_MM) / 0.30, 0, 1)
    rays *= fade**2 * (3 - 2 * fade)
    metrics = {
        "outer_cord_diameter_mm": float(2 * cord_radii.max()),
        "peak_relief_mm": float(punch.max()),
        "ray_relief_mm": float(rays.max()),
    }
    return np.maximum.reduce([foreground, cord, rays]), centre, metrics


def main(layout_file, out):
    out.mkdir(parents=True, exist_ok=True)
    # This Blender invocation owns the finished seal. Preserve the original
    # footprint (112 margin pixels per side) with pixel-centred sampling.
    span = (tooling.GRID + 2 * 112) * tooling.PITCH
    tooling.GRID = 1024
    tooling.PITCH = span / tooling.GRID
    tooling.FIELD_MM = (tooling.GRID - 1) * tooling.PITCH
    relief, centre, metrics = seal_relief(ElementTree.parse(layout_file).getroot())
    tooling.write_height(out / "depth-16.png", relief / CREST_MM)
    cavity, states, _ = tooling.paper_contact(
        relief, tooling.PAPER_MM, tooling.ALLOWANCE_MM
    )
    depth = cavity - (tooling.PAPER_MM + tooling.ALLOWANCE_MM)
    tooling.write_height(out / "counterdie-depth-16.png", depth / CREST_MM)
    mid = states[-1][1]
    slope = float(
        np.degrees(np.arctan(np.hypot(*np.gradient(mid, tooling.PITCH)))).max()
    )
    if slope >= 30:
        raise ValueError(f"Final seal exceeds the 30° paper slope target: {slope:.2f}°")

    proof = bpy.data.scenes["03 • Paper at full closure"]
    bpy.context.window.scene = proof
    old_sheet = proof.objects["Embossed paper • upper face"]
    paper = old_sheet.data.materials[0]
    bpy.data.objects.remove(old_sheet, do_unlink=True)
    build.grid_object(
        proof.collection,
        "Final seal • paper under load",
        tooling.outward(mid, tooling.PAPER_MM / 2),
        paper,
    )
    proof.camera.location.x += centre[0]
    proof.camera.location.y += centre[1]
    proof.camera.data.ortho_scale = 48.3
    proof.render.resolution_x = proof.render.resolution_y = 1200
    lamp = proof.objects["Broad side window"]
    lamp.location = (-83, -92, 27)
    build.point_at(lamp, (0, 0, 0))

    # The workshop file retains the original crest-only stroke and border studies.
    # Give the engraving its own full-width, matched faces in working coordinates.
    for name in ("02 • Embosser stroke", "04 • Opposed die faces"):
        bpy.data.scenes.remove(bpy.data.scenes[name])
    dies = bpy.data.scenes.new("02 • Final seal tooling")
    build.setup_scene(dies)
    metal = bpy.data.materials["Satin tool metal"]
    build.grid_object(dies.collection, "Final seal • punch", relief, metal, back=-2.5)
    counter = build.grid_object(
        dies.collection,
        "Final seal • counterdie",
        cavity,
        metal,
        back=2.9,
        reverse=True,
    )
    bpy.context.window.scene = dies
    clearance = build.check_tool_mesh(relief, counter, tooling.PITCH, tooling.PAPER_MM)
    bpy.context.window.scene = proof
    metrics |= {
        "grid_pitch_mm": tooling.PITCH,
        "paper_caliper_mm": tooling.PAPER_MM,
        "max_paper_slope_degrees": slope,
        **clearance,
    }
    (out / "dimensions.json").write_text(json.dumps(metrics, indent=2) + "\n")
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "seal.blend"), compress=True)
    build.render(proof, out / "paper.png")


if __name__ == "__main__":
    layout, output = sys.argv[sys.argv.index("--") + 1 :]
    main(Path(layout).resolve(), Path(output).resolve())
