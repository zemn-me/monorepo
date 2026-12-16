import { furnishHearth } from './hearth-furniture.js';
import { fireSurface } from './fire-surfaces.js';
import type { HearthDraught } from './wind.js';
import * as T from 'three';
import { buildGrateFire } from './grate-fire.js';
import type { SceneWorkshop } from './scene-workshop.js';
import { railTop } from './picture-rail.js';
import { chimneyBreast, shell } from './room-dimensions.js';
import { soundsLike } from './contact-material.js';

// Against the blind north wall, clear of the door, its wiring and both desks.
export const hearthFootprint = {
	x: chimneyBreast.x,
	z: shell.north - 0.43,
	halfX: 0.73,
	halfZ: 0.43,
};

export function buildHearth(w: SceneWorkshop) {
	const { x } = hearthFootprint,
		back = shell.north;
	const masonry = fireSurface('masonry').skin;
	const slate = w.mat(0x6b6866, {
		map: masonry,
		bumpMap: masonry,
		bumpScale: 0.002,
		roughness: 0.91,
	});
	const iron = soundsLike(
		w.mat(0x545552, { metalness: 0.26, roughness: 0.56 }),
		'metal'
	);
	const polishedIron = soundsLike(
		w.mat(0x71706a, { metalness: 0.31, roughness: 0.4 }),
		'metal'
	);
	const tile = w.mat(0x41685e, { roughness: 0.24 });
	const lintel = 0.85;
	w.box(
		w.green,
		x,
		(shell.ceiling + lintel) / 2,
		back - 0.145,
		chimneyBreast.width,
		shell.ceiling - lintel,
		0.38
	);
	for (const side of [-1, 1])
		w.box(
			w.green,
			x + side * (chimneyBreast.width / 2 - 0.14),
			lintel / 2,
			back - 0.145,
			0.28,
			lintel,
			0.38
		);
	w.box(w.cream, x, shell.ceiling - 0.1, back - 0.32, 1.33, 0.13, 0.13);
	w.box(w.cream, x, railTop - 0.023, back - 0.344, 1.29, 0.046, 0.02);
	for (const side of [-1, 1]) {
		w.box(
			w.cream,
			x + side * 0.635,
			railTop - 0.023,
			back - 0.165,
			0.02,
			0.046,
			0.34
		);
		w.box(w.cream, x + side * 0.645, shell.ceiling - 0.1, back - 0.14, 0.04, 0.13, 0.23);
	}
	w.box(
		slate,
		x,
		0.023,
		hearthFootprint.z,
		2 * hearthFootprint.halfX,
		0.046,
		2 * hearthFootprint.halfZ
	);
	const front = back - 0.36;
	const mortar = w.mat(0x322b26, { roughness: 1 });
	const firebricks = Array.from({ length: 7 }, (_, i) =>
		w.mat(new T.Color(0x74564a).multiplyScalar(0.27 + i * 0.125), {
			map: masonry,
			bumpMap: masonry,
			bumpScale: 0.0016,
			roughness: 0.99,
		})
	);
	w.box(mortar, x, 0.45, front + 0.18, 0.97, 0.82, 0.025);
	for (let row = 0; row < 10; row++) {
		for (let column = -2; column <= 2; column++) {
			const left = Math.max(
				-0.35,
				(column - (row % 2) / 2) * 0.18 - 0.088
			);
			const right = Math.min(
				0.35,
				(column - (row % 2) / 2) * 0.18 + 0.088
			);
			if (right > left)
				w.box(
					firebricks[
						Math.min(
							6,
							Math.floor(
								1 +
									4 *
										Math.min(
											1,
											Math.abs(column) * 0.36 +
												(9 - row) * 0.09
										) +
									(1 + Math.sin(row * 9 + column * 5)) * 0.68
							)
						)
					]!,
					x + (left + right) / 2,
					0.087 + 0.078 * row,
					front + 0.166,
					right - left,
					0.074,
					0.012
				);
		}
	}
	for (const side of [-1, 1])
		w.box(iron, x + side * 0.35, 0.45, front + 0.06, 0.024, 0.82, 0.23);
	for (const side of [-1, 1]) {
		const jamb = x + side * 0.565;
		w.box(w.dark, jamb, 0.51, front - 0.03, 0.158, 0.93, 0.13);
		w.box(w.trim, jamb, 0.127, front - 0.047, 0.185, 0.16, 0.15);
		w.box(w.trim, jamb, 0.895, front - 0.05, 0.185, 0.086, 0.16);
		for (let i = 0; i < 6; i++)
			w.box(
				tile,
				x + side * 0.413,
				0.114 + i * 0.133,
				front - 0.037,
				0.132,
				0.129,
				0.012
			);
	}
	w.box(w.dark, x, 0.98, front - 0.033, 1.3, 0.18, 0.14);
	w.box(w.trim, x, 1.093, front - 0.055, 1.41, 0.053, 0.23);
	const summerFront = new T.Group();
	summerFront.name = 'Cast-iron summer front';
	w.scene.add(summerFront);
	function relief(
		material: T.Material,
		dx: number,
		y: number,
		depth: number,
		width: number,
		height: number,
		thickness: number,
		rotation = 0
	) {
		const part = new T.Mesh(w.cube, material);
		part.position.set(x + dx, y, front - depth);
		part.scale.set(width, height, thickness);
		part.rotation.z = rotation;
		summerFront.add(part);
	}
	relief(iron, 0, 0.449, 0.042, 0.677, 0.79, 0.02);
	for (const dx of [-0.306, 0.306])
		relief(polishedIron, dx, 0.45, 0.056, 0.014, 0.735, 0.01);
	for (let i = 0; i < 9; i++) {
		const angle = (i - 4) * 0.295;
		relief(
			polishedIron,
			Math.sin(angle) * 0.145,
			0.38 + Math.cos(angle) * 0.145,
			0.058,
			0.012,
			0.29,
			0.009,
			-angle
		);
	}
	const boss = new T.Mesh(w.sphere, polishedIron);
	boss.position.set(x, 0.385, front - 0.062);
	boss.scale.set(0.047, 0.03, 0.014);
	summerFront.add(boss);
	// The breast carries its shaft straight through the ceiling.
	const brick = w.mat(0x805240),
		clay = w.mat(0xa46549);
	w.box(brick, x, shell.ceiling + 0.63, back - 0.13, 0.69, 1.3, 0.46);
	w.box(brick, x, shell.ceiling + 1.3, back - 0.13, 0.78, 0.09, 0.53);
	w.disc(clay, x, shell.ceiling + 1.52, back - 0.13, 0.13, 0.36);
	w.torus(
		x,
		shell.ceiling + 1.7,
		back - 0.13,
		0.116,
		0.021,
		Math.PI / 2,
		0,
		0,
		clay
	);
	w.disc(w.black, x, shell.ceiling + 1.701, back - 0.13, 0.095, 0.002);
	w.furniture.record('irons', () => furnishHearth(w, x, front));
	const fire = buildGrateFire(w, x, front);
	return {
		position: fire.position,
		advance(lit: boolean, dt: number, draught: HearthDraught) {
			const strength = fire.advance(lit, dt, draught);
			summerFront.visible = !lit && strength === 0;
			return strength;
		},
	};
}
