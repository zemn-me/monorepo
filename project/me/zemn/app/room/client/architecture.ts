import { buildPictureRail } from './picture-rail.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
import { buildDoorHandle } from './door-handle.js';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildArchitecture(
	workshop: SceneWorkshop,
	floorMap: T.Texture,
	targets: T.Object3D[]
) {
	const {
		scene,
		mat,
		timber,
		dark,
		trim,
		green,
		panelGreen,
		cream,
		brass,
		cube,
		box,
	} = workshop;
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
	box(green, 0, 1.75, 3.4, 7.8, 3.5, 0.13);
	for (const [x, y, w, h] of [
		[-3.58, 1.75, 0.64, 3.5],
		[1.53, 1.75, 4.74, 3.5],
		[-2.05, 0.45, 2.42, 0.9],
		[-2.05, 3.32, 2.42, 0.36],
	] as const)
		box(green, x, y, -3.4, w, h, 0.14);
	for (const z of [-3.29, 3.29]) {
		box(panelGreen, 0, 0.46, z, 7.75, 0.92, 0.08);
		for (let j = -4; j <= 4; j++)
			box(
				green,
				j * 0.88,
				0.46,
				z - Math.sign(z) * 0.05,
				0.055,
				0.78,
				0.04
			);
		for (const [y, h, depth, m] of [
			[0.1, 0.18, 0.13, trim],
			[0.92, 0.075, 0.16, trim],
			[3.39, 0.13, 0.2, cream],
			[3.29, 0.055, 0.15, cream],
		] as const)
			box(m, 0, y, z, 7.8, h, depth);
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
		for (const [y, h, d, m] of [
			[0.1, 0.18, 0.13, trim],
			[0.92, 0.075, 0.16, trim],
			[3.39, 0.14, 0.19, cream],
			[3.29, 0.05, 0.15, cream],
		] as const)
			box(m, x, y, 0, d, h, 6.72);
	}
	buildPictureRail(workshop);
	// The joinery projects 38 mm from the plaster. Rails butt against the stiles.
	const sashZ = -3.352,
		sillY = 0.91,
		sillHeight = 0.09;
	for (let i = 0; i <= 4; i++)
		box(
			cream,
			-3.27 + i * 0.61,
			0.91 + 1.5 * 0.745,
			sashZ,
			i === 0 || i === 4 ? 0.095 : 0.041,
			3 * 0.745 + 0.1,
			0.12
		);
	for (let col = 0; col < 4; col++) {
		const left = -3.27 + col * 0.61 + (col === 0 ? 0.095 : 0.041) / 2;
		const right =
			-3.27 + (col + 1) * 0.61 - (col === 3 ? 0.095 : 0.041) / 2;
		for (let row = 0; row <= 3; row++) {
			box(
				cream,
				(left + right) / 2,
				0.91 + row * 0.745,
				sashZ,
				right - left,
				row === 0 || row === 3 ? 0.1 : 0.044,
				0.12
			);
		}
	}
	box(timber, -2.05, sillY, -3.26, 2.68, sillHeight, 0.39);
	const door = new T.Group();
	door.position.set(-1.48, 0.015, 3.13);
	scene.add(door);
	for (const x of [-1.54, -0.51]) box(trim, x, 1.11, 3.16, 0.08, 2.22, 0.14);
	box(trim, -1.026, 2.24, 3.16, 1.12, 0.09, 0.14);
	function doorPanel(
		material: T.Material,
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		d: number
	) {
		const part = new T.Mesh(cube, material);
		part.position.set(x, y, z);
		part.scale.set(w, h, d);
		door.add(part);
		return part;
	}
	doorPanel(timber, 0.45, 1.08, 0, 0.92, 2.16, 0.07);
	for (const x of [0.245, 0.655])
		for (const y of [0.55, 1.58])
			doorPanel(dark, x, y, -0.041, 0.33, 0.83, 0.025);
	const handle = buildDoorHandle(brass);
	// A 60 mm latch backset puts the entire rose on the flat latch stile.
	handle.position.set(0.85, 1.05, -0.035);
	door.add(handle);
	door.traverse(part => {
		if (!(part instanceof T.Mesh)) return;
		part.userData.action = 'leave';
		targets.push(part);
	});
}
