import {
	createArenaScene,
	DEFAULT_POSE,
	EYE_HEIGHT,
	renderScene,
	stepPlayer,
} from '#root/project/me/zemn/app/experiments/arena/scene.js';
import { unwrap } from '#root/ts/result/result.js';

const root = document.querySelector('svg')!;
const viewport = root.querySelector<SVGSVGElement>('#view')!;
const drawing = root.querySelector<SVGGElement>('#drawing')!;
const scene = createArenaScene();
let pose = DEFAULT_POSE;
const keys = new Set<string>();
const held = new Map<number, string>();
const moveKeys = [
	'KeyW',
	'KeyA',
	'KeyS',
	'KeyD',
	'ShiftLeft',
	'ShiftRight',
	'Space',
	'ArrowUp',
	'ArrowDown',
	'ArrowLeft',
	'ArrowRight',
];
let jump = false;
let animation = 0;
let previous = 0;
let drag: { id: number; x: number; y: number } | undefined;

function paint() {
	const lines = unwrap(renderScene(scene, pose, 1200, 800));
	for (const [index, line] of lines.entries()) {
		let path = drawing.children.item(index);
		if (!path) {
			path = document.createElementNS(
				'http://www.w3.org/2000/svg',
				'path'
			);
			drawing.append(path);
		}
		path.setAttribute(
			'd',
			'M' + line.x1 + ' ' + line.y1 + 'L' + line.x2 + ' ' + line.y2
		);
		path.setAttribute('opacity', String(line.opacity));
		path.setAttribute('stroke-width', String(line.width));
	}
	while (drawing.children.length > lines.length)
		drawing.lastElementChild!.remove();
}

function look(dx: number, dy: number) {
	pose = {
		...pose,
		yaw: pose.yaw + dx,
		pitch: Math.max(
			-Math.PI * 0.45,
			Math.min(Math.PI * 0.45, pose.pitch + dy)
		),
	};
}

function tick(now: number) {
	const dt = previous ? Math.min(0.05, (now - previous) / 1000) : 0;
	previous = now;
	const pressed = (key: string) =>
		keys.has(key) || [...held.values()].includes(key);
	const turn = Number(pressed('ArrowRight')) - Number(pressed('ArrowLeft'));
	const tilt = Number(pressed('ArrowDown')) - Number(pressed('ArrowUp'));
	if (turn || tilt) look(turn * dt * 1.6, tilt * dt * 1.6);
	pose = stepPlayer(
		pose,
		{
			forward: Number(pressed('KeyW')) - Number(pressed('KeyS')),
			strafe: Number(pressed('KeyD')) - Number(pressed('KeyA')),
			sprint: pressed('ShiftLeft') || pressed('ShiftRight'),
			jump,
		},
		dt
	);
	jump = false;
	paint();
	animation = 0;
	if (
		keys.size ||
		held.size ||
		pose.verticalVelocity ||
		pose.position[1]![0]! > EYE_HEIGHT
	)
		schedule();
	else previous = 0;
}
function schedule() {
	if (!animation) animation = requestAnimationFrame(tick);
}
window.addEventListener('keydown', e => {
	if (e.altKey || e.ctrlKey || e.metaKey || !moveKeys.includes(e.code))
		return;
	if (
		e.target instanceof Element &&
		e.target.closest('[role="button"]') &&
		e.code === 'Space'
	)
		return;
	e.preventDefault();
	keys.add(e.code);
	if (e.code === 'Space' && !e.repeat) jump = true;
	schedule();
});
window.addEventListener('keyup', e => keys.delete(e.code));
function release() {
	keys.clear();
	held.clear();
	drag = undefined;
	jump = false;
	previous = 0;
}
window.addEventListener('blur', release);
document.addEventListener('visibilitychange', () => {
	if (document.hidden) release();
});
viewport.addEventListener('pointerdown', e => {
	if (e.button !== 0 || !e.isPrimary) return;
	viewport.focus();
	drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
	viewport.setPointerCapture(e.pointerId);
	if (e.pointerType === 'mouse' && viewport.requestPointerLock) {
		void viewport.requestPointerLock()?.catch(() => {
			/* Drag remains available. */
		});
	}
});
document.addEventListener('mousemove', e => {
	if (document.pointerLockElement !== viewport) return;
	look(e.movementX * 0.0025, e.movementY * 0.0025);
	paint();
});
viewport.addEventListener('pointermove', e => {
	if (
		!drag ||
		e.pointerId !== drag.id ||
		document.pointerLockElement === viewport
	)
		return;
	look((e.clientX - drag.x) * 0.0035, (e.clientY - drag.y) * 0.0035);
	drag.x = e.clientX;
	drag.y = e.clientY;
	paint();
});
viewport.addEventListener('lostpointercapture', () => {
	drag = undefined;
});
document.addEventListener('pointerlockchange', release);

for (const control of root.querySelectorAll<SVGGElement>('[data-key]')) {
	const code = control.dataset.key!;
	control.addEventListener('pointerdown', e => {
		if (e.button !== 0) return;
		control.setPointerCapture(e.pointerId);
		held.set(e.pointerId, code);
		if (code === 'Space') jump = true;
		schedule();
	});
	control.addEventListener('lostpointercapture', e =>
		held.delete(e.pointerId)
	);
	control.addEventListener('keydown', e => {
		if (e.code !== 'Space' && e.code !== 'Enter') return;
		e.preventDefault();
		e.stopPropagation();
		if (code === 'Space' && !e.repeat) jump = true;
		keys.add(code);
		schedule();
	});
	control.addEventListener('keyup', e => {
		if (e.code === 'Space' || e.code === 'Enter') keys.delete(code);
	});
	control.addEventListener('blur', () => keys.delete(code));
}

const motionButton = root.querySelector<SVGGElement>('#motion')!;
const motionLabel = motionButton.querySelector('text')!;
let baseline:
	| { beta: number; gamma: number; yaw: number; pitch: number }
	| undefined;
function orient(event: DeviceOrientationEvent) {
	const { beta, gamma } = event;
	if (
		beta == null ||
		gamma == null ||
		document.pointerLockElement === viewport ||
		drag
	) {
		baseline = undefined;
		return;
	}
	baseline ??= { beta, gamma, yaw: pose.yaw, pitch: pose.pitch };
	const delta = (angle: number) => ((angle + 540) % 360) - 180;
	const yaw = baseline.yaw + (delta(gamma - baseline.gamma) * Math.PI) / 180;
	const pitch =
		baseline.pitch - (delta(beta - baseline.beta) * Math.PI) / 270;
	look(yaw - pose.yaw, pitch - pose.pitch);
	paint();
}
async function calibrate() {
	try {
		const sensor =
			DeviceOrientationEvent as typeof DeviceOrientationEvent & {
				requestPermission?: () => Promise<string>;
			};
		if (
			sensor.requestPermission &&
			(await sensor.requestPermission()) !== 'granted'
		) {
			motionLabel.textContent = 'Tilt unavailable';
			return;
		}
		baseline = undefined;
		window.addEventListener('deviceorientation', orient);
		motionLabel.textContent = 'Recalibrate tilt';
	} catch {
		motionLabel.textContent = 'Tilt unavailable';
	}
}
if (typeof DeviceOrientationEvent !== 'undefined') {
	motionButton.removeAttribute('display');
	motionButton.addEventListener('click', () => void calibrate());
	motionButton.addEventListener('keydown', e => {
		if (e.code === 'Space' || e.code === 'Enter') {
			e.preventDefault();
			if (!e.repeat) void calibrate();
		}
	});
}
