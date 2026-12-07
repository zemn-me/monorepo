"""Build the editable master, model-derived map, die pair and closed-paper proof."""

import argparse
import json
from pathlib import Path
import sys

import bpy
from math import pi, radians
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import crest_model as art
import tooling as tools


def setup_scene(scene):
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 0.001
    scene.unit_settings.length_unit = "MILLIMETERS"
    scene.world = bpy.data.worlds.new(scene.name + " studio")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs[0].default_value = (
        0.72,
        0.72,
        0.72,
        1,
    )
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0.40
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 24
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 850
    scene.render.resolution_y = 880
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "BW"


def point_at(obj, point):
    obj.rotation_euler = (
        (Vector(point) - obj.location).to_track_quat("-Z", "Y").to_euler()
    )


def area_light(group, name, location, target, power, size, height=None):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = power
    data.shape = "RECTANGLE" if height is not None else "DISK"
    data.size = size
    if height is not None:
        data.size_y = height
    lamp = bpy.data.objects.new(name, data)
    group.objects.link(lamp)
    lamp.location = location
    point_at(lamp, target)


def paper_lights(scene):
    scene.world.node_tree.nodes["Background"].inputs[1].default_value = 0.10
    scene.cycles.samples = 64
    window = art.collection(scene, "Paper light • left window")
    area_light(window, "Broad side window", (-119, 52, 23), (0, 0, 0), 920000, 50, 16)
    rake = art.collection(scene, "Paper light • right rake")
    sun = bpy.data.lights.new("Raking daylight", "SUN")
    sun.energy = 13
    sun.angle = radians(4)
    lamp = bpy.data.objects.new("Paper proof • raking daylight", sun)
    rake.objects.link(lamp)
    lamp.location = (0.69, 0.72, 0.18)
    point_at(lamp, (0, 0, 0))
    area_light(rake, "Reflected fill", (4, 24, 38), (0, 0, 0.1), 2700, 27)
    overhead = art.collection(scene, "Paper light • overhead")
    area_light(overhead, "Overhead diffuser", (-55, 32, 76), (0, 0, 0), 110000, 62, 52)
    for group in (rake, overhead):
        group.hide_render = group.hide_viewport = True


def studio(scene, position, target, scale, paper=False):
    data = bpy.data.cameras.new("Orthographic camera")
    data.type = "ORTHO"
    data.ortho_scale = scale
    camera = bpy.data.objects.new(scene.name + " • camera", data)
    scene.collection.objects.link(camera)
    camera.location = position
    point_at(camera, target)
    scene.camera = camera
    lights = [
        ((-34, 20, 33), 38000, 21),
        ((23, -8, 30), 11000, 20),
        ((24, 26, 11), 16500, 12),
    ]
    if paper:
        paper_lights(scene)
    else:
        for i, (loc, power, size) in enumerate(lights):
            area_light(
                scene.collection,
                scene.name + " • light " + str(i + 1),
                loc,
                target,
                power,
                size,
            )
    return camera


def floor(scene, z, mat):
    g = art.collection(scene, "Studio surface")
    return art.mesh_object(
        g,
        "Studio surface",
        [(-100, -100, z), (100, -100, z), (100, 100, z), (-100, 100, z)],
        [(0, 1, 2, 3)],
        mat,
        False,
    )


def grid_object(group, name, z, mat, back=None, reverse=False):
    n = z.shape[0]
    extent = (n - 1) * tools.PITCH / 2
    axis = np.linspace(-extent, extent, n)
    x, y = np.meshgrid(axis, axis)
    verts = np.stack((x, y, z), axis=-1).reshape((-1, 3)).tolist()
    cells = np.arange(n * n).reshape(n, n)
    faces = (
        np.stack(
            (cells[:-1, :-1], cells[:-1, 1:], cells[1:, 1:], cells[1:, :-1]), axis=-1
        )
        .reshape((-1, 4))
        .tolist()
    )
    if back is not None:
        boundary = np.concatenate(
            [cells[0, :], cells[1:, -1], cells[-1, -2::-1], cells[-2:0:-1, 0]]
        )
        start = len(verts)
        verts.extend([(verts[idx][0], verts[idx][1], back) for idx in boundary])
        center = len(verts)
        verts.append((0, 0, back))
        for i, v in enumerate(boundary):
            j = (i + 1) % len(boundary)
            faces.extend(
                [
                    (int(boundary[j]), int(v), start + i, start + j),
                    (center, start + j, start + i),
                ]
            )
    if reverse:
        faces = [tuple(reversed(face)) for face in faces]
    obj = art.mesh_object(group, name, verts, faces, mat)
    if back is not None:
        # Preserve sharp vertical plate edges while smoothing the cut surface.
        flags = np.zeros(len(faces), dtype=np.bool_)
        flags[: (n - 1) ** 2] = True
        obj.data.polygons.foreach_set("use_smooth", flags)
        obj.data.update()
    return obj


