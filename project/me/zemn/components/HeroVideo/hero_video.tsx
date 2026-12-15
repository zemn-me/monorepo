import classNames from 'classnames';
import { useCallback, useState } from 'react';

import { seasonalHeroes, formatCoordinates } from '#root/project/me/zemn/assets/seasonal-heroes/index.js';
import {
	seasonalPlaceholder,
	seasonalPlaceholderAverageColor,
} from '#root/project/me/zemn/components/HeroVideo/sources.js';
import style from '#root/project/me/zemn/components/HeroVideo/style.module.css';
import Link from '#root/project/me/zemn/components/Link/index.js';
import { useSeason } from '#root/ts/down-under-react/index.js';
import { Video } from '#root/ts/react/Video/video.js';
import { autumn, spring, summer, winter } from '#root/ts/time/season.js';

export { useSeason };

/** Convenience hooks returning boolean states for each season. */
export function useIsWinter() {
	return useSeason() === winter;
}
export function useIsSpring() {
	return useSeason() === spring;
}
export function useIsSummer() {
	return useSeason() === summer;
}
export function useIsAutumn() {
	return useSeason() === autumn;
}

/** A sample component that references the new hooks. */
export interface HeroVideoProps {
	readonly className?: string;
	readonly 'data-glade-banner'?: boolean;
}

interface RenderLatLngProps {
	readonly latLng: readonly [number, number];
	readonly className?: string;
}

function RenderLatLng({ latLng, className }: RenderLatLngProps) {
	return (
		<Link
			className={className}
			href={`//maps.google.com?q=${encodeURIComponent(latLng.join(','))}`}
		>
			{formatCoordinates(latLng)}
		</Link>
	);
}

/** The poster can appear even when playback is blocked or slow to start. */
function SeasonVideo({
	poster,
	children,
}: {
	readonly poster: string;
	readonly children: React.ReactNode;
}) {
	const [posterReady, setPosterReady] = useState(false);
	const [videoReady, setVideoReady] = useState(false);
	return (
		<>
			<img
				alt=""
				className={classNames(style.cover, posterReady && style.ready)}
				onLoad={() => setPosterReady(true)}
				src={poster}
			/>
			<Video
				autoPlay
				className={classNames(style.cover, videoReady && style.ready)}
				loop
				muted
				onPlaying={() => setVideoReady(true)}
				playsInline
				poster={poster}
			>
				{children}
			</Video>
		</>
	);
}

export function HeroVideo(props: HeroVideoProps) {
	const [captionToggled, setCaptionToggled] = useState(false);
	const season = useSeason();
	const hero = season === undefined ? undefined : seasonalHeroes[season];
	const Sources = hero?.VideoSources;

	const figureOnClick = useCallback(
		(e: React.MouseEvent) => {
			// prevent toggling if the user is selecting text.
			const selection = document.getSelection();
			if (
				selection?.type == 'Range' &&
				e.currentTarget.contains(selection.anchorNode)
			)
				return;
			setCaptionToggled(v => !v);
		},
		[setCaptionToggled]
	);

	/**
	 * Prevent clicking the caption from toggling the caption.
	 */
	const captionOnClick = useCallback((e: React.MouseEvent) => {
		e.stopPropagation();
	}, []);

	return (
		<figure
			className={classNames(style.heroVideo, props.className)}
			data-glade-banner={props['data-glade-banner']}
			onClick={figureOnClick}
			style={{
				backgroundColor: seasonalPlaceholderAverageColor,
				backgroundImage: `url(${seasonalPlaceholder})`,
			}}
		>
			{hero && Sources && (
				<SeasonVideo key={hero.poster.src} poster={hero.poster.src}>
					<Sources />
				</SeasonVideo>
			)}

			<figcaption
				className={classNames(
					captionToggled ? style.toggled : undefined,
					style.caption
				)}
				onClick={captionOnClick}
			>
				<div className={style.Title}>{hero?.caption}</div>

				{hero?.latLng !== undefined ? (
					<RenderLatLng
						className={style.LatLng}
						latLng={hero.latLng}
					/>
				) : null}
			</figcaption>
		</figure>
	);
}
