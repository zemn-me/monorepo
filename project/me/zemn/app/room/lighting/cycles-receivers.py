"""Bake white diffuse radiance at mesh samples, with independent light groups."""
import hashlib
import json
import math
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cycles_scene import select_device, transport_geometry
from receivers import collect, samples, PAGE

metadata, surfaces, folder, module = map(Path, sys.argv[sys.argv.index("--")+1:])
model = json.loads(metadata.read_text())
origins = model["projections"]
folder.mkdir(exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
select_device(scene)
scene.render.use_persistent_data = True
scene.cycles.samples = 4096
scene.cycles.use_adaptive_sampling = False
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 0  # Direct only. The probe pass integrates indirect paths.
scene.cycles.pixel_filter_type = "BOX"
scene.render.resolution_percentage = 100
scene.world = bpy.data.worlds.new("Unlit exterior")
scene.world.color = (0, 0, 0)
house = transport_geometry(scene, surfaces)
tree = house.data.materials[0].node_tree
white = tree.nodes.new("ShaderNodeBsdfDiffuse")
white.inputs["Color"].default_value = (1, 1, 1, 1)
tree.links.new(white.outputs[0], tree.nodes["Material Output"].inputs["Surface"])

# Each pixel shoots back onto the mesh from just above one surface point.
# The shadow ray to the bulb is independent of this camera ray.
bpy.ops.mesh.primitive_plane_add(size=1, location=(0, 0, 10000))
screen = bpy.context.object
screen.visible_shadow = screen.visible_diffuse = screen.visible_glossy = False
material = bpy.data.materials.new("Surface sampler")
screen.data.materials.append(material)
material.use_nodes = True
tree = material.node_tree
portal = tree.nodes.new("ShaderNodeBsdfRayPortal")
tree.links.new(portal.outputs[0], tree.nodes["Material Output"].inputs["Surface"])
textures = []
for socket in ("Position", "Direction"):
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.interpolation = "Closest"
    tree.links.new(tex.outputs[0], portal.inputs[socket])
    textures.append(tex)
bpy.ops.object.camera_add(location=(0, 0, 10002))
camera = bpy.context.object
scene.camera = camera
camera.data.type = "ORTHO"
camera.data.clip_start = .00001
scene.use_nodes = True
tree = scene.node_tree
layers = tree.nodes["Render Layers"]
files = tree.nodes.new("CompositorNodeOutputFile")
files.format.file_format = "OPEN_EXR"
files.format.color_depth = "32"
files.file_slots.clear()
for i, origin in enumerate(origins):
    name = f"source_{i}_"
    bpy.context.view_layer.lightgroups.add(name=name)
    data = bpy.data.lights.new(name, "POINT")
    data.energy = 4 * math.pi
    data.use_soft_falloff = False
    data.shadow_soft_size = origin.get("radius", 0)
    light = bpy.data.objects.new(name, data)
    scene.collection.objects.link(light)
    light.location = origin["centre"]
    light.lightgroup = name
    light.visible_camera = light.visible_transmission = False
    bpy.context.view_layer.update_render_passes()
    tree.links.new(layers.outputs["Combined_" + name], files.file_slots.new(name))


def render(p, n):
    width = math.ceil(math.sqrt(len(p)))
    height = math.ceil(len(p)/width)
    scene.render.resolution_x, scene.render.resolution_y = width, height
    screen.scale = (width, height, 1)
    camera.data.ortho_scale = max(width, height)
    for tex, values in zip(textures, (p + .0002*n, -n)):
        if tex.image:
            bpy.data.images.remove(tex.image)
        image = bpy.data.images.new("Rays", width=width, height=height, float_buffer=True)
        image.colorspace_settings.name = "Non-Color"
        pixels = np.ones((width*height, 4), dtype=np.float32)
        pixels[:len(p), :3] = values
        image.pixels.foreach_set(pixels.ravel())
        image.update()
        tex.image = image
    bpy.ops.render.render()
    for i in range(len(origins)):
        path = Path(files.base_path) / f"source_{i}_0001.exr"
        image = bpy.data.images.load(str(path), check_existing=False)
        pixels = np.empty(len(image.pixels), dtype=np.float32)
        image.pixels.foreach_get(pixels)
        bpy.data.images.remove(image)
        path.unlink()
        values = pixels[:len(p)*4:4]
        if not np.isfinite(values).all() or np.min(values) < 0:
            raise ValueError("Invalid receiver radiance")
        yield i, values


def publish(batch):
    points = np.concatenate([entry[2] for entry in batch])
    normals = np.concatenate([entry[3] for entry in batch])
    for lamp, values in render(points, normals):
        offset = 0
        for cell, keys, _, _ in batch:
            light = values[offset:offset+len(keys)]
            offset += len(keys)
            if not np.any(light):
                continue
            for start in range(0, len(keys), PAGE):
                end = min(start+PAGE, len(keys))
                # Sorted voxel addresses need three delta bytes. Keep the
                # exponent of each Cycles sample, including deep shadows.
                delta = np.diff(keys[start:end].astype("<u4"), prepend=np.uint32(0))
                raw = light[start:end].astype("<f4")
                code = ((raw.view("<u4") + 0x8000) >> 16).astype("<u2")
                decoded = (code.astype("<u4") << 16).view("<f4")
                if not np.all(np.isfinite(decoded) & (np.abs(raw-decoded) <= .004*raw)):
                    raise ValueError("Receiver radiance outside tolerance")
                payload = (delta.reshape(-1, 1).view(np.uint8)[:, :3].T.tobytes() +
                           code.reshape(-1, 1).view(np.uint8).T.tobytes())
                name = hashlib.sha256(payload).hexdigest()+".bin"
                (folder / name).write_bytes(payload)
                pages.append([*cell, lamp, int(keys[start]), int(keys[end-1]), "/sha256/"+name, 1])


pages = []
with TemporaryDirectory() as tmp:
    root = Path(tmp)
    files.base_path = str(root)
    spool = root / "cells"
    spool.mkdir()
    triangles = np.memmap(surfaces, dtype="<f4", mode="r").reshape(-1, 12)[:, :9].reshape(-1, 3, 3)
    print("Collecting", len(triangles), "survey triangles", flush=True)
    collect(triangles, spool)
    print("Baking", len(list(spool.iterdir())), "receiver cells", flush=True)
    batch = []
    count = 0
    for path in sorted(spool.iterdir()):
        keys, p, n = samples(path)
        path.unlink()
        batch.append((list(map(int, path.name.split("_"))), keys, p, n))
        count += len(keys)
        if count >= 65536:
            publish(batch)
            batch, count = [], 0
    if batch:
        publish(batch)
if not pages:
    raise ValueError("No lit surface samples")
# Fetch the index independently of the client entry bundle.
def write_index(entries):
    payload = json.dumps(entries, separators=(",", ":")).encode()
    name = hashlib.sha256(payload).hexdigest()+".json"
    (folder / name).write_bytes(payload)
    return name


sectors = {}
for entry in pages:
    sector = tuple(v//4 for v in entry[:3])
    sectors.setdefault(sector, []).append(entry)
name = write_index([[*cell, "/sha256/"+write_index(entries)] for cell, entries in sectors.items()])
module.write_text('export const receiverIndex = "/sha256/' + name + '";\n')