def add_keys(obj, states):
    obj.shape_key_add(name="Flat paper")
    n = len(obj.data.vertices)
    positions = np.empty(3 * n, dtype=np.float32)
    obj.data.vertices.foreach_get("co", positions)
    for fraction, height in states[1:]:
        frame = 20 + round(40 * fraction)
        key = obj.shape_key_add(name=f"Stroke {fraction:.0%}")
        positions[2::3] = height.ravel()
        key.data.foreach_set("co", positions)
        for f, v in [(frame - 4, 0), (frame, 1), (frame + 4, 0)]:
            key.value = v
            key.keyframe_insert(data_path="value", frame=f)
    action = obj.data.shape_keys.animation_data.action
    action.name = "Constrained paper displacement"
    for curve in action.fcurves:
        for key in curve.keyframe_points:
            key.interpolation = "LINEAR"


def check_tool_mesh(punch, die, pitch, paper_mm):
    # Nearest point on the triangulated female surface, independent of the
    # height-array offset algorithm used to generate that die.
    tree = BVHTree.FromObject(die, bpy.context.evaluated_depsgraph_get())
    n = punch.shape[0]
    axis = (np.arange(n) - (n - 1) / 2) * pitch
    # Skip only the perimeter where the back and vertical walls meet the face.
    minimum = float("inf")
    count = 0
    for i in range(1, n - 1):
        for j in range(1, n - 1):
            distance = tree.find_nearest((axis[j], axis[i], punch[i, j]))[3]
            minimum = min(minimum, distance)
            count += 1
    if minimum < paper_mm:
        raise ValueError(
            f"Tool clearance {minimum:.4f} mm is too small for {paper_mm:.4f} mm paper"
        )
    return {
        "nearest_triangle_clearance_min_mm": round(minimum, 6),
        "clearance_points_checked": count,
    }


def render(scene, path):
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True, scene=scene.name)


def sculpture_surfaces(collection):
    if collection.hide_render:
        return
    for obj in collection.objects:
        if not obj.hide_render and obj.type in {
            "MESH",
            "CURVE",
            "SURFACE",
            "FONT",
            "META",
        }:
            yield obj
    for child in collection.children:
        yield from sculpture_surfaces(child)


