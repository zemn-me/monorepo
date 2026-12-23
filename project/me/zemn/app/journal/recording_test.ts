import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';

import type { LocalRecording } from '#root/project/me/zemn/app/journal/recording_store.js';

const save = jest.fn<(draft: LocalRecording) => Promise<string>>();
const remove = jest.fn<() => Promise<void>>();
jest.unstable_mockModule('./recording_store.js', () => ({
	saveRecording: save,
	removeRecording: remove,
	recordingLock: (owner: string) => owner,
}));
const { startLocalRecording, maxUploadBytes } = await import('./recording.js');

class Recorder {
	static latest: Recorder;
	static isTypeSupported() {
		return true;
	}
	mimeType = 'audio/webm;codecs=opus';
	audioBitsPerSecond = 64_000;
	state = 'inactive';
	ondataavailable?: (event: { data: Blob }) => void;
	onstop?: () => void;
	onerror?: () => void;
	constructor() {
		Recorder.latest = this;
	}
	start() {
		this.state = 'recording';
	}
	pause() {
		this.state = 'paused';
	}
	resume() {
		this.state = 'recording';
	}
	requestData() { /* Chunks are emitted explicitly by each test. */ }
	chunk(text: string | Blob) {
		this.ondataavailable?.({
			data: typeof text === 'string' ? new Blob([text]) : text,
		});
	}
	stop() {
		this.state = 'inactive';
		this.chunk('final');
		this.onstop?.();
	}
}
const stopTrack = jest.fn();
const micTrack = { enabled: true, stop: stopTrack };
const originalRecorder = Object.getOwnPropertyDescriptor(
	globalThis,
	'MediaRecorder'
);
const originalMediaDevices = Object.getOwnPropertyDescriptor(
	navigator,
	'mediaDevices'
);
const originalGeolocation = Object.getOwnPropertyDescriptor(
	navigator,
	'geolocation'
);
const locate = jest.fn<typeof navigator.geolocation.getCurrentPosition>();
const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
function restore(
	object: object,
	key: string,
	descriptor: PropertyDescriptor | undefined
) {
	if (descriptor) Object.defineProperty(object, key, descriptor);
	else Reflect.deleteProperty(object, key);
}
beforeEach(() => {
	jest.useFakeTimers();
	save.mockReset().mockResolvedValue('saved');
	remove.mockReset().mockResolvedValue(undefined);
	stopTrack.mockReset();
	micTrack.enabled = true;
	locate.mockReset();
	Object.defineProperty(navigator, 'geolocation', {
		configurable: true,
		value: { getCurrentPosition: locate },
	});
	Object.defineProperty(globalThis, 'MediaRecorder', {
		configurable: true,
		value: Recorder,
	});
	Object.defineProperty(navigator, 'mediaDevices', {
		configurable: true,
		value: {
			getUserMedia: async () => ({
				getTracks: () => [micTrack],
				getAudioTracks: () => [micTrack],
			}),
		},
	});
	Object.defineProperty(navigator, 'locks', {
		configurable: true,
		value: {
			request: async (
				_name: string,
				_options: unknown,
				action: (lock: object) => Promise<void>
			) => action({}),
		},
	});
});
afterEach(() => {
	jest.useRealTimers();
	restore(globalThis, 'MediaRecorder', originalRecorder);
	restore(navigator, 'mediaDevices', originalMediaDevices);
	restore(navigator, 'locks', originalLocks);
	restore(navigator, 'geolocation', originalGeolocation);
});

it('keeps recording beyond thirty minutes and the transcription file limit', async () => {
	const finished = jest.fn();
	const tick = jest.fn();
	const session = await startLocalRecording('owner', { tick, finished });
	Recorder.latest.chunk(new Blob([new Uint8Array(26_000_000)]));
	jest.advanceTimersByTime(2 * 60 * 60 * 1000 + 250);
	expect(Recorder.latest.state).toBe('recording');
	expect(tick).toHaveBeenLastCalledWith(2 * 60 * 60 * 1000 + 250, false);
	expect(finished).not.toHaveBeenCalled();
	session.stop();
	await session.done;
	const final = save.mock.calls.at(-1)?.[0];
	expect(final?.state).toBe('queued');
	expect(final?.parts.map(part => part.size)).toEqual([26_000_000, 5]);
	expect(finished).toHaveBeenCalledWith(final, true, undefined);
});

