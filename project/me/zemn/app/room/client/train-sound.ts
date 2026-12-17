import type { createRoomAcoustics, Point } from './room-acoustics.js';
import { shell } from './room-dimensions.js';
import { passDuration, railwayScale } from './railway.js';
import { soundLevels, sourceGain } from './sound-levels.js';
import { sampleRate } from './synthesis.js';

export function trainBuffers(ctx: BaseAudioContext, pcm: {exhaust: Float32Array; whistle: Float32Array}) {
	function buffer(samples: Float32Array) {
		const result = ctx.createBuffer(1,samples.length,sampleRate);
		result.getChannelData(0).set(samples);
		return result;
	}
	return {exhaust:buffer(pcm.exhaust),whistle:buffer(pcm.whistle)};
}

export function soundTrain(ctx: BaseAudioContext, acoustics: ReturnType<typeof createRoomAcoustics>,
	seconds: number, position: Point, buffers: ReturnType<typeof trainBuffers>) {
	const filter = ctx.createBiquadFilter(), volume = ctx.createGain();
	filter.type = 'lowpass';
	filter.Q.value = Math.SQRT1_2;
	filter.connect(volume);
	volume.gain.value = 0;
	const path = acoustics.movingDirect(volume,position);
	const started = ctx.currentTime;
	const voices: AudioBufferSourceNode[] = [];
	function voice(buffer: AudioBuffer, offset: number, delay: number, loop: boolean) {
		const source = ctx.createBufferSource();
		source.buffer = buffer;
		source.loop = loop;
		source.connect(filter);
		source.start(started+delay,offset % source.buffer.duration);
		voices.push(source);
		return source;
	}
	const exhaust = voice(buffers.exhaust,seconds,0,true);
	const whistleAt = 24;
	if (seconds < whistleAt+buffers.whistle.duration) voice(buffers.whistle,Math.max(0,seconds-whistleAt),Math.max(0,whistleAt-seconds),false);
	return {
		startSeconds: seconds,
		started,
		update(t: number, point: Point, ear: Point, openArea: number) {
			path.move(point);
			exhaust.playbackRate.setTargetAtTime(0.96 + 0.065*Math.sin(Math.PI*t/passDuration),ctx.currentTime,0.2);
			const indoors = ear.x > shell.east && ear.x < shell.west && ear.z > shell.south && ear.z < shell.north;
			const opening = indoors ? Math.min(1,openArea/0.48) : 1;
			const range = Math.hypot(point.x-ear.x,point.y-ear.y,point.z-ear.z)/railwayScale;
			// The side valleys screen the approach and departure. The panner
			// already supplies inverse scene distance; restore survey distance.
			const exposed = Math.max(0,Math.sin(Math.PI*t/passDuration));
			const direct = sourceGain(soundLevels.train) * railwayScale
				* exposed**1.6 * (0.20+0.80*opening);
			volume.gain.setTargetAtTime(direct,ctx.currentTime,0.05);
			filter.frequency.setTargetAtTime((720+3100*opening)/(1+range/850),ctx.currentTime,0.05);
		},
		close() {
			for (const source of voices) {
				source.stop();
				source.disconnect();
			}
			filter.disconnect();
			volume.disconnect();
			path.disconnect();
		},
	};
}
