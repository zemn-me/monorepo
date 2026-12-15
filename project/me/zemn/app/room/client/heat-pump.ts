import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { masonryDepth, shell } from './room-dimensions.js';

type Mode = 'heating' | 'cooling' | 'idle';

export function heatPumpMode(
	temp: number,
	previous: Mode,
	setpoint = 22
): Mode {
	if (temp <= setpoint - 1 || (previous === 'heating' && temp < setpoint))
		return 'heating';
	if (temp >= setpoint + 1 || (previous === 'cooling' && temp > setpoint))
		return 'cooling';
	return 'idle';
}

export function buildHeatPump({ scene, box, mat, black }: SceneWorkshop) {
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
	const outside = wall - masonryDepth - 0.01;
	const pipeFoot = 0.77;
	box(enamel, x + 0.41, (pipeFoot + y) / 2, outside - 0.033, 0.072, y - pipeFoot, 0.064);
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
	const modes = ['Auto', 'Cool', 'Heat', 'Fan'] as const;
	const speeds = ['Auto', 'Low', 'Med', 'High'] as const;
	let modeIndex = 0,
		speedIndex = 0,
		phase = 0,
		timer = 0;
	let demand: Mode = 'idle';
	let cooling = false;
	const settings = {
		power: true,
		mode: modes[0] as (typeof modes)[number],
		temperature: 22,
		speed: speeds[0] as (typeof speeds)[number],
		swing: false,
		quiet: false,
		timerHours: 0,
	};
	return {
		position: hinge.position,
		get fireLit() {
			return demand === 'heating';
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
			const running =
				settings.power &&
				demand !== 'heating' &&
				(cooling || settings.mode === 'Fan');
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
