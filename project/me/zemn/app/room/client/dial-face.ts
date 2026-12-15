import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

const viewport = new T.Vector4();
const modelView = new T.Matrix4();

/** Repaint the original lettering when a flat instrument occupies more screen pixels. */
export function dialFace(
	workshop: SceneWorkshop, width: number, height: number,
	paint: Parameters<SceneWorkshop['surface']>[2]
) {
	const textureAt = (scale: number) => workshop.surface(width, height, paint, scale).texture;
	const ink = workshop.mat(0xffffff, { map: textureAt(1) });
	let scale = 1;
	ink.onBeforeRender = (renderer, _scene, camera, geometry, object) => {
		if (!(camera instanceof T.PerspectiveCamera)) return;
		if (!geometry.boundingBox) geometry.computeBoundingBox();
		const bounds = geometry.boundingBox!;
		const w = bounds.max.x - bounds.min.x, h = bounds.max.y - bounds.min.y;
		modelView.multiplyMatrices(camera.matrixWorldInverse, object.matrixWorld);
		const m = modelView.elements;
		// These XY faces are centred on their origin. At a slant, size the type
		// for the nearer edge; the centre can be many centimetres farther away.
		const depth = Math.max(camera.near, -m[14] - (w * Math.abs(m[2]) + h * Math.abs(m[6])) / 2);
		renderer.getCurrentViewport(viewport);
		const pixelsPerMetre = viewport.w * camera.projectionMatrix.elements[5] / (2 * depth);
		const demand = pixelsPerMetre * Math.max(
			w * Math.hypot(m[0], m[1], m[2]) / width,
			h * Math.hypot(m[4], m[5], m[6]) / height
		);
		// Separate promotion and demotion thresholds avoid repeated canvas
		// uploads while the reader's head rests near a distance boundary.
		if (demand <= scale && (scale === 1 || demand > scale / 3)) return;
		const limit = Math.min(2048, renderer.capabilities.maxTextureSize) / Math.max(width, height);
		const next = Math.min(limit, 2 ** Math.ceil(Math.log2(Math.max(1, demand))));
		if (next === scale) return;
		const old = ink.map!;
		ink.map = textureAt(next);
		old.dispose();
		scale = next;
	};
	return ink;
}
