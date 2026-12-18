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

export function createRoomAcoustics(ctx: BaseAudioContext) {
	const late = ctx.createConvolver();
	late.normalize = false;
	late.connect(ctx.destination);
	// The inverse panner is unity at its near limit. Reference the mix
	// to one metre while allowing a held page to grow louder at the ear.
	const nearDistance = 0.5;
	const pathsOutput = ctx.createGain();
	pathsOutput.gain.value = 1 / nearDistance;
	pathsOutput.connect(ctx.destination);
	let listener: Point = { x: -1.6, y: 1.65, z: 2.08 };
	const right = {x: 1, y: 0, z: 0};
	const pathPositions = new Map<PannerNode, Point>();
	function panner(point: Point) {
		const pan = ctx.createPanner();
		pan.panningModel = 'equalpower';
		pan.refDistance = nearDistance;
		pan.rolloffFactor = 1;
		const source = {...point};
		positionAcousticPath(pan, source, listener, right);
		pathPositions.set(pan, source);
		return pan;
	}
	function disconnectPath(pan: PannerNode) {
		pathPositions.delete(pan);
		pan.disconnect();
	}
	function emitter(position: Point) {
		const source = { ...position };
		const input = ctx.createGain();
		const direct = panner(source);
		input.connect(direct).connect(pathsOutput);
		input.connect(late);
		const paths = firstReflections(source, listener).map(reflection => {
			const delay = ctx.createDelay(0.1),
				filter = ctx.createBiquadFilter(),
				gain = ctx.createGain(),
				pan = panner(reflection.image);
			filter.type = 'lowpass';
			filter.Q.value = Math.SQRT1_2;
			delay.delayTime.value = reflection.delay;
			filter.frequency.value = reflection.cutoff;
			gain.gain.value = reflection.gain;
			input
				.connect(delay)
				.connect(filter)
				.connect(gain)
				.connect(pan)
				.connect(pathsOutput);
			return { delay, filter, gain, pan };
		});
		return {
			input,
			move() {
				for (const [i, r] of firstReflections(
					source,
					listener
				).entries()) {
					const { delay, filter, gain } = paths[i]!;
					delay.delayTime.setTargetAtTime(
						r.delay,
						ctx.currentTime,
						0.018
					);
					filter.frequency.setTargetAtTime(
						r.cutoff,
						ctx.currentTime,
						0.018
					);
					gain.gain.setTargetAtTime(r.gain, ctx.currentTime, 0.018);
				}
			},
			disconnect() {
				input.disconnect();
				disconnectPath(direct);
				for (const {delay, filter, gain, pan} of paths) {
					delay.disconnect();
					filter.disconnect();
					gain.disconnect();
					disconnectPath(pan);
				}
			},
			voices: 0,
			releaseAt: Infinity,
		};
	}
	const emitters = new Map<string, ReturnType<typeof emitter>>();
	return {
		setResponse(buffer: AudioBuffer) {
			late.buffer = buffer;
		},
		movingDirect(node: AudioNode, point: Point) {
			const direct = panner(point);
			const source = pathPositions.get(direct)!;
			node.connect(direct).connect(pathsOutput);
			return {
				move(next: Point) {
					Object.assign(source,next);
					positionAcousticPath(direct,source,listener,right);
				},
				disconnect: () => disconnectPath(direct),
			};
		},
		connect(node: AudioNode, point: Point & {openAir?:boolean}) {
			if(point.openAir) {
				const direct=panner(point);
				node.connect(direct).connect(pathsOutput);
				return () => disconnectPath(direct);
			}
			const key = [point.x, point.y, point.z].join(',');
			const bus = emitters.get(key) ?? emitter(point);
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
			const moved = distance(listener, eye) > 0.012;
			if (moved) listener = { ...eye };
			if (turned) { right.x = rx; right.y = ry; right.z = rz; }
			if (moved || turned) {
				for (const [pan, source] of pathPositions) positionAcousticPath(pan, source, listener, right);
			}
			for (const [key, bus] of emitters) {
				if (!bus.voices && ctx.currentTime >= bus.releaseAt) {
					bus.disconnect();
					emitters.delete(key);
				} else if (moved) bus.move();
			}
		},
		close() {
			for (const bus of emitters.values()) bus.disconnect();
			emitters.clear();
			for (const pan of pathPositions.keys()) disconnectPath(pan);
			late.disconnect();
			pathsOutput.disconnect();
		},
	};
}
