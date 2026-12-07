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
# An edited plaque has a through-hole made with a render-hidden cutter.
# A helper in a hidden subcollection must also stay out of the height map.
bpy.ops.mesh.primitive_cube_add(size=2, location=(6, 0, 1))
plaque = bpy.context.object
plaque_group = bpy.data.collections.new("Plaque")
collection.children.link(plaque_group)
plaque_group.objects.link(plaque)
plaque_group.hide_viewport = True
plaque.hide_viewport = True
bpy.ops.mesh.primitive_cylinder_add(radius=0.5, depth=4, location=(6, 0, 1))
cutter = bpy.context.object
collection.objects.link(cutter)
cutter.hide_render = True
hole = plaque.modifiers.new("Through-hole", "BOOLEAN")
hole.operation = "DIFFERENCE"
hole.object = cutter
hidden = bpy.data.collections.new("Construction guides")
collection.children.link(hidden)
hidden.hide_render = True
bpy.ops.mesh.primitive_cube_add(size=1, location=(-6, 0, 3))
hidden.objects.link(bpy.context.object)
path = Path(sys.argv[sys.argv.index("--master") + 1])
if path.stem == "edge":
    # The raw perimeter is clear, but rounding the broad face reaches it.
    obj.location.x = 13.96875
bpy.ops.wm.save_as_mainfile(filepath=str(path))
