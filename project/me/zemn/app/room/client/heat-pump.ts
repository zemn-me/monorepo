import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { shell } from './room-dimensions.js';

type Mode = 'heating' | 'cooling' | 'idle';

export function heatPumpMode(temp: number, previous: Mode): Mode {
	if (temp <= 17 || (previous === 'heating' && temp < 19)) return 'heating';
	if (temp >= 26 || (previous === 'cooling' && temp > 24)) return 'cooling';
	return 'idle';
}

export function buildHeatPump({ scene, box, mat, black }: SceneWorkshop) {
	const x = 1.77,
		y = 2.82,
		wall = shell.south;
	const enamel = mat(0xd7d3c5, { roughness: 0.44 });
	const bezel = mat(0x676964);
	const casing = new T.Shape();
	casing.moveTo(-0.44, -0.155);
	casing.lineTo(0.44, -0.155);
	casing.quadraticCurveTo(0.49, -0.155, 0.49, -0.105);
	casing.lineTo(0.49, 0.105);
	casing.quadraticCurveTo(0.49, 0.155, 0.44, 0.155);
	casing.lineTo(-0.44, 0.155);
	casing.quadraticCurveTo(-0.49, 0.155, -0.49, 0.105);
	casing.lineTo(-0.49, -0.105);
	casing.quadraticCurveTo(-0.49, -0.155, -0.44, -0.155);
	const housing = new T.Mesh(
		new T.ExtrudeGeometry(casing, {
			depth: 0.18,
			bevelSize: 0.009,
			bevelThickness: 0.009,
			bevelSegments: 3,
			steps: 1,
		}),
		enamel
	);
	housing.name = 'Wall heat pump';
	housing.position.set(x, y, wall + 0.01);
	scene.add(housing);
	const face = wall + 0.203;
	box(black, x, y - 0.092, face, 0.84, 0.079, 0.009);
	for (let i = -5; i <= 5; i++)
		box(bezel, x + i * 0.074, y - 0.092, face + 0.006, 0.007, 0.069, 0.008);
	const hinge = new T.Group();
	hinge.position.set(x, y - 0.052, face + 0.014);
	scene.add(hinge);
	const vane = new T.Mesh(new T.BoxGeometry(0.85, 0.081, 0.009), enamel);
	vane.position.y = -0.0405;
	hinge.add(vane);
	for (let i = 0; i < 5; i++)
		box(bezel, x, y + 0.165, wall + 0.034 + i * 0.023, 0.77, 0.003, 0.009);

	// The refrigerant lines exit behind the head and descend in a covered chase
	// to a bracket-mounted outdoor compressor on the same exterior wall.
	const outside = wall - 0.15;
	box(enamel, x + 0.41, 1.79, outside - 0.033, 0.072, 2.04, 0.064);
	box(enamel, x + 0.13, 0.64, outside - 0.225, 0.79, 0.56, 0.31);
	for (const offset of [-0.25, 0.25]) {
		box(bezel, x + 0.13 + offset, 0.33, outside - 0.19, 0.042, 0.047, 0.38);
		box(bezel, x + 0.13 + offset, 0.43, outside - 0.032, 0.042, 0.23, 0.04);
	}
	const grille = new T.Mesh(new T.CircleGeometry(0.22, 48), black);
	grille.position.set(x + 0.02, 0.64, outside - 0.385);
	grille.rotation.y = Math.PI;
	scene.add(grille);
	for (let i = -7; i <= 7; i++) {
		const dy = i * 0.028;
		box(
			bezel,
			x + 0.02,
			0.64 + dy,
			outside - 0.389,
			2 * Math.sqrt(0.22 ** 2 - dy ** 2),
			0.009,
			0.01
		);
	}
	let mode: Mode = 'idle';
	let enabled = true;
	return {
		position: hinge.position,
		togglePower() {
			enabled = !enabled;
			mode = 'idle';
			return enabled;
		},
		update(temp: number, dt: number) {
			mode = enabled ? heatPumpMode(temp, mode) : 'idle';
			const load =
				mode === 'idle'
					? 0
					: Math.min(
							1,
							0.35 +
								Math.abs(
									temp - (mode === 'heating' ? 19 : 24)
								) *
									0.045
						);
			const angle =
				mode === 'heating' ? -0.68 : mode === 'cooling' ? -1.13 : 0;
			hinge.rotation.x = T.MathUtils.damp(
				hinge.rotation.x,
				angle,
				2.2,
				dt
			);
			return load;
		},
	};
}
