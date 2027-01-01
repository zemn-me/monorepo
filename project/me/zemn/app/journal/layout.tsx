import { Outlet, useLoaderData } from 'react-router';
import { JournalRenderTime } from '#root/project/me/zemn/app/journal/render_time.js';
import type { Metadata } from '#root/ts/remix/metadata.js';

export const metadata: Metadata = {
	title: 'Voice journal',
	description: 'A private, transcript-linked voice journal.',
};

export function loader() {
	return Date.now();
}

export default function Layout() {
	const renderedAt = useLoaderData<typeof loader>();
	return (
		<JournalRenderTime.Provider value={renderedAt}>
			<Outlet />
		</JournalRenderTime.Provider>
	);
}

export const handle = { metadata };
