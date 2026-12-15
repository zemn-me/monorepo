import * as T from 'three';
import { buildDoorHandle } from './door-handle.js';
import type { SceneWorkshop } from './scene-workshop.js';

const width = 0.92,
	height = 2.16,
	undercut = 0.003,
	clearance = 0.003,
	lining = 0.025;
const saddleHeight = 0.012;
export const doorway = {
	x: -1.03,
	openingWidth: width + 2 * (clearance + lining),
	openingHeight: saddleHeight + undercut + height + clearance + lining,
};

export function buildDoorway(
	{ scene, timber, dark, trim, brass, cube, box }: SceneWorkshop,
	targets: T.Object3D[]
) {
	const door = new T.Group();
	door.position.set(doorway.x - 0.45, saddleHeight + undercut, 3.13);
	scene.add(door);
	const half = width / 2 + clearance,
		head = doorway.openingHeight - lining;
	// Deep jambs bridge the setback to the plaster. Rebated stops back the
	// working clearance with timber on all three edges of the closed leaf.
	for (const side of [-1, 1]) {
		box(
			trim,
			doorway.x + side * (half + lining / 2),
			head / 2,
			3.287,
			lining,
			head,
			0.36
		);
		box(
			dark,
			doorway.x + side * (half - 0.006),
			head / 2,
			3.18,
			0.012,
			head,
			0.03
		);
		box(
			trim,
			doorway.x + side * (half + 0.04),
			head / 2,
			3.125,
			0.08,
			head,
			0.04
		);
	}
	box(
		trim,
		doorway.x,
		head + lining / 2,
		3.287,
		doorway.openingWidth,
		lining,
		0.36
	);
	box(dark, doorway.x, head - 0.006, 3.18, 2 * half - 0.024, 0.012, 0.03);
	box(trim, doorway.x, head + 0.04, 3.125, 2 * (half + 0.08), 0.08, 0.04);
	// A low saddle fills the opening beneath the door. Its bevels meet the
	// boards on either side and leave three millimetres under the moving leaf.
	const section = new T.Shape();
	section.moveTo(-0.18, 0);
	section.lineTo(-0.15, saddleHeight);
	section.lineTo(0.065, saddleHeight);
	section.lineTo(0.095, 0);
	section.closePath();
	const saddle = new T.Mesh(
		new T.ExtrudeGeometry(section, {
			depth: 2 * half,
			bevelEnabled: false,
		}),
		timber
	);
	saddle.name = 'Bevelled timber threshold';
	saddle.rotation.y = Math.PI / 2;
	saddle.position.set(doorway.x - half, 0, 3.13);
	scene.add(saddle);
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
