import { callboxLogsScope, fetchCallboxEvents, useGetJournal, useFetchClient, useGetMeScopes } from '#root/project/me/zemn/hook/useZemnMeApi.js';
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
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { HeraldicShield } from '#root/project/me/zemn/components/Glade/heraldic_shield.js';
import { TimeEye } from '#root/project/me/zemn/components/TimeEye/TimeEye.js';
import type { catalogue } from './catalogue.server.js';
import { createStudyAudio } from '#root/project/me/zemn/app/room/client/room-audio.js';
import { roomMotionPermission } from './motion-permission.js';
import style from './style.module.css';

export function Room() {
	const navigate = useNavigate();
	const fromHomepage = useLocation().state?.fromHomepage === true;
	const dialog = useRef<HTMLDialogElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const headsetButton = useRef<HTMLButtonElement>(null);
	const shield = useRef<SVGSVGElement>(null);
	const clockMark = useRef<SVGSVGElement>(null);

	const [token] = useZemnMeAuth();
	const claims = useSessionClaims(token);
	const idToken = token(value => value, () => undefined, () => undefined);
	const client = useFetchClient(idToken);
	const scopes = useGetMeScopes(token);
	const logs = !!idToken && scopes(values => values.includes(callboxLogsScope), () => false, () => false);
	const journalOwner = idToken && scopes(values => values.includes('journal_read'), () => false, () => false)
		? claims?.sub : undefined;
	const overview = useGetJournal(token, !!journalOwner, { view: 'overview', print: true });
	const journal = overview(data => data.browse?.printedDays && journalOwner
		? { counts: data.browse.printedDays, zone: data.browse.timeZone, owner: journalOwner } : undefined,
		() => undefined, () => undefined);
	// Fit the shelves once on entry. Refetching a catalogue must never tear down an XR session.
	const [shelvesReady, setShelvesReady] = useState(false);
	const awaitingScopes = !!idToken && scopes(() => false, () => true, () => false);
	const awaitingOverview = !!journalOwner && overview(() => false, () => true, () => false);
	const restoringToken = !!claims && token(() => false, () => true, () => false);
	useEffect(() => {
		if (!restoringToken && !awaitingScopes && !awaitingOverview) setShelvesReady(true);
	}, [restoringToken, awaitingScopes, awaitingOverview]);
	const identity = useRef({ claims, client, logs, journalOwner, journal });
	useEffect(() => {
		identity.current = { claims, client, logs, journalOwner, journal };
	}, [claims, client, logs, journalOwner, journal]);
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

	const ready = shelvesReady && zone !== undefined && season !== undefined;
	useEffect(() => {
		const initial = environment.current;
		if (!ready || !initial) return;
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
			if (xr) enteredRoomHeadsets.add(xr);
			active?.abort();
			if (fromHomepage) void navigate(-1);
			else void navigate('/', { replace: true });
		};
		const escape = () => {
			if (!putDownBook?.()) leave();
		};

		async function enter(session?: XRSession) {
			if (active || lifetime.signal.aborted) return;
			const attempt = new AbortController();
			const { signal } = attempt;
			active = attempt;
			immersive = !!session;
			let room: { close(): void; putDownBook(): boolean } | undefined;
			let audio: ReturnType<typeof createStudyAudio>;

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
				let motionPermission: Promise<boolean>;
				if (session) {
					motionPermission = roomMotionPermission(signal, session);
					headsetReady = false;
					session.addEventListener('end', leave, { signal });
					audio = createStudyAudio();
					if (audio)
						session.addEventListener('selectstart', audio.unlock, {
							signal,
						});
				} else {
					motionPermission = roomMotionPermission(signal);
					audio = createStudyAudio();
					viewer.showModal();
				}
				const languages = languageRef.current;
				const query = new URLSearchParams();
				for (const language of languages)
					query.append('lang', language);
				const [{ createReadingRoom }, data] = await Promise.all([
					import('#root/project/me/zemn/app/room/client/room.js'),
					fetch('/resources/room-catalogue.json?' + query, {
						signal,
					}).then(response => {
						if (!response.ok)
							throw Error('Could not load the archive');
						return response.json() as Promise<
							Awaited<ReturnType<typeof catalogue>>
						>;
					}),
				]);
				if (
					signal.aborted ||
					!stage.current ||
					!clockMark.current ||
					!shield.current
				)
					return;
				room = await createReadingRoom(session, audio, data.entries, {
					stage: stage.current,
					signal,
					clockMark: clockMark.current,
					shield: shield.current,
					profile: data.profile,
					languages,
					motionPermission,
					getEnvironment,
					drawerAccess: {
						visitor: () => {
							const current = identity.current.claims;
							return current && current.exp * 1000 > Date.now()
								? current.sub
								: undefined;
						},
						canReadLog: () => identity.current.logs,
						journal: identity.current.journal,
						canReadJournal: owner => identity.current.journalOwner === owner,
						journalDay: async at => {
							const result = await identity.current.client.GET('/journal', { signal, params: { query: { view: 'day', at, print: true } } });
							if (!result.data) throw new Error('Journal day unavailable');
							return result.data.browse?.printedEntries ?? [];
						},
						keyEvents: cursor => fetchCallboxEvents(identity.current.client, cursor, 20, signal),
						appointments: async () => (await Promise.all(CALENDAR_EMAILS.map(async email =>
							parseICalEvents(await fetchCalendarICal(email, signal))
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
					leave();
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
					optionalFeatures: ['local-floor'],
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
	}, [ready, fromHomepage, navigate]);

	return (
		<>
			<div hidden className={style.clockMark}>
				<TimeEye ref={clockMark} />
				<HeraldicShield
					ref={shield}
					fill="#302e25"
					fieldColor="#ead9a8"
				/>
			</div>
			<dialog
				ref={dialog}
				aria-label={roomText(languages)('Reading room')}
				className={style.viewer}
			>
				<div ref={stage} className={style.stage} />
				<button type="button" ref={headsetButton} hidden>
					{roomText(languages)('Enter with headset')}
				</button>
			</dialog>
		</>
	);
}
