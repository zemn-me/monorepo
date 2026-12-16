import { shell } from './room-dimensions.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// The c.1910 English Chesterfield has a low rolled back and arms, deep buttoning,
// loose seat cushions and short turned feet. Local -Z is the front of the sofa.
export function placeSofa(workshop: SceneWorkshop, targets: T.Object3D[]) {
	const { scene, leather, dark, brass } = workshop;
	const sofa = new T.Group();
	sofa.name = 'Leather Chesterfield';
	sofa.position.set(shell.east + 0.6, 0, -0.4);
	sofa.rotation.y = -Math.PI / 2;
	scene.add(sofa);
	const hide = leather.clone();
	hide.color.setHex(0x71382c);
	hide.roughness = 0.52;
	hide.bumpMap = workshop.hide;
	hide.bumpScale = 0.0015;
	function part(
		geometry: T.BufferGeometry,
		material: T.Material,
		x: number,
		y: number,
		z: number
	) {
		const mesh = new T.Mesh(geometry, material);
		mesh.position.set(x, y, z);
		sofa.add(mesh);
		return mesh;
	}
	// A superellipsoid keeps the broad cushion faces gently crowned. Crossing
	// diagonal folds pinch the hide most deeply at the button intersections.
	function upholstery(
		w: number,
		h: number,
		d: number,
		power: number,
		tufted = false
	) {
		const geometry = new T.BoxGeometry(
			2,
			2,
			2,
			tufted ? 140 : 24,
			tufted ? 32 : 12,
			16
		);
		const points = geometry.attributes.position!;
		const exponent = 2 / power;
		for (let i = 0; i < points.count; i++) {
			const u = points.getX(i),
				v = points.getY(i),
				n = points.getZ(i);
			const radius =
				(Math.abs(u) ** exponent +
					Math.abs(v) ** exponent +
					Math.abs(n) ** exponent) **
				(1 / exponent);
			const x = ((u / radius) * w) / 2;
			const y = ((v / radius) * h) / 2;
			let z = ((n / radius) * d) / 2;
			if (tufted && z < 0) {
				const a = Math.cos(Math.PI * (x / 0.2 + y / 0.19));
				const b = Math.cos(Math.PI * (x / 0.2 - y / 0.19));
				const folds = Math.pow(a, 12) + Math.pow(b, 12);
				z +=
					Math.min(1, -z / 0.1) *
					(0.009 * folds + 0.022 * Math.pow(a * b, 4));
			}
			points.setXYZ(i, x, y, z);
		}
		geometry.computeVertexNormals();
		return geometry;
	}
	part(upholstery(2.08, 0.23, 0.91, 0.22), hide, 0, 0.265, 0);
	part(upholstery(2.06, 0.49, 0.3, 0.47, true), hide, 0, 0.625, 0.326);
	const button = new T.SphereGeometry(1, 12, 8);
	for (const row of [-1, 0, 1]) {
		const y = row * 0.095;
		for (let col = -4; col <= 4; col++) {
			const x = (col + (row === 0 ? 0 : 0.5)) * 0.2;
			const shape =
				1 -
				(Math.abs(x) / 1.03) ** (2 / 0.47) -
				(Math.abs(y) / 0.245) ** (2 / 0.47);
			const z = 0.326 - 0.15 * shape ** (0.47 / 2) + 0.035;
			part(button, hide, x, 0.625 + y, z).scale.set(0.012, 0.012, 0.009);
		}
	}
	const roll = upholstery(0.33, 0.3, 0.94, 0.7);
	const cheek = upholstery(0.23, 0.46, 0.86, 0.34);
	const cushion = upholstery(0.808, 0.173, 0.67, 0.38);
	for (const side of [-1, 1]) {
		part(cheek, hide, side * 0.923, 0.485, -0.004);
		part(roll, hide, side * 0.942, 0.711, 0);
		const seat = part(cushion, hide, side * 0.408, 0.436, -0.126);
		const point = seat.getWorldPosition(new T.Vector3());
		const lookAt = new T.Vector3(-0.65, 1.16, -2.1);
		seat.userData.action = 'sit';
		seat.userData.seat = {
			x: point.x,
			z: point.z,
			lookAt,
			angle: Math.atan2(point.x - lookAt.x, point.z - lookAt.z),
		};
		targets.push(seat);
	}
	const profile = [
		[0.025, 0.026],
		[0.035, 0.043],
		[0.05, 0.075],
		[0.051, 0.09],
		[0.035, 0.11],
		[0.047, 0.13],
		[0.047, 0.17],
	];
	const foot = new T.LatheGeometry(
		profile.map(([r, y]) => new T.Vector2(r, y)),
		24
	);
	for (const x of [-0.89, 0.89])
		for (const z of [-0.35, 0.35]) {
			part(foot, dark, x, 0, z);
			part(button, brass, x, 0.024, z).scale.set(0.023, 0.022, 0.016);
		}
	const bounds = new T.Box3().setFromObject(sofa, true);
	const centre = bounds.getCenter(new T.Vector3());
	const size = bounds.getSize(new T.Vector3());
	return {
		x: centre.x,
		z: centre.z,
		halfX: size.x / 2 + 0.06,
		halfZ: size.z / 2 + 0.06,
	};
}
