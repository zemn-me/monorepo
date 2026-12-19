import { Suspense } from 'react';
import { Await, type ClientLoaderFunctionArgs, useLoaderData } from 'react-router';
import * as assets from './assets.js';
import { Room, RoomFallback } from './Room.js';

export { ErrorBoundary } from '#root/ts/remix/error.js';
export { RoomFallback as HydrateFallback } from './Room.js';

// Start the largest material downloads while the renderer and catalogue load.
export function links() {
	return [assets.hideNormal, assets.orchardGrassNormal, assets.orchardPathNormal, assets.orchardBrickNormal]
		.map(href => ({ rel: 'preload', as: 'image', fetchPriority: 'low', crossOrigin: 'anonymous', href } as const));
}

async function prepareRoom(signal: AbortSignal) {
	const [{ createReadingRoom }, { createStudyAudio }] = await Promise.all([
		import('./client/room.js'),
		import('./client/room-audio.js'),
	]);
	signal.throwIfAborted();
	return { createReadingRoom, createStudyAudio };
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
	return (
		<Suspense fallback={<RoomFallback />}>
			<Await resolve={runtime}>{prepared => <Room {...prepared} />}</Await>
		</Suspense>
	);
}
