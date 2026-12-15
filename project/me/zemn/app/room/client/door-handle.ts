import { buildDoorTassel } from './door-tassel.js';
import * as T from 'three';

// Original Edwardian mortice set, stock 1988/1990. The grip, rose and
// projection each measure 56 mm. Profiles below are in millimetres.
// https://www.architecturaldecor.co.uk/products/edwardian-oval-antique-door-knobs
export function buildDoorHandle(brass: T.MeshStandardMaterial) {
	const fitting = new T.Group();
	fitting.name = 'Edwardian mortice handle';
	fitting.scale.setScalar(0.001);
	fitting.rotation.x = -Math.PI / 2;

	function turn(profile: [number, number][], material: T.Material) {
		const mesh = new T.Mesh(
			new T.LatheGeometry(
				profile.map(([r, h]) => new T.Vector2(r, h)),
				48
			),
			material
		);
		fitting.add(mesh);
		return mesh;
	}

	const gripFinish = brass.clone();
	gripFinish.roughness = 0.24;
	turn(
		[
			[28, 0],
			[28, 1],
			[27.7, 1.6],
			[26.8, 2],
			[14, 2],
			[12.5, 2.6],
			[11.5, 3.8],
			[11, 5.2],
			[11, 7.5],
			[10.5, 8],
			[0, 8],
		],
		brass
	);
	turn(
		[
			[10, 8],
			[10.2, 8.7],
			[9.7, 9.5],
			[8.7, 13],
			[7.8, 21],
			[7.6, 26],
			[8.1, 29.5],
			[10, 32],
			[0, 32],
		],
		brass
	);
	turn(
		[
			[0, 32],
			[10, 32],
			[17, 33],
			[22.5, 35],
			[26, 38],
			[27.6, 41],
			[28, 44],
			[27.5, 47],
			[25.6, 50],
			[22, 52.5],
			[17, 54.3],
			[10, 55.5],
			[0, 56],
		],
		gripFinish
	).scale.z = 0.77;

	// Two circular segments leave a recessed screwdriver slot in each head.
	const head = new T.Shape();
	head.absarc(0, 0, 2.5, 0.12, Math.PI - 0.12, false);
	head.closePath();
	const crown = new T.ExtrudeGeometry(head, {
		depth: 0.35,
		bevelEnabled: false,
	});
	crown.rotateX(-Math.PI / 2);
	for (let i = 0; i < 3; i++) {
		const angle = (i * 2 * Math.PI) / 3;
		for (const side of [0, Math.PI]) {
			const half = new T.Mesh(crown, brass);
			half.position.set(
				22.5 * Math.sin(angle),
				2,
				22.5 * Math.cos(angle)
			);
			half.rotation.y = side + i * 0.9;
			fitting.add(half);
		}
	}
	fitting.add(buildDoorTassel());
	return fitting;
}
