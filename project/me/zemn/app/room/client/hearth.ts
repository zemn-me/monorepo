import type { SceneWorkshop } from './scene-workshop.js';
import { railTop } from './picture-rail.js';
import { shell } from './room-dimensions.js';
import { soundsLike } from './contact-material.js';

// Against the blind north wall, clear of the door, its wiring and both desks.
export const hearthFootprint = {
	x: 1.46,
	z: shell.north - 0.33,
	halfX: 0.73,
	halfZ: 0.33,
};

export function buildHearth(w: SceneWorkshop) {
	const { x } = hearthFootprint,
		back = shell.north;
	const slate = w.mat(0x494648, { roughness: 0.8 });
	const iron = soundsLike(
		w.mat(0x545552, { metalness: 0.26, roughness: 0.56 }),
		'metal'
	);
	const polishedIron = soundsLike(
		w.mat(0x71706a, { metalness: 0.31, roughness: 0.4 }),
		'metal'
	);
	const tile = w.mat(0x41685e, { roughness: 0.24 });
	w.box(
		w.green,
		x,
		shell.ceiling / 2,
		back - 0.145,
		1.25,
		shell.ceiling,
		0.38
	);
	w.box(w.cream, x, 3.39, back - 0.32, 1.33, 0.13, 0.13);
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
		w.box(w.cream, x + side * 0.645, 3.39, back - 0.14, 0.04, 0.13, 0.23);
	}
	w.box(slate, x, 0.023, back - 0.33, 1.46, 0.046, 0.66);
	const front = back - 0.36;
	w.box(iron, x, 0.45, front, 0.97, 0.82, 0.065);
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
	// A removable, pressed-iron summer front closes the disused grate.
	const cover = w.mesh(w.cube, iron, x, 0.449, front - 0.042);
	cover.name = 'Cast-iron summer front';
	cover.scale.set(0.677, 0.79, 0.02);
	for (const dx of [-0.306, 0.306])
		w.box(polishedIron, x + dx, 0.45, front - 0.056, 0.014, 0.735, 0.01);
	for (let i = 0; i < 9; i++) {
		const angle = (i - 4) * 0.295;
		const length = 0.29;
		w.box(
			polishedIron,
			x + (Math.sin(angle) * length) / 2,
			0.38 + (Math.cos(angle) * length) / 2,
			front - 0.058,
			0.012,
			length,
			0.009,
			0,
			0,
			-angle
		);
	}
	w.ball(polishedIron, x, 0.385, front - 0.062, 0.047, 0.03, 0.014);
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
}
