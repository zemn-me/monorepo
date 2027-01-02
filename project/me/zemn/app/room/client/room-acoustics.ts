import { chamberAt, type WallLoss } from './house-acoustics.js';
import { floorMaterialAt, shell, studyWindows, windowHead, windowSill } from './room-dimensions.js';

export type Point = { x: number; y: number; z: number };
const planes = [
	['x', shell.east],
	['x', shell.west],
	['z', shell.south],
	['z', shell.north],
	['y', 0],
	['y', shell.ceiling],
] as const;
const distance = (a: Point, b: Point) =>
	Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export function firstReflections(source: Point, listener: Point) {
	const direct = distance(source, listener);
	return planes.map(([axis, wall]) => {
		const image = { ...source, [axis]: 2 * wall - source[axis] };
		const span = image[axis] - listener[axis];
		const t = span === 0 ? 0 : (wall - listener[axis]) / span;
		const x = listener.x + t * (image.x - listener.x);
		const y = listener.y + t * (image.y - listener.y);
		const z = listener.z + t * (image.z - listener.z);
		const carpet =
			axis === 'y' && wall === 0 && floorMaterialAt(x, z) === 'fabric';
		const opening = studyWindows.find(w =>
			(axis === 'z' && wall === shell.south && w.wall === 'south') ||
			(axis === 'x' && wall === shell.west && w.wall === 'west')
		);
		const offset = opening && y > windowSill && y < windowHead
			? Math.abs(axis === 'x' ? z - opening.z : x - opening.x)
			: Infinity;
		const curtain = opening && Math.abs(offset - opening.width / 2) < 0.22;
		const glass = opening && offset < opening.width / 2;
		const wood =
			(axis === 'y' && wall === 0) || (axis !== 'y' && y <= 0.94);
		// Effective pressure reflection and treble damping for the furnished study.
		const [gain, cutoff] =
			carpet || curtain
				? ([0.27, 1450] as const)
				: glass
					? ([0.62, 7200] as const)
					: wood
						? ([0.48, 3500] as const)
						: ([0.55, 5100] as const);
		return {
			image,
			gain,
			cutoff,
			delay: Math.max(0, (distance(image, listener) - direct) / 343),
		};
	});
}

// Equal-power panning uses horizontal azimuth only. Fold the vertical and
// fore/aft components into the median plane so the ear axis and the actual
// propagation distance are preserved, including for a shoe beneath the ear.
export function positionAcousticPath(pan: Pick<PannerNode, 'setPosition'>, point: Point, ear: Point, right: Point) {
	const x = point.x - ear.x, y = point.y - ear.y, z = point.z - ear.z;
	const lateral = x * right.x + y * right.y + z * right.z;
	pan.setPosition(lateral, 0, -Math.sqrt(Math.max(0, x*x + y*y + z*z - lateral*lateral)));
}

// Only direct sound needs a pair of head-related filters. Bound the
// convolution cost even when many independent contacts overlap.
const maxBinauralPaths = 8;

// The study models the first 100 ms of reflections. Bound outlying paths
// before scheduling them so a listener elsewhere in the house has the same
// audible delay without flooding the browser console on each footstep.
const earlyReflectionLimit = 0.1;

