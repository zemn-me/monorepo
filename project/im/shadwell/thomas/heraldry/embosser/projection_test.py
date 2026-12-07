"""Exercise the editable-master projection inside Blender."""

from pathlib import Path
import sys
import unittest

import bpy

sys.path.insert(0, str(Path(sys.argv[-1]).parent))
import tooling


class MasterProjectionTest(unittest.TestCase):
    def test_transformed_upper_surface_and_plate_boundary(self):
        mesh = bpy.data.meshes.new("Overlapping surfaces")
        mesh.from_pydata(
            [
                (-3, -3, 1), (3, -3, 1), (0, 3, 1),
                (-1, -1, 20), (1, -1, 20), (0, 1, 20),
            ],
            [],
            [(0, 1, 2), (3, 4, 5)],
        )
        obj = bpy.data.objects.new("Edited master", mesh)
        bpy.context.scene.collection.objects.link(obj)
        obj.location.z = 1
        bpy.context.view_layer.update()
        graph = bpy.context.evaluated_depsgraph_get()
        heights = tooling.sample_master([obj], graph)
        center = tooling.GRID // 2
        self.assertAlmostEqual(heights[center, center], 21)
        self.assertAlmostEqual(heights[center - round(2 / tooling.PITCH), center], 2)

        obj.location.x = tooling.FIELD_MM
        bpy.context.view_layer.update()
        with self.assertRaisesRegex(ValueError, "working area"):
            tooling.sample_master([obj], graph)


if __name__ == "__main__":
    result = unittest.main(argv=[sys.argv[0]], exit=False)
    if not result.result.wasSuccessful():
        raise RuntimeError("Master projection checks failed")
