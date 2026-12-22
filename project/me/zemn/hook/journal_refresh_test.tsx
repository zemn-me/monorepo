import { afterEach, expect, it, jest } from '@jest/globals';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server.node';
import { act } from 'react-dom/test-utils';

import { loading, resolve } from '#root/ts/future/future.js';

const fetchJournal =
	jest.fn<
		(path: string, options?: { signal?: AbortSignal }) => Promise<unknown>
	>();
jest.unstable_mockModule('openapi-fetch', () => ({
	default: () => ({ GET: fetchJournal }),
}));
jest.unstable_mockModule('#root/ts/oidc/oidc.js', () => ({
	watchOutParseIdToken: {
		safeParse: (token: string) => ({
			success: true,
			data: { jti: token === 'test-token' ? 'journal-refresh-test' : token, sub: 'reader', exp: 4000000000 },
		}),
	},
}));
const { readJournalVolume, useJournalVolumes, useFetchClient, useGetMeScopes, useGetJournal, useGetJournalUploads, useJournalTimeline } =
	await import('./useZemnMeApi.js');

const { ServerSessionProvider } = await import('./server_session.js');

it('keeps the verified SSR journal mounted for its restored token and isolates a replacement token', async () => {
	jest.useFakeTimers();
	const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const session = {
		claims: { iss: 'issuer', aud: 'journal', sub: 'reader', jti: 'journal-refresh-test', iat: 1, exp: 4000000000 },
		scopes: ['journal_read'],
	};
	function JournalAccess({token}: {token?: string}) {
		const scopes = useGetMeScopes(token ? resolve(token) : loading(undefined));
		return scopes(values => values.includes('journal_read') ? <article>Journal player</article> : <p>Restricted</p>,
			() => <p>Checking access</p>, () => <p>Failed</p>);
	}
	const tree = (token?: string) => <QueryClientProvider client={cache}><ServerSessionProvider session={session}>
		<JournalAccess token={token} />
	</ServerSessionProvider></QueryClientProvider>;
	const container = document.createElement('div');
	container.innerHTML = renderToString(tree());
	const player = container.querySelector('article');
	expect(player).not.toBeNull();
	const reply = Promise.withResolvers<unknown>();
	fetchJournal.mockReturnValue(reply.promise);
	const root = hydrateRoot(container, tree());
	try {
		await act(async () => {
			// Flush hydration before switching to the client token.
		});
		await act(async () => root.render(tree('test-token')));
		expect(container.querySelector('article')).toBe(player);
		await act(async () => root.render(tree('different-token')));
		expect(container.textContent).toBe('Checking access');
		await act(async () => reply.resolve({ response: { status: 403 } }));
		await act(async () => { await jest.advanceTimersByTimeAsync(1); });
		expect(container.textContent).toBe('Restricted');
	} finally {
		await act(async () => root.unmount());
		cache.clear();
	}
});

it('finishes one volume pickup across bounded responses before publishing its entries', async () => {
	const cache = new QueryClient();
	const recordingIds = ['a', 'b', 'c'];
	const last = Promise.withResolvers<unknown>();
	const get = jest.fn<typeof fetchJournal>().mockResolvedValueOnce({
		response: {status: 200}, data: {browse: {printedEntries: [{id: 'a'}, {id: 'b'}], nextRecording: 'c'}},
	}).mockReturnValueOnce(last.promise);
	const pickup = readJournalVolume({GET: get} as unknown as Parameters<typeof readJournalVolume>[0], cache, ['volumes'],
		{recordingIds, firstCharacter: 13, endCharacter: 0}, new AbortController().signal);
	await Promise.resolve();
	expect(get.mock.calls[1]?.[1]).toMatchObject({ params: {query: {recordingIds: ['c'], firstCharacter: 0, endCharacter: 0}} });
	const { createQuerySerializer } = jest.requireActual<typeof import('openapi-fetch')>('openapi-fetch');
	const firstRequest = get.mock.calls[0]![1] as {
		params: {query: Record<string, unknown>}; querySerializer: Parameters<typeof createQuerySerializer>[0];
	};
	const wire = new URLSearchParams(createQuerySerializer(firstRequest.querySerializer)(firstRequest.params.query));
	expect(wire.getAll('recordingIds')).toEqual(['a,b,c']);
	const empty = {id: 'c', revision: 'current', paragraphs: []};
	last.resolve({ response: {status: 200}, data: {browse: {printedEntries: [empty]}} });
	expect(await pickup).toEqual([{id: 'a'}, {id: 'b'}, empty]);
	cache.clear();
});

