import classNames from 'classnames';
import { useCallback, useEffect, useRef, useState } from 'react';

import * as kenwood from '#root/project/me/zemn/assets/kenwood/index.js';
import * as kenwood_snow from '#root/project/me/zemn/assets/kenwood_snow/kenwood_snow.js';
import {
	VideoSources as MistOnTheHillsVideoSources,
	poster as mistOnTheHillsPoster,
} from '#root/project/me/zemn/assets/mist_on_the_hills/mist_on_the_hills.js';
import style from '#root/project/me/zemn/components/HeroVideo/style.module.css';
import Link from '#root/project/me/zemn/components/Link/index.js';
import { Video } from '#root/ts/react/Video/video.js';
import { useSeason as useLocalSeason } from '#root/ts/down-under-react/index.js';
import {
	autumn,
	type Season,
	spring,
	summer,
	winter,
} from '#root/ts/time/season.js';

/** Use the autumn video during server rendering and hydration. */
export function useSeason(): Season {
	return useLocalSeason() ?? autumn;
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

export function HeroVideo(props: HeroVideoProps) {
	const [captionToggled, setCaptionToggled] = useState(false);
	const season = useSeason();
	const videoRef = useRef<HTMLVideoElement | null>(null);

	interface Poster {
		readonly backgroundColor: string;
		readonly src: string;
	}

	type VideoChoice = readonly [
		poster: Poster,
		videoSources: React.JSX.Element,
		caption?: string,
		latLng?: LatLng,
	];

	const kenwoodSummerVideoSource: VideoChoice = [
		kenwood.poster,
		<kenwood.VideoSources key="summer-sources" />,
		'Kenwood House Gardens',
		[51.57139601074658, -0.16924392259112794],
	] as const;

	const kenwoodWinterVideoSource: VideoChoice = [
		kenwood_snow.poster,
		<kenwood_snow.VideoSources key="winter-sources" />,
		'Kenwood House',
		[51.57122281677411, -0.16746393741998228],
	] as const;

	const mistOnTheHillsVideoSource: VideoChoice = [
		mistOnTheHillsPoster,
		<MistOnTheHillsVideoSources key="mist-sources" />,
		'East Devon AONB',
	] as const;

	const [poster, videoSource, caption, latlng] =
		season === winter ? kenwoodWinterVideoSource :
		season === spring ? mistOnTheHillsVideoSource :
		kenwoodSummerVideoSource;

	useEffect(() => {
		videoRef.current?.load();
	}, [season]);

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
			style={{ backgroundColor: poster.backgroundColor }}
		>
			<Video
				autoPlay
				className={classNames(style.cover)}
				loop
				muted
				playsInline
				poster={poster.src}
				ref={videoRef}
			>
				{videoSource}
			</Video>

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
