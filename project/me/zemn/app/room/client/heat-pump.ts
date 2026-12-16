import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { shell } from './room-dimensions.js';
import { wingServiceWallX } from './garden-entrance.js';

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

	// A concealed line set rises behind the head and crosses above the ceiling
	// into the entrance wing. Only its final drop is exposed on the service wall.
	const serviceZ = shell.south + 1.35;
	const condenserZ = serviceZ + 0.28;
	const chase = mat(0x6f6354, { roughness: 0.86 });
	const aboveCeiling = shell.ceiling + 0.095;
	const wingVoidX = (shell.east + wingServiceWallX) / 2;
	const headConnectionX = x + 0.34;
	const serviceX = wingServiceWallX - 0.055;
	const line = [
		new T.Vector3(headConnectionX, y, wall + 0.036),
		new T.Vector3(headConnectionX, y, wall - 0.1),
		new T.Vector3(headConnectionX, aboveCeiling, wall - 0.1),
		new T.Vector3(headConnectionX, aboveCeiling, wall + 0.38),
		new T.Vector3(wingVoidX, aboveCeiling, wall + 0.38),
		new T.Vector3(wingVoidX, aboveCeiling, serviceZ),
		new T.Vector3(wingVoidX, 2.18, serviceZ),
		new T.Vector3(serviceX, 2.18, serviceZ),
		new T.Vector3(serviceX, 0.70, serviceZ),
		new T.Vector3(wingServiceWallX - 0.24, 0.70, serviceZ),
	];
	for (const [i, end] of line.entries()) {
		if (!i) continue;
		const start = line[i - 1]!;
		box(chase, (start.x + end.x) / 2, (start.y + end.y) / 2, (start.z + end.z) / 2,
			Math.max(0.044, Math.abs(end.x - start.x)), Math.max(0.044, Math.abs(end.y - start.y)),
			Math.max(0.044, Math.abs(end.z - start.z)));
	}
	// Wall brackets leave a clear inlet behind the condenser and discharge
	// toward the service garden, away from both study windows.
	box(enamel, wingServiceWallX - 0.255, 0.64, condenserZ, 0.31, 0.56, 0.79);
	for (const offset of [-0.25, 0.25]) {
		box(bezel, wingServiceWallX - 0.22, 0.337, condenserZ + offset, 0.44, 0.046, 0.042);
		box(bezel, wingServiceWallX - 0.02, 0.43, condenserZ + offset, 0.04, 0.23, 0.042);
	}
	const grille = new T.Mesh(new T.CircleGeometry(0.22, 48), black);
	grille.name = 'Service garden condenser grille';
	grille.position.set(wingServiceWallX - 0.411, 0.64, condenserZ - 0.095);
	grille.rotation.y = -Math.PI / 2;
	scene.add(grille);
	for (let i = -7; i <= 7; i++) {
		const dy = i * 0.028;
		box(bezel, grille.position.x - 0.004, grille.position.y + dy, grille.position.z,
			0.01, 0.009, 2 * Math.sqrt(0.22 ** 2 - dy ** 2));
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
