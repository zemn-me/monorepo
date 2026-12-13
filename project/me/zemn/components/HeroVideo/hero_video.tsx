import classNames from 'classnames';
import { useCallback, useEffect, useState } from 'react';

import * as kenwood from '#root/project/me/zemn/assets/kenwood/index.js';
import * as kenwood_snow from '#root/project/me/zemn/assets/kenwood_snow/kenwood_snow.js';
import {
	VideoSources as MistOnTheHillsVideoSources,
	poster as mistOnTheHillsPoster,
} from '#root/project/me/zemn/assets/mist_on_the_hills/mist_on_the_hills.js';
import {
	seasonalPlaceholder,
	seasonalPlaceholderAverageColor,
} from '#root/project/me/zemn/components/HeroVideo/sources.js';
import style from '#root/project/me/zemn/components/HeroVideo/style.module.css';
import Link from '#root/project/me/zemn/components/Link/index.js';
import { Video } from '#root/ts/react/Video/video.js';
import {
	autumn,
	getSeason,
	type Season,
	spring,
	summer,
	winter,
} from '#root/ts/time/season.js';

/** Provides the visitor's current season once the page has hydrated. */
export function useSeason(): Season | undefined {
	// A prerender can outlive the season it was built in. Do not choose
	// a video until the visitor's local date and hemisphere are known.
	const [season, setSeason] = useState<Season>();

	useEffect(() => {
		let timer: ReturnType<typeof setTimeout>;
		function update() {
			const now = new Date();
			setSeason(getSeason(now));
			const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1);
			// Browser timers cannot represent delays longer than 2^31 - 1 ms.
			timer = setTimeout(update, Math.min(+nextMonth - +now, 2 ** 31 - 1));
		}
		update();
		return () => clearTimeout(timer);
	}, []);

	return season;
}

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

type LatLng = readonly [latitude: number, longitude: number];

function toDMS(deg: number, isLat: boolean): string {
	const absolute = Math.abs(deg);
	const degrees = Math.floor(absolute);
	const minutesFloat = (absolute - degrees) * 60;
	const minutes = Math.floor(minutesFloat);
	const seconds = ((minutesFloat - minutes) * 60).toFixed(1);

	const direction = isLat ? (deg >= 0 ? 'N' : 'S') : deg >= 0 ? 'E' : 'W';

	return `${degrees}°${minutes}′${seconds}″${direction}`;
}

interface RenderLatLngProps {
	readonly latLng: readonly [number, number];
	readonly className?: string;
}

function RenderLatLng({ latLng, className }: RenderLatLngProps) {
	const [lat, lng] = latLng;
	return (
		<Link
			className={className}
			href={`//maps.google.com?q=${encodeURIComponent(latLng.join(','))}`}
		>
			{[toDMS(lat, true), toDMS(lng, false)].join(' ')}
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
	type VideoChoice = readonly [
		poster: string,
		videoSources: React.JSX.Element,
		caption?: string,
		latLng?: LatLng,
	];

	const kenwoodSummerVideoSource: VideoChoice = [
		kenwood.poster.src,
		<kenwood.VideoSources key="summer-sources" />,
		'Kenwood House Gardens',
		[51.57139601074658, -0.16924392259112794],
	] as const;

	const kenwoodWinterVideoSource: VideoChoice = [
		kenwood_snow.poster.src,
		<kenwood_snow.VideoSources key="winter-sources" />,
		'Kenwood House',
		[51.57122281677411, -0.16746393741998228],
	] as const;

	const mistOnTheHillsVideoSource: VideoChoice = [
		mistOnTheHillsPoster.src,
		<MistOnTheHillsVideoSources key="mist-sources" />,
		'East Devon AONB',
	] as const;

	const choices = {
		[winter]: kenwoodWinterVideoSource,
		// Technically incorrect, as it was filmed in December...
		// i actually don't like this as much as I thought in practice
		// but keeping here for now because i do want *something* for
		//spring
		[spring]: mistOnTheHillsVideoSource,
		[summer]: kenwoodSummerVideoSource,
		[autumn]: kenwoodSummerVideoSource,
	} satisfies Record<Season, VideoChoice>;
	const [poster, videoSource, caption, latlng] =
		season === undefined ? ([] as const) : choices[season];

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
			{poster !== undefined && (
				<SeasonVideo key={poster} poster={poster}>
					{videoSource}
				</SeasonVideo>
			)}

			<figcaption
				className={classNames(
					captionToggled ? style.toggled : undefined,
					style.caption
				)}
				onClick={captionOnClick}
			>
				<div className={style.Title}>{caption}</div>

				{latlng !== undefined ? (
					<RenderLatLng className={style.LatLng} latLng={latlng} />
				) : null}
			</figcaption>
		</figure>
	);
}
