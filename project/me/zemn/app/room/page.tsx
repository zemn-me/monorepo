import { type ClientLoaderFunctionArgs, useLoaderData } from 'react-router';
import { Room } from './Room.js';

export { ErrorBoundary } from '#root/ts/remix/error.js';
export { RoomFallback as HydrateFallback } from './Room.js';

export async function clientLoader({ request }: ClientLoaderFunctionArgs) {
	const [{ createReadingRoom }, { createStudyAudio }] = await Promise.all([
		import('./client/room.js'),
		import('./client/room-audio.js'),
	]);
	request.signal.throwIfAborted();
	return { createReadingRoom, createStudyAudio };
}

export function shouldRevalidate() {
	return false;
}

export default function Page() {
	const runtime = useLoaderData<typeof clientLoader>();
	return <Room {...runtime} />;
}
