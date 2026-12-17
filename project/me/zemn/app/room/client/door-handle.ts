import { batchRigidParts } from './rigid-parts.js';
import { buildTassel } from './tassel.js';
import { cutGlass } from './cut-glass.js';
import * as T from 'three';

// Dimensions in millimetres. Yale's 1917 catalogue, p. 194, shows a 2¼-inch
// octagonal glass grip. The oval brass rose and two screws follow the door photograph.
// https://s3.amazonaws.com/s3-absupply-net/pdf/yale-product-catalog-1917.pdf#page=190
export function buildDoorHandle(brass: T.MeshStandardMaterial) {
	const fitting = new T.Group();
	fitting.name = 'Edwardian mortice handle';
	fitting.scale.setScalar(0.001);
	fitting.rotation.x = -Math.PI / 2;

	function turn(profile: [number, number][]) {
		const mesh = new T.Mesh(
			new T.LatheGeometry(
				profile.map(([r, h]) => new T.Vector2(r, h)),
				48
			),
			brass
		);
		fitting.add(mesh);
		return mesh;
	}

	turn(
		[
			[28, 0],
			[28, 1],
			[27.7, 1.6],
			[26.8, 2],
			[0, 2],
		]
	).scale.set(0.72, 1, 1.28);
	turn(
		[
			[14, 2],
			[12.5, 2.6],
			[11.5, 3.8],
			[11, 5.2],
			[11, 7.5],
			[10.5, 8],
			[0, 8],
		]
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
		]
	);
	// A metal cup is visible through the cut glass where it seats on the shank.
	turn(
		[
			[8, 28],
			[14, 31],
			[14, 34],
			[0, 34],
		]
	);
	const radius = 57.15 / 2;
	const grip = new T.LatheGeometry([
		[11, 33], [18, 35], [radius, 43], [radius, 51], [23, 58], [15, 60], [0, 60],
	].map(([r, h]) => new T.Vector2(r, h)), 8);
	const finish = { color: 0xf6f5eb, roughness: 0.09, ior: 1.52, flatShading: true };
	fitting.add(cutGlass(grip, 'Octagonal glass grip',
		new T.MeshPhysicalMaterial({ ...finish, transmission: 0.91, thickness: 25 }),
		new T.MeshPhysicalMaterial({ ...finish, color: 0xefeee2, transparent: true, opacity: 0.32, depthWrite: false }),
		1.65));

	// Two circular segments leave a recessed screwdriver slot in each head.
	const head = new T.Shape();
	head.absarc(0, 0, 2.5, 0.12, Math.PI - 0.12, false);
	head.closePath();
	const crown = new T.ExtrudeGeometry(head, {
		depth: 0.35,
		bevelEnabled: false,
	});
	crown.rotateX(-Math.PI / 2);
	for (const z of [-27, 27]) {
		for (const side of [0, Math.PI]) {
			const half = new T.Mesh(crown, brass);
			half.position.set(0, 2, z);
			half.rotation.y = side + (z > 0 ? 0.6 : 1.2);
			fitting.add(half);
		}
	}
	const tassel = buildTassel(8.4, {
		silk: 0x79382e, shadow: 0x592632, braid: 0x605a38, twist: 0xab8053, accent: 0x904936,
	});
	tassel.name = 'Passementerie door tassel';
	tassel.position.y = 21;
	fitting.add(tassel);
	batchRigidParts(fitting);
	return fitting;
}
