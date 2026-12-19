import { openSoundWorker } from './open-sound-worker.js';
import type { SoundJob, SoundReply, SoundRequest } from './sound-worker.js';

// Queue the first gesture's requests while the worker module loads.
export function createSoundRenderer() {
	let worker: Worker | undefined;
	let closed = false;
	let nextId = 0;
	const pending = new Map<number, {
		job: SoundJob;
		done: (channels?: Float32Array[]) => void;
	}>();
	function close() {
		closed = true;
		worker?.terminate();
		for (const {done} of pending.values()) done();
		pending.clear();
	}
	void openSoundWorker().then(opened => {
		if (closed) {
			opened.terminate();
			return;
		}
		worker = opened;
		worker.onmessage = ({data}: MessageEvent<SoundReply>) => {
			const task = pending.get(data.id);
			pending.delete(data.id);
			task?.done(data.channels);
		};
		worker.onerror = close;
		worker.onmessageerror = close;
		for (const {job} of pending.values()) worker.postMessage(job);
	}).catch(close);
	return {
		get closed() { return closed; },
		request(request: SoundRequest, done: (channels?: Float32Array[]) => void) {
			if (closed) {
				done();
				return;
			}
			const id = nextId++;
			const job = { id, request };
			pending.set(id, { job, done });
			worker?.postMessage(job);
			return id;
		},
		pauseTrain(id: number) {
			pending.delete(id);
			worker?.postMessage('pauseTrain');
		},
		close,
	};
}

export function audioBuffer(context: BaseAudioContext, channels: Float32Array[], rate: number, trailingFrames = 0) {
	const buffer = context.createBuffer(channels.length, channels[0]!.length + trailingFrames, rate);
	for (const [i, channel] of channels.entries()) buffer.getChannelData(i).set(channel);
	return buffer;
}
