"""Orthographic metrology, matched tooling and displacement-controlled paper contact."""

from math import ceil, sqrt
from pathlib import Path
import struct
import zlib

import numpy as np
from mathutils.bvhtree import BVHTree

FIELD_MM = 34.0
GRID = 513
PITCH = FIELD_MM / (GRID - 1)
SHOULDER_MM = 0.12
PAPER_MM = 0.105
ALLOWANCE_MM = 0.007


def sample_master(objects, depsgraph):
    all_vertices = []
    all_faces = []
    for obj in objects:
        evaluated = obj.evaluated_get(depsgraph)
        if not evaluated.is_evaluated:
            raise ValueError(
                f"Blender could not evaluate the sculpture object {obj.name!r}."
            )
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        offset = len(all_vertices)
        all_vertices.extend(
            [evaluated.matrix_world @ vertex.co for vertex in mesh.vertices]
        )
        all_faces.extend(
            [tuple(offset + i for i in tri.vertices) for tri in mesh.loop_triangles]
        )
        evaluated.to_mesh_clear()
    if any(v.z > 0 and max(abs(v.x), abs(v.y)) >= FIELD_MM / 2 for v in all_vertices):
        raise ValueError("Master relief extends to or beyond the 34 mm working area.")
    # Keep the original reference plane for calibrated proofs. A taller edit
    # needs a ray origin above its highest evaluated vertex.
    ray_z = max(20.0, max((v.z for v in all_vertices), default=0.0) + 1.0)
    tree = BVHTree.FromPolygons(all_vertices, all_faces, all_triangles=True)
    axis = np.linspace(-FIELD_MM / 2, FIELD_MM / 2, GRID)
    z = np.zeros((GRID, GRID))
    down = (0, 0, -1)
    for row, y in enumerate(axis):
        for col, x in enumerate(axis):
            hit = tree.ray_cast((x, y, ray_z), down, ray_z)[0]
            if hit is not None:
                z[row, col] = max(0, hit.z)
    return z


def write_height(path, values):
    """Linear unsigned 16-bit grayscale, black = zero, top row = +Y."""

    def chunk(tag, data):
        return (
            struct.pack(">I", len(data))
            + tag
            + data
            + struct.pack(">I", zlib.crc32(tag + data))
        )

    encoded = np.rint(np.clip(values[::-1], 0, 1) * 65535).astype(">u2")
    rows = b"".join(b"\0" + row.tobytes() for row in encoded)
    header = struct.pack(">IIBBBBB", values.shape[1], values.shape[0], 16, 0, 0, 0, 0)
    ppm = round(1000 / PITCH)
    Path(path).write_bytes(
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", header)
        + chunk(b"pHYs", struct.pack(">IIB", ppm, ppm, 1))
        + chunk(b"IDAT", zlib.compress(rows, 9))
        + chunk(b"IEND", b"")
    )
    return encoded[::-1].astype(float) / 65535


def shoulder(h, sigma_mm=SHOULDER_MM):
    r = ceil(4 * sigma_mm / PITCH)
    kernel = np.exp(-0.5 * (np.arange(-r, r + 1) * PITCH / sigma_mm) ** 2)
    kernel /= kernel.sum()

    def blur(a):
        return np.apply_along_axis(lambda row: np.convolve(row, kernel, "same"), 1, a)

    rounded = blur(blur(h).T).T
    return rounded / rounded.max()


def outward(height, radius):
    """Upper envelope of tangent spheres sampled at quarter-grid offsets."""
    result = height + radius
    steps = ceil(4 * radius / PITCH)
    for iy in range(-steps, steps + 1):
        for ix in range(-steps, steps + 1):
            dy, dx = iy / 4, ix / 4
            radicand = radius**2 - (dx * PITCH) ** 2 - (dy * PITCH) ** 2
            if radicand <= 0:
                continue
            yd, xd = int(np.floor(dy)), int(np.floor(dx))
            yf, xf = dy - yd, dx - xd
            # Fields are flat around the entire perimeter, so rolls agree there.
            a = np.roll(height, (yd, xd), axis=(0, 1))
            b = (1 - xf) * a + xf * np.roll(a, 1, axis=1)
            shifted = (1 - yf) * b + yf * np.roll(b, 1, axis=0)
            result = np.maximum(result, shifted + sqrt(radicand))
    return result


def laplacian(h):
    return (
        np.roll(h, 1, axis=0)
        + np.roll(h, -1, axis=0)
        + np.roll(h, 1, axis=1)
        + np.roll(h, -1, axis=1)
        - 4 * h
    )


