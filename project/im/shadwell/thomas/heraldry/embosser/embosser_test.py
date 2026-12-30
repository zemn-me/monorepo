"""Check the calibrated maps and contact measurements emitted by Blender."""

import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import unittest
import zlib

from python.runfiles import runfiles


def read_height(path):
    contents = path.read_bytes()
    if contents[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("missing PNG signature")
    offset = 8
    payload = bytearray()
    while offset < len(contents):
        length, tag = struct.unpack_from(">I4s", contents, offset)
        data = contents[offset + 8 : offset + 8 + length]
        if tag == b"IHDR":
            width, height, depth, colour, *_ = struct.unpack(">IIBBBBB", data)
        elif tag == b"IDAT":
            payload.extend(data)
        offset += length + 12
    raw = zlib.decompress(payload)
    row_length = width * 2 + 1
    if len(raw) != row_length * height:
        raise ValueError("incorrect PNG payload size")
    values = []
    for row in range(height):
        start = row * row_length
        if raw[start] != 0:
            raise ValueError("unexpected PNG filter")
        values.extend(struct.unpack_from(f">{width}H", raw, start + 1))
    return width, height, depth, colour, values


def run_edited_master(out):
    out.mkdir()
    return subprocess.run(
        [
            blender,
            "--background",
            "--factory-startup",
            "--python-exit-code",
            "1",
            "--python",
            projection_test,
            "--python",
            build_script,
            "--",
            "--master",
            out / (out.name + ".blend"),
            "--out",
            out,
            "--depth-mm",
            "0.05",
            "--check-only",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )


class EmbosserTest(unittest.TestCase):
    def test_edited_master_projection(self):
        out = Path(os.environ["TEST_TMPDIR"]) / "center"
        run = run_edited_master(out)
        self.assertEqual(run.returncode, 0, run.stdout)
        width, height, _, _, samples = read_height(out / "crest-depth-16.png")
        center = (height // 2) * width + width // 2
        self.assertEqual(samples[center], 65535)
        # Thirty rows below the centre, only the 2 mm surface is visible.
        self.assertEqual(samples[center + 30 * width], round(65535 * 2 / 21))
        # At this pitch, 90 pixels is approximately 6 mm from the centre.
        self.assertEqual(samples[center + 90], 0)  # Through-hole
        self.assertEqual(samples[center + 102], round(65535 * 2 / 21))  # Plaque
        self.assertEqual(samples[center - 90], 0)  # Hidden construction guide
        result = json.loads((out / "measurements.json").read_text())
        self.assertEqual(result["model_peak_z_mm"], 21)
        self.assertEqual(result["design_failures"], [])
        self.assertTrue(result["original_landmark_warnings"])

    def test_rounded_punch_clears_sheet_edge(self):
        run = run_edited_master(Path(os.environ["TEST_TMPDIR"]) / "edge")
        self.assertNotEqual(run.returncode, 0)
        self.assertIn("flat margin around the clamped sheet edge", run.stdout)

    def test_shallow_and_deep_controls(self):
        shallow, selected, deep = report["depth_sweep"]
        self.assertTrue(any("too shallow" in f for f in shallow["design_failures"]))
        self.assertEqual(selected["design_failures"], [])
        self.assertTrue(any("too steep" in f for f in deep["design_failures"]))
        self.assertEqual(
            selected["punch_peak_mm"], report["actual_setting"]["punch_peak_mm"]
        )

    def test_paper_follows_punch_through_the_stroke(self):
        stroke = report["stroke"]
        self.assertEqual(len(stroke), 11)
        for state in stroke:
            expected_peak = max(0.0, state["punch_tip_above_flat_mm"])
            self.assertAlmostEqual(state["sheet_rise_mm"], expected_peak, delta=0.008)
        self.assertGreater(stroke[5]["sheet_rise_mm"], 0)
        self.assertLess(stroke[5]["sheet_rise_mm"], stroke[-1]["sheet_rise_mm"] / 2)

    def test_clearance_and_openings(self):
        m = report["actual_setting"]
        self.assertGreaterEqual(
            m["nearest_triangle_clearance_min_mm"], report["paper_caliper_mm"]
        )
        self.assertGreater(m["clearance_points_checked"], 200000)
        self.assertLess(m["open_arch_residual_mm"], 0.015)
        self.assertLess(m["key_hole_residual_mm"], 0.015)

    def test_linear_grayscale_delivery(self):
        master = read_height(master_path)
        die = read_height(die_path)
        for width, height, depth, colour, values in [master, die]:
            self.assertEqual((width, height), (report["map_grid"], report["map_grid"]))
            self.assertEqual((depth, colour), (16, 0))
            self.assertEqual((min(values), max(values)), (0, 65535))
            self.assertGreater(len(set(values)), 1000)
        self.assertNotEqual(master[-1], die[-1])

    def test_finished_engraving(self):
        width, height, depth, colour, samples = read_height(engraving_path)
        self.assertEqual((width, height, depth, colour), (1024, 1024, 16, 0))
        self.assertEqual((min(samples), max(samples)), (0, 65535))
        negative = read_height(counterdie_path)
        self.assertEqual(negative[:4], (width, height, depth, colour))
        cavity = negative[-1]
        self.assertEqual((min(cavity), max(cavity)), (0, 65535))
        self.assertTrue(all(c >= p for c, p in zip(cavity, samples)))
        self.assertNotEqual(cavity, samples)
        info = json.loads(engraving_dimensions.read_text())
        self.assertAlmostEqual(info["outer_cord_diameter_mm"], 44.2, delta=0.1)
        self.assertAlmostEqual(info["ray_relief_mm"], 0.090, delta=0.001)
        pitch = info["grid_pitch_mm"]
        self.assertAlmostEqual(width * pitch, 48.94140625)
        peak = info["peak_relief_mm"]

        def relief(x, y):
            column = round((width - 1) / 2 + x / pitch)
            row = round((height - 1) / 2 - y / pitch)
            return samples[row * width + column] * peak / 65535

        # Letter faces, a retained key ray and the twisted rim on the delivered die.
        for x, y, expected in [
            (-15.01, 1.79, 0.105),
            (14.61, 1.20, 0.105),
            (2.66, 15.14, 0.052),
            (1.59, -21.12, 0.180),
        ]:
            self.assertAlmostEqual(relief(x, y), expected, delta=0.003)
        # The five individually cleared ray ends, the portal and the paper below it.
        for x, y in [
            (-11.55, -3.72),
            (-4.85, -3.72),
            (-3.27, -2.41),
            (15.28, -5.80),
            (19.90, -3.13),
            (0.63, -9.8),
            (0.63, -16),
        ]:
            self.assertLess(relief(x, y), 0.001)
        self.assertLess(info["max_paper_slope_degrees"], 30)
        self.assertGreaterEqual(
            info["nearest_triangle_clearance_min_mm"], info["paper_caliper_mm"]
        )

    def test_six_wreath_twists_share_a_baseline(self):
        width, _, _, _, samples = read_height(die_path)
        threshold = 65535 * 0.005 / report["actual_setting"]["punch_peak_mm"]
        bottom = max(i // width for i, value in enumerate(samples) if value > threshold)
        # One grid row above the lowest visible relief should cross all six scallops.
        row = samples[(bottom - 1) * width : bottom * width]
        crossings = sum(a <= threshold < b for a, b in zip(row, row[1:]))
        self.assertEqual(crossings, 6)


if __name__ == "__main__":
    files = runfiles.Create()
    (
        report_path,
        master_path,
        die_path,
        blender,
        projection_test,
        build_script,
        counterdie_path,
        engraving_path,
        engraving_dimensions,
    ) = [Path(files.Rlocation(p)) for p in sys.argv[1:]]
    report = json.loads(report_path.read_text())
    unittest.main(argv=[sys.argv[0]])
