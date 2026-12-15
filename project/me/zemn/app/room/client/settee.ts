import * as T from 'three';
import { soundsLike } from './contact-material.js';
import type { SceneWorkshop } from './scene-workshop.js';

// Denhams, sale 847, lot 998: a 105 × 46 × 87 cm double-chair-back
// settee with a pierced lyre between the upholstered backs and spade feet.
export function placeSettee(workshop: SceneWorkshop, targets: T.Object3D[]) {
	const { scene, mat, timber, cube, surface } = workshop;
	const settee = new T.Group();
	settee.name = 'Salon settee';
	settee.position.set(-3.39, 0, -0.43);
	settee.rotation.y = -1.38;
	scene.add(settee);
	const wood = soundsLike(
		mat(0xa56049, { map: timber.map, roughness: 0.35 }),
		'wood'
	);
	const stringing = soundsLike(mat(0xc29a61), 'wood');
	const damask = surface(128, 128, (c, w, h) => {
		c.fillStyle = '#77816b';
		c.fillRect(0, 0, w, h);
		for (let row = -1; row <= 2; row++)
			for (let col = -1; col <= 2; col++) {
				c.save();
				c.translate(col * 64 + (row % 2) * 32, row * 64);
				c.strokeStyle = '#9a9f83';
				c.fillStyle = '#899378';
				c.lineWidth = 1.8;
				c.beginPath();
				c.moveTo(0, 19);
				c.quadraticCurveTo(-7, 2, 0, -18);
				c.stroke();
				for (const side of [-1, 1]) {
					c.beginPath();
					c.ellipse(side * 5, -2, 3, 8, side * 0.7, 0, 2 * Math.PI);
					c.fill();
				}
				c.restore();
			}
	}).texture;
	damask.wrapS = damask.wrapT = T.RepeatWrapping;
	damask.repeat.set(14, 14);
	const cloth = soundsLike(
		mat(0xffffff, { map: damask, roughness: 0.97 }),
		'fabric'
	);
	function part(
		g: T.BufferGeometry,
		m: T.Material,
		x: number,
		y: number,
		z: number
	) {
		const mesh = new T.Mesh(g, m);
		mesh.position.set(x, y, z);
		settee.add(mesh);
		return mesh;
	}
	function rail(
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		d: number,
		m = wood
	) {
		const mesh = part(cube, m, x, y, z);
		mesh.scale.set(w, h, d);
		return mesh;
	}
	function sweep(points: number[][], r: number, m: T.Material) {
		const path = new T.CatmullRomCurve3(
			points.map(([x, y, z]) => new T.Vector3(x, y, z))
		);
		return part(new T.TubeGeometry(path, 24, r, 8, false), m, 0, 0, 0);
	}
	function pad(w: number, h: number, depth: number, m: T.Material) {
		const shape = new T.Shape(),
			a = w / 2,
			b = h / 2,
			r = 0.048;
		shape.moveTo(-a + r, -b);
		shape.lineTo(a - r, -b);
		shape.quadraticCurveTo(a, -b, a, -b + r);
		shape.lineTo(a, b - r);
		shape.quadraticCurveTo(a, b, a - r, b);
		shape.quadraticCurveTo(0, b + 0.018, -a + r, b);
		shape.quadraticCurveTo(-a, b, -a, b - r);
		shape.lineTo(-a, -b + r);
		shape.quadraticCurveTo(-a, -b, -a + r, -b);
		return new T.ExtrudeGeometry(shape, {
			depth,
			bevelSize: m === cloth ? 0.012 : 0.006,
			bevelThickness: 0.008,
			bevelSegments: 3,
		});
	}
	const seat = part(pad(0.97, 0.411, 0.055, cloth), cloth, 0, 0.387, 0);
	seat.rotation.x = -Math.PI / 2;
	rail(0, 0.363, -0.19, 0.98, 0.059, 0.041);
	rail(0, 0.375, -0.212, 0.95, 0.003, 0.002, stringing);
	for (const side of [-1, 1]) {
		const x = side * 0.486;
		rail(x, 0.36, 0, 0.041, 0.066, 0.41);
		for (const z of [-0.186, 0.183]) {
			const leg = part(
				new T.CylinderGeometry(0.032, 0.017, 0.317, 4),
				wood,
				x,
				0.193,
				z
			);
			leg.rotation.y = Math.PI / 4;
			rail(x, 0.027, z, 0.036, 0.054, 0.037);
		}
		rail(x, 0.507, 0.183, 0.04, 0.31, 0.042);
		rail(x, 0.5, -0.186, 0.034, 0.25, 0.035);
		sweep(
			[
				[x, 0.627, -0.202],
				[x, 0.616, -0.15],
				[x, 0.625, -0.03],
				[x, 0.67, 0.11],
				[x, 0.7, 0.182],
			],
			0.022,
			wood
		);
		const bx = side * 0.309;
		part(pad(0.352, 0.369, 0.025, wood), wood, bx, 0.67, 0.188);
		part(pad(0.312, 0.326, 0.016, cloth), cloth, bx, 0.67, 0.168);
		sweep(
			[
				[side * 0.045, 0.478, 0.188],
				[side * 0.108, 0.552, 0.188],
				[side * 0.083, 0.656, 0.188],
				[side * 0.099, 0.744, 0.188],
			],
			0.012,
			wood
		);
	}
	rail(0, 0.455, 0.188, 0.96, 0.052, 0.034);
	rail(0, 0.745, 0.19, 0.34, 0.035, 0.033);
	rail(0, 0.748, 0.172, 0.32, 0.003, 0.002, stringing);
	for (const x of [-0.044, 0, 0.044])
		rail(x, 0.619, 0.187, 0.006, 0.22, 0.009, stringing);
	const lookAt = new T.Vector3(-0.65, 1.16, -2.1);
	const { x, z } = settee.position;
	settee.traverse(mesh => {
		if (!(mesh instanceof T.Mesh)) return;
		mesh.userData.action = 'sit';
		mesh.userData.seat = {
			x,
			z,
			angle: Math.atan2(x - lookAt.x, z - lookAt.z),
			lookAt,
		};
		targets.push(mesh);
	});
	settee.updateMatrixWorld();
	const bounds = new T.Box3().setFromObject(settee, true);
	return {
		x,
		z,
		halfX: (bounds.max.x - bounds.min.x) / 2 + 0.06,
		halfZ: (bounds.max.z - bounds.min.z) / 2 + 0.06,
	};
}