def paper_contact(punch, thickness, allowance):
    # Close the lower tool against the stationary upper cavity. Each substep
    # relaxes a sheet with bending and membrane tensions inside both obstacles.
    # Keep the clamped sheet edge flat through the largest tool offset. The
    # rounded punch can reach this margin even when the original sculpt fits.
    margin = 1 + ceil((thickness + allowance) / PITCH)
    if any(
        np.any(edge)
        for edge in (
            punch[:margin],
            punch[-margin:],
            punch[:, :margin],
            punch[:, -margin:],
        )
    ):
        raise ValueError(
            "The rounded punch needs a flat margin around the clamped sheet edge."
        )
    cavity = outward(punch, thickness + allowance)
    lower_mid = outward(punch, thickness / 2)
    upper_mid = -outward(-cavity, thickness / 2)
    if np.max(lower_mid - upper_mid) > 0.0001:
        raise ValueError("Paper centre cannot fit between the matched die offsets.")
    upper_mid = np.maximum(upper_mid, lower_mid)
    travel = float(punch.max()) + 0.18
    flat = np.full_like(punch, thickness / 2)
    sheet = flat.copy()
    states = [(0.0, sheet.copy())]
    for fraction in np.linspace(0.1, 1, 10):
        bound = lower_mid - (1 - fraction) * travel
        # The five-point Laplacian has eigenvalues in [-8, 0]. These
        # relaxation weights keep every frequency stable, including checkerboard
        # modes that would otherwise bounce between the contact bounds.
        for _ in range(320):
            lap = laplacian(sheet)
            next_sheet = np.clip(
                sheet + 0.10 * lap - 0.008 * laplacian(lap), bound, upper_mid
            )
            next_sheet[[0, -1], :] = thickness / 2
            next_sheet[:, [0, -1]] = thickness / 2
            change = float(np.max(abs(next_sheet - sheet)))
            sheet = next_sheet
            if change < 0.000025:
                break
        states.append((float(fraction), sheet.copy()))
    return cavity, states, travel


def value_at(h, x, y):
    ix = round(((x - 315) * 30 / 660 + FIELD_MM / 2) / PITCH)
    iy = round(((352 - y) * 30 / 660 + FIELD_MM / 2) / PITCH)
    return float(h[iy, ix])


def assess(punch, cavity, sheet, thickness, *, edited_master):
    y, x = np.gradient(sheet, PITCH)
    rise = np.hypot(x, y)
    # Diagnostic pairs refer to the sculpt in front view: a feature and its
    # nearest empty aperture or valley, not the page border.
    samples = {
        "upper_key_tooth_over_notch": ((40, 50), (50, 70)),
        "lower_key_tooth_over_notch": ((56, 89), (50, 70)),
        "key_web_over_notch": ((70, 62), (50, 70)),
        "key_shaft_over_paper": ((125, 173), (110, 173)),
        "eye_over_cheek": ((220, 115), (220, 138)),
        "covert_over_channel": ((316, 254), (331, 250)),
        "ashlar_over_joint": ((151, 520), (166, 520)),
        "key_bow_over_hole": ((111, 207), (136, 206)),
        "arch_over_passage": ((279, 579), (330, 583)),
        "gate_tooth_over_passage": ((323, 524), (323, 548)),
        "wreath_over_paper": ((333, 640), (334, 696)),
        "wing_over_adjacent_breast": ((347, 257), (260, 267)),
    }
    contrast = {
        name: round(value_at(sheet, *high) - value_at(sheet, *low), 5)
        for name, (high, low) in samples.items()
    }
    # Check the cavity separately at intermediate positions, using 3D distances
    # sampled between the true triangle surfaces later in the Blender file.
    metrics = {
        "punch_peak_mm": round(float(punch.max()), 5),
        "sheet_peak_above_flat_mm": round(float(sheet.max()) - thickness / 2, 5),
        "maximum_sheet_slope_deg": round(float(np.rad2deg(np.arctan(rise.max()))), 3),
        "maximum_fixed_xy_line_extension_percent": round(
            float((np.sqrt(1 + rise.max() ** 2) - 1) * 100), 3
        ),
        "minimum_vertical_tool_gap_mm": round(float(np.min(cavity - punch)), 5),
        "feature_contrast_mm": contrast,
        "open_arch_residual_mm": round(value_at(sheet, 330, 583) - thickness / 2, 5),
        "key_notch_residual_mm": round(value_at(sheet, 50, 70) - thickness / 2, 5),
        "key_hole_residual_mm": round(value_at(sheet, 136, 206) - thickness / 2, 5),
    }
    failures = []
    if metrics["maximum_sheet_slope_deg"] > 30:
        failures.append(
            "die too steep: the loaded sheet exceeds the 30 degree design target"
        )
    observations = landmark_checks(metrics)
    if edited_master:
        metrics["original_landmark_warnings"] = observations
    else:
        failures.extend(observations)
    metrics["design_failures"] = failures
    return metrics


def landmark_checks(metrics):
    """Contrast and opening targets at fixed points in the artist's original sketch."""
    failures = []
    for name, minimum in {
        "upper_key_tooth_over_notch": 0.070,
        "lower_key_tooth_over_notch": 0.070,
        "key_web_over_notch": 0.070,
        "key_shaft_over_paper": 0.095,
        "eye_over_cheek": 0.060,
        "covert_over_channel": 0.030,
        "ashlar_over_joint": 0.025,
        "key_bow_over_hole": 0.100,
        "arch_over_passage": 0.060,
        "gate_tooth_over_passage": 0.035,
        "wing_over_adjacent_breast": 0.080,
    }.items():
        measured = metrics["feature_contrast_mm"][name]
        if measured < minimum:
            failures.append(f"{name} too shallow: {measured:.3f} < {minimum:.3f} mm")
    if metrics["key_notch_residual_mm"] > 0.015:
        failures.append(
            "opening between the two key teeth exceeds 0.015 mm residual rise"
        )
    if max(metrics["open_arch_residual_mm"], metrics["key_hole_residual_mm"]) > 0.015:
        failures.append("open arch or key bow exceeds 0.015 mm residual rise")
    return failures
