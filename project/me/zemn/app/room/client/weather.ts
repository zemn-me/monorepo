import { climateForTimeZone } from '#root/ts/time/climate/index.js';
import { Temporal } from 'temporal-polyfill';
import type { Season } from '#root/ts/time/season.js';
import { coordinatesForTimeZone } from '#root/ts/time/coordinates/index.js';
export interface LocalEnvironment {
	zone: string;
	season: Season;
}
const seasonNames = ['Winter', 'Spring', 'Summer', 'Autumn'] as const;

// Seasonal lake weather, evaluated in the same civil time as the study clock.
export const studyClimate = (() => {
	const clamp = (n: number, a = 0, b = 1) => Math.max(a, Math.min(b, n));
	const smooth = (n: number) => {
		n = clamp(n);
		return n * n * (3 - 2 * n);
	};
	const hash = (n: number) => {
		const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
		return x - Math.floor(x);
	};
	function noise(t: number, seed: number) {
		const i = Math.floor(t),
			w = smooth(t - i);
		return hash(i + seed) * (1 - w) + hash(i + seed + 1) * w;
	}
	function state(date: Date, { zone, season }: LocalEnvironment) {
		const local = Temporal.Instant.fromEpochMilliseconds(
			date.getTime()
		).toZonedDateTimeISO(zone);
		// When a zone has no representative city, use its standard meridian.
		const [latitude, longitude] = coordinatesForTimeZone(zone) ?? [
			0,
			(local.offsetNanoseconds / 3_600_000_000_000) * 15,
		];
		const day = Date.UTC(local.year, local.month - 1, local.day) / 86400000;
		const doy = local.dayOfYear;
		const hour = local.hour + local.minute / 60;
		const phase =
				((doy - 200) * 2 * Math.PI) / 365.2425 +
				(latitude < 0 ? Math.PI : 0),
			lat = (latitude * Math.PI) / 180;
		const b = ((doy - 81) * 2 * Math.PI) / 365.2425;
		const equation =
			9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b);
		const solarHour =
			(date.getUTCHours() +
				date.getUTCMinutes() / 60 +
				longitude / 15 +
				equation / 60 +
				24) %
			24;
		const dec = 0.409 * Math.sin(((doy - 81) * 2 * Math.PI) / 365.2425),
			ha = ((solarHour - 12) * Math.PI) / 12;
		const elevation = Math.asin(
			Math.sin(lat) * Math.sin(dec) +
				Math.cos(lat) * Math.cos(dec) * Math.cos(ha)
		);
		const daylight = smooth((elevation + 0.118) / 0.42),
			twilight = Math.exp(-Math.pow((elevation - 0.025) / 0.135, 2));
		const t = date.getTime() / 3600000 + longitude * 0.47 + latitude * 0.61,
			front = 0.76 * noise(t / 22, 34) + 0.24 * noise(t / 5, 127);
		let cloud = clamp((front - 0.18) * 1.29 + 0.08 * (1 - Math.cos(phase)));
		const climate = climateForTimeZone(zone);
		const degrees = Math.abs(latitude),
			temp =
				27 -
				0.34 * degrees -
				Math.max(0, degrees - 47) * 0.39 +
				(climate?.startsWith('B') && climate.endsWith('h') ? 6 : 0) +
				Math.min(17, degrees * 0.24) * Math.cos(phase) +
				3.4 * Math.cos(((solarHour - 15) * Math.PI) / 12) +
				7 * (noise(t / 60, 5) - 0.5);
		if (climate?.startsWith('B')) cloud = clamp((cloud - 0.3) * 1.13);
		if (climate?.[1] === 's') cloud = clamp(cloud - 0.21 * Math.cos(phase));
		const wet = smooth((cloud - 0.61) / 0.2),
			mist =
				clamp((0.27 - daylight) * 1.4 + 0.45 * cloud) *
				Math.exp(-Math.pow((solarHour - 6.6) / 3.0, 2));
		const kind =
			wet > 0.19
				? temp < 1
					? 'snow'
					: 'rain'
				: mist > 0.23
					? 'mist'
					: cloud > 0.55
						? 'overcast'
						: 'fair';
		const direct = daylight * (1 - smooth((cloud - 0.23) / 0.55));
		const mode =
			daylight < 0.21 ? 'Night' : direct < 0.34 ? 'Cloud' : 'Sun';
		return {
			latitude,
			longitude,
			zone,
			solarHour,
			day,
			hour,
			cloud,
			wet,
			mist,
			temp,
			kind,
			daylight,
			twilight,
			direct,
			mode,
			elevation,
			ha,
			dec,
			season: seasonNames[season],
			localHour: local.hour,
			localMinute: local.minute,
		};
	}
	return { state };
})();

export type Climate = ReturnType<typeof studyClimate.state>;
