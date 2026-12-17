import type { TerrainHeight, TrainWeather } from './train-propagation.js';
import { soundTrain, trainBuffers } from './train-sound.js';
import type { StepMotion } from './walking-motion.js';
import { rainExposure, type HearthDraught, type Wind } from './wind.js';
import type { ContactMaterial } from './contact-material.js';
import { shell, studyWindows } from './room-dimensions.js';
import type { Climate } from './weather.js';
import { createRoomAcoustics, type Point } from './room-acoustics.js';
import * as synth from './synthesis.js';
import { soundLevels, sourceGain, type SoundLevel } from './sound-levels.js';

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
			profile: soundLevels.rainGlass,
			gain: Math.sqrt(width / studyWindows.reduce((total, w) => total + w.width, 0)),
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
			profile: soundLevels.rainWall,
			gain: 1,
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
	let passing: ReturnType<typeof soundTrain> | undefined;
	let buffers: ReturnType<typeof trainBuffers> | undefined;
	let pressure: ReturnType<typeof synth.trainPressure> | undefined;
	let preparation: MessageChannel | undefined;
	function stopPreparing() {
		preparation?.port1.close();
		preparation?.port2.close();
		preparation = undefined;
	}
	function prepareTrain(context: AudioContext) {
		if (preparation !== undefined) return;
		const render = pressure ??= synth.trainPressure();
		const channel = preparation = new MessageChannel();
		// Posting a task yields to rendering without the minimum delay that
		// browsers impose on a chain of nested timers.
		channel.port1.onmessage = () => {
			if (preparation !== channel) return;
			if (closed || document.hidden || context.state !== 'running') {
				stopPreparing();
				return;
			}
			const pcm = render();
			if (pcm) {
				buffers = trainBuffers(context,pcm);
				pressure = undefined;
				stopPreparing();
			} else channel.port2.postMessage(null);
		};
		channel.port2.postMessage(null);
	}
	function stopTrain() {
		stopPreparing();
		passing?.close();
		passing = undefined;
	}
	function train(seconds: number | undefined, position: Point | undefined, ear: Point, openArea: number,
		weather: TrainWeather, terrain: TerrainHeight) {
		if (!ctx || !acoustics || closed || ctx.state !== 'running' || document.hidden ||
			seconds === undefined || !position) {
			if (passing || preparation !== undefined) stopTrain();
			return;
		}
		// Late preparation, a gesture or a page resume joins the current pass. The
		// completion callback never starts a whistle belonging to a past frame.
		if (!buffers) {
			prepareTrain(ctx);
			return;
		}
		if (passing && Math.abs(seconds-passing.startSeconds-(ctx.currentTime-passing.started)) > 0.25) stopTrain();
		passing ??= soundTrain(ctx,acoustics,seconds,ear,buffers,weather.temp);
		passing.update(seconds,ear,openArea,weather,terrain);
	}
	function pause() {
		stopTrain();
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
		pos: Point & {openAir?:boolean},
		profile: SoundLevel,
		gain = 1,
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
		const calibration = ctx.createGain();
		calibration.gain.value = sourceGain(profile);
		source.connect(calibration).connect(volume);
		const release = acoustics.connect(volume, pos);
		source.onended = () => {
			source.disconnect();
			calibration.disconnect();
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
			blower = play(synth.blower, position, soundLevels.blowerHigh, 0, 0.72, now, true);
		if (!blower) return;
		// The remote requests quiet, low and high at loads .22, .35 and 1.
		const dbA =
			level < 0.35
				? 19 + 6 * Math.max(0, (level - 0.22) / 0.13)
				: 25 + (16 * (level - 0.35)) / 0.65;
		blower.volume.gain.setTargetAtTime(
			level ? 10 ** ((dbA - soundLevels.blowerHigh.targetDbA) / 20) : 0,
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
		acoustics?.update(eye, forward, up);
		updateBlower(unit, load);
		if (fireLevel > 0 && !draft)
			draft = play(synth.fireDraft, hearth, soundLevels.fireDraft, 0, 1, 0, true);
		if (draft) {
			draft.source.playbackRate.setTargetAtTime(1 + 0.15 * draught.draw, ctx.currentTime, 0.18);
			draft.volume.gain.setTargetAtTime(
				10 ** ((3 * draught.draw) / 20) * fireLevel,
				ctx.currentTime,
				0.12
			);
			if (!fireLevel) {
				draft.source.stop(ctx.currentTime + 0.6);
				draft = undefined;
			}
		}
		if (fireLevel > 0.1 && ctx.currentTime >= nextCrackle) {
			play(synth.fireCrackle, hearth, soundLevels.fireCrackle, fireLevel);
			nextCrackle = ctx.currentTime + (0.22 + Math.random() * 1.7) / (1 + 0.5 * draught.heat);
		}
		const beat = Math.ceil(ms / 1000),
			delay = beat - ms / 1000;
		if (beat !== lastBeat) {
			// Schedule ahead on the audio clock, including when a visual frame runs long.
			play(
				() => synth.escapement(beat % 2 === 0),
				clock,
				soundLevels.clock,
				1,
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
				profile,
				gain,
				normal,
			} of rainSurfaces) {
				const exposure = rainExposure(wind, normal[0], normal[1]);
				const voice = play(
					() => render(weather.wet * exposure),
					position,
					profile,
					level * gain * Math.sqrt(exposure),
					1,
					when
				);
				if (voice) nextRain = when + voice.source.buffer!.duration;
			}
		}
	}
	const footfall = synth.createStudyWalker();
	function step(pos: Point, material: synth.WalkingMaterial, openAir: boolean, side: 1 | -1, motion?: StepMotion) {
		const profile=openAir && material==='wood' ? soundLevels.outdoorBoards : soundLevels.footstep[material];
		play(() => footfall(material, side, motion), {...pos,openAir}, profile);
	}
	function tap(pos: Point, material: ContactMaterial) {
		play(() => synth.surfaceTap(material), pos, soundLevels.tap[material]);
	}
	function paper(pos: Point, durationSeconds = 0.36) {
		play(() => synth.pageTurn(durationSeconds), pos, soundLevels.page);
	}
	function book(pos: Point, grams: number, settingDown: boolean) {
		const profile = settingDown ? soundLevels.bookDown : soundLevels.bookUp;
		play(
			() => synth.binding(grams, settingDown),
			pos,
			profile,
			Math.min(1.5, Math.sqrt(grams / 140))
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
			const slide = play(synth.runner, pos, soundLevels.drawerSlide, level, pitch, 0, true);
			if (slide) {
				slide.volume.gain.setValueAtTime(0, ctx.currentTime);
				slide.volume.gain.linearRampToValueAtTime(
					level,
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
				closing ? soundLevels.drawerClose : soundLevels.drawerOpen,
				level,
				pitch
			);
		}
	}
	function hood(pos: Point, opening: boolean) {
		if (opening) switchSound(pos, false);
		play(synth.runner, pos, soundLevels.drawerSlide, 0.4, 2.6);
	}
	function lockedDrawer(pos: Point) {
		play(synth.lockedDrawerPull, pos, soundLevels.lockedDrawer);
	}
	function switchSound(pos: Point, chain: boolean) {
		const profile = chain ? soundLevels.chain : soundLevels.wallSwitch;
		play(() => synth.lightSwitch(chain), pos, profile);
	}
	function close() {
		if (closed) return;
		closed = true;
		events.abort();
		pressure = undefined;
		buffers = undefined;
		stopTrain();
		draft?.source.stop();
		blower?.source.stop();
		acoustics?.close();
		if (ctx) {
			ctx.onstatechange = null;
			ctx.close().catch(() => {});
		}
	}
	return {
		train,
		unlock,
		update,
		step,
		tap,
		paper,
		book,
		drawer,
		hood,
		lockedDrawer,
		switchSound,
		close,
	};
}

export type StudyAudio = ReturnType<typeof createStudyAudio>;
