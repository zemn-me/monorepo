import {
	faPowerOff,
	faFan,
	faClock,
	faVolumeLow,
	faArrowsUpDown,
	faCaretUp,
	faCaretDown,
	faSnowflake,
	faSun,
	faRotate,
	type IconDefinition,
} from '@fortawesome/free-solid-svg-icons';
import type { HeatPump, RemoteKey } from './heat-pump.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

const symbols = {
	Power: faPowerOff,
	Fan: faFan,
	Swing: faArrowsUpDown,
	Quiet: faVolumeLow,
	Timer: faClock,
	'Temp +': faCaretUp,
	'Temp −': faCaretDown,
	Auto: faRotate,
	Heat: faSun,
	Cool: faSnowflake,
} as const;

function printSymbol(
	c: CanvasRenderingContext2D,
	icon: IconDefinition,
	x: number,
	y: number,
	size: number
) {
	const [w, h, , , path] = icon.icon;
	c.save();
	c.translate(x, y);
	const scale = size / Math.max(w, h);
	c.scale(scale, scale);
	c.translate(-w / 2, -h / 2);
	for (const d of typeof path === 'string' ? [path] : path)
		c.fill(new Path2D(d));
	c.restore();
}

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
		if (s.power) {
			printSymbol(c, symbols[s.mode], 48, 54, 53);
			if (s.mode !== 'Fan') {
				c.font = '116px monospace';
				c.fillText(String(s.temperature), 115, 145);
				c.font = '42px sans-serif';
				c.fillText('°C', 266, 83);
			}
			printSymbol(c, faFan, 38, 194, 38);
			if (s.speed === 'Auto') {
				c.font = 'bold 29px sans-serif';
				c.fillText('A', 70, 206);
			} else {
				const bars = { Low: 1, Med: 2, High: 3 }[s.speed];
				for (let i = 0; i < bars; i++)
					c.fillRect(
						68 + i * 19,
						211 - (i + 1) * 12,
						14,
						(i + 1) * 12
					);
			}
			if (s.swing) printSymbol(c, symbols.Swing, 158, 194, 32);
			if (s.quiet) printSymbol(c, symbols.Quiet, 213, 194, 34);
			if (s.timerHours) {
				printSymbol(c, faClock, 290, 194, 35);
				c.font = '32px monospace';
				c.fillText(s.timerHours + 'h', 317, 205);
			}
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
			new T.CylinderGeometry(0.0105, 0.011, 0.004, 32),
			mat(key === 'Power' ? 0xab6143 : 0xddd6c5)
		);
		cap.scale.x = 1.13;
		cap.position.set(x, 0.02, z);
		cap.name = key;
		remote.add(cap);
		const label = surface(144, 96, c => {
			c.fillStyle = key === 'Power' ? '#ab6143' : '#ddd6c5';
			c.fillRect(0, 0, 144, 96);
			c.fillStyle = '#282a26';
			if (key === 'Mode') {
				c.font = 'bold 40px sans-serif';
				c.textAlign = 'center';
				c.fillText('MODE', 72, 62);
			} else printSymbol(c, symbols[key], 72, 48, 72);
		});
		const legend = face(0.017, 0.011, label.texture);
		legend.position.set(x, 0.0221, z);
		for (const part of [cap, legend]) {
			part.userData.pressSwitch = () => pump.press(key);
			targets.push(part);
		}
	});
	return remote;
}
