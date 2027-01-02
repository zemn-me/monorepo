"""Shared scene geometry and device setup for offline Cycles lighting."""

import base64
import zlib
import os
import sys

import bpy
import numpy as np


# Linear transmittance and reflection estimates, independent of presentation
# colours. The receiver and panorama formats store scalar direct visibility;
# the probe pass integrates full RGB scattering, including coloured shades.
DIFFUSERS = {
    "linen": ((.54, .49, .39), .36),
    "opal": ((.52, .51, .49), .41),
    "amber": ((.72, .51, .23), .22),
    "lantern": ((.65, .61, .53), .28),
    "green": ((.08, .38, .13), .32),
    "ruby": ((.16, .022, .012), .23),
}


def optical_material(spec, direct):
    kind = spec["kind"]
    layer = bpy.data.materials.new("Transport " + kind)
    layer.use_nodes = True
    tree = layer.node_tree
    nodes, link = tree.nodes, tree.links.new
    path = nodes.new("ShaderNodeLightPath")
    if kind in DIFFUSERS:
        transmission, reflectance = DIFFUSERS[kind]
        scatter = nodes.new("ShaderNodeBsdfTranslucent")
        scatter.inputs["Color"].default_value = (*transmission, 1)
        # A thin shell: one crossing already represents both interfaces.
        reflected = nodes.new("ShaderNodeBsdfDiffuse")
        reflected.inputs["Color"].default_value = (reflectance,) * 3 + (1,)
        surface = nodes.new("ShaderNodeAddShader")
        link(scatter.outputs[0], surface.inputs[0])
        link(reflected.outputs[0], surface.inputs[1])
        shadow = transmission[0]
    elif kind in ("glass", "reeded", "thin", "water"):
        ior = spec["ior"]
        if not 1 <= ior <= 3:
            raise ValueError("Invalid glass IOR")
        shadow = 1 - ((ior-1)/(ior+1))**2
        if kind == "thin":
            # A single study sash plane represents a parallel slab. Its
            # outgoing direction is parallel to the incoming ray.
            shadow **= 2
            surface = nodes.new("ShaderNodeBsdfTransparent")
            surface.inputs[0].default_value = (shadow, shadow, shadow, 1)
        else:
            surface = nodes.new("ShaderNodeBsdfGlass")
            surface.inputs["IOR"].default_value = ior
            surface.inputs["Roughness"].default_value = spec.get("roughness", .045 if kind == "reeded" else .008)
            if kind == "reeded":
                # The survey is Y-up. Roll one face of the slab along the
                # horizontal tangent, with the same pitch as the browser.
                geo = nodes.new("ShaderNodeNewGeometry")
                axis = nodes.new("ShaderNodeVectorMath")
                axis.operation = "DOT_PRODUCT"
                link(geo.outputs["Normal"], axis.inputs[0])
                axis.inputs[1].default_value = (1, 0, 1)
                tangent = nodes.new("ShaderNodeVectorMath")
                tangent.operation = "DOT_PRODUCT"
                link(geo.outputs["Position"], tangent.inputs[0])
                tangent.inputs[1].default_value = (1, 0, 1)
                wave = nodes.new("ShaderNodeMath")
                wave.operation = "MULTIPLY"
                link(tangent.outputs["Value"], wave.inputs[0])
                wave.inputs[1].default_value = 2*np.pi/spec["pitch"]
                height = nodes.new("ShaderNodeMath")
                height.operation = "COSINE"
                link(wave.outputs[0], height.inputs[0])
                bump = nodes.new("ShaderNodeBump")
                bump.inputs["Distance"].default_value = spec["relief"]
                link(axis.outputs["Value"], bump.inputs["Strength"])
                link(height.outputs[0], bump.inputs["Height"])
                link(bump.outputs[0], surface.inputs["Normal"])
    else:
        raise ValueError(f"Unknown optical material {kind}")
    if direct:
        # The measuring camera must see the receiver behind the shade.
        # Direct-only passes cannot continue a refracted path. Transmit
        # through each interface on the bulb-to-receiver shadow segment.
        surface = nodes.new("ShaderNodeBsdfTransparent")
        strength = nodes.new("ShaderNodeMath")
        strength.operation = "MULTIPLY_ADD"
        link(path.outputs["Is Shadow Ray"], strength.inputs[0])
        strength.inputs[1].default_value = shadow - 1
        strength.inputs[2].default_value = 1
        link(strength.outputs[0], surface.inputs["Color"])
    elif kind in DIFFUSERS:
        # A probe sees the light already supplied by the direct pass if
        # its first hit is a lit shade. Scatter after the first bounce.
        mix = nodes.new("ShaderNodeMixShader")
        link(path.outputs["Is Camera Ray"], mix.inputs[0])
        link(surface.outputs[0], mix.inputs[1])
        link(nodes.new("ShaderNodeBsdfTransparent").outputs[0], mix.inputs[2])
        surface = mix
    link(surface.outputs[0], nodes["Material Output"].inputs["Surface"])
    return layer



