"""Bake the normalized diffuse response of a finite Cycles light for WebGL."""

import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

# Each row varies the angle subtended by the emitter. Each column sweeps a
# diffuse surface normal across its horizon. The last column faces the lamp
# and calibrates the bake into units of far-field intensity / distance².
columns, rows = 33, 24
width = columns + 1
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 65536
scene.cycles.use_adaptive_sampling = False
scene.render.bake.margin = 0
bpy.ops.object.light_add(type="POINT")
light = bpy.context.object.data
light.shadow_soft_size = 1
light.energy = 4 * math.pi
light.use_soft_falloff = False  # Use Cycles’ spherical emitter.

verts, faces, uv = [], [], []
for row in range(rows):
    sine = (row + 0.5) / rows
    distance = 1 / sine
    for column in range(width):
        cosine = 1 if column == columns else sine * (2 * column / (columns - 1) - 1)
        angle = 2 * math.pi * column / width
        radial = Vector((math.cos(angle), math.sin(angle), 0))
        center = distance * radial
        normal = -cosine * radial + Vector((0, 0, math.sqrt(1 - cosine * cosine)))
        tangent = Vector((-radial.y, radial.x, 0))
        across = normal.cross(tangent)
        start = len(verts)
        for u, v in [(0, 0), (1, 0), (1, 1), (0, 1)]:
            verts.append(center + 0.0001 * ((u - 0.5) * tangent + (v - 0.5) * across))
            uv.append(((column + u) / width, (row + v) / rows))
        faces.append(tuple(range(start, start + 4)))

mesh = bpy.data.meshes.new("Diffuse receivers")
mesh.from_pydata(verts, [], faces)
layer = mesh.uv_layers.new()
for loop in mesh.loops:
    layer.data[loop.index].uv = uv[loop.vertex_index]
receiver = bpy.data.objects.new(mesh.name, mesh)
scene.collection.objects.link(receiver)
receiver.visible_shadow = False
receiver.visible_diffuse = False
bpy.ops.object.select_all(action="DESELECT")
receiver.select_set(True)
bpy.context.view_layer.objects.active = receiver
material = bpy.data.materials.new("White diffuser")
material.use_nodes = True
nodes = material.node_tree.nodes
diffuse = nodes.new("ShaderNodeBsdfDiffuse")
diffuse.inputs["Color"].default_value = (1, 1, 1, 1)
material.node_tree.links.new(diffuse.outputs[0], nodes["Material Output"].inputs[0])
image = bpy.data.images.new("Linear transfer", width, rows, float_buffer=True, is_data=True)
target = nodes.new("ShaderNodeTexImage")
target.image = image
nodes.active = target
mesh.materials.append(material)
bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT"}, margin=0)

pixels = list(image.pixels)
values = []
for row in range(rows):
    sine = (row + 0.5) / rows
    reference = pixels[4 * (row * width + columns)]
    if reference <= 0:
        raise ValueError(f"Cycles did not illuminate calibration row {row}")
    for column in range(columns):
        value = pixels[4 * (row * width + column)] / (reference * sine)
        values.append(round(value, 6))
out = Path(sys.argv[sys.argv.index("--") + 1])
out.write_text(f"export const sphereTransfer = {values};\nexport const sphereColumns = {columns}, sphereRows = {rows};\n")
