import type { HeatPump, RemoteKey } from './heat-pump.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function placeHeatPumpRemote(
	{ mat, surface }: SceneWorkshop,
	targets: T.Object3D[],
	pump: HeatPump
) {
	const remote = new T.Group();
	remote.name = 'Heat pump remote';
	const outline = new T.Shape();
	const width = 0.056,
		length = 0.17,
		radius = 0.008;
	const x = width / 2,
		y = length / 2;
	outline.moveTo(-x + radius, -y);
	outline.lineTo(x - radius, -y);
	outline.quadraticCurveTo(x, -y, x, -y + radius);
	outline.lineTo(x, y - radius);
	outline.quadraticCurveTo(x, y, x - radius, y);
	outline.lineTo(-x + radius, y);
	outline.quadraticCurveTo(-x, y, -x, y - radius);
	outline.lineTo(-x, -y + radius);
	outline.quadraticCurveTo(-x, -y, -x + radius, -y);
	const body = new T.Mesh(
		new T.ExtrudeGeometry(outline, {
			depth: 0.014,
			bevelThickness: 0.002,
			bevelSize: 0.002,
			bevelSegments: 3,
		}),
		mat(0xd9cbaa)
	);
	body.rotation.x = -Math.PI / 2;
	body.position.y = 0.002;
	remote.add(body);
	function face(width: number, depth: number, texture: T.Texture) {
		const mesh = new T.Mesh(
			new T.PlaneGeometry(width, depth),
			mat(0xffffff, { map: texture })
		);
		mesh.rotation.x = -Math.PI / 2;
		remote.add(mesh);
		return mesh;
	}
	const display = surface(420, 244, () => {});
	const lcd = face(0.048, 0.034, display.texture);
	lcd.position.set(0, 0.0182, -0.06);
	let lastReading = '';
	lcd.onBeforeRender = () => {
		const s = pump.settings;
		const reading = [
			s.power,
			s.temperature,
			s.speed,
			s.mode,
			s.swing,
			s.quiet,
			s.timerHours,
		].join('/');
		if (reading === lastReading) return;
		lastReading = reading;
		const c = display.ctx;
		c.fillStyle = '#a8b59d';
		c.fillRect(0, 0, 420, 244);
		c.fillStyle = '#23362a';
		c.font = 'bold 50px sans-serif';
		c.fillText(s.power ? s.mode.toUpperCase() : 'OFF', 16, 55);
		if (s.power) {
			c.font = 'bold 76px monospace';
			c.fillText(
				s.mode === 'Fan' ? 'FAN' : s.temperature + '°C',
				14,
				139
			);
			c.font = '32px sans-serif';
			c.fillText(
				'FAN ' + s.speed.toUpperCase() + (s.quiet ? ' · QUIET' : ''),
				16,
				181
			);
			c.fillText(
				[s.swing && 'SWING', s.timerHours && s.timerHours + 'h OFF']
					.filter(Boolean)
					.join(' · '),
				16,
				226
			);
		}
		display.texture.needsUpdate = true;
	};
	const keys: RemoteKey[] = [
		'Power',
		'Mode',
		'Temp −',
		'Temp +',
		'Fan',
		'Swing',
		'Quiet',
		'Timer',
	];
	keys.forEach((key, i) => {
		const x = i % 2 ? 0.013 : -0.013;
		const z = -0.027 + Math.floor(i / 2) * 0.029;
		const cap = new T.Mesh(
			new T.BoxGeometry(0.024, 0.004, 0.021),
			mat(key === 'Power' ? 0xab6143 : 0xddd6c5)
		);
		cap.position.set(x, 0.02, z);
		cap.name = key;
		remote.add(cap);
		const label = surface(144, 96, c => {
			c.fillStyle = key === 'Power' ? '#ab6143' : '#ddd6c5';
			c.fillRect(0, 0, 144, 96);
			c.fillStyle = '#211c15';
			c.font = 'bold 38px sans-serif';
			c.textAlign = 'center';
			c.fillText(key, 72, 60, 138);
		});
		const legend = face(0.023, 0.019, label.texture);
		legend.position.set(x, 0.0221, z);
		for (const part of [cap, legend]) {
			part.userData.pressSwitch = () => pump.press(key);
			targets.push(part);
		}
	});
	return remote;
}
