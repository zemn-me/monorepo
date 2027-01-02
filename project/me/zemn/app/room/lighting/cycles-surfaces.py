"""Bake a spherical surface lightmap for each distinct local source position."""
import hashlib
import json
import math
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

import bpy
import numpy as np
from mathutils import Matrix

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cycles_scene import render_cycles, select_device, transport_geometry

metadata, surfaces, *outputs = map(Path, sys.argv[sys.argv.index("--") + 1:])
model = json.loads(metadata.read_text())
origins = model["projections"]
publish = outputs[0] == Path("--publish")
if publish:
    _, folder, module = outputs
    folder.mkdir(exist_ok=True)
    manifest = []
    outputs = [None] * len(origins)
if not origins or len(outputs) != len(origins):
    raise ValueError("Every local source needs a Cycles surface map")

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
select_device(scene)
scene.render.use_persistent_data = True
scene.cycles.samples = 4096
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = .01
scene.cycles.adaptive_min_samples = 32
scene.cycles.use_denoising = False
scene.cycles.max_bounces = 0  # Direct pass. The probe bake supplies indirect transport.
scene.cycles.pixel_filter_type = "BOX"
scene.world = bpy.data.worlds.new("Unlit exterior")
scene.world.color = (0, 0, 0)
house = transport_geometry(scene, surfaces, model, direct=True)
material = house.data.materials[0]
tree = material.node_tree
diffuse = tree.nodes.new("ShaderNodeBsdfDiffuse")
diffuse.inputs["Color"].default_value = (1, 1, 1, 1)
tree.links.new(diffuse.outputs[0], tree.nodes["Material Output"].inputs["Surface"])

bpy.ops.object.camera_add()
camera = bpy.context.object
scene.camera = camera
camera.data.type = "PANO"
camera.data.panorama_type = "EQUIRECTANGULAR"
camera.data.clip_start = .001
# Cycles' spherical coordinates use X at longitude zero and Z at the pole.
# Orient the camera looking along X with Z up.
camera.rotation_euler = Matrix(((0, 0, -1), (-1, 0, 0), (0, 1, 0))).to_euler()
scene.render.resolution_percentage = 100
scene.render.resolution_x = 2048
scene.render.resolution_y = 1024
scene.render.image_settings.file_format = "OPEN_EXR"
scene.render.image_settings.color_depth = "32"
scene.render.image_settings.color_mode = "RGBA"
scene.use_nodes = True
graph = scene.node_tree
layers = graph.nodes["Render Layers"]
bpy.context.view_layer.use_pass_z = True
combine = graph.nodes.new("CompositorNodeSetAlpha")
combine.mode = "REPLACE_ALPHA"
graph.links.new(layers.outputs["Image"], combine.inputs["Image"])
graph.links.new(layers.outputs["Depth"], combine.inputs["Alpha"])
graph.links.new(combine.outputs["Image"], graph.nodes["Composite"].inputs["Image"])

# Render matched white unit sources. A separate unshadowed pass avoids
# Monte Carlo noise from choosing between two coincident lights.
data = bpy.data.lights.new("Direct", "POINT")
data.energy = 4 * math.pi
data.use_soft_falloff = False
light = bpy.data.objects.new("Direct", data)
light.visible_camera = False
scene.collection.objects.link(light)


def render(shadow):
    data.use_shadow = shadow
    render_cycles(scene, write_still=True)
    image = bpy.data.images.load(scene.render.filepath, check_existing=False)
    pixels = np.empty(len(image.pixels), dtype=np.float32)
    image.pixels.foreach_get(pixels)
    bpy.data.images.remove(image)
    return pixels.reshape(-1, 4)


with TemporaryDirectory() as directory:
    scene.render.filepath = str(Path(directory) / "surface.exr")
    for origin, output in zip(origins, outputs):
        camera.location = light.location = origin["centre"]
        data.shadow_soft_size = origin.get("radius", 0)
        reference = render(False)
        direct = render(True)
        depth = direct[:, 3]
        valid = (depth > 0) & (depth < camera.data.clip_end) & (reference[:, 0] > 0)
        result = np.zeros((len(depth), 2), dtype="<f2")
        result[valid, 0] = depth[valid]
        result[valid, 1] = np.minimum(1, direct[valid, 0] / reference[valid, 0])
        if not valid.any() or not np.isfinite(result).all():
            raise ValueError(f"Invalid surface bake at {camera.location}")
        if publish:
            # Depth in the high half keeps a fully shadowed sample normal
            # even on GPUs that flush subnormal floats to zero.
            # Group like bytes for negotiated HTTP compression. Reinterleave
            # during the incremental atlas upload using the same two half-float channels.
            # Adjacent samples are strongly correlated. Difference their
            # unsigned bit patterns modulo 65536, resetting at each scanline.
            # Match the depth tolerance of surfaceVisibility (.025+.004*d).
            # A logarithmic step spans 5/16 of that band at every distance.
            # Preserve misses separately and keep both visibility endpoints.
            packed = np.zeros_like(result, dtype="<u2")
            packed[valid, 1] = 1 + np.rint(800 * np.log1p(.16 * result[valid, 0].astype(np.float64)))
            visibility = result[:, 1].astype(np.float64)
            packed[:, 0] = np.rint((50 / math.pi) * np.arcsin(np.sqrt(visibility)))
            partial = (visibility > 0) & (visibility < 1)
            packed[partial, 0] = np.clip(packed[partial, 0], 1, 24)
            rows = packed.reshape(-1, scene.render.resolution_x, 2)
            rows[:, 1:] = np.diff(rows, axis=1)
            # Zigzag signed differences so both small positive and negative
            # changes leave the high byte zero. Both predictors restart per row.
            packed = (packed << 1) ^ (packed.view("<i2") >> 15).view("<u2")
            payload = packed.view(np.uint8).T.tobytes()
            name = hashlib.sha256(payload).hexdigest() + ".bin"
            (folder / name).write_bytes(payload)
            manifest.append(dict(centre=origin["centre"], gain=origin.get("gain", 1), planarBytes=True, zigzagStride=scene.render.resolution_x, logDepth=True, url="/sha256/" + name))
        else:
            result.tofile(output)

if publish:
    module.write_text("export const surfaceMaps = " + json.dumps(manifest) + ";\n")