def project_sculpture(objects):
    # An object disabled in the viewport may otherwise return its base mesh,
    # silently dropping a render-visible Boolean or other modifier. Include
    # hidden dependencies during evaluation and restore the editable scene.
    disabled = [
        item
        for group in (bpy.data.collections, bpy.data.objects)
        for item in group
        if item.hide_viewport
    ]
    try:
        for item in disabled:
            item.hide_viewport = False
        bpy.context.view_layer.update()
        return tools.sample_master(objects, bpy.context.evaluated_depsgraph_get())
    finally:
        for item in disabled:
            item.hide_viewport = True


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--out", type=Path, required=True)
    args.add_argument("--depth-mm", type=float, default=0.28)
    args.add_argument("--paper-mm", type=float, default=tools.PAPER_MM)
    args.add_argument("--skip-renders", action="store_true")
    args.add_argument(
        "--master",
        type=Path,
        help="Read the editable Crest sculpture collection from a .blend file.",
    )
    args.add_argument(
        "--check-only",
        action="store_true",
        help="Check one setting and omit studio files and depth sweep.",
    )
    options = args.parse_args(sys.argv[sys.argv.index("--") + 1 :])
    if not 0 < options.depth_mm <= 1 or not 0.04 <= options.paper_mm <= 0.35:
        args.error(
            "Expected a positive relief up to 1 mm and paper caliper 0.04–0.35 mm."
        )
    out = options.out.resolve()
    if (
        options.master
        and not options.check_only
        and options.master.resolve() == (out / "crest.blend").resolve()
    ):
        args.error("Choose an output directory separate from the input crest.blend.")
    out.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    master = bpy.context.scene
    master.name = "01 • Editable crest master"
    setup_scene(master)
    if options.master:
        with bpy.data.libraries.load(str(options.master.resolve()), link=False) as (
            source,
            target,
        ):
            if "Crest sculpture" not in source.collections:
                raise ValueError(
                    "The input .blend must contain the collection 'Crest sculpture'."
                )
            target.collections = ["Crest sculpture"]
        root = target.collections[0]
        master.collection.children.link(root)
        # A mesh can be linked through multiple collections. Hidden cutters
        # stay in the dependency graph without contributing their own faces.
        objects = list(dict.fromkeys(sculpture_surfaces(root)))
    else:
        objects = art.make_crest(master)
    raw = project_sculpture(objects)
    original_peak = float(raw.max())
    if not np.isfinite(original_peak) or original_peak <= 0:
        raise ValueError("The master has no positive relief inside the working area.")
    if np.any(raw[[0, -1], :]) or np.any(raw[:, [0, -1]]):
        raise ValueError(
            "The master intersects the boundary of the 34 mm working area."
        )
    calibrated = tools.write_height(out / "crest-depth-16.png", raw / original_peak)
    profile = tools.shoulder(calibrated)
    tool_profile = tools.write_height(out / "die-depth-16.png", profile)
    board = art.material("Plaster ground", (0.52, 0.52, 0.52), 0, 0.82)
    floor(master, -0.24, board)
    studio(master, (0, -9, 76), (0, 0, 0), 36)
    master["Height map white (mm)"] = original_peak
    master["Pixel spacing (mm)"] = tools.PITCH
    press = bpy.data.scenes.new("02 • Embosser stroke")
    bpy.context.window.scene = press
    setup_scene(press)
    tool_metal = art.material("Satin tool metal", (0.34, 0.34, 0.34), 0.6, 0.38)
    paper = art.material("Uncoated writing paper", (0.82, 0.82, 0.82), 0, 0.78)
    g = art.collection(press, "Matched tooling • registered in working position")
    h = options.depth_mm * tool_profile
    cavity, states, travel = tools.paper_contact(
        h, options.paper_mm, tools.ALLOWANCE_MM
    )
    positive = grid_object(
        g, "Positive punch • rises from below", h, tool_metal, back=-2.5
    )
    negative = grid_object(
        g,
        "Negative die • cavity faces down",
        cavity,
        tool_metal,
        back=2.9,
        reverse=True,
    )
    ng = art.collection(press, "Paper • animated contact solution")
    sheet = grid_object(ng, "Paper midsurface", states[0][1], paper)
    add_keys(sheet, states)
    mod = sheet.modifiers.new("Paper caliper", "SOLIDIFY")
    mod.thickness = options.paper_mm
    mod.offset = 0
    bpy.context.view_layer.update()
    validation = check_tool_mesh(h, negative, tools.PITCH, options.paper_mm)
    measured = (
        tools.assess(
            h,
            cavity,
            states[-1][1],
            options.paper_mm,
            edited_master=bool(options.master),
        )
        | validation
    )
    if options.check_only:
        measured["model_peak_z_mm"] = round(original_peak, 6)
        measured["sample_pitch_mm"] = tools.PITCH
        (out / "measurements.json").write_text(json.dumps(measured, indent=2) + "\n")
        if measured["design_failures"]:
            raise ValueError("; ".join(measured["design_failures"]))
        return
    # Exploded approach, then controlled displacement. The final frame holds a
    # loaded sheet; no post-release behaviour is assumed.
    for obj, frames in [
        (positive, [(1, -5), (20, -travel), (60, 0)]),
        (negative, [(1, 7), (20, 0), (60, 0)]),
    ]:
        for f, z in frames:
            obj.location.z = z
            obj.keyframe_insert(data_path="location", frame=f)
        for fc in obj.animation_data.action.fcurves:
            for key in fc.keyframe_points:
                key.interpolation = "LINEAR"
    press.frame_start = 1
    press.frame_end = 60
    press.render.fps = 15
    for name, f in [("Open", 1), ("Sheet captured", 20), ("Full closure", 60)]:
        press.timeline_markers.new(name, frame=f)
    press.frame_set(1)
    studio(press, (36, -51, 31), (0, 0, 1), 59)
    proof = bpy.data.scenes.new("03 • Paper at full closure")
    bpy.context.window.scene = proof
    setup_scene(proof)
    pg = art.collection(proof, "Loaded paper")
    final_sheet = states[-1][1]
    face = grid_object(
        pg,
        "Embossed paper • upper face",
        tools.outward(final_sheet, options.paper_mm / 2),
        paper,
    )
    floor(proof, options.paper_mm - 0.001, paper)
    studio(proof, (0, -6, 77), (0, 0, 0.1), 35, paper=True)
    faces = bpy.data.scenes.new("04 • Opposed die faces")
    setup_scene(faces)
    die_group = art.collection(faces, "Tool faces turned toward viewer")
    for source, x, turn in [(positive, -18.8, False), (negative, 18.8, True)]:
        duplicate = bpy.data.objects.new(source.name, source.data)
        die_group.objects.link(duplicate)
        duplicate.location = (x, 0, 0.42 if turn else 0)
        if turn:
            duplicate.rotation_euler.y = pi
    floor(faces, -3, board)
    studio(faces, (0, -10, 100), (0, 0, 0), 78)
    faces.render.resolution_x = 1250
    faces.render.resolution_y = 660
    report = {
        "blender": bpy.app.version_string,
        "crest_master_objects": len(objects),
        "model_peak_z_mm": round(original_peak, 6),
        "field_mm": tools.FIELD_MM,
        "map_grid": tools.GRID,
        "sample_pitch_mm": tools.PITCH,
        "paper_caliper_mm": options.paper_mm,
        "added_normal_clearance_mm": tools.ALLOWANCE_MM,
        "shoulder_gaussian_sigma_mm": tools.SHOULDER_MM,
        "actual_setting": measured,
        "stroke": [
            {
                "fraction": round(fraction, 2),
                "punch_tip_above_flat_mm": round(
                    float(h.max()) - (1 - fraction) * travel, 5
                ),
                "sheet_rise_mm": round(float(height.max()) - options.paper_mm / 2, 5),
            }
            for fraction, height in states
        ],
        "depth_sweep": [],
    }
    for depth in sorted({0.14, options.depth_mm, 0.42}):
        if depth == options.depth_mm:
            report["depth_sweep"].append(measured)
            continue
        candidate = tool_profile * depth
        other, snapshots, _ = tools.paper_contact(
            candidate, options.paper_mm, tools.ALLOWANCE_MM
        )
        report["depth_sweep"].append(
            tools.assess(
                candidate,
                other,
                snapshots[-1][1],
                options.paper_mm,
                edited_master=bool(options.master),
            )
        )
    (out / "measurements.json").write_text(json.dumps(report, indent=2) + "\n")
    if measured["design_failures"]:
        raise ValueError("; ".join(measured["design_failures"]))
    print(json.dumps(report, indent=2), flush=True)
    note = bpy.data.texts.new("Read me • dimensions and simulation")
    note.write(
        "Use the scene menu for the editable sculpt, closing dies, or pressed paper.\n"
        "The master is sculpted geometry. A top-down ray measures each pixel in millimetres.\n"
        "Frame 1 opens the press. Frame 60 shows the calculated paper under load.\n"
        "The dies share working coordinates. Their opposed faces register when closed.\n"
        "The sheet solver constrains transverse displacement only. Stock caliper,\n"
        "forming force, permanent set and fibre failure need a physical press test.\n\n"
        + json.dumps(report, indent=2)
    )
    bpy.context.window.scene = proof
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.region_3d.view_distance = 49
                space.region_3d.view_rotation = (
                    proof.camera.rotation_euler.to_quaternion()
                )
                space.region_3d.view_location = (0, 0, 0.6)
                space.region_3d.view_perspective = "ORTHO"
                space.clip_end = 1000
                space.overlay.show_overlays = False
                space.shading.color_type = "MATERIAL"
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "crest.blend"), compress=True)
    if not options.skip_renders:
        for scene, name in [
            (master, "crest-master.png"),
            (proof, "paper-proof.png"),
            (press, "press-open.png"),
            (faces, "die-faces.png"),
        ]:
            render(scene, out / name)
        window = proof.collection.children["Paper light • left window"]
        window.hide_render = True
        for rig, name in [
            ("right rake", "paper-raking.png"),
            ("overhead", "paper-overhead.png"),
        ]:
            light_group = proof.collection.children["Paper light • " + rig]
            light_group.hide_render = False
            render(proof, out / name)
            light_group.hide_render = True
        window.hide_render = False
        # Zoom into the same calculated sheet, retaining its lights and relief.
        full_location = proof.camera.location.copy()
        proof.camera.location.x -= 2.4
        proof.camera.location.y += 5.55
        proof.camera.data.ortho_scale = 24.5
        render(proof, out / "paper-detail.png")
        proof.camera.location = full_location + Vector((-7.6, 10.2, 0))
        proof.camera.data.ortho_scale = 13.0
        render(proof, out / "paper-key.png")


if __name__ == "__main__":
    main()