def decode_block(encoded, dtype):
    return np.frombuffer(zlib.decompress(base64.b64decode(encoded)), dtype=dtype)


def finish_material(spec, direct, masks):
    kind = spec["kind"]
    layer = bpy.data.materials.new("Transport " + kind)
    layer.use_nodes = True
    tree = layer.node_tree
    node, link = tree.nodes.new, tree.links.new
    if direct:
        surface = node("ShaderNodeBsdfDiffuse")
        surface.inputs["Color"].default_value = (1, 1, 1, 1)
    else:
        tint = node("ShaderNodeVertexColor")
        tint.layer_name = "Albedo"
        surface = node("ShaderNodeBsdfPrincipled")
        link(tint.outputs["Color"], surface.inputs["Base Color"])
        for socket, field in (("Metallic", "metalness"), ("Roughness", "roughness"),
                              ("Coat Weight", "coat"), ("Coat Roughness", "coatRoughness"),
                              ("Sheen Weight", "sheen"), ("Sheen Roughness", "sheenRoughness")):
            if field in spec:
                surface.inputs[socket].default_value = spec[field]
        if spec.get("sheen"):
            link(tint.outputs["Color"], surface.inputs["Sheen Tint"])
    if kind == "foliage":
        # A thin leaf scatters part of the incident light through its back.
        back = node("ShaderNodeBsdfTransparent" if direct else "ShaderNodeBsdfTranslucent")
        if not direct:
            link(tint.outputs["Color"], back.inputs["Color"])
        mix = node("ShaderNodeMixShader")
        mix.inputs[0].default_value = .22
        link(surface.outputs[0], mix.inputs[1])
        link(back.outputs[0], mix.inputs[2])
        surface = mix
    if "mask" in spec:
        image = node("ShaderNodeTexImage")
        image.image = masks[spec["mask"]]
        image.extension = "EXTEND"
        test = node("ShaderNodeMath")
        test.operation = "LESS_THAN"
        link(image.outputs["Color"], test.inputs[0])
        test.inputs[1].default_value = spec["cutoff"]
        mix = node("ShaderNodeMixShader")
        link(test.outputs[0], mix.inputs[0])
        link(surface.outputs[0], mix.inputs[1])
        link(node("ShaderNodeBsdfTransparent").outputs[0], mix.inputs[2])
        surface = mix
    link(surface.outputs[0], tree.nodes["Material Output"].inputs["Surface"])
    return layer


def apply_finishes(mesh, model, direct, indices):
    masks = []
    for mask in model.get("masks", []):
        w, h = mask["width"], mask["height"]
        image = bpy.data.images.new("Cutout", width=w, height=h)
        image.colorspace_settings.name = "Non-Color"
        pixels = np.ones((w*h, 4), dtype=np.float32)
        pixels[:, :3] = decode_block(mask["pixels"], np.uint8).reshape(w*h, 1) / 255
        image.pixels.foreach_set(pixels.ravel())
        image.update()
        masks.append(image)
    slots = []
    for spec in model.get("finishes", []):
        # Direct radiance is measured on white receivers. Keep only
        # transmission and holes in this pass, never a second albedo.
        if direct and "mask" not in spec and spec["kind"] != "foliage":
            slots.append(0)
        else:
            slots.append(len(mesh.materials))
            mesh.materials.append(finish_material(spec, direct, masks))
    if masks:
        coords = np.empty((len(indices), 6), dtype=np.float32)
        coords.fill(0)
        uv = np.concatenate([decode_block(block, "<f4") for block in model["uvBlocks"]]).reshape(-1, 6)
    cursor = 0
    for start, end, slot in model.get("ranges", []):
        if not 0 <= start < end <= len(indices) or not 0 <= slot < len(slots):
            raise ValueError("Invalid finish range")
        indices[start:end] = slots[slot]
        if "mask" in model["finishes"][slot]:
            coords[start:end] = uv[cursor:cursor+end-start]
            cursor += end-start
    if masks:
        if cursor != len(uv):
            raise ValueError("Incomplete leaf mask coordinates")
        mesh.uv_layers.new(name="Transport UV", do_init=False).data.foreach_set("uv", coords.ravel())


