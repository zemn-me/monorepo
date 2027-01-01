import {
	dehydrate,
	HydrationBoundary,
	QueryClient,
} from '@tanstack/react-query';
import { useEffect } from 'react';
import {
	type ClientLoaderFunctionArgs,
	data,
	useLoaderData,
} from 'react-router';
import { JournalReaderLayout } from '#root/project/me/zemn/app/journal/client.js';
import { journalBrowseQuery } from '#root/project/me/zemn/app/journal/periods.js';
import { sessionClaims } from '#root/project/me/zemn/hook/session_claims.js';
import {
	journalWikiQueryKey,
	useFetchClient,
	useGetMeScopes,
} from '#root/project/me/zemn/hook/useZemnMeApi.js';
import { useZemnMeAuth } from '#root/project/me/zemn/hook/useZemnMeAuth.js';

async function loadJournal(
	client: ReturnType<typeof useFetchClient>,
	jti: string,
	url: URL,
	signal: AbortSignal
) {
	const cache = new QueryClient();
	const pageId = url.searchParams.get('wiki');
	if (pageId === null) {
		const browse = journalBrowseQuery(url.pathname, url.searchParams.get('at'));
		const response = await client.GET('/journal', {
			signal,
			cache: 'no-store',
			params: { query: browse },
		});
		if (!response.data)
			throw data('Journal unavailable', { status: response.response.status });
		cache.setQueryData(['get', '/journal', jti, browse], response.data);
	} else if (pageId === 'all') {
		const response = await client.GET('/journal/wiki', { signal, cache: 'no-store' });
		if (!response.data)
			throw data('Wiki unavailable', {
				status: response.response.status,
			});
		cache.setQueryData(journalWikiQueryKey(jti, pageId), response.data);
	} else {
		const response = await client.GET('/journal/wiki/{pageId}', {
			signal,
			cache: 'no-store',
			params: { path: { pageId } },
		});
		// Keep unavailable entries inside the journal, including the playback controls.
		cache.setQueryData(
			journalWikiQueryKey(jti, pageId),
			response.data ?? null
		);
	}
	return { jti, state: dehydrate(cache) };
}

// The first document has no credentials. Only a mounted reader can preload
// authenticated data for subsequent navigations.
export function loader() {
	return null;
}

let browserRead:
	| ((url: URL, signal: AbortSignal) => ReturnType<typeof loadJournal>)
	| undefined;

export async function clientLoader({ request }: ClientLoaderFunctionArgs) {
	return browserRead?.(new URL(request.url), request.signal) ?? null;
}

export default function Reader() {
	const journal = useLoaderData<typeof clientLoader>();
	const [identity] = useZemnMeAuth();
	const jti = sessionClaims(identity)?.jti;
	const token = identity(
		value => value,
		() => undefined,
		() => undefined
	);
	const client = useFetchClient(token);
	const canRead = useGetMeScopes(identity)(
		scopes => scopes.includes('journal_read'),
		() => false,
		() => false
	);
	useEffect(() => {
		if (!token || !jti || !canRead) return;
		const read = (url: URL, signal: AbortSignal) =>
			loadJournal(client, jti, url, signal);
		browserRead = read;
		return () => {
			if (browserRead === read) browserRead = undefined;
		};
	}, [token, jti, canRead, client]);
	return (
		<HydrationBoundary state={canRead && journal?.jti === jti ? journal?.state : undefined}>
			<JournalReaderLayout />
		</HydrationBoundary>
	);
}
