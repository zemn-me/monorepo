import * as kenwood from '#root/project/me/zemn/assets/kenwood/index.js';
import * as snow from '#root/project/me/zemn/assets/kenwood_snow/kenwood_snow.js';
import * as mist from '#root/project/me/zemn/assets/mist_on_the_hills/mist_on_the_hills.js';
import {
	winter,
	spring,
	summer,
	autumn,
	type Season,
} from '#root/ts/time/season.js';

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

export function formatCoordinates([lat, lng]: LatLng) {
	return [toDMS(lat, true), toDMS(lng, false)].join(' ');
}
interface Hero {
	readonly poster:
		typeof kenwood.poster | typeof snow.poster | typeof mist.poster;
	readonly VideoSources: typeof kenwood.VideoSources;
	readonly caption: string;
	readonly latLng?: LatLng;
}
const gardens: Hero = {
	...kenwood,
	caption: 'Kenwood House Gardens',
	latLng: [51.57139601074658, -0.16924392259112794],
};
export const seasonalHeroes: Readonly<Record<Season, Hero>> = {
	[winter]: {
		...snow,
		caption: 'Kenwood House',
		latLng: [51.57122281677411, -0.16746393741998228],
	},
	[spring]: { ...mist, caption: 'East Devon AONB' },
	[summer]: gardens,
	[autumn]: gardens,
};
