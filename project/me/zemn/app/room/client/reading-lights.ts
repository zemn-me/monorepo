import { electricFittings } from './period-bulbs.js';
import { buildEmeralite } from './emeralite.js';
import { buildFloorLamp } from './floor-lamp.js';
import { shell, writingDeskCentre } from './room-dimensions.js';
import { entryLightSwitch, connectAppliance } from './light-switch.js';
import type { StudyAudio } from './room-audio.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildReadingLights(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	sound: StudyAudio
) {
	const { scene, mat, dark, brass, black, ball, disc, mesh } =
		workshop;
	// Banker's lamp with green glass shade, polished stem and warm pool of light.
	// Render exposure is shared. Model one 16-candlepower carbon lamp in each fitting.
	// Shade transmission is an estimate: green shade .65, opal globe .52, open reflector .80.
	const lx = -0.23,
		lz = -0.99;
	const { lamp: body, chain, setLit } = workshop.furniture.record('deskLamp', () =>
		buildEmeralite(workshop, targets, lx, lz)
	);
	const lamp = new T.SpotLight(0xffd4a7, electricFittings.desk.intensity, 3, 1.08, 0.86, 2);
	lamp.name = 'Desk light';
	lamp.castShadow = true;
	lamp.shadow.mapSize.set(512, 512);
	lamp.shadow.camera.near = 0.05;
	lamp.shadow.normalBias = 0.001;
	lamp.position.set(lx, 1.104, lz + 0.064);
	lamp.target.position.set(0.04, 0.87, -0.64);
	scene.add(lamp, lamp.target);
	// Braided flex enters a brass cable grommet behind the lamp.
	disc(brass, 1.04, 0.869, -1.215, 0.016, 0.004);
	disc(black, 1.04, 0.872, -1.215, 0.01, 0.002);
	const coverStart = new T.Vector3(1.05, 0.013, -1.33);
	const coverEnd = new T.Vector3(0.926, 0.013, shell.south + 0.2);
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
	const switchDesk = connectAppliance(workshop, targets, {
		socket: { name: 'Desk lamp socket', wall: 'south', along: 0.89, height: 0.56 },
		device: body,
		inlet: [0, 0.010, -0.09],
		via: plug => [
			[lx + 0.014, 0.874, lz - 0.11],
			[lx + 0.15, 0.874, lz - 0.14],
			[0.6, 0.874, -1.22],
			[1.04, 0.874, -1.215],
			[1.05, 0.71, -1.2],
			[1.12, 0.51, -1.2],
			[1.12, 0.09, -1.2],
			coverStart.toArray(), coverEnd.toArray(),
			[plug.x, 0.026, shell.south + 0.17],
			[plug.x, 0.17, shell.south + 0.14],
			[plug.x, 0.4, plug.z],
		],
		setPowered(on) {
			lamp.intensity = on ? electricFittings.desk.intensity : 0;
			setLit(on);
		},
	});
	// Centre the ceiling pendant over the writing surface, on the long axis of the desk.
	const { x: px, z: pz } = writingDeskCentre;
	disc(brass, px, shell.ceiling - 0.025, pz, 0.1, 0.06);
	disc(brass, px, shell.ceiling - 0.27, pz, 0.011, 0.44);
	disc(brass, px, shell.ceiling - 0.49, pz, 0.066, 0.055);
	// The filament sits high in the shade. More milk glass lies between
	// the source and the lower lip, with a narrow shadow at the brass cap.
	const opalGlow = workshop.surface(64, 128, (ctx, w, h) => {
		const glow = ctx.createLinearGradient(0, 0, 0, h);
		for (const [at, tint] of [[0, '#685741'], [0.14, '#dfd1af'], [0.38, '#fff8df'],
			[0.68, '#e5d8b8'], [1, '#a28d72']] as const) glow.addColorStop(at, tint);
		ctx.fillStyle = glow;
		ctx.fillRect(0, 0, w, h);
	}).texture;
	const opal = mat(0xc6bdad, { emissive: 0xffdb9c, emissiveMap: opalGlow, emissiveIntensity: 0.65 });
	ball(opal, px, shell.ceiling - 0.63, pz, 0.17, 0.15, 0.17);
	disc(brass, px, shell.ceiling - 0.63, pz, 0.172, 0.012);
	const pendant = new T.PointLight(0xffcf9d, electricFittings.opal.intensity, 0);
	pendant.castShadow = true;
	pendant.shadow.mapSize.set(256, 256);
	// The shadow rays emerge from the opal globe rather than its enclosed filament.
	pendant.shadow.camera.near = 0.19;
	pendant.shadow.camera.far = 9;
	pendant.shadow.normalBias = 0.004;
	pendant.position.set(px, shell.ceiling - 0.63, pz);
	// Approximate the opal pendant's first diffuse bounce from ceiling plaster.
	const bounce = new T.PointLight(0xffddb8, 0.2, 6, 0.25);
	bounce.name = 'Pendant ceiling reflection';
	bounce.position.set(px, shell.ceiling - 0.12, pz);
	scene.add(pendant, bounce);
	entryLightSwitch(
		workshop,
		targets,
		scene,
		'ceiling',
		on => {
			pendant.intensity = on ? electricFittings.opal.intensity : 0;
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
				switchDesk();
				switchPending = false;
			}
			if (t === 1) pullTime = 0;
		}
	}
	const floorLamp = buildFloorLamp(workshop, targets);
	return { lamp, pendant, floorLamp, pullChain, animate };
}
