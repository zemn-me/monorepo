import * as assets from '../assets.js';
// The Bazel simulation supplies mono sources. Web Audio places them in room coordinates.
export function createStudyAudio() {
	const Context = window.AudioContext;
	if (!Context) return null;
	let ctx,
		loading,
		closed = false,
		rain,
		lastRain = -1,
		lastBeat = -1,
		paperIndex = 0;
	const buffers = new Map(),
		events = new AbortController();
	const names = [
		'tick',
		'tock',
		'paper0',
		'paper1',
		'paper2',
		'book60',
		'book200',
		'book600',
		'lift60',
		'lift200',
		'lift600',
		'drawer',
		'drawerStop',
		'gear',
		'chain',
		'knob',
		'rain',
	];
	async function unlock() {
		if (closed || document.hidden) return;
		try {
			if (!ctx) {
				ctx = new Context();
			}
			if (ctx.state !== 'running') await ctx.resume();
			if (closed) return;
			if (!loading)
				loading = Promise.all(
					names.map(async name => {
						if (buffers.has(name)) return;
						const response = await fetch(assets[name], {
							signal: events.signal,
						});
						if (!response.ok)
							throw Error('Missing audio asset ' + name);
						const buffer = await ctx.decodeAudioData(
							await response.arrayBuffer()
						);
						if (!closed) buffers.set(name, buffer);
					})
				).catch(() => {
					loading = null;
				});
		} catch { /* Audio can resume on the next gesture. */ }
	}
	for (const type of ['pointerup', 'keydown'])
		document.addEventListener(type, unlock, { signal: events.signal });
	function pause() {
		if (ctx?.state === 'running') ctx.suspend().catch(() => {});
	}
	document.addEventListener(
		'visibilitychange',
		() => {
			if (document.hidden) pause();
			else if (ctx) unlock();
		},
		{ signal: events.signal }
	);
	window.addEventListener('pagehide', pause, { signal: events.signal });
	window.addEventListener(
		'pageshow',
		() => {
			if (ctx) unlock();
		},
		{ signal: events.signal }
	);
	if (navigator.userActivation?.isActive) unlock();

	function play(name, pos, gain, rate = 1, when = 0, loop = false) {
		if (closed || ctx?.state !== 'running' || !buffers.has(name))
			return;
		const source = ctx.createBufferSource(),
			pan = ctx.createPanner(),
			volume = ctx.createGain();
		source.buffer = buffers.get(name);
		source.playbackRate.value = rate;
		source.loop = loop;
		pan.panningModel = 'equalpower';
		pan.refDistance = 0.85;
		pan.rolloffFactor = 0.8;
		pan.setPosition(pos.x, pos.y, pos.z);
		volume.gain.value = gain;
		source.connect(volume).connect(pan).connect(ctx.destination);
		source.onended = () => {
			source.disconnect();
			volume.disconnect();
			pan.disconnect();
		};
		source.start(when);
		return { source, volume };
	}
	const pane = { x: -2.05, y: 1.55, z: -3.37 };
	function update(eye, forward, up, clock, weather, ms) {
		if (closed || ctx?.state !== 'running' || document.hidden)
			return;
		const l = ctx.listener;
		if (l.positionX) {
			for (const [axis, k] of [
				['X', 'x'],
				['Y', 'y'],
				['Z', 'z'],
			]) {
				l['position' + axis].value = eye[k];
				l['forward' + axis].value = forward[k];
				l['up' + axis].value = up[k];
			}
		} else {
			l.setPosition(eye.x, eye.y, eye.z);
			l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
		}
		const beat = Math.ceil(ms / 1000),
			delay = beat - ms / 1000;
		if (beat !== lastBeat && buffers.has('tick') && buffers.has('tock')) {
			// Schedule ahead on the audio clock, including when a visual frame runs long.
			play(
				beat % 2 ? 'tick' : 'tock',
				clock,
				0.15,
				1,
				ctx.currentTime + delay
			);
			lastBeat = beat;
		}
		const level = weather.kind === 'rain' ? 0.13 + 0.3 * weather.wet : 0;
		if (level && !rain) rain = play('rain', pane, 0, 1, 0, true);
		if (rain && level !== lastRain) {
			rain.volume.gain.setTargetAtTime(level, ctx.currentTime, 0.18);
			if (!level) {
				rain.source.stop(ctx.currentTime + 1);
				rain = null;
			}
			lastRain = level;
		}
	}
	function paper(pos) {
		play(
			'paper' + (paperIndex++ % 3),
			pos,
			0.24,
			0.96 + Math.random() * 0.08
		);
	}
	function book(pos, grams, settingDown) {
		const ref = grams < 110 ? 60 : grams < 345 ? 200 : 600;
		play(
			(settingDown ? 'book' : 'lift') + ref,
			pos,
			(settingDown ? 0.35 : 0.13) * Math.min(1.5, Math.sqrt(grams / 140)),
			Math.max(0.45, Math.min(2.3, Math.sqrt(ref / grams)))
		);
	}
	const sliding = new Map();
	function drawer(key, pos, area, moving, closing) {
		const track = sliding.get(key);
		if (moving === Boolean(track)) return;
		// Use panel span for resonance and panel area as a proxy for load on the runners.
		const span = Math.sqrt(area / 0.2);
		const pitch = 1 / span;
		const level = Math.sqrt(span);
		if (moving) {
			const slide = play('drawer', pos, 0.13 * level, pitch, 0, true);
			if (slide) {
				slide.volume.gain.setValueAtTime(0, ctx.currentTime);
				slide.volume.gain.linearRampToValueAtTime(
					0.13 * level,
					ctx.currentTime + 0.025
				);
				sliding.set(key, slide);
			}
		} else {
			track.volume.gain.setTargetAtTime(0, ctx.currentTime, 0.009);
			track.source.stop(ctx.currentTime + 0.05);
			sliding.delete(key);
			play('drawerStop', pos, (closing ? 0.24 : 0.16) * level, pitch);
		}
	}
	function gear(pos) {
		play('gear', pos, 0.19, 0.97 + Math.random() * 0.06);
	}
	function switchSound(pos, chain) {
		play(chain ? 'chain' : 'knob', pos, chain ? 0.22 : 0.15);
	}
	function close() {
		if (closed) return;
		closed = true;
		events.abort();
		if (ctx) {
			ctx.onstatechange = null;
			ctx.close().catch(() => {});
		}
		buffers.clear();
	}
	return { unlock, update, paper, book, drawer, gear, switchSound, close };
}