function JournalSummary({ enabled = true }: { readonly enabled?: boolean }) {
	return useGetJournal(resolve('test-token'), enabled)(
		journal => (
			<output>
				{journal.summaries.map(summary => summary.title).join(', ')}
			</output>
		),
		() => <output>Loading</output>,
		() => <output>Error</output>
	);
}

afterEach(() => {
	jest.useRealTimers();
	fetchJournal.mockReset();
});

it('sends only calendar parameters from the journal browse hook', async () => {
	const cache = new QueryClient();
	const root = createRoot(document.createElement('div'));
	const at = '2026-03-08T12:00:00Z';
	// A structurally compatible caller can hold additional properties.
	const location = {view: 'day' as const, at, recordingIds: ['a', 'b']};
	function Calendar() {
		useGetJournal(resolve('test-token'), true, location);
		return null;
	}
	fetchJournal.mockResolvedValue({data: {entries: [], summaries: []}, response: {status: 200}});
	try {
		await act(async () => root.render(<QueryClientProvider client={cache}><Calendar /></QueryClientProvider>));
		expect(fetchJournal.mock.calls[0]?.[1]).toHaveProperty('params.query', {view: 'day', at});
	} finally {
		await act(async () => root.unmount());
		cache.clear();
	}
});

it('refreshes an aggregate that finishes after the final entry is ready', async () => {
	jest.useFakeTimers();
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const container = document.createElement('div');
	const root = createRoot(container);
	fetchJournal.mockResolvedValue({
		data: {
			entries: [{ status: 'ready' }],
			summaries: [{ title: 'Earlier overview' }],
		},
	});
	try {
		await act(async () => {
			root.render(
				<QueryClientProvider client={client}>
					<JournalSummary />
				</QueryClientProvider>
			);
		});
		await act(async () => {
			await jest.advanceTimersByTimeAsync(1);
		});
		expect(container.textContent).toBe('Earlier overview');

		fetchJournal.mockResolvedValue({
			data: {
				entries: [{ status: 'ready' }],
				summaries: [{ title: 'Overview including the last upload' }],
			},
		});
		await act(async () => {
			await jest.advanceTimersByTimeAsync(10001);
		});
		expect(container.textContent).toBe(
			'Overview including the last upload'
		);
	} finally {
		await act(async () => root.unmount());
		client.clear();
	}
});

it('does not fetch or poll the full journal while its observer is disabled', async () => {
	jest.useFakeTimers();
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	client.setQueryData(['get', '/journal', 'journal-refresh-test'], {
		entries: [{ status: 'ready' }],
		summaries: [{ title: 'Previously loaded journal' }],
	});
	const root = createRoot(document.createElement('div'));
	try {
		await act(async () => {
			root.render(
				<QueryClientProvider client={client}>
					<JournalSummary enabled={false} />
				</QueryClientProvider>
			);
		});
		await act(async () => {
			await jest.advanceTimersByTimeAsync(30001);
		});
		expect(fetchJournal).not.toHaveBeenCalled();
	} finally {
		await act(async () => root.unmount());
		client.clear();
	}
});

function UploadSummary() {
	return useGetJournalUploads(resolve('test-token'), true)(
		value => <output>{value.entries.length}</output>,
		() => <output>Loading</output>,
		() => <output>Error</output>
	);
}

it.each([JournalSummary, UploadSummary])(
	'aborts an obsolete journal request when its query is cancelled (%p)',
	async Summary => {
		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		let signal: AbortSignal | undefined;
		fetchJournal.mockImplementation(async (_path, options) => {
			signal = options?.signal;
			return new Promise(() => {
				// Keep the HTTP request pending until React Query cancels it.
			});
		});
		const root = createRoot(document.createElement('div'));
		try {
			await act(async () => {
				root.render(
					<QueryClientProvider client={client}>
						<Summary />
					</QueryClientProvider>
				);
			});
			expect(fetchJournal).toHaveBeenCalledTimes(1);
			await act(async () => {
				await client.cancelQueries({ queryKey: ['get', '/journal'] });
			});
			expect(signal).toBeDefined();
			expect(signal?.aborted).toBe(true);
		} finally {
			await act(async () => root.unmount());
			client.clear();
		}
	}
);