def transport_geometry(scene, surfaces, model, *, direct=False):
    for prop in ("transparent_max_bounces", "transmission_bounces"):
        setattr(scene.cycles, prop, scene.cycles.bl_rna.properties[prop].hard_max)
    triangles = np.fromfile(surfaces, dtype="<f4").reshape((-1, 12))
    if len(triangles) != model.get("triangles", len(triangles)):
        raise ValueError("Incomplete Cycles triangle stream")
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
    # Range indices follow the triangle stream, including instanced draws.
    # Keep the opaque slot separate for passes which replace it with white.
    if model.get("optical") or model.get("ranges"):
        indices = np.zeros(len(triangles), dtype=np.int32)
        apply_finishes(mesh, model, direct, indices)
        slots = {}
        for start, end, opacity, *extra in model.get("optical", []):
            spec = extra[0] if extra else None
            if not (0 <= start < end <= len(triangles) and 0 <= opacity < 1):
                raise ValueError("Invalid optical surface range")
            if spec:
                key = tuple(sorted(spec.items()))
                if key not in slots:
                    slots[key] = len(mesh.materials)
                    mesh.materials.append(optical_material(spec, direct))
                indices[start:end] = slots[key]
                continue
            if opacity not in slots:
                layer = material.copy()
                tree = layer.node_tree
                mix = tree.nodes.new("ShaderNodeMixShader")
                mix.inputs[0].default_value = opacity
                clear = tree.nodes.new("ShaderNodeBsdfTransparent")
                tree.links.new(clear.outputs[0], mix.inputs[1])
                tree.links.new(tree.nodes[surface.name].outputs[0], mix.inputs[2])
                tree.links.new(mix.outputs[0], tree.nodes["Material Output"].inputs["Surface"])
                slots[opacity] = len(mesh.materials)
                mesh.materials.append(layer)
            indices[start:end] = slots[opacity]
        mesh.polygons.foreach_set("material_index", indices)
    del triangles, rgba
    return house


def select_device(scene):
    """Prefer Metal on the execution host, including Bazel's Darwin sandbox."""
    scene.cycles.device = "CPU"
    requested = os.environ.get("ROOM_CYCLES_DEVICE", "AUTO").upper()
    if sys.platform == "darwin" and requested in ("AUTO", "METAL"):
        try:
            # Bazel sandboxes may have no writable archive URL. Metal can
            # abort the process inside NSURL before Python can retry on CPU.
            os.environ.setdefault("CYCLES_METAL_DISABLE_BINARY_ARCHIVES", "1")
            prefs = bpy.context.preferences.addons["cycles"].preferences
            devices = prefs.get_devices_for_type("METAL")
            names = [device.name for device in devices if device.type == "METAL"]
            if names:
                prefs.compute_device_type = "METAL"
                for device in prefs.devices:
                    device.use = device.type == "METAL"
                scene.cycles.device = "GPU"
                print("Cycles using Metal on", ", ".join(names), flush=True)
                return
        except (RuntimeError, TypeError) as error:
            print("Cycles Metal detection failed:", error, flush=True)
    print("Cycles using CPU", flush=True)


def render_cycles(scene, **options):
    """A listed Metal device can still fail to compile kernels or allocate a scene."""
    try:
        result = bpy.ops.render.render(**options)
    except RuntimeError as error:
        if scene.cycles.device != "GPU":
            raise
        print("Metal render failed, retrying on CPU:", error, flush=True)
        scene.cycles.device = "CPU"
        result = bpy.ops.render.render(**options)
    if "FINISHED" not in result:
        raise RuntimeError(f"Cycles render did not finish: {result}")
