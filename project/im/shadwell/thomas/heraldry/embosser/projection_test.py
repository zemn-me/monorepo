"""Save a hand-edited master with overlapping surfaces at 2 mm and 21 mm."""

import sys

import bpy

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
collection = bpy.data.collections.new("Crest sculpture")
bpy.context.scene.collection.children.link(collection)
collection.objects.link(obj)
obj.location.z = 1
bpy.ops.wm.save_as_mainfile(filepath=sys.argv[sys.argv.index("--master") + 1])