it('discards an older in-flight page when the first page changes and retries the current cursor', async () => {
	jest.useFakeTimers();
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	const container = document.createElement('div');
	const root = createRoot(container);
	const entry = (id: string) => ({
		id,
		recordedAt: '2026-12-01T00:00:00Z',
		timeZone: 'UTC',
		recordingCount: 1,
		wordCount: 1,
		excerpt: id,
	});
	function Timeline({ head }: { head: string }) {
		const timeline = useJournalTimeline(resolve('token'), {
			entries: [entry(head)],
			next: head,
		});
		return (
			<>
				<output>
					{timeline.entries.map(note => note.id).join(' ')}
				</output>
				{timeline.hasNextPage && (
					<button onClick={() => void timeline.fetchNextPage()}>
						{timeline.isFetchNextPageError ? 'Retry' : 'More'}
					</button>
				)}
			</>
		);
	}
	const render = (head: string) =>
		act(async () => {
			root.render(
				<QueryClientProvider client={client}>
					<Timeline head={head} />
				</QueryClientProvider>
			);
		});
	const tick = () =>
		act(async () => {
			await jest.advanceTimersByTimeAsync(1);
		});
	const oldPage = Promise.withResolvers<unknown>();
	try {
		await render('old');
		fetchJournal.mockReturnValueOnce(oldPage.promise);
		await act(async () => {
			container.querySelector('button')!.click();
		});
		await render('new');
		oldPage.resolve({ data: { entries: [entry('obsolete')] } });
		await tick();
		expect(container.querySelector('output')?.textContent).toBe('new');
		fetchJournal.mockRejectedValueOnce(new Error('offline'));
		await act(async () => {
			container.querySelector('button')!.click();
		});
		await tick();
		expect(container.querySelector('button')?.textContent).toBe('Retry');
		fetchJournal.mockResolvedValueOnce({
			data: { entries: [entry('older')] },
		});
		await act(async () => {
			container.querySelector('button')!.click();
		});
		await tick();
		expect(container.querySelector('output')?.textContent).toBe(
			'new older'
		);
		expect(container.querySelector('button')).toBeNull();
	} finally {
		await act(async () => root.unmount());
		client.clear();
	}
});

