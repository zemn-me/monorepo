import type {} from 'trusted-types';

let workerPolicy: Pick<TrustedTypePolicy, 'createScriptURL'> | undefined;

// A completed one-shot job can lend its module worker to the next phase
// of this same load. Never recycle failed jobs or a stateful mixer/cache.
const available=new WeakMap<AbortSignal,Set<Worker>>();
export function releaseStoneWorker(signal:AbortSignal,worker:Worker) {
	worker.onmessage=worker.onerror=worker.onmessageerror=null;
	if(signal.aborted) return worker.terminate();
	let pool=available.get(signal);
	if(!pool) {
		pool=new Set();
		available.set(signal,pool);
		const close=()=>{
			signal.removeEventListener('abort',close);
			clearTimeout(expiry);
			available.delete(signal);
			for(const idle of pool!) idle.terminate();
		};
		const expiry=setTimeout(close,5000);
		signal.addEventListener('abort',close,{once:true});
	}
	pool.add(worker);
}

export async function openStoneWorker(name='House masonry',signal?:AbortSignal): Promise<Worker> {
	const idle=signal && available.get(signal);
	if(idle) for(const worker of idle){
		idle.delete(worker);
		return worker;
	}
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
