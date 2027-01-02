import * as T from 'three';
import { strideLength, walkingSpeed, type StepMotion } from './walking-motion.js';
import { touchSticks } from './touch-sticks.js';

export const frameTime = (time: number) => time > 1e12 ? time - performance.timeOrigin : time;

export function desktopWalk(
	canvas: HTMLCanvasElement,
	camera: T.PerspectiveCamera,
	isReading: (inputTime?: number) => boolean,
	canStand: (x: number, z: number) => boolean,
	floorHeight: (x: number, z: number) => number,
	step: (x: number, z: number, motion: StepMotion, heading: T.Quaternion) => void,
	readKey: (key: string, repeating?: boolean) => boolean | string,
	activate: (time: number) => void,
	moveHeldObject?: (event: MouseEvent) => boolean,
	readingHelp = () => canvas.parentElement?.dataset.readingHelp
) {
	canvas.tabIndex = 0;
	const stage = canvas.parentElement!;
	const selection = document.createElement('output');
	selection.dataset.printedLink = '';
	selection.setAttribute('aria-live', 'polite');
	stage.append(selection);
	let previousHelp: string | undefined;
	let heldArrow: {key: string; start: number; next: number} | undefined;
	function updateHelp(reading: boolean) {
		const help = reading ? readingHelp() : stage.dataset.keyboardHelp;
		if (help === previousHelp) return;
		previousHelp = help;
		selection.textContent = '';
		if (help) canvas.setAttribute('aria-description', help);
	}
	updateHelp(isReading());
	const events = new AbortController();
	const options = { signal: events.signal };
	let crouched = false;
	const toggleCrouch = (time: number) => {
		if (!isReading(time)) remember(time, {input: true, action: () => { if (!isReading()) crouched = !crouched; }});
	};
	const axes = {move: new T.Vector2(), look: new T.Vector2()};
	const sticks = touchSticks(canvas.parentElement!, events.signal, toggleCrouch,
		(time, side, x, y) => remember(time, {input: true, action: () => { axes[side].set(x, y); }}));
	const keys = new Set<string>();
	const directions = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
	const locked = () => document.pointerLockElement === canvas;
	let eyeHeight = 1.61;
	let walked = 0;
	let movingTime = 0;
	let resumeFrame = false;
	function controls() {
		return {
			forward: Number(keys.has('KeyW')) - Number(keys.has('KeyS')) - axes.move.y,
			right: Number(keys.has('KeyD')) - Number(keys.has('KeyA')) + axes.move.x,
			lookX: axes.look.x, lookY: axes.look.y,
		};
	}
	type Turn = (rotation: T.Euler) => void;
	type Change = {turn?: Turn; action?: () => void; placement?: boolean; input?: boolean; cancelPlacements?: () => boolean};
	const changes: (Change & {time: number})[] = [];
	const pickingCamera = new T.PerspectiveCamera();
	function remember(time: number, change: Change) {
		if (document.hidden && change.turn) return;
		const timestamp = frameTime(time);
		// Frame-driven transitions can arrive after input from a later
		// timestamp. Preserve dispatch order only among simultaneous events.
		const next = changes.findLastIndex(change => change.time <= timestamp) + 1;
		changes.splice(next, 0, {time: timestamp, ...change});
	}
	function aim(ray: T.Raycaster, point: T.Vector2, time: number) {
		// Input can arrive ahead of the next frame. Aim with turns delivered
		// by the pointer timestamp while leaving the rendered camera alone.
		pickingCamera.copy(camera, false);
		pickingCamera.parent = camera.parent;
		const timestamp = frameTime(time);
		if (!isReading()) for (const change of changes) {
			if (change.time > timestamp) break;
			change.turn?.(pickingCamera.rotation);
		}
		pickingCamera.updateWorldMatrix(true, false);
		ray.setFromCamera(point, pickingCamera);
	}
	function turnBy(time: number, pitch: number, yaw: number) {
		remember(time, {input: true, turn: rotation => {
			rotation.y += yaw;
			rotation.x = T.MathUtils.clamp(rotation.x + pitch, -1.49, 1.49);
		}});
	}
	function beginDrag(time: number) {
		let startingPitch = pickingCamera.rotation.x;
		// Seating or a doorway move can change the view before pointerdown.
		remember(time, {input: true, action: () => { startingPitch = camera.rotation.x; }});
		const pitchAt = (offset: number) => T.MathUtils.clamp(startingPitch + offset, -1.49, 1.49);
		return (time: number, before: number, after: number, yaw: number) => {
			remember(time, {input: true, turn: rotation => {
				rotation.y += yaw;
				rotation.x = T.MathUtils.clamp(rotation.x + pitchAt(after) - pitchAt(before), -1.49, 1.49);
			}});
		};
	}
	const startHeading = new T.Quaternion(), endHeading = new T.Quaternion();
	function resetStride() {
		walked = 0;
		movingTime = 0;
	}
	// A lock request can outlive its activating gesture. A selection withdraws
	// that request even if the browser reports its grant after the book closes.
	let releaseRequested = false;
	function pointerMode() {
		if (!locked()) return 'free';
		return releaseRequested || isReading(Infinity) ? 'releasing' : 'look';
	}
	function capture() {
		if (isReading(Infinity) || locked()) return;
		releaseRequested = false;
		canvas.requestPointerLock?.()?.then(() => {
			// The change listener has already gone if the room closed mid-request.
			if (events.signal.aborted && locked()) document.exitPointerLock();
		}, () => {});
	}
	function release() {
		releaseRequested = true;
		stage.removeAttribute('data-mouse-look');
		if (locked()) document.exitPointerLock();
	}
	document.addEventListener(
		'pointerlockchange',
		e => {
			// App switching can release pointer lock while the room stays open.
			const mode = pointerMode();
			stage.toggleAttribute('data-mouse-look', mode === 'look');
			if (mode === 'releasing') release();
			if (mode === 'free') remember(e.timeStamp, {action: () => keys.clear()});
		},
		options
	);
	document.addEventListener(
		'mousemove',
		e => {
			if (pointerMode() !== 'look' || isReading(e.timeStamp) || moveHeldObject?.(e)) return;
			turnBy(e.timeStamp, -e.movementY * 0.002, -e.movementX * 0.002);
		},
		options
	);
	window.addEventListener(
		'keydown',
		e => {
			if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey ||
				(e.shiftKey && !(e.key === '+' && isReading()))) return;
			if (e.target instanceof Element && e.target !== canvas && e.target !== document.body &&
				e.target !== canvas.closest('dialog') && e.target !== canvas.parentElement) return;
			if (!isReading(e.timeStamp) && e.target === canvas) {
				if (e.key === 'Enter') {
					e.preventDefault();
					if (!e.repeat) activate(e.timeStamp);
					return;
				}
				// Small angular increments allow even a narrow brass tab to be aimed at.
				const look = 0.012;
				const pitch = e.key === 'ArrowUp' ? look : e.key === 'ArrowDown' ? -look : 0;
				const yaw = e.key === 'ArrowLeft' ? look : e.key === 'ArrowRight' ? -look : 0;
				if (pitch || yaw) {
					turnBy(e.timeStamp, pitch, yaw);
					e.preventDefault();
					return;
				}
			}
			if (isReading()) {
				if (e.repeat) {
					if (heldArrow?.key === e.key) e.preventDefault();
					return;
				}
				const result = readKey(e.key);
				if (result) {
					if (result === true && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
						const start = frameTime(e.timeStamp);
						heldArrow = { key: e.key, start, next: start + 400 };
					}
					selection.textContent = typeof result === 'string' ? result : '';
					e.preventDefault();
				}
				return;
			}
			if (
				(!directions.has(e.code) && e.code !== 'KeyC') || isReading(e.timeStamp)
			)
				return;
			e.preventDefault();
			if (e.code === 'KeyC') {
				if (!e.repeat) toggleCrouch(e.timeStamp);
				return;
			}
			const code = e.code;
			if (!e.repeat) remember(e.timeStamp, {input: true, action: () => keys.add(code)});
			if (!e.repeat) capture();
		},
		options
	);
	window.addEventListener('keyup', e => {
		if (heldArrow?.key === e.key) heldArrow = undefined;
		const code = e.code;
		if (directions.has(code)) remember(e.timeStamp, {input: true, action: () => keys.delete(code)});
	}, options);
	document.addEventListener('focusout', () => { heldArrow = undefined; }, options);
	window.addEventListener('blur', e => {
		heldArrow = undefined;
		remember(e.timeStamp, {action: () => keys.clear()});
	}, options);
	document.addEventListener('visibilitychange', e => {
		heldArrow = undefined;
		remember(e.timeStamp, {action: () => keys.clear()});
		resumeFrame = true;
	}, options);
	canvas.addEventListener('contextmenu', e => e.preventDefault(), options);
	function advance(dt: number, elapsed: number, timestampMs: number) {
		const reading = isReading();
		updateHelp(reading);
		if (!reading) heldArrow = undefined;
		if (heldArrow && timestampMs >= heldArrow.next) {
			if (readKey(heldArrow.key, true)) {
				const seconds = (timestampMs - heldArrow.start - 400) / 1000;
				heldArrow.next = timestampMs + Math.max(85, 300 * Math.exp(-seconds));
			} else heldArrow = undefined;
		}
		sticks.setReading(isReading(Infinity), timestampMs);
		const walking = !resumeFrame && !reading && dt > 0 && elapsed > 0;
		resumeFrame = false;
		if (!changes.length) {
			if (walking) move(dt, elapsed);
			return;
		}
		// A busy animation callback can report an earlier timestamp than
		// events already delivered. Leave those events for their own frame.
		const future = changes.findIndex(change => change.time > timestampMs);
		const ready = changes.splice(0, future < 0 ? changes.length : future);
		const cancelledThrough = ready.findLastIndex(change => change.cancelPlacements?.());
		const start = timestampMs - elapsed * 1000;
		let fraction = 0;
		for (const [index, change] of ready.entries()) {
			const next = walking ? T.MathUtils.clamp((change.time - start) / (elapsed * 1000), fraction, 1) : 0;
			if (next > fraction) move(dt * (next - fraction), elapsed * (next - fraction));
			if (!isReading()) change.turn?.(camera.rotation);
			if (!change.placement || index >= cancelledThrough) change.action?.();
			fraction = next;
		}
		if (walking && fraction < 1) move(dt * (1 - fraction), elapsed * (1 - fraction));
	}
	function move(dt: number, elapsed: number) {
		if (isReading()) return;
		const input = controls();
		const previousHeight = eyeHeight;
		eyeHeight = T.MathUtils.damp(eyeHeight, crouched ? 0.85 : 1.61, 12, dt);
		camera.position.y += eyeHeight - previousHeight;
		camera.getWorldQuaternion(startHeading);
		camera.rotation.y -= input.lookX * 2 * dt;
		camera.rotation.x = T.MathUtils.clamp(camera.rotation.x - input.lookY * 1.6 * dt, -1.49, 1.49);
		const {forward, right} = input;
		const magnitude = Math.hypot(forward, right);
		if (!magnitude) return;
		const distance = (walkingSpeed * dt) / Math.max(1, magnitude);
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
		if (moved === 0) return;
		camera.position.y = eyeHeight + floorHeight(camera.position.x, camera.position.z);
		movingTime += elapsed;
		walked += moved;
		if (walked >= strideLength) {
			const speed = moved / elapsed;
			walked -= strideLength;
			const remainingTime = walked / speed;
			const interval = movingTime - remainingTime;
			movingTime = remainingTime;
			const fraction = 1 - walked / moved;
			step(x + (camera.position.x - x) * fraction,
				z + (camera.position.z - z) * fraction, { speed, interval },
				startHeading.slerp(camera.getWorldQuaternion(endHeading), fraction));
		}
	}
	return {
		advance, beginDrag, aim,
		placeAt(time: number, placement: () => void, supersedes?: () => boolean) {
			remember(time, {input: true, placement: true, cancelPlacements: supersedes, action: () => { if (!isReading()) placement(); }});
		},
		cancelPlacements(time: number, applies: () => boolean) {
			remember(time, {cancelPlacements: applies});
		},
		interactAt(time: number, action: () => void) { remember(time, {action}); },
		get eyeHeight() { return eyeHeight; },
		stand() { crouched = false; eyeHeight = 1.61; resetStride(); },
		resetStride,
		capture,
		releaseForReading(time: number) {
			heldArrow = undefined;
			const cutoff = frameTime(time);
			// Cancel already-delivered gestures that belong after the book
			// selection, even if a subsequent frame opens and closes the book.
			for (let i = changes.length - 1; i >= 0 && changes[i]!.time > cutoff; i--)
				if (changes[i]!.input) changes.splice(i, 1);
			remember(time, {action: () => {
				keys.clear();
				axes.move.set(0, 0);
				axes.look.set(0, 0);
			}});
			sticks.setReading(true, time);
			release();
		},
		pointerMode,
		disconnect() {
			heldArrow = undefined;
			events.abort();
			selection.remove();
			changes.length = 0;
			release();
		},
	};
}
