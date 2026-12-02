'use client';

import { type CSSProperties, useEffect, useId, useState } from 'react';
import type { components } from '#root/project/me/zemn/api/api_client.gen.js';
import {
	groupMapPins,
	mapViewport,
} from '#root/project/me/zemn/app/journal/location_geometry.js';
import { journalEntryHref } from '#root/project/me/zemn/app/journal/player.js';
import style from '#root/project/me/zemn/app/journal/style.module.css';
import { VectorMap } from '#root/project/me/zemn/app/journal/vector_map.js';
import { useVisibleCopyright } from '#root/project/me/zemn/components/CopyrightNotices/index.js';
import Link from '#root/project/me/zemn/components/Link/index.js';
import { useLocale } from '#root/ts/react/lang/useLocale.js';

type Entry = components['schemas']['JournalEntry'];
type LocatedEntry = Entry & { location: NonNullable<Entry['location']> };
const mapHeight = 144;

const mapCopyright = {
	key: 'openstreetmap',
	content: (
		<>
			Maps ©{' '}
			<a
				href="https://www.openstreetmap.org/copyright"
				target="_blank"
				rel="noreferrer"
			>
				OpenStreetMap contributors
			</a>
		</>
	),
};

function titleFor(entry: Entry) {
	return entry.title ?? entry.summary?.title ?? 'Voice note';
}

function RecordingCluster({
	entries,
	groupName,
	position,
}: {
	readonly entries: readonly LocatedEntry[];
	readonly groupName: string;
	readonly position: CSSProperties;
}) {
	const [open, setOpen] = useState(false);
	const [language] = useLocale();
	const { latitude, longitude } = entries[0]!.location;
	return (
		<details
			name={groupName}
			onToggle={event => setOpen(event.currentTarget.open)}
		>
			<summary
				className={style.mapPin}
				style={position}
				aria-label={`Browse ${entries.length} recordings near ${latitude.toFixed(4)}, ${longitude.toFixed(4)}`}
			>
				<b aria-hidden="true">{entries.length}</b>
			</summary>
			{open && (
				<ul className={style.mapEntries}>
					{entries.map(note => (
						<li key={note.id}>
							<Link href={journalEntryHref(note)}>
								<strong>{titleFor(note)}</strong>
								<time dateTime={note.recordedAt}>
									{new Date(note.recordedAt).toLocaleString(
										language,
										{
											timeZone: note.timeZone,
											dateStyle: 'medium',
											timeStyle: 'short',
										}
									)}
								</time>
							</Link>
						</li>
					))}
				</ul>
			)}
		</details>
	);
}

export function JournalMap({
	entries,
}: {
	readonly entries: readonly Entry[];
}) {
	const groupName = useId();
	const [container, setContainer] = useState<HTMLDivElement | null>(null);
	const [width, setWidth] = useState(0);
	const visible = useVisibleCopyright(container, mapCopyright);
	const located = entries.filter(
		(entry): entry is LocatedEntry => entry.location !== undefined
	);
	useEffect(() => {
		if (!container) return;
		const resize = new ResizeObserver(() =>
			setWidth(container.clientWidth)
		);
		resize.observe(container);
		return () => resize.disconnect();
	}, [container]);
	if (!located.length) return null;
	const view = mapViewport(
		located.map(entry => entry.location),
		width,
		mapHeight
	);

	return (
		<div
			className={style.mapRegion}
			role="region"
			aria-label={`Recording locations: ${located.length} ${located.length === 1 ? 'voice note' : 'voice notes'}`}
		>
			<div ref={setContainer} className={style.locationMap}>
				{visible && width > 0 && (
					<VectorMap {...view} width={width} height={mapHeight} />
				)}
			</div>
			{width > 0 &&
				groupMapPins(view.points).map(({ point, indices }) => {
					const entry = located[indices[0]!]!;
					const position = { left: point.x, top: point.y };
					if (indices.length === 1) {
						const label = `${titleFor(entry)} — ${entry.location.latitude.toFixed(4)}, ${entry.location.longitude.toFixed(4)} (accuracy ${Math.round(entry.location.accuracyMeters)} m)`;
						return (
							<Link
								key={entry.id}
								className={style.mapPin}
								style={position}
								href={journalEntryHref(entry)}
								aria-label={label}
								title={label}
							>
								<span aria-hidden="true" />
							</Link>
						);
					}
					return (
						<RecordingCluster
							key={entry.id}
							groupName={groupName}
							position={position}
							entries={indices.map(index => located[index]!)}
						/>
					);
				})}
		</div>
	);
}