it('omits pauses from the timer and saves both recording intervals in one draft', async () => {
	const tick = jest.fn();
	const finished = jest.fn();
	const session = await startLocalRecording('owner', { tick, finished });
	const recorder = Recorder.latest;
	const first = new Blob(['before']);
	const second = new Blob(['after']);

	jest.advanceTimersByTime(1500);
	recorder.chunk(first);
	session.togglePause();
	expect(recorder.state).toBe('paused');
	expect(micTrack.enabled).toBe(false);
	jest.advanceTimersByTime(8000);
	expect(tick).toHaveBeenLastCalledWith(1500, true);
	expect(finished).not.toHaveBeenCalled();

	session.togglePause();
	expect(recorder.state).toBe('recording');
	expect(micTrack.enabled).toBe(true);
	jest.advanceTimersByTime(750);
	recorder.chunk(second);
	session.togglePause();
	expect(tick).toHaveBeenLastCalledWith(2250, true);

	session.stop();
	await session.done;
	const draft = save.mock.calls.at(-1)?.[0];
	expect(draft?.id).toBe(session.id);
	expect(draft?.parts.slice(0, 2)).toEqual([first, second]);
	expect(finished).toHaveBeenCalledWith(draft, true, undefined);
});

it('retains completed audio for download if a checkpoint and final save fail', async () => {
	const finished = jest.fn();
	const session = await startLocalRecording('owner', {
		tick: () => undefined,
		finished,
	});
	save.mockRejectedValue(new Error('Quota exceeded'));
	Recorder.latest.chunk('first');
	await session.done;
	expect(finished).toHaveBeenCalledWith(
		expect.objectContaining({
			state: 'queued',
			parts: expect.arrayContaining([expect.any(Blob)]),
		}),
		false,
		expect.stringContaining('Download')
	);
	const draft = finished.mock.calls[0]?.[0] as LocalRecording;
	expect(draft.parts.reduce((size, part) => size + part.size, 0)).toBe(10);
});

it('retains the start timestamp when a recording spans midnight and a clock change', async () => {
 jest.setSystemTime(new Date('2026-11-01T03:59:00Z'));
 const finished = jest.fn();
 const session = await startLocalRecording('owner', {tick: jest.fn(), finished});
 Recorder.latest.chunk('before midnight');
 jest.setSystemTime(new Date('2026-11-01T07:30:00Z'));
 session.stop();
 await session.done;
 const draft = finished.mock.calls[0]?.[0] as LocalRecording;
 expect(draft.recordedAt).toBe('2026-11-01T03:59:00.000Z');
 expect(draft.recordingStartedAt).toBe(draft.recordedAt);
 expect(save.mock.calls.at(-1)?.[0].recordingStartedAt).toBe(draft.recordedAt);
});

it('does not record if durable storage cannot be opened', async () => {
	save.mockRejectedValue(new Error('Storage unavailable'));
	await expect(
		startLocalRecording('owner', {
			tick: () => undefined,
			finished: () => undefined,
		})
	).rejects.toThrow('Storage unavailable');
	expect(Recorder.latest.state).toBe('inactive');
	expect(stopTrack).toHaveBeenCalled();
});

it('cancelling removes the draft even when the recorder emits its final chunk', async () => {
	const finished = jest.fn();
	const session = await startLocalRecording('owner', {
		tick: () => undefined,
		finished,
	});
	Recorder.latest.chunk('discard this');
	session.togglePause();
	session.stop(true);
	await session.done;
	expect(remove).toHaveBeenCalled();
	expect(finished).toHaveBeenCalledWith(undefined, false, undefined);
	expect(save.mock.calls.some(([draft]) => draft.state === 'queued')).toBe(
		false
	);
});

it('retains a final download if the worker upload budget is reached', async () => {
	const finished = jest.fn();
	const session = await startLocalRecording('owner', {
		tick: () => undefined,
		finished,
	});
	const large = new Blob(['audio']);
	Object.defineProperty(large, 'size', { value: maxUploadBytes });
	Recorder.latest.chunk(large);
	await session.done;
	expect(Recorder.latest.state).toBe('inactive');
	expect(finished).toHaveBeenCalledWith(
		expect.objectContaining({ state: 'queued' }),
		true,
		expect.stringContaining('256 MiB')
	);
});

