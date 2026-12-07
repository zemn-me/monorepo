"""Save a hand-edited master with overlapping surfaces at 2 mm and 21 mm."""

import sys
from pathlib import Path

import bpy

mesh = bpy.data.meshes.new("Overlapping surfaces")
mesh.from_pydata(
    [
        (-3, -3, 1),
        (3, -3, 1),
        (3, 3, 1),
        (-3, 3, 1),
        (-1, -1, 20),
        (1, -1, 20),
        (0, 1, 20),
    ],
    [],
    [(0, 1, 2, 3), (4, 5, 6)],
)
obj = bpy.data.objects.new("Edited master", mesh)
collection = bpy.data.collections.new("Crest sculpture")
bpy.context.scene.collection.children.link(collection)
collection.objects.link(obj)
obj.location.z = 1
path = Path(sys.argv[sys.argv.index("--master") + 1])
if path.stem == "edge":
    # The raw perimeter is clear, but rounding the broad face reaches it.
    obj.location.x = 13.96875
bpy.ops.wm.save_as_mainfile(filepath=str(path))
