import { VisitorLetterDraft } from './client/letter-draft.js';
import { useQueryClient } from '@tanstack/react-query';
import { callboxLogsScope, fetchCallboxEvents, journalWikiReader, readJournalVolume, useJournalVolumes, useFetchClient, useGetMeScopes } from '#root/project/me/zemn/hook/useZemnMeApi.js';
import { enteredRoomHeadsets } from '#root/project/me/zemn/navigation/room-headset.js';
import { useZemnMeAuth } from '#root/project/me/zemn/hook/useZemnMeAuth.js';
import { useSessionClaims } from '#root/project/me/zemn/hook/server_session.js';
import { fetchCalendarICal } from '#root/project/me/zemn/hook/calendar_ical.js';
import { CALENDAR_EMAILS } from '#root/project/me/zemn/app/availability/calendar.js';
import { parseICalEvents } from '#root/project/me/zemn/app/availability/ical.js';
import {
	useLocalTimeZone,
	useSeason,
} from '#root/ts/down-under-react/index.js';
import { useLocale } from '#root/ts/react/lang/useLocale.js';
import { roomLanguages, roomText } from './client/language.js';
import type { LocalEnvironment } from './client/weather.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { HeraldicShield } from '#root/project/me/zemn/components/Glade/heraldic_shield.js';
import { TimeEye } from '#root/project/me/zemn/components/TimeEye/TimeEye.js';
import type { catalogue } from './catalogue.server.js';
import style from './style.module.css';

function useReturnToSite() {
	const navigate = useNavigate();
	const fromHomepage = useLocation().state?.fromHomepage === true;
	return useCallback(() => {
		if (navigator.xr) enteredRoomHeadsets.add(navigator.xr);
		if (fromHomepage) void navigate(-1);
		else void navigate('/', { replace: true });
	}, [fromHomepage, navigate]);
}

function Loading({ languages, progress }: { languages: ReturnType<typeof roomLanguages>; progress?: number }) {
	const label = roomText(languages)('Opening the study…');
	return (
		<div className={style.loading}>
			<HeraldicShield aria-hidden="true" />
			<span role="status">{label}</span>
			<progress aria-label={label} max={1} value={progress} />
		</div>
	);
}

function useLoadingEscape(listening: boolean, leave: () => void) {
	useEffect(() => {
		if (!listening) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === 'Escape' && !event.repeat) leave();
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [listening, leave]);
}

export function RoomFallback() {
	const leave = useReturnToSite();
	useLoadingEscape(true, leave);
	return <Loading languages={roomLanguages(useLocale(), useLocalTimeZone())} />;
}

type RoomRuntime = {
	houseBake: Promise<ArrayBuffer | undefined>;
	fixtureDepth: Promise<ArrayBuffer>;
	remainingLighting?: (()=>Promise<ArrayBuffer>) | undefined;
	receiverIndex?: string | undefined;
	surfaceMaps?: import('./client/baked-local-lights.js').SurfaceMaps | undefined;
	createReadingRoom: typeof import('./client/room.js').createReadingRoom;
	createStudyAudio: typeof import('./client/room-audio.js').createStudyAudio;
};