it('persists the recording location with audio checkpoints and the queued draft', async () => {
	const finished = jest.fn();
	const session = await startLocalRecording('owner', {
		tick: jest.fn(),
		finished,
	});
	expect(locate).toHaveBeenCalledTimes(1);
	locate.mock.calls[0]?.[0]({
		coords: { latitude: 40.7, longitude: -74, accuracy: 25 },
		timestamp: Date.now(),
	} as GeolocationPosition);
	Recorder.latest.chunk('audio');
	session.stop();
	await session.done;
	expect(finished.mock.calls[0]?.[0]).toMatchObject({
		location: { latitude: 40.7, longitude: -74, accuracyMeters: 25 },
	});
	expect(save.mock.calls.at(-1)?.[0].location?.latitude).toBe(40.7);
});
it.each<[number, string]>([
	[1, 'Location access is blocked.'],
	[2, 'Location is unavailable.'],
	[3, 'Location timed out.'],
])('reports location error %s without interrupting audio', async (code, message) => {
	const finished = jest.fn();
	const locationError = jest.fn();
	const session = await startLocalRecording('owner', {
		tick: jest.fn(),
		finished,
		locationError,
	});
	locate.mock.calls[0]?.[1]?.({ code } as GeolocationPositionError);
	expect(locationError).toHaveBeenCalledWith(expect.stringContaining(message));
	expect(Recorder.latest.state).toBe('recording');
	expect(stopTrack).not.toHaveBeenCalled();
	Recorder.latest.chunk('audio');
	session.stop();
	await session.done;
	expect(finished.mock.calls[0]?.[0]).toMatchObject({ state: 'queued' });
	expect(finished.mock.calls[0]?.[0]).not.toHaveProperty('location');
});
it.each(['missing', 'throws'])(
	'keeps recording when the location API %s',
	async failure => {
		if (failure === 'missing') Reflect.deleteProperty(navigator, 'geolocation');
		else
			locate.mockImplementation(() => {
				throw new DOMException('Blocked', 'SecurityError');
			});
		const locationError = jest.fn();
		const finished = jest.fn();
		const session = await startLocalRecording('owner', {
			tick: jest.fn(),
			finished,
			locationError,
		});
		expect(locationError).toHaveBeenCalledTimes(1);
		expect(Recorder.latest.state).toBe('recording');
		Recorder.latest.chunk('audio');
		session.stop();
		await session.done;
		expect(finished.mock.calls[0]?.[0]).toMatchObject({ state: 'queued' });
	}
);
it.each([false, true])(
	'ignores late location errors after stop (discard: %s)',
	async discard => {
		const locationError = jest.fn();
		const session = await startLocalRecording('owner', {
			tick: jest.fn(),
			finished: jest.fn(),
			locationError,
		});
		session.stop(discard);
		await session.done;
		locate.mock.calls[0]?.[1]?.({ code: 1 } as GeolocationPositionError);
		expect(locationError).not.toHaveBeenCalled();
	}
);
it('ignores location permission responses after a recording is discarded', async () => {
	const session = await startLocalRecording('owner', {
		tick: jest.fn(),
		finished: jest.fn(),
	});
	session.stop(true);
	await session.done;
	const count = save.mock.calls.length;
	locate.mock.calls[0]?.[0]({
		coords: { latitude: 40.7, longitude: -74, accuracy: 25 },
		timestamp: Date.now(),
	} as GeolocationPosition);
	await Promise.resolve();
	expect(save.mock.calls).toHaveLength(count);
});

const originalContext = Object.getOwnPropertyDescriptor(
	globalThis,
	'AudioContext'
);
afterEach(() => restore(globalThis, 'AudioContext', originalContext));

function interviewDevices(surface = 'browser', audio = true) {
	const track = (kind: string) =>
		Object.assign(new EventTarget(), {
			kind,
			enabled: true,
			stop: jest.fn(),
			getSettings: () => ({ displaySurface: surface }),
		});
	const video = track('video');
	const tab = track('audio');
	const mic = track('audio');
	const output = track('audio');
	const microphone = jest.fn(async () => ({ getTracks: () => [mic] }));
	Object.assign(navigator.mediaDevices, {
		getDisplayMedia: async () => ({
			getVideoTracks: () => [video],
			getAudioTracks: () => (audio ? [tab] : []),
			getTracks: () => (audio ? [video, tab] : [video]),
		}),
		getUserMedia: microphone,
	});
	const close = jest.fn();
	const connect = jest.fn();
	const stereo = { connect: jest.fn() };
	Object.defineProperty(globalThis, 'AudioContext', {
		configurable: true,
		value: class {
			close = close;
			createAnalyser() {
				return {
					getFloatTimeDomainData(samples: Float32Array) {
						samples[0] = 0.5;
					},
				};
			}
			createChannelMerger() {
				return stereo;
			}
			createMediaStreamSource(source: { getTracks(): unknown[] }) {
				return {
					connect: (...args: unknown[]) =>
						connect(source.getTracks().at(-1), ...args),
				};
			}
			createMediaStreamDestination() {
				return { stream: { getTracks: () => [output] } };
			}
		},
	});
	return { video, tab, mic, output, close, connect, stereo, microphone };
}

