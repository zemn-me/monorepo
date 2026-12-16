import { bureauZ, shell } from './room-dimensions.js';
import { placeSofa } from './sofa.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function placeChairs(workshop: SceneWorkshop, targets: T.Object3D[]) {
	const { scene, timber, leather, sphere, boardGeometry } = workshop;
	// Two seats face their own work surfaces, with a clear approach from the door.
	const seats = [workshop.furniture.record('sofa', () => placeSofa(workshop, targets))];
	function chair(x: number, z: number, angle: number, desk: boolean) {
		const finish = workshop.furniture.begin(desk ? 'deskChair' : 'bureauChair');
		const chair = new T.Group();
		chair.position.set(x, 0, z);
		chair.rotation.y = angle;
		scene.add(chair);
		function part(
			g: T.BufferGeometry,
			m: T.Material,
			px: number,
			py: number,
			pz: number,
			w: number,
			h: number,
			d: number,
			tilt = 0
		) {
			const o = new T.Mesh(g, m);
			o.position.set(px, py, pz);
			o.scale.set(w, h, d);
			o.rotation.x = tilt;
			chair.add(o);
			return o;
		}
		const wood = (
			px: number,
			py: number,
			pz: number,
			w: number,
			h: number,
			d: number,
			tilt = 0
		) => part(boardGeometry(w, h, d), timber, px, py, pz, w, h, d, tilt);
		const bottom = 0.445;
		wood(0, bottom, 0, 0.47, 0.055, 0.44);
		const pad = part(sphere, leather, 0, 0.481, 0, 0.234, 0.035, 0.21);
		pad.userData.action = 'sit';
		pad.userData.seat = {
			x,
			z,
			angle,
			lookAt: desk
				? new T.Vector3(0.04, 1.03, -0.64)
				: new T.Vector3(shell.west - 0.48, 0.76, bureauZ + 0.03),
		};
		targets.push(pad);
		seats.push({ x, z, halfX: 0.29, halfZ: 0.28 });
		for (const dx of [-0.197, 0.197]) {
			wood(dx, 0.215, -0.173, 0.034, 0.426, 0.038);
			wood(dx, 0.478, 0.177, 0.038, 0.948, 0.039, -0.045);
			wood(dx, 0.239, 0.005, 0.022, 0.035, 0.35);
		}
		for (const y of [0.72, 0.84, 0.92])
			wood(0, y, 0.202, 0.403, 0.048, 0.033);
		wood(0, 0.25, 0.177, 0.4, 0.03, 0.025);
		finish();
	}
	chair(0.03, 0.26, 0, true);
	chair(shell.west - 1.32, bureauZ + 0.03, -Math.PI / 2, false);
	return seats;
}
