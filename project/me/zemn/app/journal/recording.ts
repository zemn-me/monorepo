import {
	type LocalRecording,
	recordingLock,
	removeRecording,
	saveRecording,
} from '#root/project/me/zemn/app/journal/recording_store.js';

// Keep uploads within the worker's storage budget. Transcription pieces are
// bounded separately on the server; recording has no fixed time limit.
export const maxUploadBytes = 256 * 1024 * 1024;
const stopRecordingBytes = maxUploadBytes - 2_000_000;
const recordingBitrate = 64_000;

export interface RecordingSession {
	readonly stream: MediaStream;
	readonly id: string;
	readonly done: Promise<void>;
	togglePause(): void;
	stop(discard?: boolean): void;
}

interface RecordingCallbacks {
	report?(health: {
		recorderId: string;
		phase:
			| 'starting'
			| 'recording'
			| 'paused'
			| 'stopped'
			| 'discarded'
			| 'failed';
		bytes: number;
		micSignal: boolean;
		tabSignal: boolean;
	}): Promise<boolean>;
	tick(elapsed: number, paused: boolean): void;
	locationError?(message: string): void;
	finished(
		recording: LocalRecording | undefined,
		durable: boolean,
		message?: string
	): void;
}

const tabInstructions =
	'Choose the ChatGPT browser tab and turn on “Share tab audio”. Windows and entire screens aren’t supported.';

async function shareInterviewTab(): Promise<MediaStream> {
	if (!navigator.mediaDevices?.getDisplayMedia || !window.AudioContext)
		throw new Error(
			'Interview recording needs tab audio sharing. Try desktop Chrome.'
		);
	const options = {
		video: { displaySurface: 'browser' },
		audio: { echoCancellation: false, suppressLocalAudioPlayback: false },
		selfBrowserSurface: 'exclude',
		surfaceSwitching: 'exclude',
		systemAudio: 'exclude',
		monitorTypeSurfaces: 'exclude',
	} as const;
	const tab = await navigator.mediaDevices
		.getDisplayMedia(options)
		.catch((error: unknown) => {
			if (
				error instanceof DOMException &&
				error.name === 'NotAllowedError'
			)
				throw new Error(
					'Tab sharing was cancelled or blocked. ' + tabInstructions
				);
			throw error;
		});
	// A picker hint is not a constraint. Fail closed before requesting the mic.
	const video = tab.getVideoTracks()[0];
	if (
		video?.getSettings().displaySurface !== 'browser' ||
		!tab.getAudioTracks().length
	) {
		for (const track of tab.getTracks()) track.stop();
		throw new Error(tabInstructions);
	}
	// The picker requires video. Keep the share alive but never record frames.
	video.enabled = false;
	return tab;
}

// Only send two booleans to the interviewer. No samples or device names.
function signalDetector(
	context: AudioContext,
	source: MediaStreamAudioSourceNode
) {
	const analyser = context.createAnalyser();
	analyser.fftSize = 8192;
	source.connect(analyser);
	const samples = new Float32Array(analyser.fftSize);
	return () => {
		analyser.getFloatTimeDomainData(samples);
		return samples.some(sample => Math.abs(sample) > 0.01);
	};
}

async function recordingInput(interview: boolean, monitor: boolean) {
	const tab = interview ? await shareInterviewTab() : undefined;
	const tracks = new Set(tab?.getTracks());
	let context: AudioContext | undefined;
	const release = () => {
		for (const track of tracks) track.stop();
		if (context) void context.close();
	};
	try {
		const mic = await navigator.mediaDevices
			.getUserMedia({ audio: true })
			.catch((error: unknown) => {
				if (
					error instanceof DOMException &&
					error.name === 'NotAllowedError'
				) {
					throw new Error(
						'Microphone access is blocked. Allow it in your browser’s website settings, then try again.'
					);
				}
				throw error;
			});
		for (const track of mic.getTracks()) tracks.add(track);
		if (!tab) return { stream: mic, tracks, release };
		context = new AudioContext();
		if (context.state === 'suspended') await context.resume();
		// Each merger input downmixes to mono. The worker transcribes input 0.
		// Do not monitor the mic through the speakers or replay the shared tab.
		const stereo = context.createChannelMerger(2);
		const left = context.createMediaStreamSource(mic);
		const right = context.createMediaStreamSource(tab);
		left.connect(stereo, 0, 0);
		right.connect(stereo, 0, 1);
		const output = context.createMediaStreamDestination();
		stereo.connect(output);
		for (const track of output.stream.getTracks()) tracks.add(track);
		return {
			stream: output.stream,
			tracks,
			release,
			micSound: monitor ? signalDetector(context, left) : undefined,
			tabSound: monitor ? signalDetector(context, right) : undefined,
		};
	} catch (error) {
		release();
		throw error;
	}
}

