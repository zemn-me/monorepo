import { doorway } from './doorway.js';
import { shell } from './room-dimensions.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

type Point = [number, number, number];

export function lampFlex(workshop: SceneWorkshop, points: Point[]) {
	const route = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)));
	workshop.mesh(
		new T.TubeGeometry(route, points.length * 6, 0.004, 8, false),
		workshop.black,
		0,
		0,
		0
	);
}

const entryCircuits = {
	ceiling: 'Ceiling light switch',
	gallery: 'Gallery lighting switch',
	instruments: 'Panel light switch',
	accelerometer: 'Accelerometer light switch',
} as const;

export type EntryCircuit = keyof typeof entryCircuits;

export function entryLightSwitch(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	parent: T.Object3D,
	circuit: EntryCircuit,
	setPower: (on: boolean) => void
) {
	const slot = Object.keys(entryCircuits).indexOf(circuit);
	const latchCasing = doorway.x + doorway.casingWidth / 2;
	wallSwitch(workshop, targets, parent,
		[latchCasing + 0.13 + slot * 0.105, 1.23, shell.north],
		Math.PI, entryCircuits[circuit], setPower);
}

/** A surface-mounted brass plate. Local +Z points out into the room. */
export function wallSwitch(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	parent: T.Object3D,
	position: Point,
	yaw: number,
	name: string,
	setPower: (on: boolean) => void,
	withPlug = false
) {
	const plate = new T.Group();
	parent.add(plate);
	plate.name = name;
	plate.position.set(...position);
	plate.rotation.y = yaw;
	function part(
		geometry: T.BufferGeometry,
		material: T.Material,
		x: number,
		y: number,
		z: number
	) {
		const mesh = new T.Mesh(geometry, material);
		mesh.position.set(x, y, z);
		plate.add(mesh);
		return mesh;
	}
	const width = withPlug ? 0.16 : 0.09;
	part(new T.BoxGeometry(width, 0.113, 0.022), workshop.dark, 0, 0, 0.011);
	part(
		new T.BoxGeometry(width - 0.007, 0.106, 0.006),
		workshop.brass,
		0,
		0,
		0.025
	);
	const x = withPlug ? -0.036 : 0;
	const boss = part(
		new T.CylinderGeometry(0.029, 0.033, 0.017, 24),
		workshop.black,
		x,
		0,
		0.036
	);
	boss.rotation.x = Math.PI / 2;
	const lever = part(
		new T.CapsuleGeometry(0.008, 0.029, 4, 12),
		workshop.brass,
		x,
		0,
		0.048
	);
	lever.geometry.translate(0, 0.019, 0);
	let on = true;
	function toggle() {
		on = !on;
		lever.rotation.x = on ? 2.35 : 0.79;
		setPower(on);
	}
	lever.rotation.x = 2.35;
	for (const mesh of plate.children) {
		mesh.userData.pressSwitch = toggle;
		targets.push(mesh);
	}
	if (withPlug) {
		const plug = part(
			new T.CylinderGeometry(0.027, 0.03, 0.039, 24),
			workshop.black,
			0.036,
			0,
			0.046
		);
		plug.rotation.x = Math.PI / 2;
	}
	return plate.localToWorld(new T.Vector3(0.036, -0.02, 0.054)).toArray();
}
