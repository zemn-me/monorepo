"""Exercise the actual Cycles render backend inside a Bazel build action."""

import os
import sys
from pathlib import Path

import bpy

sys.path.insert(0, str(Path(__file__).resolve().parent))
from cycles_scene import render_cycles, select_device

scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.render.resolution_x = scene.render.resolution_y = 64
scene.render.resolution_percentage = 100
scene.cycles.samples = 4
scene.cycles.use_denoising = False
os.environ["ROOM_CYCLES_DEVICE"] = "CPU"
select_device(scene)
assert scene.cycles.device == "CPU"
del os.environ["ROOM_CYCLES_DEVICE"]
select_device(scene)
prefs = bpy.context.preferences.addons["cycles"].preferences
if sys.platform == "darwin" and any(d.type == "METAL" for d in prefs.get_devices_for_type("METAL")):
    assert scene.cycles.device == "GPU"
    assert {d.type for d in prefs.devices if d.use} == {"METAL"}
device = scene.cycles.device
render_cycles(scene)
assert scene.cycles.device == device, "Device failed during rendering"
Path(sys.argv[-1]).write_text(device + "\n")
