// Some browsers require transient activation before they can show a motion prompt.
export function roomMotionPermission(
	signal: AbortSignal,
	session?: XRSession
): Promise<boolean> {
	const motion = window.DeviceMotionEvent as
		| (typeof DeviceMotionEvent & {
				requestPermission?: () => Promise<PermissionState>;
		  })
		| undefined;
	if (!window.isSecureContext || !motion) return Promise.resolve(false);
	if (!motion.requestPermission) return Promise.resolve(true);
	const request = motion.requestPermission.bind(motion);
	return new Promise(resolve => {
		const gestures = new AbortController();
		let pending = false;
		function finish(granted: boolean) {
			gestures.abort();
			signal.removeEventListener('abort', cancel);
			resolve(granted);
		}
		function cancel() {
			finish(false);
		}
		async function enable() {
			if (pending || gestures.signal.aborted) return;
			pending = true;
			try {
				finish((await request()) === 'granted');
			} catch (error) {
				// On automatic entry, retry at the next gesture if activation was missing.
				if (!(
					error instanceof DOMException &&
					error.name === 'NotAllowedError'
				))
					finish(false);
			} finally {
				pending = false;
			}
		}
		if (signal.aborted) return cancel();
		signal.addEventListener('abort', cancel, { once: true });
		const options = { signal: gestures.signal, capture: true };
		window.addEventListener('click', enable, options);
		window.addEventListener('keydown', enable, options);
		session?.addEventListener('select', enable, options);
		void enable();
	});
}
