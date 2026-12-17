import { bureauX, bureauZ } from './room-dimensions.js';
import { batchRigidParts } from './rigid-parts.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import type { DrawerMotion } from './writing-desk.js';
// The bureau faces into the room. Within it, +x runs along the wall and +z toward the writer.
export function buildChartBureau({
	scene,
	oak,
	brass,
	paper,
	mat,
	surface,
	boardGeometry,
	targets,
}: Pick<
	SceneWorkshop,
	'scene' | 'brass' | 'paper' | 'mat' | 'surface' | 'boardGeometry'
> & {
	oak: T.Texture<HTMLImageElement>;
	targets: T.Object3D[];
}) {
	const cabinet = new T.Group();
	cabinet.position.set(bureauX + 0.39, 0, bureauZ);
	cabinet.rotation.y = -Math.PI / 2;
	scene.add(cabinet);
	const finish = surface(1024, 1024, c => {
		c.drawImage(oak.image, 0, 0, 1024, 1024);
		c.globalCompositeOperation = 'multiply';
		c.fillStyle = '#976e52';
		c.fillRect(0, 0, 1024, 1024);
	}).texture;
	finish.wrapS = finish.wrapT = T.RepeatWrapping;
	const wood = mat(0xffffff, { map: finish, roughness: 0.41 }),
		felt = mat(0x253c35);
	soundsLike(wood, 'wood');
	soundsLike(felt, 'fabric');
	function piece(
		g: T.BufferGeometry,
		m: T.Material,
		x: number,
		y: number,
		z: number,
		parent = cabinet
	) {
		const o = new T.Mesh(g, m);
		o.position.set(x, y, z);
		o.castShadow = o.receiveShadow = true;
		parent.add(o);
		return o;
	}
	function board(
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		d: number,
		m = wood,
		parent = cabinet
	) {
		const o = piece(boardGeometry(w, h, d), m, x, y, z, parent);
		o.scale.set(w, h, d);
		return o;
	}
	function rod(
		a: number[],
		b: number[],
		r: number,
		m: T.Material,
		parent = cabinet
	) {
		const v = new T.Vector3(...a),
			dest = new T.Vector3(...b),
			delta = dest.clone().sub(v);
		const o = piece(
			new T.CylinderGeometry(r, r, delta.length(), 10),
			m,
			0,
			0,
			0,
			parent
		);
		o.position.copy(v.add(dest).multiplyScalar(0.5));
		o.quaternion.setFromUnitVectors(
			new T.Vector3(0, 1, 0),
			delta.normalize()
		);
		return o;
	}
	// Flat-file drawers flank a clear kneehole, with their chart rolls stored lengthwise.
	const drawers: {
		drawer: T.Group;
		bottom: T.Mesh;
		open: boolean;
		moving: boolean;
	}[] = [];
	for (const sign of [-1, 1]) {
		const x = sign * 0.824;
		for (const dx of [-0.215, 0.215])
			board(x + dx, 0.36, 0.32, 0.02, 0.68, 0.61);
		board(x, 0.36, 0.023, 0.43, 0.68, 0.026);
		for (const y of [0.15, 0.3, 0.45, 0.6])
			board(x, y, 0.3, 0.421, 0.014, 0.56);
		board(x, 0.046, 0.32, 0.49, 0.073, 0.65);
		for (let i = 0; i < 3; i++) {
			const drawer = new T.Group();
			drawer.position.set(x, 0.232 + 0.151 * i, 0.64);
			cabinet.add(drawer);
			const face = board(0, 0, 0.018, 0.443, 0.14, 0.032, wood, drawer);
			const bottom = board(
				0,
				-0.049,
				-0.145,
				0.374,
				0.014,
				0.29,
				felt,
				drawer
			);
			for (const dx of [-0.194, 0.194])
				board(dx, -0.009, -0.145, 0.014, 0.09, 0.29, wood, drawer);
			board(0, -0.026, -0.16, 0.34, 0.024, 0.23, paper, drawer);
			board(0, 0.009, 0.039, 0.102, 0.046, 0.009, brass, drawer);
			board(0, 0.009, 0.046, 0.078, 0.029, 0.004, paper, drawer);
			const handle = rod(
				[-0.042, -0.027, 0.059],
				[0.042, -0.027, 0.059],
				0.006,
				brass,
				drawer
			);
			for (const dx of [-0.042, 0.042])
				rod(
					[dx, -0.027, 0.031],
					[dx, -0.027, 0.059],
					0.005,
					brass,
					drawer
				);
			const record = { drawer, bottom, open: false, moving: false };
			drawers.push(record);
			for (const hit of [face, handle]) {
				hit.userData.chartDrawer = record;
				targets.push(hit);
			}
			batchRigidParts(drawer);
		}
	}
	return {
		animate(dt: number, drawerMotion: DrawerMotion) {
			for (const record of drawers) {
				const { drawer, open } = record,
					to = open ? 0.88 : 0.64;
				drawer.position.z +=
					Math.sign(to - drawer.position.z) *
					Math.min(Math.abs(to - drawer.position.z), dt * 0.75);
				const moving = drawer.position.z !== to;
				if (moving || record.moving)
					drawerMotion(record, moving, !open);
				record.moving = moving;
			}
		},
	};
}
