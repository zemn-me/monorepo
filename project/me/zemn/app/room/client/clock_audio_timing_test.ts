import { expect, jest, test } from '@jest/globals';
import type { SoundJob, SoundReply } from './sound-worker.js';
import { sampleRate } from './synthesis.js';
import type { Climate } from './weather.js';
import type { HearthDraught } from './wind.js';

const jobs: SoundJob[] = [];
const worker = {
	postMessage(job: SoundJob) { jobs.push(job); },
	onmessage: undefined as ((event: MessageEvent<SoundReply>) => void) | undefined,
	terminate() {},
};
jest.unstable_mockModule('./open-sound-worker.js', () => ({openSoundWorker: async () => worker}));
jest.unstable_mockModule('./room-acoustics.js', () => ({
	createRoomAcoustics: () => ({update() {}, connect() { return () => {}; }, close() {}}),
}));
const {createStudyAudio} = await import('./room-audio.js');

test('late clock PCM joins its beat in progress and an expired stroke stays silent', async () => {
	let now = 10;
	const starts: [number, number][] = [];
	const context = class {
		readonly state = 'running';
		readonly sampleRate = sampleRate;
		get currentTime() { return now; }
		createBuffer(_channels: number, frames: number) { return {getChannelData: () => new Float32Array(frames)}; }
		createGain() { return {gain: {value: 1}, connect() { return this; }}; }
		createBufferSource() {
			return {playbackRate: {value: 1}, connect(node: GainNode) { return node; },
				start(when: number, offset = 0) { starts.push([when, offset]); }};
		}
		async close() {}
	};
	const original = Object.getOwnPropertyDescriptor(window, 'AudioContext');
	Object.defineProperty(window, 'AudioContext', {configurable: true, value: context});
	const audio = createStudyAudio()!;
	const point = {x: 0, y: 0, z: 0};
	const frame = (ms: number) => audio.update(point, point, point, point, point, 0, point, 0,
		{} as HearthDraught, {kind: 'clear'} as Climate, {x: 0, z: 0}, ms);
	const deliver = () => {
		const job = jobs.findLast(({request}) => request[0] === 'clock')!;
		worker.onmessage!(new MessageEvent('message', {data: {id: job.id, channels: [new Float32Array(sampleRate / 4)]}}));
	};
	try {
		await audio.unlock();
		frame(750); // The next civil beat is due at audio time 10.25.
		now = 10.375;
		deliver();
		expect(starts).toEqual([[10.375, 0.125]]);
		now = 11;
		frame(1750);
		now = 11.5;
		deliver();
		expect(starts).toHaveLength(1);
		now = 12;
		frame(2750);
		deliver();
		expect(starts.at(-1)).toEqual([12.25, 0]);
	} finally {
		audio.close();
		if (original) Object.defineProperty(window, 'AudioContext', original);
		else Reflect.deleteProperty(window, 'AudioContext');
	}
});
