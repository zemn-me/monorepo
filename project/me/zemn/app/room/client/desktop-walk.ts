import * as T from 'three';
import { touchSticks } from './touch-sticks.js';

export function desktopWalk(
	canvas: HTMLCanvasElement,
	camera: T.PerspectiveCamera,
	isReading: () => boolean,
	canStand: (x: number, z: number) => boolean,
	step: (x: number, z: number) => void,
	leave: () => void
) {
	const events = new AbortController();
	const options = { signal: events.signal };
	let crouched = false;
	const toggleCrouch = () => { crouched = !crouched; };
	const sticks = touchSticks(canvas.parentElement!, events.signal, toggleCrouch);
	const keys = new Set<string>();
	const directions = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
	const locked = () => document.pointerLockElement === canvas;
	let eyeHeight = 1.61;
	let captured = false,
		releasing = false,
		walked = 0;
	function capture() {
		if (isReading() || locked()) return;
		canvas.requestPointerLock?.()?.catch(() => {});
	}
	function release() {
		keys.clear();
		if (locked()) {
			releasing = true;
			document.exitPointerLock();
		}
	}
	document.addEventListener(
		'pointerlockchange',
		() => {
			const active = locked();
			if (active)
				canvas.parentElement?.setAttribute('data-mouse-look', '');
			else canvas.parentElement?.removeAttribute('data-mouse-look');
			const escaped = captured && !active && !releasing;
			captured = active;
			releasing = false;
			if (escaped) leave();
		},
		options
	);
	document.addEventListener(
		'mousemove',
		e => {
			if (!locked() || isReading()) return;
			camera.rotation.y -= e.movementX * 0.002;
			camera.rotation.x = T.MathUtils.clamp(
				camera.rotation.x - e.movementY * 0.002,
				-1.49,
				1.49
			);
		},
		options
	);
	window.addEventListener(
		'keydown',
		e => {
			if (
				(!directions.has(e.code) && e.code !== 'KeyC') ||
				e.ctrlKey ||
				e.metaKey ||
				e.altKey ||
				isReading()
			)
				return;
			e.preventDefault();
			if (e.code === 'KeyC') {
				if (!e.repeat) toggleCrouch();
				return;
			}
			keys.add(e.code);
			if (!e.repeat) capture();
		},
		options
	);
	window.addEventListener('keyup', e => keys.delete(e.code), options);
	window.addEventListener('blur', () => keys.clear(), options);
	document.addEventListener('visibilitychange', () => keys.clear(), options);
	canvas.addEventListener('contextmenu', e => e.preventDefault(), options);
	function advance(dt: number) {
		const reading = isReading();
		sticks.setReading(reading);
		if (reading) return;
		const previousHeight = eyeHeight;
		eyeHeight = T.MathUtils.damp(eyeHeight, crouched ? 0.85 : 1.61, 12, dt);
		camera.position.y += eyeHeight - previousHeight;
		camera.rotation.y -= sticks.look.x * 2 * dt;
		camera.rotation.x = T.MathUtils.clamp(camera.rotation.x - sticks.look.y * 1.6 * dt, -1.49, 1.49);
		const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS')) - sticks.move.y;
		const right = Number(keys.has('KeyD')) - Number(keys.has('KeyA')) + sticks.move.x;
		const magnitude = Math.hypot(forward, right);
		if (!magnitude) return;
		const distance = (1.65 * dt) / Math.max(1, magnitude);
		const yaw = camera.rotation.y;
		const { x, z } = camera.position;
		const nextX =
			x + (right * Math.cos(yaw) - forward * Math.sin(yaw)) * distance;
		const nextZ =
			z - (forward * Math.cos(yaw) + right * Math.sin(yaw)) * distance;
		// Resolve each axis separately so the walker slides along furniture and walls.
		if (canStand(nextX, z)) camera.position.x = nextX;
		if (canStand(camera.position.x, nextZ)) camera.position.z = nextZ;
		const moved = Math.hypot(camera.position.x - x, camera.position.z - z);
		if (moved > 0) camera.position.y = eyeHeight;
		walked += moved;
		if (walked >= 0.62) {
			walked -= 0.62;
			step(camera.position.x, camera.position.z);
		}
	}
	return {
		advance,
		get eyeHeight() { return eyeHeight; },
		stand() { crouched = false; eyeHeight = 1.61; },
		capture,
		release,
		locked,
		disconnect() {
			events.abort();
			canvas.parentElement?.removeAttribute('data-mouse-look');
			release();
		},
	};
}
