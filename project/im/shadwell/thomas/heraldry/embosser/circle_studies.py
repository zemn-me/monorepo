"""Build the circular border proofs from the crest punch at its original sample pitch."""

import json
from math import pi
from pathlib import Path
import sys

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build
import tooling as tools


def crown(offset, half_width):
    t = np.clip(abs(offset) / half_width, 0, 1)
    return (1 + np.cos(pi * t)) / 2


def double_ring(radius):
    return 0.115 * crown(radius - 21.65, 0.35) + 0.070 * crown(radius - 20.78, 0.21)


def beading(radius, theta):
    bead_radius = 21.48
    step = 2 * pi / 96
    delta = (theta + step / 2) % step - step / 2
    distance = np.sqrt(
        (radius - bead_radius) ** 2 + 4 * bead_radius * radius * np.sin(delta / 2) ** 2
    )
    return crown(distance, 0.52)


def twisted_cord(radius, theta):
    strands = []
    for phase in (0, pi):
        angle = 36 * theta + phase
        height = 0.095 + 0.049 * np.sin(angle)
        offset = radius - 21.46 - 0.22 * np.cos(angle)
        strands.append(height * crown(offset, 0.37))
    return np.maximum(*strands)


def crest_punch():
    press = bpy.data.scenes["02 • Embosser stroke"]
    mesh = press.objects["Positive punch • rises from below"].data
    coords = np.empty(3 * len(mesh.vertices), dtype=np.float32)
    mesh.vertices.foreach_get("co", coords)
    # grid_object emits the sampled working face before the sides and back.
    face = coords.reshape((-1, 3))[: tools.GRID**2, 2].reshape((tools.GRID, tools.GRID))
    return np.pad(face.astype(float), 112)


def main(output):
    output.mkdir(parents=True, exist_ok=True)
    punch = crest_punch()
    axis = (np.arange(len(punch)) - len(punch) // 2) * tools.PITCH
    x, y = np.meshgrid(axis, axis)
    # Centre the rings between the tip of the key and the far end of the wreath.
    cx, cy = -0.41, -0.61
    radius = np.hypot(x - cx, y - cy)
    theta = np.arctan2(y - cy, x - cx)
    crest_radius = float(radius[punch > 0.005].max())

    proof = bpy.data.scenes["03 • Paper at full closure"]
    bpy.context.window.scene = proof
    previous = proof.objects["Embossed paper • upper face"]
    paper = previous.data.materials[0]
    previous.hide_render = True
    proof.camera.location.x += cx
    proof.camera.location.y += cy
    proof.camera.data.ortho_scale = 48.3
    proof.render.resolution_x = proof.render.resolution_y = 960

    options = [
        ("Double-ring", double_ring(radius), 0.105),
        ("Pearled", beading(radius, theta), 0.105),
        ("Twisted-cord", twisted_cord(radius, theta), 0.120),
    ]
    measurements = {}
    for name, profile, peak in options:
        border = peak * tools.shoulder(profile)
        relief = np.maximum(punch, border)
        footprint = radius[border >= 0.005]
        gap = float(footprint.min() - crest_radius)
        if gap <= 0.9 or relief[[0, -1], :].any() or relief[:, [0, -1]].any():
            raise ValueError(f"{name} does not clear the crest or plate edges")
        _, states, _ = tools.paper_contact(relief, tools.PAPER_MM, tools.ALLOWANCE_MM)
        mid = states[-1][1]
        gy, gx = np.gradient(mid, tools.PITCH)
        slope = np.degrees(np.arctan(np.hypot(gy, gx)))
        if slope.max() >= 30:
            raise ValueError(f"{name} exceeds the 30 degree paper slope target")
        measurements[name] = {
            "modelled_crest_peak_mm": round(float(punch.max()), 3),
            "border_peak_mm": peak,
            "crest_to_border_gap_mm_at_0.005_mm": round(gap, 2),
            "outside_diameter_mm_at_0.005_mm": round(2 * float(footprint.max()), 2),
            "max_border_paper_slope_deg": round(float(slope[border > 0.001].max()), 2),
        }
        face = tools.outward(mid, tools.PAPER_MM / 2)
        surface = build.grid_object(
            proof.collection, name + " • pressed sheet", face, paper
        )
        build.render(proof, output / (name.lower() + ".png"))
        mesh = surface.data
        bpy.data.objects.remove(surface, do_unlink=True)
        bpy.data.meshes.remove(mesh)
    (output / "dimensions.json").write_text(json.dumps(measurements, indent=2) + "\n")


if __name__ == "__main__":
    output = Path(sys.argv[-1]).resolve()
    # Use the saved proof camera, before the close-up renders reposition it.
    bpy.ops.wm.open_mainfile(filepath=str(output / "crest.blend"))
    main(output / "borders")