async function capture(
	owner: string,
	callbacks: RecordingCallbacks,
	interview: boolean
): Promise<RecordingSession> {
	const report = interview ? callbacks.report : undefined;
	const { stream, tracks, release, micSound, tabSound } =
		await recordingInput(interview, !!report);
	let recorder: MediaRecorder;
	let draft: LocalRecording;
	try {
		const mimeType = [
			'audio/webm;codecs=opus',
			'audio/mp4',
			'audio/ogg;codecs=opus',
		].find(type => MediaRecorder.isTypeSupported(type));
		if (!mimeType)
			throw new Error(
				'This browser cannot record a supported audio format.'
			);
		recorder = new MediaRecorder(stream, {
			mimeType,
			audioBitsPerSecond: interview
				? 2 * recordingBitrate
				: recordingBitrate,
		});
		const contentType = recorder.mimeType.split(';')[0];
		if (
			contentType !== 'audio/webm' &&
			contentType !== 'audio/mp4' &&
			contentType !== 'audio/ogg'
		) {
			throw new Error(
				'This browser cannot record a supported audio format.'
			);
		}
		const recordedAt = new Date().toISOString();
		draft = {
			id: crypto.randomUUID(),
			owner,
			recordedAt,
			recordingStartedAt: recordedAt,
			stereoInterview: interview || undefined,
			timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
			contentType,
			name: `${interview ? 'interview' : 'voice-note'}-${recordedAt.replaceAll(':', '-')}.${contentType === 'audio/mp4' ? 'm4a' : contentType.split('/')[1]}`,
			parts: [],
			state: 'recording',
		};
		await saveRecording(draft);
	} catch (error) {
		release();
		throw error;
	}
	let discard = false;
	let bytes = 0;
	let message: string | undefined;
	let writes = Promise.resolve();
	const parts: Blob[] = [];
	let recordedMs = 0;
	let resumedAt = performance.now();
	let finish!: () => void;
	const done = new Promise<void>(resolve => {
		finish = resolve;
	});
	const stop = (shouldDiscard = false) => {
		if (recorder.state !== 'inactive') {
			discard = shouldDiscard;
			recorder.stop();
		}
	};
	let micSignal = false;
	let tabSignal = false;
	const health = () => ({
		recorderId: draft.id,
		bytes,
		micSignal,
		tabSignal,
	});
	let pending: Promise<void> | undefined;
	let nextReport = 0;
	let lastContact = performance.now();
	const monitor = () => {
		if (!report || recorder.state === 'inactive') return;
		if (recorder.state === 'recording') {
			micSignal ||= micSound?.() ?? false;
			tabSignal ||= tabSound?.() ?? false;
		}
		const now = performance.now();
		if (now - lastContact > 15_000) {
			message =
				'Lost contact with the interviewer. Recording stopped and the captured audio has been kept.';
			stop();
			return;
		}
		if (pending || now < nextReport) return;
		nextReport = now + 2000;
		const phase =
			recorder.state === 'paused'
				? 'paused'
				: bytes > 0
					? 'recording'
					: 'starting';
		pending = report({ ...health(), phase })
			.then(shouldStop => {
				lastContact = performance.now();
				if (shouldStop) stop();
			})
			.catch(() => {
				// Retry until the local deadline, even if the browser is offline.
			})
			.finally(() => {
				pending = undefined;
			});
	};
	const elapsedMs = () =>
		recordedMs +
		(recorder.state === 'recording' ? performance.now() - resumedAt : 0);
	const checkLimit = () => {
		if (recorder.state === 'inactive') return;
		monitor();
		callbacks.tick(elapsedMs(), recorder.state === 'paused');
		if (bytes >= stopRecordingBytes) {
			message =
				'Recording reached the 256 MiB upload limit. Your voice note has been kept; you can start another.';
			stop();
		}
	};
	const togglePause = () => {
		if (recorder.state === 'inactive') return;
		const pausing = recorder.state === 'recording';
		if (pausing) {
			recordedMs = elapsedMs();
			recorder.pause();
			// Checkpoint the last partial timeslice before a long pause.
			recorder.requestData();
		} else {
			recorder.resume();
			resumedAt = performance.now();
		}
		for (const track of tracks) {
			if (track.kind !== 'video') track.enabled = !pausing;
		}
		checkLimit();
	};
	const timer = window.setInterval(checkLimit, 250);
	recorder.ondataavailable = event => {
		if (event.data.size === 0) return;
		parts.push(event.data);
		bytes += event.data.size;
		const checkpoint = { ...draft, parts: [...parts] };
		writes = writes.then(async () => {
			try {
				await saveRecording(checkpoint);
			} catch {
				message =
					'Device storage is full or unavailable. Download this recording before leaving the page.';
				stop();
			}
		});
		checkLimit();
	};
	recorder.onerror = () => {
		message =
			'Recording was interrupted. The captured audio has been kept.';
		stop();
	};
	recorder.onstop = () => {
		window.clearInterval(timer);
		release();
		if (report) {
			const phase = discard ? 'discarded' : bytes ? 'stopped' : 'failed';
			void Promise.resolve(pending)
				.then(() => report({ ...health(), phase }))
				.catch(() => {
					// Remote status expires independently. Never block local recovery.
				});
		}
		void writes
			.then(async () => {
				const completed = {
					...draft,
					parts: [...parts],
					state: 'queued' as const,
				};
				let durable = false;
				try {
					if (discard || bytes === 0)
						await removeRecording(owner, draft.id);
					else {
						await saveRecording(completed);
						durable = true;
					}
				} catch {
					message =
						'Could not save all audio on this device. Download the recording before leaving this page.';
				}
				callbacks.finished(
					discard || bytes === 0 ? undefined : completed,
					durable,
					message
				);
			})
			.finally(finish);
	};
	try {
		if (report) {
			if (await report({ ...health(), phase: 'starting' }))
				throw new Error('This interview has already ended.');
			lastContact = performance.now();
			nextReport = lastContact + 2000;
		}
		if (interview) {
			const ended = () => {
				message =
					'An interview input stopped. Any audio captured so far has been kept.';
				stop();
			};
			for (const track of tracks) {
				if (track.readyState === 'ended')
					throw new Error('Sharing ended before recording began.');
				track.addEventListener('ended', ended, { once: true });
			}
		}
		resumedAt = performance.now();
		recorder.start(1000);
	} catch (error) {
		window.clearInterval(timer);
		release();
		if (report)
			void report({ ...health(), phase: 'failed' }).catch(
				() => undefined
			);
		await removeRecording(owner, draft.id);
		throw error;
	}
	// Capture once at the start, without delaying audio for a permission prompt.
	// A late response must not recreate a stopped or discarded draft.
	const reportLocationError = (code?: number) => {
		if (recorder.state === 'inactive') return;
		callbacks.locationError?.(
			code === 1
				? 'Location access is blocked. Allow it in your browser and device settings to include a map.'
				: code === 3
					? 'Location timed out. This recording won’t include a map.'
					: 'Location is unavailable. Check your device’s Location Services to include a map.'
		);
	};
	try {
		if (!navigator.geolocation) reportLocationError();
		else
			navigator.geolocation.getCurrentPosition(
				position => {
					if (recorder.state === 'inactive') return;
					draft = {
						...draft,
						location: {
							latitude: position.coords.latitude,
							longitude: position.coords.longitude,
							accuracyMeters: position.coords.accuracy,
							capturedAt: new Date(position.timestamp).toISOString(),
						},
					};
					const checkpoint = { ...draft, parts: [...parts] };
					writes = writes.then(async () => {
						try {
							await saveRecording(checkpoint);
						} catch {
							/* Audio checkpoints and final saving report storage failures. */
						}
					});
				},
				error => reportLocationError(error.code),
				{ maximumAge: 0, timeout: 10_000, enableHighAccuracy: false }
			);
	} catch (error) {
		// Location failures must never leave a live recorder without its controls.
		reportLocationError(
			error instanceof DOMException &&
			(error.name === 'NotAllowedError' || error.name === 'SecurityError')
				? 1
				: undefined
		);
	}
	checkLimit();
	return { stream, id: draft.id, done, togglePause, stop };
}

// Keep other tabs from recovering or discarding a recording still being captured.
export function startLocalRecording(
	owner: string,
	callbacks: RecordingCallbacks,
	mode: 'note' | 'interview' = 'note'
): Promise<RecordingSession> {
	return new Promise((resolve, reject) => {
		void navigator.locks
			.request(
				recordingLock(owner),
				{ ifAvailable: true },
				async lock => {
					if (!lock)
						throw new Error(
							'A journal recording is already running in another tab.'
						);
					const session = await capture(
						owner,
						callbacks,
						mode === 'interview'
					);
					resolve(session);
					await session.done;
				}
			)
			.catch(reject);
	});
}
