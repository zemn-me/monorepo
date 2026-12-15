import { useEffect, useRef, useState } from 'react';
import { Link, useLoaderData } from 'react-router';
import { TimeEye } from '#root/project/me/zemn/components/TimeEye/TimeEye.js';
import { catalogue } from './catalogue.server.js';
import { createStudyAudio } from './client/room-audio.js';
import * as assets from './assets.js';
import style from './style.module.css';

export const handle = {
	metadata: {
		title: 'The Orrery',
		description: 'The zemn.me archive in an Edwardian reading room.',
	},
};
export function loader() {
	return catalogue(new Date());
}

const viewpoints = [
	'Room',
	'Reading desk',
	'Year shelves',
	'Star chart',
	'Coat of arms',
	'Writing table',
	'Window',
	'At the chart',
	'Wall instruments',
];
const photographs = [
	[assets.entrance, 'From the doorway'],
	[assets.across, 'From the window seat'],
	[assets.bureau, 'The writing bureau'],
	[assets.chart, 'At the chart'],
	[assets.instrument, 'The daylight instrument'],
	[assets.annuals, 'Annual volumes'],
	[assets.chair, 'The window from the clock chair at night'],
	[assets.curtains, 'The window curtains'],
	[assets.rainPhoto, 'Rain on the glass'],
	[assets.deskDay, 'The writing desk in daylight'],
	[assets.deskLit, 'The writing desk with its lamp lit'],
	[assets.deskDark, 'The writing desk with its lamp off'],
] as const;
type Session = EventTarget & { end(): Promise<void> };
type XR = {
	requestSession(
		mode: string,
		options: { optionalFeatures: string[] }
	): Promise<Session>;
};

export default function Orrery() {
	const {entries, profile} = useLoaderData<typeof loader>();
	const years = [...new Set(entries.map(e => e.year))];
	const [year, showYear] = useState(years[0] ?? '');
	const [message, setMessage] = useState('');
	const [hint, setHint] = useState('');
	const [station, setStation] = useState(0);
	const dialog = useRef<HTMLDialogElement>(null);
	const clockMark = useRef<SVGSVGElement>(null);
	const stage = useRef<HTMLDivElement>(null);
	const speaker = useRef<HTMLButtonElement>(null);
	const active = useRef<AbortController | null>(null);
	const scene = useRef<{ visit(n: number): void; close(): void } | null>(
		null
	);
	const exit = () => active.current?.abort();
	useEffect(() => exit, []);

	async function enter(immersive: boolean) {
		if (active.current || !stage.current || !speaker.current) return;
		const controller = new AbortController();
		const { signal } = controller;
		active.current = controller;
		const audio = createStudyAudio(speaker.current);
		let session: Session | undefined;
		const leave = () => controller.abort();
		signal.addEventListener(
			'abort',
			() => {
				active.current = null;
				session?.removeEventListener('end', leave);
				void session?.end().catch(() => {});
				scene.current?.close();
				scene.current = null;
				audio?.close();
				dialog.current?.close();
			},
			{ once: true }
		);
		setMessage('Opening the study…');
		try {
			if (immersive) {
				const xr = (navigator as Navigator & { xr?: XR }).xr;
				if (!xr)
					throw Error(
						'VR is unavailable on this device. Choose Explore the room.'
					);
				session = await xr.requestSession('immersive-vr', {
					optionalFeatures: ['local-floor'],
				});
				if (signal.aborted) {
					await session.end();
					return;
				}
				session.addEventListener('end', leave, { once: true });
			} else dialog.current?.showModal();
			const { createReadingRoom } = await import('./client/room.js');
			if (signal.aborted) return;
			const room = await createReadingRoom(
				session,
				audio,
				entries,
				year,
				{
					stage: stage.current,
					clockMark: clockMark.current,
					profile,
					hint: setHint,
					station: setStation,
					showYear,
					leave,
				}
			);
			if (signal.aborted) {
				room.close();
				return;
			}
			scene.current = room;
			setMessage('');
		} catch (error) {
			if (!signal.aborted) {
				setMessage(
					error instanceof Error
						? error.message
						: 'Could not open the study.'
				);
				leave();
			}
		}
	}

	return (
		<main className={style.page}>
			<Link to="/experiments">Experiments</Link>
			<h1>The Orrery</h1>
			<p>A reading room for the zemn.me archive.</p>
			<img
				className={style.cover}
				src={assets.cover}
				alt="Inside the reading room"
			/>
			<button onClick={() => void enter(false)}>Explore the room</button>{' '}
			<button onClick={() => void enter(true)}>Enter VR</button>
			<p role="status">{message}</p>
			<details>
				<summary>Photographs of the study</summary>
				{photographs.map(([url, caption]) => (
					<figure key={url}>
						<img loading="lazy" src={url} alt={caption} />
						<figcaption>{caption}</figcaption>
					</figure>
				))}
			</details>
			<h2>Chronological index</h2>
			<label>
				Year{' '}
				<select
					value={year}
					onChange={e => showYear(e.currentTarget.value)}
				>
					{years.map(y => (
						<option key={y}>{y}</option>
					))}
				</select>
			</label>
			{entries
				.filter(e => e.year === year)
				.map(e => (
					<article key={e.id}>
						<h3>
							{e.href ? <a href={e.href}>{e.title}</a> : e.title}
						</h3>
						<p>
							{e.month} {e.year}
						</p>
						{e.description && <p>{e.description}</p>}
					</article>
				))}
			<div hidden className={style.clockMark}>
				<TimeEye ref={clockMark} />
			</div>
			<dialog
				ref={dialog}
				className={style.viewer}
				onClose={exit}
				aria-label="Explore the reading room"
			>
				<div className={style.stage} ref={stage} />
				<div className={style.controls}>
					<label>
						View{' '}
						<select
							value={station}
							onChange={e =>
								scene.current?.visit(
									e.currentTarget.selectedIndex
								)
							}
						>
							{viewpoints.map((name, i) => (
								<option value={i} key={name}>
									{name}
								</option>
							))}
						</select>
					</label>
					<button ref={speaker}>Enable sound</button>
					<span role="status">{message || hint}</span>
					<button onClick={exit}>Close</button>
				</div>
			</dialog>
		</main>
	);
}
