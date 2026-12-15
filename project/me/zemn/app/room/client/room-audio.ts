import { rainExposure, type Wind } from './wind.js';
import type { ContactMaterial } from './contact-material.js';
import { shell } from './room-dimensions.js';
import type { Climate } from './weather.js';
import { createRoomAcoustics, type Point } from './room-acoustics.js';
import * as synth from './synthesis.js';
export function createStudyAudio() {
	const Context = window.AudioContext;
	if (!Context) return null;
	let ctx: AudioContext | undefined;
	let acoustics: ReturnType<typeof createRoomAcoustics> | undefined;
	let closed = false,
		lastBeat = -1,
		nextRain = 0;
	// The glass and solid wall patches radiate independently into the room.
	const rainSurfaces = [
		{
			position: { x: -2.05, y: 1.55, z: shell.south },
			normal: [0, 1] as const,
			render: synth.rainOnGlass(),
			transmission: 1,
		},
		...(
			[
				[{ x: 1.7, y: 1.7, z: shell.south }, [0, 1]],
				[{ x: shell.east, y: 1.7, z: 0 }, [1, 0]],
				[{ x: shell.west, y: 1.7, z: 0 }, [-1, 0]],
				[{ x: 1.1, y: 1.7, z: shell.north }, [0, -1]],
			] as const
		).map(([position, normal]) => ({
			normal,
			position,
			render: synth.rainThroughWall(),
			transmission: 0.64,
		})),
	];
	const events = new AbortController();
	async function unlock() {
		if (closed || document.hidden) return;
		try {
			if (!ctx) {
				ctx = new Context();
				acoustics = createRoomAcoustics(ctx);
			}
			if (ctx.state !== 'running') await ctx.resume();
		} catch {
			/* Audio can resume on the next gesture. */
		}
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

	function play(
		generate: () => Float32Array,
		pos: Point,
		gain: number,
		rate = 1,
		when = 0,
		loop = false
	) {
		if (closed || ctx?.state !== 'running' || !acoustics) return;
		const source = ctx.createBufferSource(),
			volume = ctx.createGain();
		const samples = generate();
		const buffer = ctx.createBuffer(1, samples.length, synth.sampleRate);
		buffer.getChannelData(0).set(samples);
		source.buffer = buffer;
		source.playbackRate.value = rate;
		source.loop = loop;
		volume.gain.value = gain;
		source.connect(volume);
		const release = acoustics.connect(volume, pos);
		source.onended = () => {
			source.disconnect();
			volume.disconnect();
			release();
		};
		source.start(when);
		return { source, volume };
	}
	let blower: ReturnType<typeof play>;
	let blowerLevel = 0;
	function updateBlower(position: Point, load: number) {
		if (!ctx) return;
		const level = Math.round(load * 40) / 40;
		if (level === blowerLevel) return;
		blowerLevel = level;
		const now = ctx.currentTime;
		if (level && !blower)
			blower = play(synth.blower, position, 0, 0.72, now, true);
		if (!blower) return;
		blower.volume.gain.setTargetAtTime(level * 0.18, now, 0.35);
		blower.source.playbackRate.setTargetAtTime(
			0.72 + level * 0.48,
			now,
			0.45
		);
		if (!level) {
			blower.source.stop(now + 1.8);
			blower = undefined;
		}
	}
	function update(
		eye: Point,
		forward: Point,
		up: Point,
		clock: Point,
		unit: Point,
		load: number,
		weather: Climate,
		wind: Wind,
		ms: number
	) {
		if (closed || ctx?.state !== 'running' || document.hidden) return;
		acoustics?.update(eye);
		updateBlower(unit, load);
		const l = ctx.listener;
		if (l.positionX) {
			for (const [axis, k] of [
				['X', 'x'],
				['Y', 'y'],
				['Z', 'z'],
			] as const) {
				l[`position${axis}`].value = eye[k];
				l[`forward${axis}`].value = forward[k];
				l[`up${axis}`].value = up[k];
			}
		} else {
			l.setPosition(eye.x, eye.y, eye.z);
			l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
		}
		const beat = Math.ceil(ms / 1000),
			delay = beat - ms / 1000;
		if (beat !== lastBeat) {
			// Schedule ahead on the audio clock, including when a visual frame runs long.
			play(
				() => synth.escapement(beat % 2 === 0),
				clock,
				0.15,
				1,
				ctx.currentTime + delay
			);
			lastBeat = beat;
		}
		const level = weather.kind === 'rain' ? 0.13 + 0.3 * weather.wet : 0;
		if (level && nextRain < ctx.currentTime + 0.15) {
			const when = Math.max(ctx.currentTime + 0.015, nextRain);
			for (const {
				position,
				render,
				transmission,
				normal,
			} of rainSurfaces) {
				const exposure = rainExposure(wind, normal[0], normal[1]);
				const voice = play(
					() => render(weather.wet * exposure),
					position,
					level * transmission * Math.sqrt(exposure),
					1,
					when
				);
				if (voice) nextRain = when + voice.source.buffer!.duration;
			}
		}
	}
	function step(pos: Point, material: ContactMaterial) {
		play(() => synth.footfall(material), pos, 0.52);
	}
	function tap(pos: Point, material: ContactMaterial) {
		play(() => synth.surfaceTap(material), pos, 0.2);
	}
	function paper(pos: Point, durationSeconds = 0.36) {
		play(() => synth.pageTurn(durationSeconds), pos, 0.24);
	}
	function book(pos: Point, grams: number, settingDown: boolean) {
		play(
			() => synth.binding(grams, settingDown),
			pos,
			(settingDown ? 0.35 : 0.13) * Math.min(1.5, Math.sqrt(grams / 140))
		);
	}
	const sliding = new Map();
	function drawer(
		key: object,
		pos: Point,
		area: number,
		moving: boolean,
		closing: boolean
	) {
		const track = sliding.get(key);
		if (!ctx || moving === Boolean(track)) return;
		// Use panel span for resonance and panel area as a proxy for load on the runners.
		const span = Math.sqrt(area / 0.2);
		const pitch = 1 / span;
		const level = Math.sqrt(span);
		if (moving) {
			const slide = play(synth.runner, pos, 0.13 * level, pitch, 0, true);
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
			play(synth.drawerStop, pos, (closing ? 0.24 : 0.16) * level, pitch);
		}
	}
	function switchSound(pos: Point, chain: boolean) {
		play(() => synth.lightSwitch(chain), pos, chain ? 0.22 : 0.15);
	}
	function close() {
		if (closed) return;
		closed = true;
		events.abort();
		blower?.source.stop();
		acoustics?.close();
		if (ctx) {
			ctx.onstatechange = null;
			ctx.close().catch(() => {});
		}
	}
	return {
		unlock,
		update,
		step,
		tap,
		paper,
		book,
		drawer,
		switchSound,
		close,
	};
}

export type StudyAudio = ReturnType<typeof createStudyAudio>;
