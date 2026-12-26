import { bakeChamberDecays, chamberAt, type ChamberDecays, type WallLoss } from './house-acoustics.js';
import { routeBirdCall, choosePerches } from './bird-propagation.js';
import { birdActivity, reportingRate, singers } from './garden-birds.js';
import { atmosphericLoss, speedOfSound, type TerrainHeight, type TrainWeather } from './train-propagation.js';
import { soundTrain, trainBuffers } from './train-sound.js';
import type { StepMotion } from './walking-motion.js';
import { rainExposure, type HearthDraught, type Wind } from './wind.js';
import type { ContactMaterial } from './contact-material.js';
import { shell, studyWindows } from './room-dimensions.js';
import type { Climate } from './weather.js';
import { hingeProfile, hingePitch, hingeRadiation, type HingeMaterial, type HingeLeaf } from './door-mechanics.js';
import { createRoomAcoustics, type Point } from './room-acoustics.js';
import { sampleRate, type WalkingMaterial } from './synthesis.js';
import { audioBuffer, createSoundRenderer } from './sound-renderer.js';
import type { SoundRequest } from './sound-worker.js';
import { soundLevels, tapGains, sourceGain, type SoundLevel } from './sound-levels.js';

export function createStudyAudio() {
	const Context = window.AudioContext;
	if (!Context) return null;
	let ctx: AudioContext | undefined;
	let upstairs=false;
	let acoustics: ReturnType<typeof createRoomAcoustics> | undefined;
	let renderer: ReturnType<typeof createSoundRenderer> | undefined;
	let rooms=bakeChamberDecays();
	let wallLoss:WallLoss=()=>0;
	let responseKey:string|undefined;
	const responses=new Map<string,AudioBuffer>();
	function updateResponse(eye:Point) {
		const key=chamberAt(eye);
		if(key===responseKey) return;
		responseKey=key;
		const profile=key && rooms[key], context=ctx;
		if(!key || !profile || !context || !renderer) return;
		const cached=responses.get(key);
		if(cached) { acoustics?.setResponse(cached); return; }
		renderer.request(['reverb',context.sampleRate,profile],channels=>{
			if(closed || !channels) {
				if(responseKey===key) responseKey=undefined;
				return;
			}
			const buffer=audioBuffer(context,channels,context.sampleRate);
			if(responses.size>=6) responses.delete(responses.keys().next().value!);
			responses.set(key,buffer);
			if(responseKey===key) acoustics?.setResponse(buffer);
		});
	}
	const retryLoops = new Set<() => void>();
	let epoch = 0;
	let active = !document.hidden;
	let closed = false,
		lastBeat = -1,
		nextRain = 0;
	// The glass and solid wall patches radiate independently into the room.
	const rainSurfaces = [
		...studyWindows.map(({x, z, yaw, width}) => ({
			position: { x, y: 1.55, z },
			normal: [Math.sin(yaw), Math.cos(yaw)] as const,
			glass: true,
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
			position: {...position, diffuse:true},
			glass: false,
			profile: soundLevels.rainWall,
			gain: 1,
		})),
	];
	const events = new AbortController();
	async function unlock() {
		if (closed || !active || document.hidden) return;
		try {
			if (!ctx) {
				ctx = new Context();
				acoustics = createRoomAcoustics(ctx);
				acoustics.setWallLoss(wallLoss);
			}
			if (!renderer || renderer.closed) {
				renderer = createSoundRenderer();
				responseKey=undefined;
				for (const retry of retryLoops) retry();
				retryLoops.clear();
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
	let preparation: number | undefined;
	function prepareTrain(context: AudioContext) {
		if (preparation !== undefined || !renderer || renderer.closed) return;
		preparation = renderer.request(['train', context.sampleRate], channels => {
			preparation = undefined;
			if (channels) buffers = trainBuffers(context, channels);
		});
	}
	function stopTrain() {
		if (preparation !== undefined) renderer?.pauseTrain(preparation);
		preparation = undefined;
		passing?.close();
		passing = undefined;
	}
	function train(seconds: number | undefined, ear: Point, openArea: number,
		weather: TrainWeather, terrain: TerrainHeight) {
		if (!ctx || !acoustics || !active || closed || ctx.state !== 'running' || document.hidden ||
			seconds === undefined) {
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
		active = false;
		epoch++;
		rainPending = false;
		stopTrain();
		for (const perch of perches) {
			perch.voice?.stop();
			perch.voice = undefined;
		}
		if (ctx?.state === 'running') ctx.suspend().catch(() => {});
	}
	document.addEventListener(
		'visibilitychange',
		() => {
			if (document.hidden) pause();
			else { active = true; if (ctx) unlock(); }
		},
		{ signal: events.signal }
	);
	window.addEventListener('pagehide', pause, { signal: events.signal });
	window.addEventListener(
		'pageshow',
		() => {
			active = !document.hidden;
			if (ctx) unlock();
		},
		{ signal: events.signal }
	);

	// Callers can automate gain and pitch while the PCM is in flight. Releasing
	// a drawer or extinguishing a fire before its loop arrives cancels the start.
	function play(
		sound: SoundRequest | Float32Array,
		pos: (Point & {openAir?:boolean; diffuse?:boolean}) | ((node: GainNode) => () => void),
		profile: SoundLevel,
		gain = 1,
		rate = 1,
		when?: number,
		loop = false,
		highShelfDb?:number
	) {
		if (closed || !active || document.hidden || ctx?.state !== 'running' || !acoustics || !renderer || (!loop && renderer.closed)) return;
		const context = ctx, room = acoustics, requested = epoch;
		const requestedAt = when ?? context.currentTime;
		const source = context.createBufferSource(), volume = context.createGain();
		const position = typeof pos === 'function' ? pos : {...pos};
		source.playbackRate.value = rate;
		source.loop = loop;
		volume.gain.value = gain;
		let started = false, cancelled = false;
		function start(samples?: Float32Array) {
			if (!samples || cancelled || closed) return;
			if (!loop && (requested !== epoch || document.hidden || context.state !== 'running' ||
				context.currentTime - requestedAt >= samples.length / (sampleRate * rate))) return;
			// Keep the output connected while the last exterior path and its
			// reflections drain (up to 65 m of orchard plus the room).
			const tail = !loop && typeof position === 'function' ? Math.ceil(0.35*sampleRate) : 0;
			source.buffer = audioBuffer(context, [samples], sampleRate, tail);
			const calibration = context.createGain();
			calibration.gain.value = sourceGain(profile);
			let shelf:BiquadFilterNode | undefined;
			if(highShelfDb!==undefined) {
				shelf=context.createBiquadFilter();
				shelf.type='highshelf';
				shelf.frequency.value=1200;
				shelf.gain.value=highShelfDb;
				source.connect(shelf).connect(calibration);
			} else source.connect(calibration);
			calibration.connect(volume);
			const release = typeof position === 'function' ? position(volume) : room.connect(volume, position);
			source.onended = () => {
				source.disconnect();
				shelf?.disconnect();
				calibration.disconnect();
				volume.disconnect();
				release();
			};
			// A scheduled clock stroke belongs to its beat even when synthesis
			// finishes late. Unscheduled gestures retain their initial attack.
			const now = context.currentTime;
			const offset = !loop && when !== undefined ? Math.max(0, now - when) * rate : 0;
			source.start(Math.max(now, when ?? now), offset);
			started = true;
		}
		function render() {
			if (sound instanceof Float32Array) start(sound);
			else renderer!.request(sound, channels => {
				// A failed worker can be reopened on a gesture. Only voices
				// still held open by the scene should be retried then.
				if (!channels && loop && !closed && !cancelled) retryLoops.add(render);
				else start(channels?.[0]);
			});
		}
		render();
		return {
			source, volume,
			stop(at = 0) {
				cancelled = true;
				retryLoops.delete(render);
				if (started) source.stop(at);
			},
		};
	}
	const fires=new Map<Point,{draft?:ReturnType<typeof play>;nextCrackle:number}>();
	let blower: ReturnType<typeof play>;
	let blowerLevel = 0;
	let rainPending = false;
	function updateBlower(position: Point, load: number) {
		if (!ctx) return;
		const level = Math.round(load * 40) / 40;
		if (level === blowerLevel && (!level || blower)) return;
		blowerLevel = level;
		const now = ctx.currentTime;
		if (level && !blower)
			blower = play(['blower'], position, soundLevels.blowerHigh, 0, 0.72, now, true);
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
			blower.stop(now + 1.8);
			blower = undefined;
		}
	}
	const perches = singers.map(([bird,band]) => ({
		// One draw per species per visit. Moving the dials changes the
		// conditions without rerolling the garden every frame.
		encounter: Math.random(),
		bird, band, voice: undefined as ReturnType<typeof play>,
		until: 0, wait: 1+Math.random()*5, update: undefined as (() => void) | undefined,
	}));
	let trees: ReturnType<typeof choosePerches> | undefined;
	let lastListen = 0;
	const ear = { x:0, y:0, z:0 };
	function listen(now: number, weather: Climate, wind: Wind, windows: readonly {openArea: number}[], forks: readonly Point[]) {
		const dt = Math.min(0.25, now-lastListen);
		if (dt < 0.03) return;
		lastListen = now;
		trees ??= choosePerches(forks,singers.map(([, ,x,z]) => [x,z]));
		for (const [index,perch] of perches.entries()) {
			const tree = trees[index];
			if (!tree) continue;
			const {bird,band} = perch;
			const present = perch.encounter < reportingRate(bird,weather.orchardMonth);
			const activity = present ? birdActivity(bird,weather,wind) : 0;
			if (perch.voice && (now >= perch.until || !activity)) {
				perch.voice.volume.gain.setTargetAtTime(0,now,0.04);
				perch.voice.stop(now+0.2);
				perch.voice = undefined;
			}
			if (!activity) continue;
			if (perch.voice) {
				perch.update?.();
				continue;
			}
			perch.wait -= dt*activity;
			if (perch.wait>0) continue;
			// Bound the chorus to the original three simultaneous calls (six
			// apertures). Stagger the next attempt instead of queuing a burst.
			if (perches.filter(other => other.voice).length >= 3) {
				perch.wait = 0.25+Math.random();
				continue;
			}
			perch.wait = 2+Math.random()*6;
			perch.until = now+4;
			const absorption = atmosphericLoss(weather)[band]!, speed = speedOfSound(weather.temp);
			// Split one synthesized call. Each aperture has its own travel time,
			// glazing loss, apparent direction and room reflections.
			perch.voice = play(['bird',bird],node => {
				const paths = routeBirdCall(ctx!,acoustics!,node,tree,ear,windows,band,absorption,speed);
				perch.update = paths.update;
				return () => {
					if (perch.update === paths.update) perch.update = undefined;
					paths.close();
				};
			},soundLevels.birds[bird],0.72+Math.random()*0.28);
		}
	}
	function update(
		eye: Point,
		forward: Point,
		up: Point,
		clock: Point,
		unit: Point,
		load: number,
		hearths: readonly Point[],
		fireLevel: number,
		draught: HearthDraught,
		weather: Climate,
		wind: Wind,
		ms: number,
		windows?: readonly {openArea: number}[],
		forks?: readonly Point[],
		above=false
	) {
		if (closed || !active || ctx?.state !== 'running' || document.hidden || !renderer) return;
		upstairs=above;
		acoustics?.update(eye, forward, up);
		updateResponse(eye);
		updateBlower(unit, load);
		for(const hearth of hearths) {
			let fire=fires.get(hearth);
			if(!fire) fires.set(hearth,fire={nextCrackle:0});
			if (fireLevel > 0 && !fire.draft)
				fire.draft = play(['fireDraft'], hearth, soundLevels.fireDraft, 0, 1, 0, true);
			if (fire.draft) {
				fire.draft.source.playbackRate.setTargetAtTime(1 + 0.15 * draught.draw, ctx.currentTime, 0.18);
				fire.draft.volume.gain.setTargetAtTime(
					10 ** ((3 * draught.draw) / 20) * fireLevel,
					ctx.currentTime,
					0.12
				);
				if (!fireLevel) {
					fire.draft.stop(ctx.currentTime + 0.6);
					fire.draft = undefined;
				}
			}
			if (fireLevel > 0.1 && ctx.currentTime >= fire.nextCrackle) {
				play(['fireCrackle'], hearth, soundLevels.fireCrackle, fireLevel);
				fire.nextCrackle = ctx.currentTime + (0.22 + Math.random() * 1.7) / (1 + 0.5 * draught.heat);
			}
		}
		if(above) return;
		Object.assign(ear,eye);
		if (windows && forks) listen(ctx.currentTime, weather, wind, windows, forks);
		const beat = Math.ceil(ms / 1000),
			delay = beat - ms / 1000;
		if (beat !== lastBeat) {
			// Schedule ahead on the audio clock, including when a visual frame runs long.
			play(
				['clock', beat % 2 === 0],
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
		if (level && !renderer.closed && !rainPending && nextRain < ctx.currentTime + 0.15) {
			const context = ctx, requested = epoch;
			const exposure = rainSurfaces.map(({normal}) => rainExposure(wind, normal[0], normal[1]));
			rainPending = true;
			renderer.request(['rain', rainSurfaces.map(({glass}, i) => ({glass, wet: weather.wet * exposure[i]!}))], channels => {
				if (requested !== epoch) return;
				rainPending = false;
				if (upstairs || !channels || closed || !active || document.hidden || context.state !== 'running') return;
				const when = Math.max(context.currentTime + 0.015, nextRain);
				for (const [i, {position, profile, gain}] of rainSurfaces.entries()) {
					play(channels[i]!, position, profile, level * gain * Math.sqrt(exposure[i]!), 1, when);
				}
				nextRain = when + channels[0]!.length / sampleRate;
			});
		}
	}
	function step(pos: Point, material: WalkingMaterial, openAir: boolean, side: 1 | -1, motion?: StepMotion) {
		const profile=openAir && material==='wood' ? soundLevels.outdoorBoards : soundLevels.footstep[material];
		play(['step', material, side, motion], {...pos,openAir}, profile);
	}
	function tap(pos: Point, material: ContactMaterial) {
		play(['tap', material], pos, soundLevels.tap[material]);
	}
	function paper(pos: Point, durationSeconds = 0.36) {
		play(['paper', durationSeconds], pos, soundLevels.page);
	}
	function book(pos: Point, grams: number, settingDown: boolean) {
		const profile = settingDown ? soundLevels.bookDown : soundLevels.bookUp;
		play(
			['book', grams, settingDown],
			pos,
			profile,
			Math.min(1.5, Math.sqrt(grams / 140))
		);
	}
	const sliding = new Map<object, NonNullable<ReturnType<typeof play>>>();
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
			const slide = play(['runner'], pos, soundLevels.drawerSlide, level, pitch, 0, true);
			if (slide) {
				slide.volume.gain.setValueAtTime(0, ctx.currentTime);
				slide.volume.gain.linearRampToValueAtTime(
					level,
					ctx.currentTime + 0.025
				);
				sliding.set(key, slide);
			}
		} else if (track) {
			track.volume.gain.setTargetAtTime(0, ctx.currentTime, 0.009);
			track.stop(ctx.currentTime + 0.05);
			sliding.delete(key);
			play(
				['drawerStop'],
				pos,
				closing ? soundLevels.drawerClose : soundLevels.drawerOpen,
				level,
				pitch
			);
		}
	}
	type HingeVoice=NonNullable<ReturnType<typeof play>>;
	const hinges=new Map<object,{friction:HingeVoice;squeak?:HingeVoice}>();
	const profiles=new WeakMap<object,ReturnType<typeof hingeProfile> & ReturnType<typeof hingeRadiation>>();
	function hinge(key:object,pos:Point,speed:number,opening:boolean,mass:number,leaf:HingeLeaf,material:HingeMaterial) {
		if(!ctx) return;
		let voices=hinges.get(key);
		if(speed<.08) {
			if(voices) {
				for(const voice of [voices.friction,voices.squeak]) {
					voice?.volume.gain.setTargetAtTime(0,ctx.currentTime,.008);
					voice?.stop(ctx.currentTime+.04);
				}
				hinges.delete(key);
			}
			return;
		}
		let profile=profiles.get(key);
		if(!profile) {
			profile={...hingeProfile(leaf,pos),...hingeRadiation(material)};
			profiles.set(key,profile);
		}
		if(!voices) {
			const friction=play(['hingeFriction'],pos,soundLevels.doorHinge,0,1,undefined,true,profile.highShelfDb);
			if(!friction) return;
			const squeak=profile.squeakGain>.01 ? play(['openingHinge'],pos,soundLevels.openingHinge,0,1,undefined,true,profile.highShelfDb) : undefined;
			voices={friction,squeak};
			hinges.set(key,voices);
		}
		const gain=profile.amplitude*Math.min(2,Math.sqrt((mass/45)*(speed/8)));
		const pitch=hingePitch(leaf,mass,speed,opening,material);
		voices.friction.volume.gain.setTargetAtTime(gain,ctx.currentTime,.014);
		voices.friction.source.playbackRate.setTargetAtTime(pitch,ctx.currentTime,.018);
		voices.squeak?.volume.gain.setTargetAtTime(gain*profile.squeakGain,ctx.currentTime,.014);
		voices.squeak?.source.playbackRate.setTargetAtTime(pitch*profile.pitch,ctx.currentTime,.018);
	}
	function doorHardware(pos:Point,closing:boolean,width:number,energy:number,mass:number) {
		play(['doorHardware',closing,width,energy,mass],pos,closing ? soundLevels.doorSeat : soundLevels.doorRelease);
	}
	function curtain(pos:Point, stroke:import('./curtain-motion.js').CurtainStroke) {
		const voice=play(['curtain',stroke],pos,soundLevels.curtain,1,1,ctx?.currentTime);
		if(voice && ctx) {
			const context=ctx;
			return () => {
				voice.volume.gain.setTargetAtTime(0,context.currentTime,.008);
				voice.stop(context.currentTime+.04);
			};
		}
	}
	function hood(pos: Point, opening: boolean) {
		if (opening) switchSound(pos, false);
	}
	function runningWater(spout:Point,bottom:Point,span:number,litresPerMinute:number,fills=false,depth=0) {
		const fall=spout.y-bottom.y;
		const gains=tapGains(litresPerMinute,fall-depth,depth);
		const jet=play(['tapWater','jet',span],spout,soundLevels.tapJet,gains.jet,1,undefined,true);
		const splash=play(['tapWater','splash',span],bottom,soundLevels.vesselSplash,gains.splash,1,undefined,true);
		const surface={x:bottom.x,y:bottom.y+depth,z:bottom.z};
		let path:ReturnType<NonNullable<typeof acoustics>['movingDirect']>|undefined;
		const pool=fills ? play(['tapWater','pool',span],node=>{
			const room=acoustics!;
			path=room.movingAperture(node,surface);
			return path.disconnect;
		},soundLevels.poolSplash,gains.pool,1,undefined,true) : undefined;
		return {
			fill(depth:number) {
				if(!ctx || !fills) return;
				surface.y=bottom.y+depth;
				path?.move(surface);
				const next=tapGains(litresPerMinute,fall-depth,depth);
				splash?.volume.gain.setTargetAtTime(next.splash,ctx.currentTime,.06);
				pool?.volume.gain.setTargetAtTime(next.pool,ctx.currentTime,.06);
			},
			stop() {
				for(const voice of [jet,splash,pool]) if(voice && ctx) {
					voice.volume.gain.setTargetAtTime(0,ctx.currentTime,.025);
					voice.stop(ctx.currentTime+.15);
				}
			}
		};
	}
	function lockedDrawer(pos: Point) {
		play(['lockedDrawerPull'], pos, soundLevels.lockedDrawer);
	}
	function switchSound(pos: Point, chain: boolean) {
		const profile = chain ? soundLevels.chain : soundLevels.wallSwitch;
		play(['switch', chain], pos, profile);
	}
	function close() {
		if (closed) return;
		closed = true;
		events.abort();
		renderer?.close();
		retryLoops.clear();
		buffers = undefined;
		stopTrain();
		for(const fire of fires.values()) fire.draft?.stop();
		for(const {friction,squeak} of hinges.values()) {
			friction.stop();
			squeak?.stop();
		}
		hinges.clear();
		blower?.stop();
		acoustics?.close();
		if (ctx) {
			ctx.onstatechange = null;
			ctx.close().catch(() => {});
		}
	}
	if (navigator.userActivation?.isActive) unlock();
	return {
		setAcousticRooms(profiles:ChamberDecays,loss:WallLoss) {
			rooms=profiles;
			wallLoss=loss;
			acoustics?.setWallLoss(loss);
			responses.clear();
			responseKey=undefined;
		},
		train, stopTrain,
		unlock,
		update,
		bootScrape(pos:Point) { play(['bootScrape'],{...pos,openAir:true},soundLevels.bootScrape); },
		step,
		tap,
		paper,
		book,
		drawer,
		hinge, doorHardware, curtain,
		hood,
		cisternFlush(pos:Point) {
			const voice=play(['cisternFlush'],pos,soundLevels.flush);
			return ()=>voice?.stop();
		},
		runningWater,
		lockedDrawer,
		switchSound,
		close,
	};
}

export type StudyAudio = ReturnType<typeof createStudyAudio>;
