import { bindScreenshot } from './screenshot.js';
import type { geometryScene, GeometryEngine } from './geometry.js';
import { renderer } from './renderer.js';

interface Engine {
	memory: WebAssembly.Memory;
	wasmdoom_wad_alloc(size: number): number;
	wasmdoom_argv_ptr(): number;
	wasmdoom_init(): void;
	wasmdoom_tick(): void;
	wasmdoom_keydown(code: number): void;
	wasmdoom_keyup(code: number): void;
	wasmdoom_get_framebuffer(): number;
	wasmdoom_get_palette(): number;
}
interface Host {
	attach(
		engine: Engine,
		music: Uint8Array
	): {
		drain(): void;
		start(): void;
		suspend(): void;
		resume(): void;
	};
	stageArgv(memory: WebAssembly.Memory, ptr: number, args: string[]): void;
}
function bytes(id: string): Uint8Array<ArrayBuffer> {
	const data = atob(document.getElementById(id)!.textContent!.trim());
	return Uint8Array.from(data, char => char.charCodeAt(0));
}
const keyCodes: Record<string, number> = {
	KeyW: 0xad,
	ArrowUp: 0xad,
	KeyS: 0xaf,
	ArrowDown: 0xaf,
	KeyA: 44,
	KeyD: 46,
	ArrowLeft: 0xac,
	ArrowRight: 0xae,
	Space: 0x9d,
	ControlLeft: 0x9d,
	KeyE: 32,
	ShiftLeft: 0xb6,
	ShiftRight: 0xb6,
	Escape: 27,
	Enter: 13,
	Backspace: 127,
	Tab: 9,
	Equal: 61,
	Minus: 45,
};
function doomKey(event: KeyboardEvent) {
	if (/^Digit[0-9]$/.test(event.code)) return event.code.charCodeAt(5);
	return keyCodes[event.code];
}
function bindControls(engine: Engine, sound: ReturnType<Host['attach']>) {
	const held = new Map<string, number>();
	function press(source: string, code: number) {
		if (held.has(source)) return;
		sound.start();
		if (![...held.values()].includes(code)) engine.wasmdoom_keydown(code);
		held.set(source, code);
	}
	function release(source: string) {
		const code = held.get(source);
		held.delete(source);
		if (code !== undefined && ![...held.values()].includes(code))
			engine.wasmdoom_keyup(code);
	}
	window.addEventListener('keydown', event => {
		if (
			(event.key === 'Tab' &&
				event.target instanceof Element &&
				event.target.closest('a, [role="button"]')) ||
			event.metaKey ||
			event.altKey ||
			(event.ctrlKey && event.code !== 'ControlLeft')
		)
			return;
		const code = doomKey(event);
		if (code !== undefined) {
			event.preventDefault();
			press(event.code, code);
		}
		if (
			!event.repeat &&
			event.key.length === 1 &&
			event.key.charCodeAt(0) < 128
		) {
			engine.wasmdoom_keydown(0x100 | event.key.charCodeAt(0));
		}
	});
	window.addEventListener('keyup', event => release(event.code));
	window.addEventListener('blur', () => {
		for (const source of held.keys()) release(source);
	});
	document.addEventListener('visibilitychange', () =>
		document.hidden ? sound.suspend() : sound.resume()
	);
	for (const target of document.querySelectorAll<SVGElement>('[data-key]')) {
		target.addEventListener('pointerdown', event => {
			event.preventDefault();
			target.setPointerCapture(event.pointerId);
			press(String(event.pointerId), keyCodes[target.dataset.key!]!);
		});
		target.addEventListener('lostpointercapture', event =>
			release(String(event.pointerId))
		);
	}
	document
		.getElementById('screen')!
		.addEventListener('pointerdown', () => sound.start());
}
export async function play(host: Host, createScene?: typeof geometryScene) {
	const status = document.getElementById('status')!;
	const stream = new Blob([bytes('campaign')])
		.stream()
		.pipeThrough(new DecompressionStream('gzip'));
	const wad = new Uint8Array(await new Response(stream).arrayBuffer());
	const mode = document
		.getElementById('campaign')!
		.getAttribute('data-mode')!;
	const scene = createScene?.(wad, mode);
	const { instance } = await WebAssembly.instantiate(
		bytes('engine'),
		scene ? { scene: scene.imports } : {}
	);
	const engine = instance.exports as unknown as Engine & GeometryEngine;
	scene?.attach(engine);
	const ptr = engine.wasmdoom_wad_alloc(wad.length);
	if (!ptr) throw new Error('Insufficient memory for the campaign.');
	new Uint8Array(engine.memory.buffer, ptr, wad.length).set(wad);
	const warp = mode === 'commercial' ? ['1'] : ['1', '1'];
	host.stageArgv(engine.memory, engine.wasmdoom_argv_ptr(), [
		'-mode',
		mode,
		'-skill',
		'3',
		'-warp',
		...warp,
	]);
	const sound = host.attach(engine, bytes('music'));
	engine.wasmdoom_init();
	sound.drain();
	bindControls(engine, sound);
	const screen = document.getElementById('screen')!;
	let screenshotButton = document.getElementById('screenshot');
	const draw = scene ? scene.draw : renderer(screen);
	const frameTime = 1000 / 35;
	let last = performance.now();
	let sampleStart = last;
	let elapsed = frameTime;
	let frames = 0;
	let previousPresented = 0;
	let step: 1 | 2 = 1;
	document.addEventListener('visibilitychange', () => {
		last = sampleStart = performance.now();
		frames = 0;
		previousPresented = scene?.presented ?? 0;
		elapsed = 0;
	});
	function update(now: number) {
		try {
			elapsed += Math.max(0, Math.min(now - last, 4 * frameTime));
			last = now;
			if (elapsed >= frameTime) {
				while (elapsed >= frameTime) {
					scene?.beforeTick();
					engine.wasmdoom_tick();
					sound.drain();
					elapsed -= frameTime;
				}

				const mem = engine.memory.buffer;
				draw(
					new Uint8Array(
						mem,
						engine.wasmdoom_get_framebuffer(),
						64000
					),
					new Uint8Array(mem, engine.wasmdoom_get_palette(), 768),
					step
				);
				if (screenshotButton && (!scene || scene.presented > 0)) {
					bindScreenshot(
						screenshotButton,
						screen.parentNode as SVGSVGElement
					);
					screenshotButton = null;
				}
				frames++;
			}
			if (now - sampleStart >= 2000) {
				const count = scene
					? scene.presented - previousPresented
					: frames;
				previousPresented = scene?.presented ?? 0;
				const fps = (count * 1000) / (now - sampleStart);
				status.textContent =
					fps.toFixed(1) +
					(scene
						? ' FPS · geometry'
						: ' FPS · ' + 320 / step + ' × ' + 200 / step);
				if (!scene && fps < 27) step = 2;
				sampleStart = now;
				frames = 0;
			}
			requestAnimationFrame(update);
		} catch (error) {
			status.textContent = String(error);
		}
	}
	requestAnimationFrame(update);
}
