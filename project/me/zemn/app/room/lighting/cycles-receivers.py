"""Bake white diffuse radiance at mesh samples, with independent light groups."""
from contextlib import ExitStack
import hashlib
import json
import math
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cycles_scene import render_cycles, select_device, transport_geometry
from survey import survey

metadata, surfaces, folder, module, *args = map(Path, sys.argv[sys.argv.index("--")+1:])
mode = str(args[0]) if args else "all"
if args:
    shard, workers = (int(str(v)) for v in args[1:3])
model = json.loads(metadata.read_text())
origins = model["projections"]
if mode != "survey":
    from receivers import bake, fit_cells, read_cells, pages as encode_pages
    folder.mkdir(exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
select_device(scene)
scene.render.use_persistent_data = True
scene.cycles.samples = 4096
# Correlate neighbouring shadow rays so random variations between pixels
# do not masquerade as spatial detail during adaptive subdivision.
scene.cycles.scrambling_distance = 0.0
# Keep a sample floor for individual light groups even where the combined
# signal converges early. Indirect paths are integrated independently.
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_min_samples = 256
scene.cycles.adaptive_threshold = .01
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 0  # Direct only. The probe pass integrates indirect paths.
scene.cycles.pixel_filter_type = "BOX"
scene.render.resolution_percentage = 100
scene.world = bpy.data.worlds.new("Unlit exterior")
scene.world.color = (0, 0, 0)
house = transport_geometry(scene, surfaces, model, direct=True)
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


def render_chunk(p, n):
    width = math.ceil(math.sqrt(len(p)))
    height = math.ceil(len(p)/width)
    scene.render.resolution_x, scene.render.resolution_y = width, height
    screen.scale = (width, height, 1)
    camera.data.ortho_scale = max(width, height)
    previous = [tex.image for tex in textures if tex.image]
    for tex, values in zip(textures, (p + .0002*n, -n)):
        # Cycles keys persistent textures by Blender image identity. Keep the
        # previous image alive until its replacement has been allocated.
        image = bpy.data.images.new("Rays", width=width, height=height, float_buffer=True)
        image.colorspace_settings.name = "Non-Color"
        pixels = np.ones((width*height, 4), dtype=np.float32)
        pixels[:len(p), :3] = values
        image.pixels.foreach_set(pixels.ravel())
        image.update()
        tex.image = image
    for old in previous:
        bpy.data.images.remove(old)
    render_cycles(scene)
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
        yield i, values * origins[i].get("gain", 1)


def render(p, n):
    # Bound the simultaneous EXR buffers without discarding any sources.
    size = 65536
    if len(p) <= size:
        yield from render_chunk(p, n)
        return
    with TemporaryDirectory() as staging:
        for start in range(0, len(p), size):
            for lamp, values in render_chunk(p[start:start+size], n[start:start+size]):
                with (Path(staging)/str(lamp)).open("ab") as out:
                    values.tofile(out)
        for lamp in range(len(origins)):
            yield lamp, np.fromfile(Path(staging)/str(lamp), dtype=np.float32)


def publish(batch):
    trees = {}
    for cell, lamp, depth, codes, values in batch:
        trees.setdefault((cell, lamp), []).append((depth, codes, values))
    for (cell, lamp), leaves in sorted(trees.items()):
        for first, last, payload in encode_pages(leaves):
            name = hashlib.sha256(payload).hexdigest()+".bin"
            (folder / name).write_bytes(payload)
            pages.append([*map(int, cell), lamp, first, last, "/sha256/"+name, 2])


pages = []
with TemporaryDirectory() as tmp:
    root = Path(tmp)
    files.base_path = str(root)
    triangles = np.memmap(surfaces, dtype="<f4", mode="r").reshape(-1, 12)[:, :9].reshape(-1, 3, 3)
    print("Tracing", len(triangles), "survey triangles", flush=True)
    lamps = np.array([o["centre"] for o in origins], dtype=np.float64)
    if mode == "survey":
        with folder.open("wb") as stream:
            index = survey(triangles, render, lamps, stream, 32768, shard, workers)
        module.write_text(json.dumps([[*map(int, k), v] for k, v in index.items()]))
    elif mode == "fit":
        with ExitStack() as stack:
            inputs = [(stack.enter_context(data.open("rb")),
                       {tuple(k): blocks for *k, blocks in json.loads(index.read_text())})
                      for data, index in zip(args[3::2], args[4::2])]
            cells = read_cells(inputs, lamps, shard, workers)
            for batch in fit_cells(cells, triangles, render, lamps):
                publish(batch)
        module.write_text(json.dumps(pages))
    else:
        with (root / "radiance.bin").open("w+b") as spool:
            for batch in bake(triangles, render, lamps, spool):
                publish(batch)
if mode == "all":
    from merge_receivers import publish as write_manifest
    write_manifest(folder, module, pages)
