import { useZemnMeAuth } from '#root/project/me/zemn/hook/useZemnMeAuth.js';
import { useSessionClaims } from '#root/project/me/zemn/hook/server_session.js';
import { availabilityLink } from '#root/project/me/zemn/navigation/navigation.js';
import {
	useLocalTimeZone,
	useSeason,
} from '#root/ts/down-under-react/index.js';
import { useLocale } from '#root/ts/react/lang/useLocale.js';
import { roomLanguages, roomText } from './client/language.js';
import type { LocalEnvironment } from './client/weather.js';
import { useEffect, useRef } from 'react';
import { HeraldicShield } from '#root/project/me/zemn/components/Glade/heraldic_shield.js';
import { TimeEye } from '#root/project/me/zemn/components/TimeEye/TimeEye.js';
import type { catalogue } from './catalogue.server.js';
import { createStudyAudio } from '#root/project/me/zemn/app/room/client/room-audio.js';
import { roomMotionPermission } from './motion-permission.js';
import style from './style.module.css';

export function Room() {
	const dialog = useRef<HTMLDialogElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const shield = useRef<SVGSVGElement>(null);
	const clockMark = useRef<SVGSVGElement>(null);

	const [token] = useZemnMeAuth();
	const claims = useSessionClaims(token);
	const identity = useRef(claims);
	useEffect(() => {
		identity.current = claims;
	}, [claims]);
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
	useEffect(() => {
		const initial = environment.current;
		if (!ready || !initial) return;
		const getEnvironment = () => environment.current ?? initial;
		const viewer = dialog.current!;
		const lifetime = new AbortController();
		const options = { signal: lifetime.signal };
		const xr = navigator.xr;
		let active: AbortController | undefined;
		let headsetReady = false;
		let probe = 0;
		const leave = () => active?.abort();

		async function enter(immersive: boolean) {
			if (active || lifetime.signal.aborted) return;
			const attempt = new AbortController();
			const { signal } = attempt;
			active = attempt;
			let session: XRSession | undefined;
			let room: { close(): void } | undefined;
			let audio: ReturnType<typeof createStudyAudio>;
			let ownsFullscreen = false;
			signal.addEventListener(
				'abort',
				() => {
					active = undefined;
					room?.close();
					audio?.close();
					void session?.end().catch(() => {});
					viewer.close();
					if (
						ownsFullscreen &&
						document.fullscreenElement === document.documentElement
					)
						void document.exitFullscreen().catch(() => {});
				},
				{ once: true }
			);
			try {
				let motionPermission: Promise<boolean>;
				if (immersive) {
					session = await xr!.requestSession('immersive-vr', {
						optionalFeatures: ['local-floor'],
					});
					if (signal.aborted) {
						await session.end();
						return;
					}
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
					if (
						!document.fullscreenElement &&
						navigator.userActivation?.isActive
					) {
						void document.documentElement
							.requestFullscreen?.()
							.then(() => {
								ownsFullscreen = true;
								if (
									signal.aborted &&
									!active &&
									document.fullscreenElement
								)
									void document
										.exitFullscreen()
										.catch(() => {});
							})
							.catch(() => {});
					}
					document.addEventListener(
						'fullscreenchange',
						() => {
							if (ownsFullscreen && !document.fullscreenElement)
								leave();
						},
						{ signal }
					);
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
					clockMark: clockMark.current,
					shield: shield.current,
					profile: data.profile,
					languages,
					motionPermission,
					getEnvironment,
					drawerAccess: {
						visitor: () => {
							const current = identity.current;
							return current && current.exp * 1000 > Date.now()
								? current.sub
								: undefined;
						},
						openAppointments: () => {
							leave();
							window.location.assign(availabilityLink.href);
						},
					},
					leave,
				});
				if (signal.aborted) room.close();
			} catch (error) {
				if (!signal.aborted) {
					if (!(immersive && !session)) console.error('Room', error);
					attempt.abort();
				}
			}
		}

		// A headset can become available after the homepage has already loaded.
		async function detectHeadset() {
			const check = ++probe;
			const supported = await xr
				?.isSessionSupported('immersive-vr')
				.catch(() => false);
			if (check !== probe || lifetime.signal.aborted) return;
			headsetReady = !!supported;
			if (headsetReady) void enter(true);
		}
		function activateHeadset() {
			if (!headsetReady || active) return;
			headsetReady = false;
			void enter(true);
		}
		window.addEventListener('enter-room', () => void enter(false), options);
		window.addEventListener('click', activateHeadset, options);
		window.addEventListener(
			'keydown',
			e => {
				if (e.key === 'Escape') leave();
				else if (!e.repeat && !e.isComposing) activateHeadset();
			},
			options
		);
		viewer.addEventListener(
			'cancel',
			e => {
				e.preventDefault();
				leave();
			},
			options
		);
		xr?.addEventListener('devicechange', detectHeadset, options);
		xr?.addEventListener('sessiongranted', () => void enter(true), options);
		if (location.hash === '#room') {
			history.replaceState(
				history.state,
				'',
				location.pathname + location.search
			);
			void enter(false);
		}
		if (xr) void detectHeadset();
		return () => {
			lifetime.abort();
			leave();
		};
	}, [ready]);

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
			</dialog>
		</>
	);
}
