import { masonryDepth, shell, studyWindows, windowHead, windowSill } from './room-dimensions.js';
import { buildWainscoting } from './wainscoting.js';
import { buildPictureRail } from './picture-rail.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
import { buildDoorway, doorway } from './doorway.js';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildArchitecture(
	workshop: SceneWorkshop,
	floorMap: T.Texture,
	targets: T.Object3D[]
) {
	const { mat, timber, trim, green, cream, box } = workshop;
	const { east, west, south, north, ceiling } = shell;
	const width = west - east, depth = north - south;
	const cx = (east + west) / 2, cz = (south + north) / 2;
	const thickness = 0.14;
	// The two end walls close the corners. Each side wall butts up to their interior faces.
	box(soundsLike(mat(0xbaa180, { map: floorMap }), 'wood'),
		cx, -0.06, cz, width + 2 * thickness, 0.12, depth + 2 * thickness);
	box(cream, cx, ceiling + 0.06, cz, width + 2 * thickness, 0.12, depth + 2 * thickness);
	box(green, east - thickness / 2, ceiling / 2, cz, thickness, ceiling, depth);
	const left = doorway.x - doorway.openingWidth / 2,
		right = doorway.x + doorway.openingWidth / 2;
	for (const [start, end] of [[east - thickness, left], [right, west + thickness]] as const)
		box(green, (start + end) / 2, ceiling / 2, north + thickness / 2,
			end - start, ceiling, thickness);
	box(green, doorway.x, (ceiling + doorway.openingHeight) / 2, north + thickness / 2,
		doorway.openingWidth, ceiling - doorway.openingHeight, thickness);
	buildWainscoting(workshop);
	for (const [y, height, projection] of [
		[ceiling - 0.065, 0.13, 0.18],
		[ceiling - 0.143, 0.026, 0.13],
	] as const) {
		for (const wall of [south, north])
			box(cream, cx, y, wall + (wall === south ? 1 : -1) * projection / 2,
				width, height, projection);
		for (const wall of [east, west])
			box(cream, wall + (wall === east ? 1 : -1) * projection / 2,
				y, cz, projection, height, depth - 2 * projection);
	}
	buildPictureRail(workshop);
	for (const window of studyWindows) {
		const front = window.wall === 'south';
		const centre = front ? window.x : window.z;
		const start = front ? east - thickness : south;
		const end = front ? west + thickness : north;
		const opening = (window.width + 0.06) / 2;
		// Along is measured from the sash centre, inset from the interior plaster.
		function board(material: T.MeshStandardMaterial, along: number, y: number,
			inset: number, width: number, height: number, depth: number) {
			box(material, window.x + (front ? along : -inset), y,
				window.z + (front ? inset : along), width, height, depth, 0, window.yaw);
		}
		const breast = windowSill - 0.055;
		const head = windowHead + 0.013;
		const mid = (start + end) / 2 - centre;
		board(green, mid, breast / 2, -thickness / 2, end - start, breast, thickness);
		board(green, mid, (ceiling + head) / 2, -thickness / 2,
			end - start, ceiling - head, thickness);
		for (const [a, b] of [[start - centre, -opening], [opening, end - centre]] as const)
			board(green, (a + b) / 2, (breast + head) / 2, -thickness / 2,
				b - a, head - breast, thickness);
		// Painted reveals meet the stone mullions at the far end of the wall,
		// as in the panelled recess behind the curtains at Bateman’s.
		const revealDepth = masonryDepth - 0.095;
		const revealHeight = windowHead - windowSill;
		const revealX = window.width / 2 + 0.019;
		const revealY = (windowHead + windowSill) / 2;
		for (const side of [-1, 1]) {
			board(cream, side * revealX, revealY, -revealDepth / 2,
				0.025, revealHeight, revealDepth);
			for (const inset of [-0.028, -revealDepth + 0.028])
				board(cream, side * (revealX - 0.014), revealY, inset,
					0.012, revealHeight - 0.08, 0.027);
			for (const y of [windowSill + 0.057, revealY, windowHead - 0.057])
				board(cream, side * (revealX - 0.014), y, -revealDepth / 2,
					0.012, 0.027, revealDepth - 0.083);
		}
		board(cream, 0, windowHead + 0.006, -revealDepth / 2,
			window.width + 0.016, 0.02, revealDepth);
		// Oak architraves return to the projecting stool and apron.

		const halfCasing = window.width / 2 + 0.052;
		const casingTop = windowHead + 0.026;
		const casingHeight = casingTop - windowSill;
		const jambY = (casingTop + windowSill) / 2;
		for (const side of [-1, 1]) {
			board(timber, side * halfCasing, jambY, 0.038, 0.068, casingHeight, 0.06);
			board(trim, side * (halfCasing + 0.026), jambY, 0.075, 0.014, casingHeight, 0.017);
		}
		board(timber, 0, casingTop + 0.019, 0.038, 2 * halfCasing + 0.068, 0.038, 0.06);
		board(timber, 0, casingTop + 0.043, 0.06, 2 * halfCasing + 0.085, 0.015, 0.034);
		board(timber, 0, windowSill - 0.045, (0.265 - revealDepth) / 2,
			window.width + 0.24, 0.09, 0.265 + revealDepth);
		board(trim, 0, windowSill - 0.127, 0.128, window.width + 0.126, 0.074, 0.078);
		board(trim, 0, windowSill - 0.161, 0.174, window.width + 0.144, 0.019, 0.024);
	}
	buildDoorway(workshop, targets);
}
