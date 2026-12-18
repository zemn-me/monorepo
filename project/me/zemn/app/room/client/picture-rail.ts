import { chimneyBreast, shell as plaster } from './room-dimensions.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// The top bead clears the window head and leaves room for a hook below the cornice.
export const railTop = plaster.ceiling - 0.173;
const beadHeight = 0.046;
export const railBottom = railTop - beadHeight;

export function buildPictureRail({ mesh, cream }: SceneWorkshop) {
	// Sweep the section around four mitred corners. Each ring follows the
	// plaster at a constant offset, including across the head of the window.
	const section = [
		[0, -beadHeight],
		[0.009, -beadHeight],
		[0.012, -0.043],
		[0.012, -0.039],
		[0.008, -0.037],
		[0.008, -0.031],
		[0.011, -0.025],
		[0.019, -0.02],
		[0.024, -0.014],
		[0.025, -0.008],
		[0.023, -0.003],
		[0.019, 0],
		[0.015, -0.001],
		[0.012, -0.004],
		[0.01, -0.013],
		[0, -0.013],
	] as const;
	const positions: number[] = [];
	const indices: number[] = [];
	for (const [depth, dy] of section) {
		const y = railTop + dy;
		positions.push(
			plaster.east + depth,
			y,
			plaster.south + depth,
			plaster.west - depth,
			y,
			plaster.south + depth,
			plaster.west - depth,
			y,
			plaster.north - depth,
			plaster.east + depth,
			y,
			plaster.north - depth
		);
	}
	for (let i = 0; i < section.length - 1; i++) {
		for (let wall = 0; wall < 4; wall++) {
			const a = 4 * i + wall,
				b = 4 * i + ((wall + 1) % 4);
			indices.push(a, b, b + 4, a, b + 4, a + 4);
		}
	}
	const geometry = new T.BufferGeometry();
	geometry.setAttribute(
		'position',
		new T.Float32BufferAttribute(positions, 3)
	);
	geometry.setIndex(indices);
	geometry.computeVertexNormals();
	mesh(geometry, cream, 0, 0, 0).name = 'Picture rail';
}

// Eyes are specified in the hanging object's local frame, with +z into the room.
// Keeping the rigging on the object also hides it when a sensor panel disappears.
export function hangFromRail(
	{ brass, dark }: SceneWorkshop,
	mount: T.Object3D,
	wall: 'south' | 'west' | 'east' | 'north' | 'chimney',
	eyes: T.Vector3[]
) {
	const origin = mount.getWorldPosition(new T.Vector3());
	const wallZ = {
		south: plaster.south - origin.z,
		north: origin.z - plaster.north,
		east: plaster.east - origin.x,
		west: origin.x - plaster.west,
		chimney: origin.z - (plaster.north - chimneyBreast.projection),
	}[wall];
	const hookX = eyes.reduce((sum, eye) => sum + eye.x, 0) / eyes.length;
	const hookPoint = (depth: number, dy: number) =>
		new T.Vector3(hookX, railTop - origin.y + dy, wallZ + depth);
	const bend = hookPoint(0.033, -0.029);
	const hook = new T.CatmullRomCurve3([
		hookPoint(0.009, -0.01),
		hookPoint(0.013, 0.001),
		hookPoint(0.019, 0.002),
		hookPoint(0.025, -0.003),
		hookPoint(0.027, -0.015),
		hookPoint(0.029, -0.026),
		bend,
		hookPoint(0.038, -0.026),
		hookPoint(0.039, -0.021),
	]);
	mount.add(
		new T.Mesh(new T.TubeGeometry(hook, 24, 0.0018, 8, false), brass)
	);
	for (const eye of eyes) {
		const ring = new T.Mesh(
			new T.TorusGeometry(0.0047, 0.00085, 8, 24),
			brass
		);
		ring.position.copy(eye);
		mount.add(ring);
		const end = eye.clone();
		end.y += 0.004;
		const delta = bend.clone().sub(end);
		const cord = new T.Mesh(
			new T.CylinderGeometry(0.0015, 0.0015, delta.length(), 8),
			dark
		);
		cord.name = 'Picture cord';
		cord.position.copy(bend).lerp(end, 0.5);
		cord.quaternion.setFromUnitVectors(
			new T.Vector3(0, 1, 0),
			delta.normalize()
		);
		mount.add(cord);
	}
}
