"""Render a switchable Cycles light group for every source in the house."""

import json
import math
import sys
from tempfile import TemporaryDirectory
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cycles_scene import render_cycles, select_device, transport_geometry

metadata, surfaces, output = map(Path, sys.argv[sys.argv.index("--") + 1:])
scratch = TemporaryDirectory()
directory = Path(scratch.name)
model = json.loads(metadata.read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.pixel_filter_type = "BOX"
scene.cycles.use_denoising = False
# Denoising adjacent atlas pixels would mix unrelated rooms. Adaptive
# termination on a combined pass would hide noise in a dimmer circuit.
scene.cycles.use_adaptive_sampling = False
scene.cycles.samples = 4096
scene.cycles.blur_glossy = 0
scene.cycles.sample_clamp_indirect = 0
for name in ("max_bounces", "diffuse_bounces", "glossy_bounces"):
    setattr(scene.cycles, name, scene.cycles.bl_rna.properties[name].hard_max)

# Preserve the survey axes. Blender meshes, lights and probe positions all
# share these coordinates. Gravity and Blender's viewport up axis are unused.
transport_geometry(scene, surfaces, model)

grid = model["grid"]
width, height, depth = (grid[k] for k in ("width", "height", "depth"))
scene.render.resolution_x = width
scene.render.resolution_y = height * depth
scene.render.resolution_percentage = 100
# An orthographic pixel addresses one probe. The ray portal sends each
# subpixel sample in a different direction on its sphere. Using ordinary
# Cycles nodes allows the same transport calculation on Metal and on CPU.
rows = height * depth
screen_z = 10000
bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, screen_z))
screen = bpy.context.object
screen.scale = (width, rows, 1)
screen.visible_diffuse = screen.visible_glossy = screen.visible_shadow = False
screen.visible_transmission = False
portal_material = bpy.data.materials.new("Probe ray origins and directions")
portal_material.use_nodes = True
screen.data.materials.append(portal_material)
tree = portal_material.node_tree
portal = tree.nodes.new("ShaderNodeBsdfRayPortal")
tree.links.new(portal.outputs[0], tree.nodes["Material Output"].inputs["Surface"])
uv = tree.nodes.new("ShaderNodeTexCoord").outputs["UV"]
split = tree.nodes.new("ShaderNodeSeparateXYZ")
tree.links.new(uv, split.inputs[0])

def connect(value, socket):
    if isinstance(value, bpy.types.NodeSocket):
        tree.links.new(value, socket)
    else:
        socket.default_value = value

def arithmetic(operation, a, b=0):
    node = tree.nodes.new("ShaderNodeMath")
    node.operation = operation
    connect(a, node.inputs[0])
    connect(b, node.inputs[1])
    return node.outputs[0]

def vector(socket, *values):
    node = tree.nodes.new("ShaderNodeCombineXYZ")
    for value, axis in zip(values, node.inputs):
        connect(value, axis)
    tree.links.new(node.outputs[0], socket)

col = arithmetic("MULTIPLY", split.outputs["X"], width)
row = arithmetic("MULTIPLY", split.outputs["Y"], rows)
index = arithmetic("FLOOR", row)
vector(portal.inputs["Position"],
       arithmetic("ADD", arithmetic("FLOOR", col), grid["west"] + 0.5),
       arithmetic("ADD", arithmetic("MODULO", index, height), grid["bottom"] + 0.5),
       arithmetic("ADD", arithmetic("FLOOR", arithmetic("DIVIDE", index, height)), grid["south"] + 0.5))
y = arithmetic("SUBTRACT", 1, arithmetic("MULTIPLY", 2, arithmetic("FRACT", row)))
horizontal = arithmetic("SQRT", arithmetic("SUBTRACT", 1, arithmetic("MULTIPLY", y, y)))
angle = arithmetic("MULTIPLY", 2 * math.pi, arithmetic("FRACT", col))
vector(portal.inputs["Direction"], arithmetic("MULTIPLY", horizontal, arithmetic("COSINE", angle)),
       y, arithmetic("MULTIPLY", horizontal, arithmetic("SINE", angle)))
bpy.ops.object.camera_add(location=(0, 0, screen_z + 2))
camera = bpy.context.object
scene.camera = camera
camera.data.type = "ORTHO"
camera.data.ortho_scale = max(width, rows)
camera.data.clip_start = 0.0001

select_device(scene)
scene.world = bpy.data.worlds.new("Unlit exterior")
scene.world.color = (0, 0, 0)

scene.use_nodes = True
tree = scene.node_tree
layers = tree.nodes.get("Render Layers")
files = tree.nodes.new("CompositorNodeOutputFile")
files.base_path = str(directory)
files.format.file_format = "OPEN_EXR"
files.format.color_depth = "32"
files.file_slots.clear()
view = bpy.context.view_layer
for i, emitter in enumerate(model["lamps"]):
    name = f"source_{i}"
    view.lightgroups.add(name=name)
    kind = "SUN" if "sun" in emitter else "SPOT" if "direction" in emitter else "POINT"
    data = bpy.data.lights.new(name, kind)
    light = bpy.data.objects.new(name, data)
    scene.collection.objects.link(light)
    light.lightgroup = name
    light.location = emitter.get("centre", (0, 0, 0))
    light.visible_camera = light.visible_transmission = False
    if kind == "SUN":
        data.energy = 1
        data.angle = math.radians(0.53)
        light.rotation_euler = Vector(emitter["sun"]).to_track_quat("Z", "Y").to_euler()
    else:
        data.shadow_soft_size = emitter.get("radius", 0)
        data.energy = 4 * math.pi * emitter["power"]
        data.color = emitter.get("colour", [1, 1, 1])
        data.use_soft_falloff = False
    if data.type == "SPOT":
        outer = math.acos(emitter["outer"])
        data.spot_size = 2 * outer
        data.spot_blend = (emitter["inner"] - emitter["outer"]) / (1 - emitter["outer"])
        light.rotation_euler = Vector(emitter["direction"]).to_track_quat("-Z", "Y").to_euler()
    view.update_render_passes()
    socket = files.file_slots.new(name)
    tree.links.new(layers.outputs["Combined_" + name], socket)

render_cycles(scene)
with output.open("wb") as stream:
    for i in range(len(model["lamps"])):
        image = bpy.data.images.load(str(directory / f"source_{i}0001.exr"))
        pixels = np.empty(width * height * depth * 4, dtype=np.float32)
        image.pixels.foreach_get(pixels)
        rgb = pixels.reshape(-1, 4)[:, :3]
        # Preserve scene-linear radiance. The shader-facing sum converts to irradiance.
        values = rgb
        if not np.all(np.isfinite(values)) or np.min(values) < 0:
            raise ValueError(f"Invalid irradiance in light group {i}")
        values.astype("<f4").tofile(stream)
        bpy.data.images.remove(image)
scratch.cleanup()
