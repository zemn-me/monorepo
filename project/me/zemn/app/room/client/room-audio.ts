import { rainExposure, type HearthDraught, type Wind } from './wind.js';
import type { ContactMaterial } from './contact-material.js';
import { shell, studyWindows } from './room-dimensions.js';
import type { Climate } from './weather.js';
import { createRoomAcoustics, type Point } from './room-acoustics.js';
import * as synth from './synthesis.js';
// Targets describe the dry field one metre from an emitter. Each second
// argument is the measured A-weighted RMS of its unscaled synth in dBFS.
// 82 is the virtual full-scale reference for this mix, leaving impact headroom.
function sourceGain(targetDbA: number, synthDbFS: number) {
	return 10 ** ((targetDbA - 82 - synthDbFS) / 20);
}

const tapGain: Record<ContactMaterial, number> = {
	fabric: sourceGain(19, -59.4),
	drapery: sourceGain(27, -23.4),
	leather: sourceGain(28, -46.9),
	paper: sourceGain(31, -43.3),
	plaster: sourceGain(35, -39.7),
	solid: sourceGain(38, -37.1),
	wood: sourceGain(40, -32.4),
	glass: sourceGain(42, -27),
	metal: sourceGain(44, -27.5),
};

export function createStudyAudio() {
	const Context = window.AudioContext;
	if (!Context) return null;
	let ctx: AudioContext | undefined;
	let acoustics: ReturnType<typeof createRoomAcoustics> | undefined;
	let closed = false,
		lastBeat = -1,
		nextRain = 0,
		nextCrackle = 0;
	// The glass and solid wall patches radiate independently into the room.
	const rainSurfaces = [
		...studyWindows.map(({x, z, yaw, width}) => ({
			position: { x, y: 1.55, z },
			normal: [Math.sin(yaw), Math.cos(yaw)] as const,
			render: synth.rainOnGlass(),
			gain: sourceGain(36, -34) * Math.sqrt(width / studyWindows.reduce((total, w) => total + w.width, 0)),
		})),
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
			gain: sourceGain(25, -40.7),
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
	let draft: ReturnType<typeof play>;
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
		// The remote requests quiet, low and high at loads .22, .35 and 1.
		const dbA =
			level < 0.35
				? 19 + 6 * Math.max(0, (level - 0.22) / 0.13)
				: 25 + (16 * (level - 0.35)) / 0.65;
		blower.volume.gain.setTargetAtTime(
			level ? sourceGain(dbA, -18.8) : 0,
			now,
			0.35
		);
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
		hearth: Point,
		fireLevel: number,
		draught: HearthDraught,
		weather: Climate,
		wind: Wind,
		ms: number
	) {
		if (closed || ctx?.state !== 'running' || document.hidden) return;
		acoustics?.update(eye);
		updateBlower(unit, load);
		if (fireLevel > 0 && !draft)
			draft = play(synth.fireDraft, hearth, 0, 1, 0, true);
		if (draft) {
			draft.source.playbackRate.setTargetAtTime(1 + 0.15 * draught.draw, ctx.currentTime, 0.18);
			draft.volume.gain.setTargetAtTime(
				sourceGain(34.3 + 3 * draught.draw, -25.9) * fireLevel,
				ctx.currentTime,
				0.12
			);
			if (!fireLevel) {
				draft.source.stop(ctx.currentTime + 0.6);
				draft = undefined;
			}
		}
		if (fireLevel > 0.1 && ctx.currentTime >= nextCrackle) {
			play(synth.fireCrackle, hearth, sourceGain(34.7, -32.5) * fireLevel);
			nextCrackle = ctx.currentTime + (0.22 + Math.random() * 1.7) / (1 + 0.5 * draught.heat);
		}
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
				sourceGain(28, -19.4),
				1,
				ctx.currentTime + delay
			);
			lastBeat = beat;
		}
		const level =
			weather.kind === 'rain' ? 10 ** (((weather.wet - 0.6) * 12) / 20) : 0;
		if (level && nextRain < ctx.currentTime + 0.15) {
			const when = Math.max(ctx.currentTime + 0.015, nextRain);
			for (const {
				position,
				render,
				gain,
				normal,
			} of rainSurfaces) {
				const exposure = rainExposure(wind, normal[0], normal[1]);
				const voice = play(
					() => render(weather.wet * exposure),
					position,
					level * gain * Math.sqrt(exposure),
					1,
					when
				);
				if (voice) nextRain = when + voice.source.buffer!.duration;
			}
		}
	}
	function step(pos: Point, material: 'fabric' | 'wood') {
		const gain = material === 'fabric' ? sourceGain(36, -51.2) : sourceGain(50, -28.9);
		play(() => synth.footfall(material), pos, gain);
	}
	function tap(pos: Point, material: ContactMaterial) {
		play(() => synth.surfaceTap(material), pos, tapGain[material]);
	}
	function paper(pos: Point, durationSeconds = 0.36) {
		play(() => synth.pageTurn(durationSeconds), pos, sourceGain(34, -14.8));
	}
	function book(pos: Point, grams: number, settingDown: boolean) {
		const gain = settingDown ? sourceGain(47, -27.2) : sourceGain(35, -19.8);
		play(
			() => synth.binding(grams, settingDown),
			pos,
			gain * Math.min(1.5, Math.sqrt(grams / 140))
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
		const runnerGain = sourceGain(39, -24) * level;
		if (moving) {
			const slide = play(synth.runner, pos, runnerGain, pitch, 0, true);
			if (slide) {
				slide.volume.gain.setValueAtTime(0, ctx.currentTime);
				slide.volume.gain.linearRampToValueAtTime(
					runnerGain,
					ctx.currentTime + 0.025
				);
				sliding.set(key, slide);
			}
		} else {
			track.volume.gain.setTargetAtTime(0, ctx.currentTime, 0.009);
			track.source.stop(ctx.currentTime + 0.05);
			sliding.delete(key);
			play(
				synth.drawerStop,
				pos,
				sourceGain(closing ? 51 : 45, -24.3) * level,
				pitch
			);
		}
	}
	function lockedDrawer(pos: Point) {
		play(synth.lockedDrawerPull, pos, sourceGain(43, -25.9));
	}
	function switchSound(pos: Point, chain: boolean) {
		const gain = chain ? sourceGain(40, -22.1) : sourceGain(38, -21.9);
		play(() => synth.lightSwitch(chain), pos, gain);
	}
	function close() {
		if (closed) return;
		closed = true;
		events.abort();
		draft?.source.stop();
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
		lockedDrawer,
		switchSound,
		close,
	};
}

export type StudyAudio = ReturnType<typeof createStudyAudio>;
