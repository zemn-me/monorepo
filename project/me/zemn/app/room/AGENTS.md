Keep render previews out of version control. If a draft PR needs screenshots, attach them to its description and refresh or remove them when the scene changes.

Draw procedural artwork through the workshop’s `surface(width, height, paint)` in logical coordinates. The renderer can replay the painter at another resolution. Keep its artwork stable across repaints and use `redraw()` when its contents change.
