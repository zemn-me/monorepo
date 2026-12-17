import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { shell } from './room-dimensions.js';
import { serviceLineZ, wingServiceWallX } from './garden-entrance.js';

type Mode = 'heating' | 'cooling' | 'idle';

const defaultTemperature = 22;

export function heatPumpMode(
	temp: number,
	previous: Mode,
	setpoint = defaultTemperature
): Mode {
	if (temp <= setpoint - 1 || (previous === 'heating' && temp < setpoint))
		return 'heating';
	if (temp >= setpoint + 1 || (previous === 'cooling' && temp > setpoint))
		return 'cooling';
	return 'idle';
}

export function buildHeatPump({ scene, box, mat, black, furniture }: SceneWorkshop) {
	const finishPlate = furniture.begin('heatPump');
	const x = shell.west - 0.98,
		y = shell.ceiling - 0.47,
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
	// The filter cover lifts away from the fixed end caps. Its rolled lip
	// stands proud of a narrow reveal along the vane and both end cheeks.
	const cover = new T.Shape();
	cover.moveTo(-0.455, -0.041);
	cover.quadraticCurveTo(0, -0.052, 0.455, -0.041);
	cover.lineTo(0.455, 0.089);
	cover.quadraticCurveTo(0.455, 0.119, 0.429, 0.119);
	cover.lineTo(-0.429, 0.119);
	cover.quadraticCurveTo(-0.455, 0.119, -0.455, 0.089);
	cover.closePath();
	const coverGeometry = new T.ExtrudeGeometry(cover, {
		depth: 0.007, bevelThickness: 0.003, bevelSize: 0.004, bevelSegments: 3, steps: 1,
	});
	const reveal = new T.Mesh(coverGeometry, mat(0x827e70, { roughness: 0.78 }));
	reveal.scale.set(1.009, 1.05, 0.65);
	reveal.position.set(x, y, face - 0.004);
	scene.add(reveal);
	const lid = new T.Mesh(coverGeometry, mat(0xe2ded1, { roughness: 0.39 }));
	lid.position.set(x, y, face + 0.002);
	scene.add(lid);
	// A continuous return across the crown supplies air behind the filter.
	box(black, x, y + 0.137, face - 0.0004, 0.818, 0.019, 0.003);
	for (let i = -12; i <= 12; i++)
		box(enamel, x + i * 0.032, y + 0.137, face + 0.003, 0.004, 0.019, 0.005, 0, 0, -0.12);
	box(enamel, x, y + 0.139, face + 0.003, 0.819, 0.004, 0.005);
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

	finishPlate();

	// A concealed line set rises behind the head and crosses above the ceiling
	// into the entrance wing. Only its final drop is exposed on the service wall.
	const chase = mat(0x6f6354, { roughness: 0.86 });
	const aboveCeiling = shell.ceiling + 0.095;
	const wingVoidX = (shell.east + wingServiceWallX) / 2;
	const headConnectionX = x + 0.34;
	const line = [
		new T.Vector3(headConnectionX, y, wall + 0.036),
		new T.Vector3(headConnectionX, y, wall - 0.1),
		new T.Vector3(headConnectionX, aboveCeiling, wall - 0.1),
		new T.Vector3(headConnectionX, aboveCeiling, wall + 0.38),
		new T.Vector3(wingVoidX, aboveCeiling, wall + 0.38),
		new T.Vector3(wingVoidX, aboveCeiling, serviceLineZ),
		new T.Vector3(wingVoidX, 2.18, serviceLineZ),
		new T.Vector3(wingServiceWallX, 2.18, serviceLineZ),
	];
	for (const [i, end] of line.entries()) {
		if (!i) continue;
		const start = line[i - 1]!;
		box(chase, (start.x + end.x) / 2, (start.y + end.y) / 2, (start.z + end.z) / 2,
			Math.max(0.044, Math.abs(end.x - start.x)), Math.max(0.044, Math.abs(end.y - start.y)),
			Math.max(0.044, Math.abs(end.z - start.z)));
	}
	const modes = ['Auto', 'Cool', 'Heat', 'Fan'] as const;
	const speeds = ['Auto', 'Low', 'Med', 'High'] as const;
	let modeIndex = 0,
		speedIndex = 0,
		phase = 0,
		timer = 0;
	let demand: Mode = 'idle';
	let cooling = false;
	let fireLit = false;
	const settings = {
		power: true,
		mode: modes[0] as (typeof modes)[number],
		temperature: defaultTemperature,
		speed: speeds[0] as (typeof speeds)[number],
		swing: false,
		quiet: false,
		timerHours: 0,
	};
	return {
		position: hinge.position,
		get fireLit() {
			return fireLit;
		},
		settings,
		press(key: RemoteKey) {
			switch (key) {
				case 'Power':
					settings.power = !settings.power;
					timer = 0;
					settings.timerHours = 0;
					break;
				case 'Mode':
					modeIndex = (modeIndex + 1) % modes.length;
					settings.mode = modes[modeIndex]!;
					cooling = false;
					break;
				case 'Temp +':
				case 'Temp −':
					settings.temperature = T.MathUtils.clamp(
						settings.temperature + (key === 'Temp +' ? 1 : -1),
						16,
						30
					);
					break;
				case 'Fan':
					speedIndex = (speedIndex + 1) % speeds.length;
					settings.speed = speeds[speedIndex]!;
					break;
				case 'Swing':
					settings.swing = !settings.swing;
					break;
				case 'Quiet':
					settings.quiet = !settings.quiet;
					break;
				case 'Timer':
					if (settings.power) {
						settings.timerHours = (settings.timerHours + 1) % 9;
						timer = settings.timerHours * 3600;
					}
					break;
			}
		},
		update(temp: number, dt: number) {
			if (timer > 0) {
				timer = Math.max(0, timer - dt);
				settings.timerHours = Math.ceil(timer / 3600);
				if (timer === 0) settings.power = false;
			}
			const delta = temp - settings.temperature;
			demand = heatPumpMode(temp, demand, settings.temperature);
			cooling =
				settings.power &&
				(settings.mode === 'Cool'
					? delta > (cooling ? 0 : 0.5)
					: settings.mode === 'Auto' && demand === 'cooling');
			const heating =
				settings.power &&
				demand === 'heating' &&
				(settings.mode === 'Heat' ||
					(settings.mode === 'Auto' && settings.temperature > defaultTemperature));
			fireLit = demand === 'heating' && !heating;
			const running =
				heating || cooling || (settings.power && settings.mode === 'Fan');
			const automatic =
				settings.mode === 'Fan'
					? 0.5
					: Math.min(1, 0.35 + Math.abs(delta) * 0.045);
			const speeds = { Auto: automatic, Low: 0.35, Med: 0.62, High: 1 };
			const load = running
				? settings.quiet
					? 0.22
					: speeds[settings.speed]
				: 0;
			if (running && settings.swing)
				phase = (phase + dt * 0.7) % (2 * Math.PI);
			const angle = settings.swing
				? -0.86 + 0.42 * Math.sin(phase)
				: -1.13;
			hinge.rotation.x = T.MathUtils.damp(
				hinge.rotation.x,
				running ? angle : 0,
				2.2,
				dt
			);
			return load;
		},
	};
}

export type RemoteKey =
	| 'Power'
	| 'Mode'
	| 'Temp +'
	| 'Temp −'
	| 'Fan'
	| 'Swing'
	| 'Quiet'
	| 'Timer';
export type HeatPump = ReturnType<typeof buildHeatPump>;
