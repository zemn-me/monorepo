import { floorMaterialAt, rugs, shell, studyWindows, windowHead, windowSill } from './room-dimensions.js';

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

function diffuseResponse(ctx: BaseAudioContext) {
	const width = shell.west - shell.east,
		depth = shell.north - shell.south;
	const volume = width * depth * shell.ceiling;
	const area = 2 * (width * depth + (width + depth) * shell.ceiling);
	// Sabine decay with estimated furnished-room absorption, including the rug.
	const absorption =
		0.13 * area +
		0.35 * rugs.reduce((sum, rug) => sum + rug.width * rug.depth, 0) +
		13;
	const rt60 = (0.161 * volume) / absorption;
	const onset = (2 * ((4 * volume) / area)) / 343;
	const rate = ctx.sampleRate;
	const buffer = ctx.createBuffer(2, Math.ceil((onset + rt60) * rate), rate);
	for (let ch = 0; ch < 2; ch++) {
		const out = buffer.getChannelData(ch);
		let low = 0,
			energy = 0;
		const alpha = 1 - Math.exp((-2 * Math.PI * 1900) / rate);
		for (let i = Math.ceil(onset * rate); i < out.length; i++) {
			const t = i / rate - onset;
			const noise = Math.random() * 2 - 1;
			low += alpha * (noise - low);
			const sample =
				Math.min(1, t / 0.016) *
				(low * 10 ** ((-3 * t) / rt60) +
					(noise - low) * 10 ** ((-3 * t) / (0.55 * rt60)));
			out[i] = sample;
			energy += sample * sample;
		}
		const gain = 0.15 / Math.sqrt(energy);
		for (let i = 0; i < out.length; i++) out[i] = out[i]! * gain;
	}
	return buffer;
}

export function createRoomAcoustics(ctx: BaseAudioContext) {
	const late = ctx.createConvolver();
	late.normalize = false;
	late.buffer = diffuseResponse(ctx);
	late.connect(ctx.destination);
	// The inverse panner is unity at its near limit. Reference the mix
	// to one metre while allowing a held page to grow louder at the ear.
	const nearDistance = 0.5;
	const pathsOutput = ctx.createGain();
	pathsOutput.gain.value = 1 / nearDistance;
	pathsOutput.connect(ctx.destination);
	let listener: Point = { x: -1.6, y: 1.65, z: 2.08 };
	function panner(point: Point) {
		const pan = ctx.createPanner();
		pan.panningModel = 'equalpower';
		pan.refDistance = nearDistance;
		pan.rolloffFactor = 1;
		pan.setPosition(point.x, point.y, point.z);
		return pan;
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
				direct.disconnect();
				for (const path of paths)
					for (const node of Object.values(path)) node.disconnect();
			},
			voices: 0,
			releaseAt: Infinity,
		};
	}
	const emitters = new Map<string, ReturnType<typeof emitter>>();
	return {
		connect(node: AudioNode, point: Point) {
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
		update(eye: Point) {
			const moved = distance(listener, eye) > 0.012;
			if (moved) listener = { ...eye };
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
			late.disconnect();
			pathsOutput.disconnect();
		},
	};
}