it('collects all inventory pages before stocking the room', async () => {
	jest.useFakeTimers();
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const container = document.createElement('div');
	const root = createRoot(container);
	let api: ReturnType<typeof useFetchClient>;
	let volumeKey: readonly unknown[];
	function Shelf() {
		api = useFetchClient('test-token');
		const allowed = useGetMeScopes(resolve('test-token'))(scopes => scopes.includes('journal_read'), () => false, () => false);
		const volumes = useJournalVolumes(resolve('test-token'), allowed);
		volumeKey = volumes.queryKey;
		const inventory = volumes.result(
			journal => <output data-zone={journal.browse?.timeZone}>{journal.browse?.printInventory?.map(entry => entry.id).join(' ')}</output>,
			() => <output>Loading</output>, () => <output>Error</output>);
		return allowed ? inventory : <output>Closed</output>;
	}
	const response = (id: string, nextInventory?: string, inventoryRevision = 'current') => ({
		response: { status: 200 },
		data: { entries: [], summaries: [], browse: { printInventory: [{ id }], nextInventory, inventoryRevision, timeZone: nextInventory ? 'UTC' : 'Europe/London' } },
	});
	fetchJournal.mockResolvedValueOnce({ data: { scopes: ['journal_read'] }, response: { status: 200 } }).mockResolvedValueOnce(response('obsolete', 'old', 'stale'))
		.mockResolvedValueOnce({ response: { status: 409 } })
		.mockResolvedValueOnce(response('first', '9'))
		.mockResolvedValueOnce(response('middle', '10')).mockResolvedValueOnce(response('last'));
	try {
		await act(async () => root.render(<QueryClientProvider client={client}><Shelf /></QueryClientProvider>));
		await act(async () => { await jest.advanceTimersByTimeAsync(1); });
		await act(async () => { await jest.advanceTimersByTimeAsync(1); });
		expect(container.querySelector('output')?.dataset.zone).toBe('Europe/London');
		expect(container.textContent).toBe('first middle last');
		expect(fetchJournal).toHaveBeenNthCalledWith(6, '/journal', expect.objectContaining({
			params: { query: { view: 'volumes', inventoryAfter: '10', inventoryRevision: 'current' } },
		}));
		fetchJournal.mockRejectedValueOnce(new TypeError('offline'));
		await act(async () => { await client.invalidateQueries({ queryKey: ['get', '/journal'] }); });
		await act(async () => { await jest.advanceTimersByTimeAsync(1); });
		expect(container.textContent).toBe('first middle last');
		fetchJournal.mockResolvedValueOnce({ response: { status: 503 } });
		await act(async () => { await client.invalidateQueries({ queryKey: ['get', '/me/scopes'] }); });
		await act(async () => { await jest.advanceTimersByTimeAsync(1); });
		expect(container.textContent).toBe('first middle last');
		fetchJournal.mockResolvedValueOnce({ response: { status: 403 } });
		await act(async () => {
			await expect(readJournalVolume(api, client, volumeKey!, {
				recordingIds: ['first', 'last'], firstCharacter: 0, endCharacter: 5,
			}, new AbortController().signal)).rejects.toThrow('Journal volume unavailable');
		});
		await act(async () => { await jest.advanceTimersByTimeAsync(1); });
		expect(container.textContent).toBe('');
		fetchJournal.mockResolvedValueOnce({ response: { status: 403 } });
		await act(async () => { await client.invalidateQueries({ queryKey: ['get', '/me/scopes'] }); });
		await act(async () => { await jest.advanceTimersByTimeAsync(1); });
		expect(container.textContent).toBe('Closed');
	} finally {
		await act(async () => root.unmount());
		client.clear();
	}
});

it('a late pickup denial cannot clear a renewed shelf after the site issues a new token ID', async () => {
	jest.useFakeTimers();
	const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	const container = document.createElement('div');
	const root = createRoot(container);
	let api: ReturnType<typeof useFetchClient>;
	let volumeKey: readonly unknown[];
	function Shelf({ token }: { token: string }) {
		api = useFetchClient(token);
		const volumes = useJournalVolumes(resolve(token), true);
		volumeKey = volumes.queryKey;
		return volumes.result(journal =>
			<output>{journal.browse?.printInventory?.[0]?.id}</output>, () => null, () => null);
	}
	async function stock(token: string, id: string) {
		fetchJournal.mockResolvedValueOnce({ response: { status: 200 }, data: {
			entries: [], summaries: [], browse: { printInventory: [{ id }], inventoryRevision: id },
		} });
		await act(async () => root.render(<QueryClientProvider client={cache}><Shelf token={token} /></QueryClientProvider>));
		await act(async () => { await jest.advanceTimersByTimeAsync(1); });
		expect(container.textContent).toBe(id);
	}
	try {
		await stock('older-token', 'first');
		await act(async () => root.render(null));
		fetchJournal.mockRejectedValueOnce(new TypeError('offline'));
		await act(async () => { await jest.advanceTimersByTimeAsync(10001); });
		await act(async () => root.render(<QueryClientProvider client={cache}><Shelf token="older-token" /></QueryClientProvider>));
		await act(async () => { await jest.advanceTimersByTimeAsync(1); });
		expect(container.textContent).toBe('first');
		const denied = Promise.withResolvers<unknown>();
		fetchJournal.mockReturnValueOnce(denied.promise);
		const pickup = readJournalVolume(api!, cache, volumeKey!, {
			recordingIds: ['a'], firstCharacter: 0, endCharacter: 1,
		}, new AbortController().signal);
		await stock('renewed-token', 'renewed');
		await act(async () => {
			denied.resolve({ response: { status: 403 } });
			await expect(pickup).rejects.toThrow();
		});
		await act(async () => { await jest.advanceTimersByTimeAsync(1); });
		expect(container.textContent).toBe('renewed');
	} finally {
		await act(async () => root.unmount());
		cache.clear();
	}
});
