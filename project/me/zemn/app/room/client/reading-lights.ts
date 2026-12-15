import { buildFloorLamp } from './floor-lamp.js';
import { shell, writingDeskCentre } from './room-dimensions.js';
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
	const lx = -0.23,
		lz = -0.99;
	disc(dark, lx, 0.905, lz, 0.16, 0.065);
	disc(brass, lx, 0.948, lz, 0.13, 0.04);
	disc(brass, lx, 1.15, lz, 0.023, 0.4);
	torus(lx, 1.34, lz, 0.105, 0.013, 0, 0, 0);
	const shade = mesh(
		new T.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI * 0.6),
		mat(0x236144, { metalness: 0.24, roughness: 0.22, side: T.DoubleSide }),
		lx,
		1.4,
		lz
	);
	shade.material.emissive.set(0x497d55);
	shade.material.emissiveIntensity = 0.44;
	shade.scale.set(0.225, 0.129, 0.12);
	const bulb = mat(0xffdfae, { emissive: 0xffc581, emissiveIntensity: 0.48 });
	ball(bulb, lx, 1.416, lz, 0.115, 0.023, 0.035);
	const lamp = new T.SpotLight(0xffd4a7, electric * 0.65, 3, 1.08, 0.86, 2);
	lamp.name = 'Desk light';
	lamp.castShadow = true;
	lamp.shadow.mapSize.set(512, 512);
	lamp.shadow.camera.near = 0.05;
	lamp.shadow.normalBias = 0.001;
	lamp.position.set(lx, 1.32, lz + 0.03);
	lamp.target.position.set(0.04, 0.87, -0.64);
	scene.add(lamp, lamp.target);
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
			[lx + 0.23, 0.869, lz - 0.22],
			[0.6, 0.869, -1.22],
			[1.04, 0.869, -1.215],
		].map(p => new T.Vector3(...p))
	);
	mesh(new T.TubeGeometry(flex, 18, 0.0034, 6, false), black, 0, 0, 0);
	disc(brass, 1.04, 0.869, -1.215, 0.016, 0.004);
	disc(black, 1.04, 0.872, -1.215, 0.01, 0.002);
	let deskSupply = true;
	let chainOn = true;
	function updateDesk() {
		lamp.intensity = deskSupply && chainOn ? electric * 0.65 : 0;
		bulb.emissiveIntensity = lamp.intensity ? 0.48 : 0;
		shade.material.emissiveIntensity = lamp.intensity ? 0.44 : 0;
	}
	const deskPlug = wallSwitch(
		workshop,
		targets,
		scene,
		[0.58, 0.56, shell.south + 0.08],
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
		[1.04, 0.869, -1.215],
		[1.05, 0.71, -1.2],
		[1.12, 0.51, -1.2],
		[1.12, 0.09, -1.2],
		[1.1, 0.022, -1.27],
		[1.05, 0.015, -1.33],
	]);
	const coverStart = new T.Vector3(1.05, 0.013, -1.33);
	const coverEnd = new T.Vector3(deskPlug[0], 0.013, shell.south + 0.2);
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
		[deskPlug[0], 0.026, shell.south + 0.17],
		[deskPlug[0], 0.17, shell.south + 0.14],
		[deskPlug[0], 0.4, shell.south + 0.13],
		deskPlug,
	]);
	// Centre the ceiling pendant over the writing surface, on the long axis of the desk.
	const { x: px, z: pz } = writingDeskCentre;
	disc(brass, px, shell.ceiling - 0.025, pz, 0.1, 0.06);
	disc(brass, px, shell.ceiling - 0.27, pz, 0.011, 0.44);
	disc(brass, px, shell.ceiling - 0.49, pz, 0.066, 0.055);
	const opal = mat(0xffebc6, { emissive: 0xffdb9c, emissiveIntensity: 0.65 });
	ball(opal, px, shell.ceiling - 0.63, pz, 0.17, 0.15, 0.17);
	disc(brass, px, shell.ceiling - 0.63, pz, 0.172, 0.012);
	const pendant = new T.PointLight(0xffcf9d, electric * 0.52, 0);
	pendant.position.set(px, shell.ceiling - 0.63, pz);
	// Approximate the opal pendant's first diffuse bounce from ceiling plaster.
	const bounce = new T.HemisphereLight(0xffddb8, 0xad8463, 0.2);
	scene.add(pendant, bounce);
	wallSwitch(
		workshop,
		targets,
		scene,
		[-0.35, 1.23, shell.north],
		Math.PI,
		'Ceiling light switch',
		on => {
			pendant.intensity = on ? electric * 0.52 : 0;
			opal.emissiveIntensity = on ? 0.65 : 0;
			bounce.intensity = on ? 0.2 : 0;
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
	const floorLamp = buildFloorLamp(workshop, targets, electric);
	return { electric, lamp, pendant, floorLamp, pullChain, animate };
}
