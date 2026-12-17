import { doorway } from './doorway.js';
import { panelFieldDepth, shell } from './room-dimensions.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

type Point = [number, number, number];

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
function wallSwitch(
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
	return plate;
}

// Corded appliances specify a physical inlet, a socket on the finished
// panelling, and the intervening route. Both switches control one supply.
export function connectAppliance(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	options: {
		socket: { name: string; wall: 'west' | 'east' | 'south' | 'north'; along: number; height: number };
		device: T.Object3D;
		inlet: Point;
		via: (plug: T.Vector3) => Point[];
		setPowered: (powered: boolean) => void;
	}
) {
	const { socket, device, inlet, via, setPowered } = options;
	const mounts = {
		west: { position: [shell.west - panelFieldDepth, socket.height, socket.along], yaw: -Math.PI / 2 },
		east: { position: [shell.east + panelFieldDepth, socket.height, socket.along], yaw: Math.PI / 2 },
		north: { position: [socket.along, socket.height, shell.north - panelFieldDepth], yaw: Math.PI },
		south: { position: [socket.along, socket.height, shell.south + panelFieldDepth], yaw: 0 },
	} satisfies Record<typeof socket.wall, { position: Point; yaw: number }>;
	const mount = mounts[socket.wall];
	let supplied = true, switchedOn = true;
	const plate = wallSwitch(workshop, targets, workshop.scene, mount.position, mount.yaw, socket.name, on => {
		supplied = on;
		setPowered(supplied && switchedOn);
	}, true);
	const plug = new T.Mesh(new T.CylinderGeometry(0.028, 0.03, 0.039, 32), workshop.black);
	plug.name = socket.name + ' plug';
	plug.position.set(0.036, 0, 0.046);
	plug.rotation.x = Math.PI / 2;
	plate.add(plug);
	const boot = new T.Mesh(new T.CylinderGeometry(0.009, 0.006, 0.025, 12), workshop.black);
	boot.name = socket.name + ' cord grip';
	boot.position.set(0.036, -0.035, 0.05);
	plate.add(boot);
	const end = boot.localToWorld(new T.Vector3(0, -0.011, 0));
	const start = device.localToWorld(new T.Vector3(...inlet));
	const points = [start, ...via(end).map(p => new T.Vector3(...p)), end];
	// Round each corner locally so long runs beside the skirting cannot bow
	// through the floor or panelling.
	const route = new T.CurvePath<T.Vector3>();
	let last = start;
	for (let i = 1; i < points.length - 1; i++) {
		const here = points[i]!, before = points[i - 1]!, after = points[i + 1]!;
		const bend = Math.min(0.035, here.distanceTo(before) / 3, here.distanceTo(after) / 3);
		const approach = here.clone().addScaledVector(before.clone().sub(here).normalize(), bend);
		const departure = here.clone().addScaledVector(after.clone().sub(here).normalize(), bend);
		route.add(new T.LineCurve3(last, approach));
		route.add(new T.QuadraticBezierCurve3(approach, here, departure));
		last = departure;
	}
	route.add(new T.LineCurve3(last, end));
	const cord = workshop.mesh(new T.TubeGeometry(route, Math.ceil(route.getLength() / 0.012), 0.004, 8, false),
		workshop.black, 0, 0, 0);
	cord.name = socket.name + ' flex';
	setPowered(true);
	return () => {
		switchedOn = !switchedOn;
		setPowered(supplied && switchedOn);
		return switchedOn;
	};
}
