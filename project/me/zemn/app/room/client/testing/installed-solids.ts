import type { SceneWorkshop } from '../scene-workshop.js';

// Inspect each installed solid at placement, before the renderer batches it.
// The workshop reuses its transform, so observers must copy any matrix they keep.
export function observeInstalledSolids(workshop: SceneWorkshop, observe: SceneWorkshop['furniture']['add']) {
	const record = workshop.furniture.add;
	workshop.furniture.add = (geometry, material, matrix) => {
		observe(geometry, material, matrix);
		record(geometry, material, matrix);
	};
}