export function Room({ runtime }: { runtime: Promise<RoomRuntime> }) {
	const returnToSite = useReturnToSite();
	const [entrance, setEntrance] = useState<'page' | 'dialog' | 'ready' | 'failed'>('page');
	const [progress, setProgress] = useState(0);
	const dialog = useRef<HTMLDialogElement>(null);
	const overlay = useRef<HTMLDivElement>(null);
	const [draft] = useState(() => new VisitorLetterDraft());
	const stage = useRef<HTMLDivElement>(null);
	const headsetButton = useRef<HTMLButtonElement>(null);
	const shield = useRef<SVGSVGElement>(null);
	const clockMark = useRef<SVGSVGElement>(null);

	const [token] = useZemnMeAuth();
	const claims = useSessionClaims(token);
	const idToken = token(value => value, () => undefined, () => undefined);
	const client = useFetchClient(idToken);
	const queryClient = useQueryClient();
	const scopes = useGetMeScopes(token);
	const logs = !!idToken && scopes(values => values.includes(callboxLogsScope), () => false, () => false);
	const journalOwner = idToken && scopes(values => values.includes('journal_read'), () => false, () => false)
		? claims?.sub : undefined;
	const { result: overview, queryKey: volumeKey } = useJournalVolumes(token, !!journalOwner);
	const recordings = overview(data => data.browse?.printInventory, () => undefined, () => undefined);
	const journalZone = overview(data => data.browse?.timeZone, () => undefined, () => undefined);
	const revision = overview(data => data.browse?.inventoryRevision, () => undefined, () => undefined);
	const journal = useMemo(() => recordings && revision && journalZone && journalOwner
		? { recordings, revision, zone: journalZone, owner: journalOwner } : undefined, [recordings, revision, journalZone, journalOwner]);
	const wiki = useMemo(() => journalOwner ? journalWikiReader(client) : undefined, [client, journalOwner]);
	const identity = useRef({ claims: idToken ? claims : undefined, client, volumeKey, logs, journalOwner, journal, wiki });
	useLayoutEffect(() => {
		identity.current = { claims: idToken ? claims : undefined, client, volumeKey, logs, journalOwner, journal, wiki };
	}, [idToken, claims, client, volumeKey, logs, journalOwner, journal, wiki]);
	const subject = idToken ? claims?.sub : undefined;
	const expiry = idToken ? claims?.exp : undefined;
	useLayoutEffect(() => {
		let timeout: ReturnType<typeof setTimeout>;
		function updateVisitor() {
			const remaining = (expiry ?? 0) * 1000 - Date.now();
			draft.setVisitor(remaining > 0 ? subject : undefined);
			if (subject && remaining > 0) timeout = setTimeout(updateVisitor, Math.min(remaining, 2 ** 31 - 1));
		}
		updateVisitor();
		return () => clearTimeout(timeout);
	}, [draft, subject, expiry]);
	const zone = useLocalTimeZone();
	const season = useSeason();
	const languages = roomLanguages(useLocale(), zone);
	const languageRef = useRef(languages);
	useEffect(() => {
		languageRef.current = languages;
	}, [languages]);
	const environment = useRef<LocalEnvironment | undefined>(undefined);
	useEffect(() => {
		if (zone !== undefined && season !== undefined)
			environment.current = { zone, season };
	}, [zone, season]);

	const ready = zone !== undefined && season !== undefined;
	useLoadingEscape(!ready, returnToSite);
	useEffect(() => {
		if (!ready) return;
		const initial = environment.current;
		if (!initial) return;
		const getEnvironment = () => environment.current ?? initial;
		const viewer = dialog.current!;
		const headsetEntry = headsetButton.current!;
		headsetEntry.hidden = true;
		const lifetime = new AbortController();
		const options = { signal: lifetime.signal };
		const xr = navigator.xr;
		let active: AbortController | undefined;
		let headsetReady = false;
		let probe = 0;
		let requestingSession = false;
		let immersive = false;
		let putDownBook: (() => boolean) | undefined;
		const leave = () => {
			active?.abort();
			returnToSite();
		};
		const escape = () => {
			if (!putDownBook?.()) leave();
		};

		async function enter(session?: XRSession) {
			if (active || lifetime.signal.aborted) return;
			const attempt = new AbortController();
			const { signal } = attempt;
			active = attempt;
			setProgress(0);
			setEntrance(session ? 'page' : 'dialog');
			immersive = !!session;
			let room: { close(): void; putDownBook(): boolean } | undefined;
			let audio: ReturnType<RoomRuntime['createStudyAudio']>;

			signal.addEventListener(
				'abort',
				() => {
					active = undefined;
					immersive = false;
					putDownBook = undefined;
					room?.close();
					audio?.close();
					void session?.end().catch(() => {});
					viewer.close();
				},
				{ once: true }
			);
			try {
				if (session) {
					headsetReady = false;
					session.addEventListener('end', leave, { signal });
				} else {
					viewer.showModal();
				}
				const languages = languageRef.current;
				const query = new URLSearchParams();
				for (const language of languages)
					query.append('lang', language);
				const books = fetch('/resources/room-catalogue.json?' + query, { signal }).then(async response => {
					if (!response.ok) throw Error('Could not load the archive');
					return await response.json() as Awaited<ReturnType<typeof catalogue>>;
				});
				// Observe failures even if the visitor leaves before the renderer arrives.
				void books.catch(() => {});
				const { createReadingRoom, createStudyAudio, houseBake, fixtureDepth, remainingLighting, receiverIndex, surfaceMaps } = await runtime;
				if (
					signal.aborted ||
					!stage.current ||
					!clockMark.current ||
					!shield.current
				)
					return;
				audio = createStudyAudio();
				if (session && audio) session.addEventListener('selectstart', audio.unlock, { signal });
				room = await createReadingRoom(session, audio, books, {
					houseBake, fixtureDepth, remainingLighting, receiverIndex, surfaceMaps,
					stage: stage.current,
					letterRoot: session ? overlay.current! : stage.current,
					draft,
					signal,
					clockMark: clockMark.current,
					shield: shield.current,
					languages,
					getEnvironment,
					onLoadProgress: value => {
						if (!signal.aborted) setProgress(value);
					},
					onFirstFrame: () => {
						if (!signal.aborted) setEntrance('ready');
					},
					drawerAccess: {
						visitor: () => {
							const current = identity.current.claims;
							return current && current.exp * 1000 > Date.now()
								? current.sub
								: undefined;
						},
						logCredential: () => identity.current.logs ? identity.current.client : undefined,
						get wiki() { return identity.current.wiki; },
						get journal() { return identity.current.journal; },
						refreshJournal: () => {
							void queryClient.invalidateQueries({
								queryKey: identity.current.volumeKey, exact: true,
							});
						},
						canReadJournal: owner => identity.current.journalOwner === owner,
						journalRange: async (volume, pickup) => {
							const first = volume.recordings[0]!, last = volume.recordings.at(-1)!;
							return readJournalVolume(identity.current.client, queryClient, identity.current.volumeKey, {
								recordingIds: volume.recordings.map(recording => recording.id),
								firstCharacter: first.firstCharacter, endCharacter: last.endCharacter,
							}, AbortSignal.any([signal, pickup]));
						},
						keyEvents: (cursor, pickup) => fetchCallboxEvents(identity.current.client, cursor, 20, AbortSignal.any([signal, pickup])),
						appointments: async pickup => (await Promise.all(CALENDAR_EMAILS.map(async email =>
							parseICalEvents(await fetchCalendarICal(email, AbortSignal.any([signal, pickup])))
						))).flat(),
						zone: () => getEnvironment().zone,
					},
					leave,
				});
				if (signal.aborted) room.close();
				else putDownBook = room.putDownBook;
			} catch (error) {
				if (!signal.aborted) {
					console.error('Room', error);
					attempt.abort();
					setEntrance('failed');
				}
			}
		}

		// A headset can become available while the room is open.
		async function detectHeadset() {
			const check = ++probe;
			const supported = await xr
				?.isSessionSupported('immersive-vr')
				.catch(() => false);
			if (check !== probe || lifetime.signal.aborted) return;
			headsetReady = !!supported;
			headsetEntry.hidden = !headsetReady;
			if (headsetReady) void activateHeadset();
		}
		async function activateHeadset() {
			if (!xr || !headsetReady || immersive || requestingSession) return;
			requestingSession = true;
			try {
				const session = await xr.requestSession('immersive-vr', {
					optionalFeatures: ['local-floor', 'dom-overlay'],
					domOverlay: { root: overlay.current! },
				});
				if (lifetime.signal.aborted) {
					await session.end();
					return;
				}
				active?.abort();
				await enter(session);
			} catch {
				// A browser may require a user gesture before granting a session.
			} finally {
				requestingSession = false;
			}
		}
		window.addEventListener(
			'keydown',
			e => {
				if (e.key === 'Escape') {
					e.preventDefault();
					if (!e.repeat) escape();
				}
			},
			options
		);
		viewer.addEventListener(
			'cancel',
			e => {
				e.preventDefault();
				escape();
			},
			options
		);
		void enter();
		if (xr) {
			headsetEntry.addEventListener('click', activateHeadset, options);
			xr.addEventListener('devicechange', detectHeadset, options);
			xr.addEventListener(
				'sessiongranted',
				() => {
					headsetReady = true;
					void activateHeadset();
				},
				options
			);
			void detectHeadset();
		}
		return () => {
			lifetime.abort();
			active?.abort();
		};
	}, [ready, returnToSite, queryClient, draft, runtime]);

	const loading = <Loading languages={languages} progress={ready ? progress : undefined} />;
	return (
		<>
			<div hidden className={style.clockMark}>
				<TimeEye ref={clockMark} />
				<HeraldicShield
					ref={shield}
					fill="#000"
					fieldColor="#fff"
				/>
			</div>
			<div ref={overlay} data-letter-overlay="">{entrance === 'page' && loading}
				{entrance === 'failed' && <div role="alert">
					<p>{roomText(languages)('The room could not open.')}</p>
					<button type="button" onClick={()=>window.location.reload()}>{roomText(languages)('Try again')}</button>
					<button type="button" onClick={returnToSite}>{roomText(languages)('Return to site')}</button>
				</div>}
			</div>
			<dialog
				ref={dialog}
				aria-label={roomText(languages)('Reading room')}
				className={style.viewer}
			>
				<div ref={stage} className={style.stage}
					data-reading-help={roomText(languages)('Left and right turn pages. Up and down select links. Enter follows a link. Home returns to the index. Plus magnifies. Drag or use WASD to pan. Minus or a two-finger tap fits the whole book.')}
					data-remote-help={roomText(languages)('Arrow keys select a button. Enter presses it. Drag or press + to magnify. Press − or tap with two fingers to fit. Escape or tap outside to put it back.')}
					data-keyboard-help={roomText(languages)('WASD to walk. Arrow keys to aim. Enter to use.')} />
				{entrance === 'dialog' && loading}
				<button type="button" ref={headsetButton} hidden>
					{roomText(languages)('Enter with headset')}
				</button>
			</dialog>
		</>
	);
}