export function createRoomAcoustics(ctx: BaseAudioContext) {
	const late = ctx.createConvolver();
	late.normalize = false;
	const wet=ctx.createGain();
	wet.connect(late).connect(ctx.destination);
	let wallLoss:WallLoss=()=>0;
	// The inverse panner is unity at its near limit. Reference the mix
	// to one metre while allowing a held page to grow louder at the ear.
	const nearDistance = 0.5;
	const pathsOutput = ctx.createGain();
	pathsOutput.gain.value = 1 / nearDistance;
	pathsOutput.connect(ctx.destination);
	pathsOutput.connect(wet);
	let listener: Point = { x: -1.6, y: 1.65, z: 2.08 };
	let listeningRoom=chamberAt(listener);
	const moving=new Set<() => void>();
	let checkedAt=-Infinity;
	const right = {x: 1, y: 0, z: 0};
	const pathPositions = new Map<PannerNode, Point>();
	const facing = {x:0,y:0,z:-1};
	const vertical = {x:0,y:1,z:0};
	let binaural = 0;
	function position(pan: PannerNode, point: Point) {
		if (pan.panningModel !== 'HRTF') return positionAcousticPath(pan,point,listener,right);
		// Web Audio faces -Z. Project onto the full head basis so a nod
		// changes elevation even when the ear-to-ear axis hasn't moved.
		const x = point.x-listener.x, y = point.y-listener.y, z = point.z-listener.z;
		pan.setPosition(x*right.x+y*right.y+z*right.z,
			x*vertical.x+y*vertical.y+z*vertical.z,
			-(x*facing.x+y*facing.y+z*facing.z));
	}
	function panner(point: Point, direct = true) {
		const pan = ctx.createPanner();
		if (direct && binaural < maxBinauralPaths) {
			pan.panningModel = 'HRTF';
			binaural++;
		}
		pan.refDistance = nearDistance;
		pan.rolloffFactor = 1;
		const source = {...point};
		position(pan,source);
		pathPositions.set(pan, source);
		return pan;
	}
	function disconnectPath(pan: PannerNode) {
		if (!pathPositions.delete(pan)) return;
		if (pan.panningModel === 'HRTF') binaural--;
		pan.disconnect();
	}
	function emitter(origin: Point, diffuse: boolean) {
		const source = { ...origin };
		const input = ctx.createGain();
		const direct = panner(source,!diffuse);
		const transmission=ctx.createGain(),barrier=ctx.createBiquadFilter();
		barrier.type='lowpass';
		barrier.Q.value=Math.SQRT1_2;
		input.connect(barrier).connect(transmission).connect(direct).connect(pathsOutput);
		let sourceRoom=chamberAt(source);
		let loss=-1;
		function updateTransmission() {
			const next=sourceRoom && sourceRoom===listeningRoom ? 0 : wallLoss(source,listener);
			if(next===loss) return;
			const gain=10**(-next/20), cutoff=Math.min(ctx.sampleRate/2,20000/(1+next*.20));
			if(loss<0) {
				transmission.gain.value=gain;
				barrier.frequency.value=cutoff;
			} else {
				transmission.gain.setTargetAtTime(gain,ctx.currentTime,.035);
				barrier.frequency.setTargetAtTime(cutoff,ctx.currentTime,.035);
			}
			loss=next;
		}
		barrier.frequency.value=20000;
		updateTransmission();
		const paths = (sourceRoom==='1/Study' ? firstReflections(source, listener) : []).map(reflection => {
			const delay = ctx.createDelay(earlyReflectionLimit),
				filter = ctx.createBiquadFilter(),
				gain = ctx.createGain(),
				pan = panner(reflection.image,false);
			filter.type = 'lowpass';
			filter.Q.value = Math.SQRT1_2;
			delay.delayTime.value = Math.min(reflection.delay, earlyReflectionLimit);
			filter.frequency.value = reflection.cutoff;
			gain.gain.value = listeningRoom===sourceRoom ? reflection.gain : 0;
			transmission
				.connect(delay)
				.connect(filter)
				.connect(gain)
				.connect(pan)
				.connect(pathsOutput);
			return { delay, filter, gain, pan };
		});
		return {
			input,
			move(next?: Point) {
				if (next) {
					Object.assign(source,next);
					sourceRoom=chamberAt(source);
					Object.assign(pathPositions.get(direct)!,next);
					position(direct,next);
				}
				updateTransmission();
				if (!paths.length) return;
				for (const [i, r] of firstReflections(
					source,
					listener
				).entries()) {
					const { delay, filter, gain, pan } = paths[i]!;
					if (next) {
						Object.assign(pathPositions.get(pan)!,r.image);
						position(pan,r.image);
					}
					delay.delayTime.setTargetAtTime(
						Math.min(r.delay, earlyReflectionLimit),
						ctx.currentTime,
						0.018
					);
					filter.frequency.setTargetAtTime(
						r.cutoff,
						ctx.currentTime,
						0.018
					);
					gain.gain.setTargetAtTime(listeningRoom==='1/Study' && sourceRoom===listeningRoom ? r.gain : 0, ctx.currentTime, 0.018);
				}
			},
			disconnect() {
				input.disconnect();
				transmission.disconnect();
				barrier.disconnect();
				disconnectPath(direct);
				for (const {delay, filter, gain, pan} of paths) {
					delay.disconnect();
					filter.disconnect();
					gain.disconnect();
					disconnectPath(pan);
				}
			},
			updateTransmission,
			voices: 0,
			releaseAt: Infinity,
		};
	}
	const emitters = new Map<string, ReturnType<typeof emitter>>();
	return {
		setWallLoss(loss:WallLoss) { wallLoss=loss; },
		setResponse(buffer: AudioBuffer) {
			late.buffer = buffer;
		},
		// A travelling aperture has its own reflection paths, never a new
		// entry in the fixed-emitter cache for each point along its track.
		movingAperture(node: AudioNode, origin: Point) {
			const bus = emitter(origin,false);
			node.connect(bus.input);
			moving.add(bus.move);
			return { move: bus.move, disconnect() { moving.delete(bus.move); bus.disconnect(); }, nearDistance };
		},
		movingDirect(node: AudioNode, point: Point) {
			const direct = panner(point);
			const source = pathPositions.get(direct)!;
			node.connect(direct).connect(pathsOutput);
			return {
				move(next: Point) {
					Object.assign(source,next);
					position(direct,source);
				},
				disconnect: () => disconnectPath(direct),
			};
		},
		connect(node: AudioNode, point: Point & {openAir?:boolean; diffuse?:boolean}) {
			if(point.openAir) {
				const direct=panner(point);
				node.connect(direct).connect(pathsOutput);
				return () => disconnectPath(direct);
			}
			const key = [point.x, point.y, point.z, !!point.diffuse].join(',');
			const bus = emitters.get(key) ?? emitter(point,!!point.diffuse);
			emitters.set(key, bus);
			bus.voices++;
			node.connect(bus.input);
			return () => {
				bus.voices--;
				// Let sound already in the delay lines reach the listener.
				bus.releaseAt = ctx.currentTime + 0.12;
			};
		},
		update(eye: Point, forward: Point, up: Point) {
			// The room camera supplies an orthonormal basis for the listener.
			const rx = forward.y*up.z - forward.z*up.y;
			const ry = forward.z*up.x - forward.x*up.z;
			const rz = forward.x*up.y - forward.y*up.x;
			const turned = Math.hypot(rx-right.x, ry-right.y, rz-right.z) > 0.002;
			const tilted = distance(facing,forward)>0.002 || distance(vertical,up)>0.002;
			const moved = distance(listener, eye) > 0.012;
			if (moved) {
				listener = { ...eye };
				const next=chamberAt(eye);
				if(next!==listeningRoom) wet.gain.setTargetAtTime(next ? 1 : 0,ctx.currentTime,.035);
				listeningRoom=next;
			}
			const refresh=ctx.currentTime-checkedAt>=.1;
			if(refresh) checkedAt=ctx.currentTime;
			if(refresh || moved) for(const update of moving) update();
			if (turned) { right.x = rx; right.y = ry; right.z = rz; }
			if (turned || tilted) {
				Object.assign(facing,forward);
				Object.assign(vertical,up);
			}
			if (moved || turned || tilted) {
				for (const [pan, source] of pathPositions)
					if (moved || turned || pan.panningModel === 'HRTF') position(pan,source);
			}
			for (const [key, bus] of emitters) {
				if (!bus.voices && ctx.currentTime >= bus.releaseAt) {
					bus.disconnect();
					emitters.delete(key);
				} else if (moved) bus.move();
				else if(refresh) bus.updateTransmission();
			}
		},
		close() {
			for (const bus of emitters.values()) bus.disconnect();
			emitters.clear();
			for (const pan of pathPositions.keys()) disconnectPath(pan);
			late.disconnect();
			pathsOutput.disconnect();
			wet.disconnect();
			moving.clear();
		},
	};
}
