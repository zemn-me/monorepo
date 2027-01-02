"""Regenerate normalised shade profiles with Blender -b -t 4 -P bake-diffusers.py.

An orthographic meridian through each rotationally symmetric diffuser gives
exit radiance vs local height. Fit the smooth profile in linear space. The
house bake supplies absolute lighting separately, including rim transmission.
"""
import math
import os
import tempfile

import bpy
import numpy as np

scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.samples = 4096
scene.cycles.use_denoising = False
scene.cycles.use_adaptive_sampling = False
scene.world = None
scene.render.resolution_percentage = 100
scene.render.resolution_x = 16
scene.render.resolution_y = 256
scene.render.image_settings.file_format = "OPEN_EXR"
scene.render.image_settings.color_depth = "32"

for linen in (True, False):
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    height = .28 if linen else .29 * .72
    if linen:
        bpy.ops.mesh.primitive_cone_add(vertices=256, radius1=.205,
            radius2=.41 * .31, depth=height, end_fill_type="NOTHING")
    else:
        bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=96, radius=.145)
        bpy.context.object.scale.z = .72
    shell = bpy.context.object
    bpy.ops.object.shade_smooth()
    material = bpy.data.materials.new("Linen" if linen else "Opal")
    material.use_nodes = True
    tree = material.node_tree
    mix = tree.nodes.new("ShaderNodeMixShader")
    mix.inputs[0].default_value = .54 if linen else .52
    for i, kind in enumerate(("Diffuse", "Translucent"), 1):
        node = tree.nodes.new("ShaderNodeBsdf" + kind)
        node.inputs["Color"].default_value = (.94, .94, .94, 1)
        tree.links.new(node.outputs[0], mix.inputs[i])
    tree.links.new(mix.outputs[0], tree.nodes["Material Output"].inputs["Surface"])
    shell.data.materials.append(material)
    bpy.ops.object.light_add(type="POINT")
    bulb = bpy.context.object.data
    bulb.energy = 1
    bulb.shadow_soft_size = .024
    bpy.ops.object.camera_add(location=(0, -1, 0), rotation=(math.pi / 2, 0, 0))
    scene.camera = bpy.context.object
    scene.camera.data.type = "ORTHO"
    scene.camera.data.ortho_scale = height
    with tempfile.TemporaryDirectory() as folder:
        scene.render.filepath = os.path.join(folder, "profile.exr")
        bpy.ops.render.render(write_still=True)
        image = bpy.data.images.load(scene.render.filepath)
        values = np.array(image.pixels[:]).reshape(256, 16, 4)[:, :, 0].mean(axis=1)
    x = (np.arange(256) + .5) / 128 - 1
    if not linen:
        values = (values + values[::-1]) / 2
    values /= values.max()
    # Exclude the antialiased silhouette. Sample the open fabric edges more
    # densely, where the interior bounce falls away at the binding.
    knots = np.linspace(-1, 1, 33)
    fit = np.interp(knots, x[2:-2], values[2:-2])
    error = np.abs(np.interp(x, knots, fit) - values)[2:-2].max()
    print(material.name, list(map(float, fit.round(4))), "max error", error)
    assert np.isfinite(error) and error < .04
