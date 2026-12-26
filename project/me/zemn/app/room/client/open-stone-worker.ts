import type {} from 'trusted-types';

let workerPolicy: Pick<TrustedTypePolicy, 'createScriptURL'> | undefined;

export async function openStoneWorker(name='House masonry'): Promise<Worker> {
	const { default: asset } = await import('./stone-worker.js?worker&url');
	const url = new URL(asset, import.meta.url);
	if (url.origin !== location.origin) throw new Error('Expected a same-origin room stone worker');

	let script: string | TrustedScriptURL = url.href;
	if (window.trustedTypes) {
		workerPolicy ??= window.trustedTypes.createPolicy('room-stone-worker', {
			// This policy can produce only the worker asset selected by the build.
			createScriptURL: () => url.href,
		});
		script = workerPolicy.createScriptURL('');
	}
	// The DOM library omits TrustedScriptURL from the Worker constructor.
	return new Worker(script as string, { type: 'module', name });
}