it('keeps mic left and tab right, pauses both, and saves when sharing ends', async () => {
	const { video, tab, mic, output, close, connect, stereo } =
		interviewDevices();
	const finished = jest.fn();
	const session = await startLocalRecording(
		'owner',
		{ tick: jest.fn(), finished },
		'interview'
	);
	expect(session.stream.getTracks()).toEqual([output]);
	expect(connect.mock.calls).toEqual([
		[mic, stereo, 0, 0],
		[tab, stereo, 0, 1],
	]);
	session.togglePause();
	expect([mic.enabled, tab.enabled, video.enabled]).toEqual([
		false,
		false,
		false,
	]);
	session.togglePause();
	expect([mic.enabled, tab.enabled, video.enabled]).toEqual([
		true,
		true,
		false,
	]);
	video.dispatchEvent(new Event('ended'));
	await session.done;
	expect(finished).toHaveBeenCalledWith(
		expect.objectContaining({ stereoInterview: true, state: 'queued' }),
		true,
		expect.stringContaining('stopped')
	);
	for (const track of [mic, tab, video, output])
		expect(track.stop).toHaveBeenCalledTimes(1);
	expect(close).toHaveBeenCalledTimes(1);
});

it.each([
	['monitor', true],
	['window', true],
	['browser', false],
] as const)(
	'rejects %s with audio=%s before opening the microphone',
	async (surface, audio) => {
		const { video, microphone } = interviewDevices(surface, audio);
		await expect(
			startLocalRecording(
				'owner',
				{ tick: jest.fn(), finished: jest.fn() },
				'interview'
			)
		).rejects.toThrow('Share tab audio');
		expect(video.stop).toHaveBeenCalled();
		expect(microphone).not.toHaveBeenCalled();
		expect(save).not.toHaveBeenCalled();
	}
);

it('releases tab sharing on mic denial and all inputs on discard', async () => {
	const { video, tab, microphone } = interviewDevices();
	microphone.mockRejectedValueOnce(
		new DOMException('blocked', 'NotAllowedError')
	);
	const finished = jest.fn();
	await expect(
		startLocalRecording('owner', { tick: jest.fn(), finished }, 'interview')
	).rejects.toThrow('Microphone access');
	expect(tab.stop).toHaveBeenCalled();
	expect(video.stop).toHaveBeenCalled();
	const devices = interviewDevices();
	const session = await startLocalRecording(
		'owner',
		{ tick: jest.fn(), finished },
		'interview'
	);
	session.stop(true);
	await session.done;
	expect(devices.close).toHaveBeenCalled();
	expect(finished).toHaveBeenCalledWith(undefined, false, undefined);
	expect(remove).toHaveBeenCalled();
});

it('reports actual chunk growth and acknowledges a paired stop after releasing the devices', async () => {
	const { close } = interviewDevices();
	const finished = jest.fn();
	const report = jest.fn(async ({ phase }: { phase: string }) => {
		if (phase === 'stopped') expect(close).toHaveBeenCalled();
		return phase === 'recording';
	});
	const session = await startLocalRecording(
		'owner',
		{ tick: jest.fn(), finished, report },
		'interview'
	);
	expect(report).toHaveBeenLastCalledWith(
		expect.objectContaining({ phase: 'starting', bytes: 0 })
	);
	Recorder.latest.chunk('first');
	await jest.advanceTimersByTimeAsync(2000);
	await session.done;
	expect(report).toHaveBeenCalledWith(
		expect.objectContaining({
			phase: 'recording',
			recorderId: session.id,
			bytes: 5,
			micSignal: true,
			tabSignal: true,
		})
	);
	expect(report).toHaveBeenLastCalledWith(
		expect.objectContaining({ phase: 'stopped', bytes: 10 })
	);
	expect(finished).toHaveBeenCalledWith(
		expect.objectContaining({ state: 'queued' }),
		true,
		undefined
	);
});

it('stops a paired capture after losing control, retaining local audio', async () => {
	interviewDevices();
	const report = jest
		.fn<() => Promise<boolean>>()
		.mockResolvedValueOnce(false)
		.mockRejectedValue(new Error('offline'));
	const finished = jest.fn();
	const session = await startLocalRecording(
		'owner',
		{ tick: jest.fn(), finished, report },
		'interview'
	);
	Recorder.latest.chunk('first');
	await jest.advanceTimersByTimeAsync(16000);
	expect(Recorder.latest.state).toBe('inactive');
	await session.done;
	expect(finished).toHaveBeenCalledWith(
		expect.objectContaining({ state: 'queued' }),
		true,
		expect.stringContaining('Lost contact')
	);
});

it('never starts the recorder on an expired or already claimed link', async () => {
	const { close } = interviewDevices();
	await expect(
		startLocalRecording(
			'owner',
			{ tick: jest.fn(), finished: jest.fn(), report: async () => true },
			'interview'
		)
	).rejects.toThrow('already ended');
	expect(close).toHaveBeenCalled();
	expect(remove).toHaveBeenCalled();
	expect(Recorder.latest.state).toBe('inactive');
});
