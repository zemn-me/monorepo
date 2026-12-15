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
	const { scene, mat, timber, trim, green, panelGreen, cream, box } =
		workshop;
	// Plaster, painted wainscot, cornice and exposed casement in a complete shell.
	box(
		soundsLike(mat(0xbaa180, { map: floorMap }), 'wood'),
		0,
		-0.06,
		0,
		7.8,
		0.12,
		6.8
	);
	box(cream, 0, 3.55, 0, 7.8, 0.12, 6.8);
	box(green, -3.9, 1.75, 0, 0.14, 3.5, 6.8);
	box(green, 3.9, 1.75, 0, 0.14, 3.5, 6.8);
	// The jambs line a rough opening through the north wall.
	const left = doorway.x - doorway.openingWidth / 2,
		right = doorway.x + doorway.openingWidth / 2;
	for (const [start, end] of [
		[-3.9, left],
		[right, 3.9],
	] as const)
		box(green, (start + end) / 2, 1.75, 3.4, end - start, 3.5, 0.13);
	box(
		green,
		doorway.x,
		(3.5 + doorway.openingHeight) / 2,
		3.4,
		doorway.openingWidth,
		3.5 - doorway.openingHeight,
		0.13
	);
	for (const [x, y, w, h] of [
		[-3.58, 1.75, 0.64, 3.5],
		[1.53, 1.75, 4.74, 3.5],
		[-2.05, 0.45, 2.42, 0.9],
		[-2.05, 3.32, 2.42, 0.36],
	] as const)
		box(green, x, y, -3.4, w, h, 0.14);
	const endWallTrimZ = 3.29;
	for (const z of [-endWallTrimZ, endWallTrimZ]) {
		function wallBoard(
			m: T.MeshStandardMaterial,
			y: number,
			w: number,
			h: number,
			d: number
		) {
			if (z < 0 || y > doorway.openingHeight) {
				box(m, 0, y, z, w, h, d);
				return;
			}
			for (const [start, end] of [
				[-w / 2, doorway.x - doorway.casingWidth / 2],
				[doorway.x + doorway.casingWidth / 2, w / 2],
			] as const)
				box(m, (start + end) / 2, y, z, end - start, h, d);
		}
		wallBoard(panelGreen, 0.46, 7.75, 0.92, 0.08);
		for (let j = -4; j <= 4; j++) {
			if (z > 0 && j * 0.88 > left && j * 0.88 < right) continue;
			box(
				green,
				j * 0.88,
				0.46,
				z - Math.sign(z) * 0.05,
				0.055,
				0.78,
				0.04
			);
		}
		for (const [y, h, depth, m] of [
			[0.1, 0.18, 0.13, trim],
			[0.92, 0.075, 0.16, trim],
			[3.39, 0.13, 0.2, cream],
			[3.29, 0.055, 0.15, cream],
		] as const)
			wallBoard(m, y, 7.8, h, depth);
	}
	for (const x of [-3.8, 3.8]) {
		box(panelGreen, x, 0.47, 0, 0.08, 0.94, 6.7);
		for (let i = -3; i <= 3; i++)
			box(
				green,
				x - Math.sign(x) * 0.05,
				0.47,
				i * 0.9,
				0.04,
				0.8,
				0.055
			);
		// The side runs butt against the inner face of each end-wall moulding.
		for (const [y, h, d, endDepth, m] of [
			[0.1, 0.18, 0.13, 0.13, trim],
			[0.92, 0.075, 0.16, 0.16, trim],
			[3.39, 0.14, 0.19, 0.2, cream],
			[3.29, 0.05, 0.15, 0.15, cream],
		] as const)
			box(m, x, y, 0, d, h, 2 * endWallTrimZ - endDepth);
	}
	buildPictureRail(workshop);
	box(timber, -2.05, 0.91, -3.26, 2.68, 0.09, 0.39);
	buildDoorway(workshop, targets);
}
