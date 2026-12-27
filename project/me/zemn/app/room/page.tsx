import { receiverIndex } from './lighting/receivers.js';
import { surfaceMaps } from './lighting/surfaces.js';
import { type ClientLoaderFunctionArgs, useLoaderData } from 'react-router';
import { partitionData } from './architecture/assets.js';
import { fixtureDepthA, fixtureDepthB, fixtureDepthC, fixtureDepthD, fixtureDepthE, fixtureDepthF, fixtureDepthG, fixtureDepthH } from './lighting/assets.js';
import * as assets from './assets.js';
import { Room } from './Room.js';

export { ErrorBoundary } from '#root/ts/remix/error.js';
export { RoomFallback as HydrateFallback } from './Room.js';

// Start the largest material downloads while the renderer and catalogue load.
export function links() {
	return [assets.hideNormal, assets.orchardGrassNormal, assets.orchardPathNormal, assets.orchardBrickNormal]
		.map(href => ({ rel: 'preload', as: 'image', fetchPriority: 'low', crossOrigin: 'anonymous', href } as const));
}

async function prepareRoom(signal: AbortSignal) {
	// Start the precomputed partitions with the light bake. The scene consumes
	// them alongside its textures so a slow transfer cannot trigger a local bake.
	const houseBake = readBake(partitionData, signal).catch(() => undefined);
	const fixtureDepth = Promise.all([fixtureDepthA, fixtureDepthB, fixtureDepthC, fixtureDepthD, fixtureDepthE, fixtureDepthF, fixtureDepthG, fixtureDepthH].map(url => readBake(url, signal)))
		.then(parts => new Blob(parts).arrayBuffer());
	// The renderer awaits this alongside its textures. It may never mount if navigation is cancelled.
	void fixtureDepth.catch(() => {});
	const [{ createReadingRoom }, { createStudyAudio }] = await Promise.all([
		import('./client/room.js'),
		import('./client/room-audio.js'),
	]);
	signal.throwIfAborted();
	return { createReadingRoom, createStudyAudio, fixtureDepth, houseBake, receiverIndex, surfaceMaps };
}

async function readBake(url:string,signal:AbortSignal,priority:RequestPriority='auto') {
	const response=await fetch(url,{signal,priority});
	if(!response.ok) throw new Error('House bake unavailable');
	// The build emits google.protobuf.BytesValue. Slice the Blob before
	// materializing the aligned buffer used by the renderer's typed arrays.
	const message=await response.blob();
	const header=new Uint8Array(await message.slice(0,6).arrayBuffer());
	if(header[0]===0x0a) {
		let size=0;
		for(let i=1;i<header.length;i++) {
			const byte=header[i]!;
			size+=(byte&127)*2**(7*(i-1));
			if(byte<128) {
				if(message.size===i+1+size) return message.slice(i+1).arrayBuffer();
				break;
			}
		}
	}
	throw new Error('Invalid room bake message');
}

export function clientLoader({ request }: ClientLoaderFunctionArgs) {
	// Enter the route immediately so the visitor can leave while the scene downloads.
	return { runtime: prepareRoom(request.signal) };
}

export function shouldRevalidate() {
	return false;
}

export default function Page() {
	const { runtime } = useLoaderData<typeof clientLoader>();
	return <Room runtime={runtime} />;
}
