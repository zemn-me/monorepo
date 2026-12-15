import type { StudyAudio } from './room-audio.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildPlanetaryModel(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	sound: StudyAudio
) {
	const {
		cloth,
		scene,
		timber,
		dark,
		brass,
		black,
		cube,
		sphere,
		cylinder,
		solid,
		box,
		ball,
		disc,
		mesh,
		torus,
	} = workshop;
	// Turned plinth, nested brass hoops and planetary arms of the desk planetaryModel.
	const gears: T.Group[] = [];
	let winding = 0;
	const toothAngle = (2 * Math.PI) / 12;
	const ox = -0.82,
		oz = -0.83;
	disc(dark, ox, 0.905, oz, 0.27, 0.071);
	disc(brass, ox, 0.949, oz, 0.24, 0.023);
	disc(timber, ox, 0.98, oz, 0.2, 0.058);
	disc(brass, ox, 1.13, oz, 0.034, 0.3);
	ball(brass, ox, 1.35, oz, 0.092, 0.092, 0.092);
	for (let i = 0; i < 5; i++) {
		const r = 0.13 + 0.037 * i,
			a = 0.65 + 2.2 * i,
			y = 1.22 + i * 0.025;
		torus(ox, y, oz, r, 0.0055, Math.PI / 2, 0, 0);
		const assembly = new T.Group();
		assembly.position.set(ox, y, oz);
		scene.add(assembly);
		function mounted(
			geo: T.BufferGeometry,
			material: T.Material,
			x: number,
			height: number,
			z: number,
			w: number,
			h: number,
			d: number
		) {
			const m = new T.Mesh(geo, material);
			m.position.set(x, height, z);
			m.scale.set(w, h, d);
			assembly.add(m);
			return m;
		}
		mounted(cube, brass, r / 2, 0, 0, r, 0.009, 0.009);
		mounted(cylinder, brass, r, 0.025, 0, 0.006, 0.052, 0.006);
		mounted(
			sphere,
			cloth[(i + 1) % cloth.length]!,
			r,
			0.063,
			0,
			0.029,
			0.029,
			0.029
		);
		assembly.rotation.y = -a;
		gears.push(assembly);
	}
	const crank = mesh(
		new T.TorusGeometry(0.079, 0.008, 8, 40),
		brass,
		ox,
		1.015,
		oz + 0.227
	);
	const knob = new T.Mesh(sphere, dark);
	knob.scale.set(0.021, 0.021, 0.036);
	knob.position.set(0.072, 0, 0.032);
	crank.add(knob);
	crank.userData.action = 'wind';
	knob.userData.action = 'wind';
	targets.push(crank, knob);
	torus(ox, 1.28, oz, 0.32, 0.009, 0.05, -0.35, -0.29);
	box(timber, 0.72, 0.89, -0.47, 0.29, 0.037, 0.1);
	for (const x of [0.624, 0.812])
		box(dark, x, 0.915, -0.47, 0.022, 0.03, 0.068);
	solid(
		cylinder,
		black,
		0.72,
		0.945,
		-0.47,
		0.009,
		0.25,
		0.009,
		0,
		0,
		Math.PI / 2
	);
	solid(
		cylinder,
		brass,
		0.8,
		0.945,
		-0.47,
		0.01,
		0.022,
		0.01,
		0,
		0,
		Math.PI / 2
	);
	function wind(amount: number) {
		winding = Math.min(9, winding + amount);
	}
	function animate(dt: number) {
		if (winding > 0) {
			const step = Math.min(winding, dt * 2.8);
			winding -= step;
			const previousTooth = Math.floor(crank.rotation.z / toothAngle);
			crank.rotation.z += step * 3;
			if (Math.floor(crank.rotation.z / toothAngle) !== previousTooth)
				sound?.gear(crank.position);
			gears.forEach((g, i) => (g.rotation.y += step / (1 + i * 0.7)));
		}
	}
	return { wind, animate };
}
