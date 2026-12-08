"""Render the loaded sheet with the light travelling around the crest."""

from math import atan2, cos, hypot, pi, radians, sin
from pathlib import Path
import sys

import bpy
from mathutils import Vector


scene = bpy.data.scenes["03 • Paper at full closure"]
orbit = "--orbit" in sys.argv[sys.argv.index("--") + 1 :]
lamp = scene.objects["Broad side window" if orbit else "Paper proof • raking daylight"]
for group in scene.collection.children:
    if group.name.startswith("Paper light • "):
        group.hide_render = group != lamp.users_collection[0]
base_x, base_y, elevation = lamp.location
radius = hypot(base_x, base_y)
initial = atan2(base_y, base_x)
scene.frame_end = 48 if orbit else 60
for frame in range(1, scene.frame_end + 1):
    phase = 2 * pi * (frame - 1) / scene.frame_end
    azimuth = initial + (phase if orbit else radians(136) * (1 - cos(phase)) / 2)
    position = Vector((radius * cos(azimuth), radius * sin(azimuth), elevation))
    if orbit:
        lamp.location = position
        lamp.keyframe_insert(data_path="location", frame=frame)
    # Keep the Euler angles continuous when the light passes through due west.
    lamp.rotation_euler = (
        (-position).to_track_quat("-Z", "Y").to_euler("XYZ", lamp.rotation_euler)
    )
    lamp.keyframe_insert(data_path="rotation_euler", frame=frame)

if orbit:
    scene.render.fps = 25
    scene.render.fps_base = 3
    scene.render.resolution_x = scene.render.resolution_y = 520
    scene.render.use_persistent_data = True
    scene.cycles.samples = 20
    scene.cycles.seed = 41
else:
    scene.render.fps = 15
    scene.render.resolution_percentage = 80
    scene.cycles.samples = 24
scene.render.image_settings.file_format = "FFMPEG"
scene.render.image_settings.color_mode = "RGB"
scene.render.ffmpeg.format = "MPEG4"
scene.render.ffmpeg.codec = "H264"
scene.render.ffmpeg.constant_rate_factor = "HIGH"
scene.render.filepath = str(Path(sys.argv[-1]).resolve())
scene.frame_set(1)
bpy.ops.render.render(animation=True, scene=scene.name)
