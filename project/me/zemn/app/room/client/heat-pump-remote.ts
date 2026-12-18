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
import { carryItem, carrySeconds } from './held-item.js';
import { visitorLayer } from './visitor-layer.js';
import { frameReadingSurface } from './reading-distance.js';
import type { SceneWorkshop } from './scene-workshop.js';

const width = 0.056, length = 0.17;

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
	const radius = 0.008;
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
	targets.push(body);
	function face(width: number, depth: number, texture: T.Texture) {
		const mesh = new T.Mesh(
			new T.PlaneGeometry(width, depth),
			mat(0xffffff, { map: texture, emissiveMap: texture })
		);
		mesh.rotation.x = -Math.PI / 2;
		remote.add(mesh);
		return mesh;
	}
	const display = surface(420, 244, c => {
		const s = pump.settings;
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
	});
	const lcd = face(0.048, 0.034, display.texture);
	targets.push(lcd);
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
		display.redraw();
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

export function holdHeatPumpRemote(
	remote: T.Group, camera: T.PerspectiveCamera, stage: HTMLElement,
	xr?: { viewer: T.Object3D; rig: T.Object3D; hand?: T.Object3D }
) {
	const drawer = remote.parent!;
	const held = new T.Object3D();
	const cleared = remote.position.clone();
	cleared.y += 0.14;
	const carry = carryItem(remote, held, cleared);
	const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
	let progress = 0, returning = false, magnified = false;
	let frame: ReturnType<typeof frameReadingSurface> | undefined;
	const pan = new T.Vector2();
	function position() {
		if (!frame) return;
		pan.clamp(new T.Vector2(-frame.panX, -frame.panY), new T.Vector2(frame.panX, frame.panY));
		// The LCD sits 18.2 mm above the model origin, facing local +Y.
		held.position.set(pan.x, pan.y, -frame.distance - 0.0182 * frame.scale);
	}
	function fit() {
		if (xr || !stage.clientHeight || !stage.clientWidth) return;
		frame = frameReadingSurface({
			width: width + 0.004, height: length + 0.004,
			typeHeight: 0.034 * 29 / 244, pitch: 0, fov: camera.getEffectiveFOV(),
			aspect: camera.aspect, viewportHeight: stage.clientHeight, near: camera.near,
			wholeSpread: !magnified, restingDistance: 0, minimumMagnification: 1.5,
		});
		held.scale.setScalar(frame.scale);
		position();
	}
	if (xr) {
		const anchor = xr.hand ?? xr.viewer;
		anchor.add(held);
		held.rotation.set(xr.hand ? 0.62 : Math.PI / 2, 0, 0);
		held.position.set(0, xr.hand ? 0.055 : -0.04, xr.hand ? -0.10 : -0.28);
		// A lone controller needs to be free to point at the buttons.
		if (!xr.hand) xr.rig.attach(held);
	} else {
		camera.add(held);
		held.rotation.set(Math.PI / 2, 0, 0);
		fit();
	}
	held.updateWorldMatrix(true, true);
	// A little fill on the held handset keeps the LCD and molded legends
	// distinguishable even when the desk lamp and ceiling lights are off.
	const parts = remote.children.filter((child): child is T.Mesh<T.BufferGeometry, T.MeshStandardMaterial> =>
		child instanceof T.Mesh && child.material instanceof T.MeshStandardMaterial);
	function lightFace(part: typeof parts[number]) {
		part.material.emissive.copy(part.material.color).multiplyScalar(0.35);
	}
	// Draw the held handset after the room, in the nearest slice of the
	// depth buffer. Its keys still occlude one another as the XR hand turns.
	const order = remote.renderOrder;
	remote.renderOrder = 1000;
	const restore = parts.map(part => {
		lightFace(part);
		const before = part.onBeforeRender, after = part.onAfterRender;
		part.layers.set(visitorLayer);
		part.material.transparent = true;
		part.onBeforeRender = function (...args) {
			before.apply(this, args);
			const [renderer, , eye] = args;
			renderer.getContext().depthRange(eye.reversedDepth ? 0.99 : 0, eye.reversedDepth ? 1 : 0.01);
		};
		part.onAfterRender = function (...args) {
			args[0].getContext().depthRange(0, 1);
			after.apply(this, args);
		};
		return () => {
			part.onBeforeRender = before;
			part.onAfterRender = after;
			part.material.emissive.setHex(0);
			part.material.transparent = false;
			part.layers.set(0);
		};
	});
	function close() {
		remote.renderOrder = order;
		for (const reset of restore) reset();
		drawer.add(remote);
		carry(0);
		held.removeFromParent();
		remote.updateWorldMatrix(true, true);
	}
	const buttons = parts.filter(child => child.name && child.userData.pressSwitch);
	let selected = -1;
	function select(index: number) {
		if (selected >= 0) lightFace(buttons[selected]!);
		selected = index;
		const button = buttons[index]!;
		button.material.emissive.setHex(0x4880a8);
		if (frame) {
			pan.set(-button.position.x, button.position.z).multiplyScalar(frame.scale);
			position();
		}
		return button.name;
	}
	return {
		fit, close,
		get ready() { return progress === 1 && !returning; },
		get hand() { return xr?.hand; },
		advance(elapsed: number) {
			if (!returning && progress === 1) return false;
			const step = reducedMotion?.matches ? 1 : elapsed / carrySeconds;
			progress = T.MathUtils.clamp(progress + (returning ? -step : step), 0, 1);
			carry(progress);
			if (!returning && progress === 1) held.attach(remote);
			if (returning && progress === 0) { close(); return true; }
			return false;
		},
		fitWhole() { magnified = false; pan.set(0, 0); fit(); },
		pan(dx: number, dy: number) {
			if (!frame || progress < 1 || returning) return false;
			if (!magnified) { magnified = true; fit(); }
			if (!(frame.panX || frame.panY)) return false;
			const metresPerPixel = 2 * frame.distance * Math.tan(T.MathUtils.degToRad(camera.getEffectiveFOV() / 2)) / stage.clientHeight;
			pan.x += dx * metresPerPixel;
			pan.y -= dy * metresPerPixel;
			position();
			return true;
		},
		key(key: string, press: (button: T.Object3D) => void) {
			if (progress < 1 || returning) return false;
			if (frame && (key === '+' || key === '=' || key === '-')) {
				magnified = key !== '-';
				fit();
				return true;
			}
			if (key === 'Enter' && selected >= 0) { press(buttons[selected]!); return true; }
			const step = key === 'ArrowDown' ? 2 : key === 'ArrowUp' ? -2 :
				key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
			return step && buttons.length ? select(selected < 0 ? 0 : (selected + step + buttons.length) % buttons.length) ?? false : false;
		},
		putDown() {
			if (returning) return;
			returning = true;
			drawer.attach(remote);
		},
	};
}
