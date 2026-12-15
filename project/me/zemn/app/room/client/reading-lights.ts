import { writingDeskCentre } from './room-dimensions.js';
import { wallSwitch, lampFlex } from './light-switch.js';
import type { StudyAudio } from './room-audio.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildReadingLights(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	sound: StudyAudio
) {
	const { scene, mat, dark, brass, black, sphere, ball, disc, mesh, torus } =
		workshop;
	// Banker's lamp with green glass shade, polished stem and warm pool of light.
	// Render exposure is shared. Model one 16-candlepower carbon lamp in each fitting.
	// Shade transmission is an estimate: green shade .65, opal globe .52, open reflector .80.
	const electric = 16 * 0.085;
	const lx = 0.91,
		lz = -0.99;
	disc(dark, lx, 0.905, lz, 0.16, 0.065);
	disc(brass, lx, 0.948, lz, 0.13, 0.04);
	disc(brass, lx, 1.15, lz, 0.023, 0.4);
	torus(lx, 1.34, lz, 0.105, 0.013, 0, 0, 0);
	const shade = mesh(
		new T.CylinderGeometry(0.116, 0.116, 0.43, 32, 1, true, 0, Math.PI),
		mat(0x236144, { metalness: 0.24, roughness: 0.22, side: T.DoubleSide }),
		lx,
		1.4,
		lz
	);
	shade.rotation.z = Math.PI / 2;
	const bulb = mat(0xffdfae, { emissive: 0xffc581, emissiveIntensity: 0.48 });
	ball(bulb, lx, 1.375, lz, 0.15, 0.043, 0.055);
	const lamp = new T.PointLight(0xffcf9d, electric * 0.65, 0);
	lamp.name = 'Desk light';
	lamp.position.set(lx, 1.32, lz + 0.03);
	scene.add(lamp);
	const chain = new T.Group();
	scene.add(chain);
	chain.position.set(lx + 0.16, 1.38, lz + 0.025);
	for (let j = 0; j < 12; j++) {
		const bead = new T.Mesh(sphere, brass);
		bead.scale.setScalar(0.007);
		bead.position.y = -0.014 * j;
		chain.add(bead);
	}
	const pull = new T.Mesh(sphere, brass);
	pull.scale.set(0.021, 0.034, 0.021);
	pull.position.y = -0.184;
	chain.add(pull);
	for (const piece of chain.children) {
		piece.userData.action = 'lamp';
		targets.push(piece);
	}
	// Braided flex enters a brass cable grommet behind the lamp.
	const flex = new T.CatmullRomCurve3(
		[
			[lx + 0.1, 0.889, lz - 0.07],
			[lx + 0.15, 0.873, lz - 0.14],
			[lx + 0.11, 0.873, lz - 0.18],
			[lx + 0.13, 0.869, lz - 0.225],
		].map(p => new T.Vector3(...p))
	);
	mesh(new T.TubeGeometry(flex, 18, 0.0034, 6, false), black, 0, 0, 0);
	disc(brass, lx + 0.13, 0.869, lz - 0.225, 0.016, 0.004);
	disc(black, lx + 0.13, 0.872, lz - 0.225, 0.01, 0.002);
	let deskSupply = true;
	let chainOn = true;
	function updateDesk() {
		lamp.intensity = deskSupply && chainOn ? electric * 0.65 : 0;
		bulb.emissiveIntensity = lamp.intensity ? 0.48 : 0;
	}
	const deskPlug = wallSwitch(
		workshop,
		targets,
		scene,
		[0.58, 0.56, -3.25],
		0,
		'Desk lamp socket',
		on => {
			deskSupply = on;
			updateDesk();
		},
		true
	);
	// Below the grommet the flex follows the back leg, then a low floor cord cover.
	lampFlex(workshop, [
		[lx + 0.13, 0.869, lz - 0.225],
		[1.05, 0.71, -1.2],
		[1.12, 0.51, -1.2],
		[1.12, 0.09, -1.2],
		[1.1, 0.022, -1.27],
		[1.05, 0.015, -1.33],
	]);
	const coverStart = new T.Vector3(1.05, 0.013, -1.33);
	const coverEnd = new T.Vector3(deskPlug[0], 0.013, -3.13);
	const cover = mesh(
		new T.CylinderGeometry(
			0.021,
			0.021,
			coverStart.distanceTo(coverEnd),
			16
		),
		dark,
		0,
		0,
		0
	);
	cover.scale.x = 1.4;
	cover.scale.z = 0.55;
	cover.position.copy(coverStart).lerp(coverEnd, 0.5);
	cover.quaternion.setFromUnitVectors(
		new T.Vector3(0, 1, 0),
		coverEnd.clone().sub(coverStart).normalize()
	);
	lampFlex(workshop, [
		coverEnd.toArray(),
		[deskPlug[0], 0.026, -3.16],
		[deskPlug[0], 0.17, -3.19],
		[deskPlug[0], 0.4, -3.2],
		deskPlug,
	]);
	// Centre the ceiling pendant over the writing surface, on the long axis of the desk.
	const { x: px, z: pz } = writingDeskCentre;
	disc(brass, px, 3.465, pz, 0.1, 0.06);
	disc(brass, px, 3.22, pz, 0.011, 0.44);
	disc(brass, px, 3.0, pz, 0.066, 0.055);
	const opal = mat(0xffebc6, { emissive: 0xffdb9c, emissiveIntensity: 1.6 });
	ball(opal, px, 2.86, pz, 0.17, 0.15, 0.17);
	disc(brass, px, 2.86, pz, 0.172, 0.012);
	const pendant = new T.PointLight(0xffcf9d, electric * 0.52, 0);
	pendant.position.set(px, 2.86, pz);
	scene.add(pendant);
	wallSwitch(
		workshop,
		targets,
		scene,
		[-0.35, 1.23, 3.335],
		Math.PI,
		'Ceiling light switch',
		on => {
			pendant.intensity = on ? electric * 0.52 : 0;
			opal.emissiveIntensity = on ? 1.6 : 0;
		}
	);
	let pullTime = 0;
	let switchPending = false;
	function pullChain(position: T.Vector3) {
		if (pullTime) return;
		sound?.switchSound(position, true);
		switchPending = true;
		pullTime = performance.now();
	}
	function animate(now: number) {
		if (pullTime) {
			const t = Math.min(1, (now - pullTime) / 330);
			chain.scale.y = 1 + 0.23 * Math.sin(Math.PI * t);
			if (switchPending && t >= 1 / 3) {
				chainOn = !chainOn;
				updateDesk();
				switchPending = false;
			}
			if (t === 1) pullTime = 0;
		}
	}
	return { electric, lamp, pendant, pullChain, animate };
}
