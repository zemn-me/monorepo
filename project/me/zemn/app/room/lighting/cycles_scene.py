"""Shared scene geometry and device setup for offline Cycles lighting."""

import os
import sys

import bpy
import numpy as np


def transport_geometry(scene, surfaces):
    triangles = np.fromfile(surfaces, dtype="<f4").reshape((-1, 12))
    mesh = bpy.data.meshes.new("Fixed light transport geometry")
    mesh.vertices.add(len(triangles) * 3)
    mesh.vertices.foreach_set("co", triangles[:, :9].flatten())
    mesh.loops.add(len(triangles) * 3)
    mesh.loops.foreach_set("vertex_index", np.arange(len(mesh.loops), dtype=np.int32))
    mesh.polygons.add(len(triangles))
    mesh.polygons.foreach_set("loop_start", np.arange(0, len(mesh.loops), 3, dtype=np.int32))
    color = mesh.color_attributes.new(name="Albedo", type="FLOAT_COLOR", domain="POINT")
    rgba = np.ones((len(triangles), 4), dtype=np.float32)
    rgba[:, :3] = triangles[:, 9:]
    color.data.foreach_set("color", np.repeat(rgba, 3, axis=0).ravel())
    mesh.update(calc_edges=True)
    house = bpy.data.objects.new(mesh.name, mesh)
    scene.collection.objects.link(house)
    material = bpy.data.materials.new("Diffuse reflectance")
    material.use_nodes = True
    nodes = material.node_tree.nodes
    surface = nodes.new("ShaderNodeBsdfDiffuse")
    tint = nodes.new("ShaderNodeVertexColor")
    tint.layer_name = "Albedo"
    material.node_tree.links.new(tint.outputs["Color"], surface.inputs["Color"])
    material.node_tree.links.new(surface.outputs[0], nodes["Material Output"].inputs["Surface"])
    mesh.materials.append(material)
    del triangles, rgba
    return house


def select_device(scene):
    # Metal compiles kernels into the macOS user cache. A hermetic build
    # or test can run exactly the same integrator on the CPU.
    if os.environ.get("ROOM_CYCLES_DEVICE", "CPU").upper() != "METAL":
        scene.cycles.device = "CPU"
        return
    preferences = bpy.context.preferences.addons["cycles"].preferences
    if sys.platform == "darwin" and preferences.get_devices_for_type("METAL"):
        preferences.compute_device_type = "METAL"
        for device in preferences.devices:
            device.use = device.type == "METAL"
        if any(device.use for device in preferences.devices):
            scene.cycles.device = "GPU"
