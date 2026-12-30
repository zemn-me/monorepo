# Shadwell crest embosser

## Finished 44.2 mm seal

Build the final two-tine key, raven, level wreath, twisted cord, T and S, and shortened key rays with the pinned Blender toolchain.

```sh
pkg=project/im/shadwell/thomas/heraldry/embosser
./sh/bin/bazel build "//$pkg:engraving"
```

The engraving build samples the sculpture directly at 1024 × 1024. Both linear 16-bit greyscale PNGs use the same working orientation and cover 48.94140625 mm including the flat margin. Black is zero and white is 0.28 mm.

- `engraving/depth-16.png` measures the positive punch. The twisted cord peaks at 0.18 mm and the rays at 0.09 mm.
- `engraving/counterdie-depth-16.png` measures recess depth from the flat die face, including the shoulder offsets for the paper and working clearance. The image is unmirrored.

`engraving/paper.png` shows the simulated impression. Open `engraving/seal.blend` to inspect the pressed sheet, the sculpture and the matched die faces. `engraving/dimensions.json` reports the paper slope and the minimum measured clearance between the tools. The two initials and the dashes from the Time Eye loading animation are editable millimetre outlines and centre lines in `seal-layout.svg`. The Blender build rounds the relief and masks it against the crest, cord and letter halos.

Build `:engraving_light_study` for a full light orbit in MP4, or `:engraving_gif` on macOS and Linux for the looping GIF. Both are generated from the finished sheet.

## Crest workshop

The editable Blender master depicts the raven holding a key above the gateway and wreath. The portcullis is raised. The crest is approximately 30 mm tall on a 34 mm square working area. All scene coordinates are in millimetres.

Build the scene, projections, die faces and proof with `./sh/bin/bazel build //project/im/shadwell/thomas/heraldry/embosser:embosser`. Run `./sh/bin/bazel test //project/im/shadwell/thomas/heraldry/embosser/...` for the depth sweep, aperture, tool-clearance and PNG tests.

For an independent build, pass an absolute output directory to the pinned Blender launcher.

```sh
pkg=project/im/shadwell/thomas/heraldry/embosser
./sh/bin/blender --background --factory-startup --python-exit-code 1 \
  --python "$PWD/$pkg/build.py" -- --out /tmp/crest
```

To use hand edits, save the edited `Crest sculpture` collection in a Blender file. Append `--master /absolute/path/to/edited.blend` to the command. Use a separate output directory to retain the original. The optional `--depth-mm` and `--paper-mm` arguments change the punch travel amplitude and stock caliper respectively. Use `--check-only` to check a single design setting, or `--skip-renders` to save the scene and measurements without studio images.

The file opens on the monochrome loaded-paper proof. The main proof, bird detail and key detail use a broad left window. The right-hand raking and overhead proofs hold the full-crest camera and pressed sheet fixed. Choose a light collection in the paper scene to inspect each setup. For the stroke, choose **02 • Embosser stroke** in the scene menu. Scrub frames 1–60 to close the dies. The scene menu also contains the editable plaster master and both die faces side by side. Build `:paper_light_study` in the same package for a four-second loop of the fixed paper surface under moving light.

With an imported master, the working-area, slope and tool-clearance limits still apply. The feature probes use coordinates from the original sketch. Check `original_landmark_warnings` in the measurements and inspect moved features on the paper proof.

The projection reads evaluated mesh and curve surfaces from render-visible objects and collections. Hidden Boolean cutters can shape visible objects. For hand edits, realize instances and use the same modifier settings for the viewport and the render before projecting.

## Circular border proofs

The selected design is the **twisted cord**. Its two strands echo the wreath beneath the gateway. The proof measures approximately 44.2 mm across with 0.12 mm of border relief around the 0.28 mm crest.

Build the three full-size impressions and their dimensions with the pinned Blender toolchain.

```sh
pkg=project/im/shadwell/thomas/heraldry/embosser
./sh/bin/bazel build "//$pkg:circle_studies"
proofs="$(./sh/bin/bazel info bazel-bin)/$pkg/borders"
```

The output directory contains `twisted-cord.png`, `double-ring.png`, `pearled.png` and `dimensions.json`. On macOS, run `swift "$pkg/border_sheet.swift" "$proofs" /tmp/circular-borders.png` to assemble `circular-borders.png` from the three impressions with their matching rim details.

## From sculpture to paper

1. The master contains individually editable mesh and curve objects for the plumage, key, pierced wall, raised grille and two strands of the wreath.
2. Orthographic rays intersect the evaluated meshes from the front. The linear 16-bit PNG stores the highest surface above the reference plane in each sample. Black is the plane, white is the measured master peak in `measurements.json`, and the top row is positive Y. Pixel centres span 34 mm from first to last.
3. The die workflow rounds the projected shoulders with a 0.12 mm Gaussian and scales the peak to the requested emboss height. The second 16-bit PNG stores this tool profile. The lower punch and upper cavity have opposing working faces, registered in the same XY coordinates. An offset envelope accounts for paper thickness and a small working allowance. The model includes the dies and their closing stroke. Mounting and the lever linkage are press-specific.
4. Frames 1–20 position the tools around a flat sheet. Frames 20–60 drive the lower punch up against the stationary cavity. At ten forming increments, a height-only sheet model relaxes bending and membrane terms between the two contact surfaces. Sheet thickness is measured normal to the surface using sampled offsets. Frame 60 and the paper proof represent the sheet **under load**.
5. A separate nearest-triangle check measures clearance on the actual female mesh. The sweep compares 0.14, 0.28 and 0.42 mm relief. A 30° slope ceiling and local contrast floors of 0.025–0.100 mm are design targets for comparing these geometries. The open passage, key bow and notch between the two key teeth have a 0.015 mm residual-rise limit.

The default caliper of 0.105 mm and 0.007 mm working allowance are assumptions. The model holds points fixed in the paper plane and estimates geometric extension. It has no measured fibre properties, press compliance, load curve, fracture or springback model. A test impression on the intended stock establishes the actual usable depth. The digital die faces have no maker-specific mount or machining allowance.
