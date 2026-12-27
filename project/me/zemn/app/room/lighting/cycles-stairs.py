"""Render the direct radiance of each unit lamp onto planar surfaces."""

import json
import math
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
import numpy as np
from mathutils import Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cycles_scene import select_device, transport_geometry

metadata, surfaces, output = map(Path, sys.argv[sys.argv.index("--") + 1:])
model = json.loads(metadata.read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
select_device(scene)
scene.cycles.samples = 4096
scene.cycles.use_adaptive_sampling = False
scene.cycles.use_denoising = False
scene.cycles.pixel_filter_type = "BOX"
scene.cycles.max_bounces = 0  # Direct visibility only. Diffuse return is a separate bake.
scene.render.resolution_percentage = 100
house = transport_geometry(scene, surfaces)
house.visible_camera = False

bpy.ops.object.camera_add()
camera = bpy.context.object
scene.camera = camera
camera.data.type = "ORTHO"
bpy.ops.mesh.primitive_plane_add(size=2)
receiver = bpy.context.object
receiver.visible_shadow = False
mat = bpy.data.materials.new("White plaster receiver")
mat.use_nodes = True
nodes = mat.node_tree.nodes
diffuse = nodes.new("ShaderNodeBsdfDiffuse")
diffuse.inputs["Color"].default_value = (1, 1, 1, 1)
mat.node_tree.links.new(diffuse.outputs[0], nodes["Material Output"].inputs["Surface"])
receiver.data.materials.append(mat)
view = bpy.context.view_layer
scene.use_nodes = True
tree = scene.node_tree
layers = tree.nodes["Render Layers"]
files = tree.nodes.new("CompositorNodeOutputFile")
files.format.file_format = "OPEN_EXR"
files.format.color_depth = "32"
files.file_slots.clear()
lights = []
for slot in range(max(len(wall["lights"]) for wall in model["walls"])):
    name = f"bulb_{slot}"
    view.lightgroups.add(name=name)
    data = bpy.data.lights.new(name, "POINT")
    data.use_soft_falloff = False
    light = bpy.data.objects.new(name, data)
    scene.collection.objects.link(light)
    light.lightgroup = name
    light.visible_camera = False
    lights.append(light)
    view.update_render_passes()
    tree.links.new(layers.outputs["Combined_" + name], files.file_slots.new(name))

def render(directory, count):
    files.base_path = str(directory)
    bpy.ops.render.render()
    channels = []
    for i in range(count):
        image = bpy.data.images.load(str(directory / f"bulb_{i}0001.exr"))
        pixels = np.empty(len(image.pixels), dtype=np.float32)
        image.pixels.foreach_get(pixels)
        channels.append(pixels[::4].reshape(image.size[1], image.size[0]).copy())
        bpy.data.images.remove(image)
    return channels

with TemporaryDirectory() as tmp, output.open("wb") as stream:
    scratch = Path(tmp)
    for wall in model["walls"]:
        scale = wall.get("scale", model["scale"])
        width, height = wall["width"], wall["height"]
        horizontal = "centre" in wall
        if horizontal:
            centre = Vector(wall["centre"])
            normal = Vector((0, 1, 0))
            up = Vector((0, 0, 1))
            along_z = False
        else:
            run = wall["start"] + width / (2 * scale)
            line = wall["line"] + 0.003 * wall["sign"]
            along_z = wall["alongZ"]
            centre = Vector((line if along_z else run, height / (2 * scale), run if along_z else line))
            normal = Vector((wall["sign"] if along_z else 0, 0, 0 if along_z else wall["sign"]))
            up = Vector((0, 1, 0))
        right = (-normal).cross(up)
        # The camera's local Y follows survey height. Rotate the plane with it
        # so that its front faces the room and each texel covers 12.5 mm.
        rotation = Matrix((right, up, normal)).transposed().to_quaternion()
        for obj in (camera, receiver):
            obj.rotation_mode = "QUATERNION"
            obj.rotation_quaternion = rotation
        camera.location = centre + normal
        camera.data.ortho_scale = max(width, height) / scale
        receiver.location = centre
        receiver.scale = (width / (2 * scale) + .1, height / (2 * scale) + .1, 1)
        scene.render.resolution_x, scene.render.resolution_y = width, height
        for i, light in enumerate(lights):
            if i < len(wall["lights"]):
                lamp = model["lamps"][wall["lights"][i]]
                light.location = lamp["centre"]
                light.data.shadow_soft_size = lamp["radius"]
                light.data.energy = 4 * math.pi
            else:
                light.data.energy = 0
        shaded = render(scratch, len(wall["lights"]))
        # A white unit emitter and a white diffuse receiver give identical RGB
        # components. Each channel stores one lamp's unmodified EXR component.
        radiance = np.zeros((height, width, 4), dtype="<f4")
        for i, lit in enumerate(shaded):
            if not np.isfinite(lit).all() or np.min(lit) < 0:
                raise ValueError(f"Invalid direct radiance on {wall}")
            radiance[:, :, i] = lit[:, ::-1] if (right.z if along_z else right.x) < 0 else lit
        if horizontal:
            radiance[:, :, 0].tofile(stream)
        else:
            radiance.tofile(stream)
    np.array([-202614 if any("centre" in chart for chart in model["walls"]) else -202613], dtype="<i4").tofile(stream)
