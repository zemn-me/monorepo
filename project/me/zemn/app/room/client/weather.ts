import { isSouthernHemisphere } from '#root/ts/time/hemisphere.js';
import { climateForTimeZone } from '#root/ts/time/climate/index.js';
import { Temporal } from 'temporal-polyfill';
import { dateInSeason, type Season } from '#root/ts/time/season.js';
import { coordinatesForTimeZone } from '#root/ts/time/coordinates/index.js';
export interface LocalEnvironment {
	zone: string;
	season: Season;
}
export const seasonNames = ['Winter', 'Spring', 'Summer', 'Autumn'] as const;

// Solve the same solar path used by the garden at the apparent horizon.
// Select crossings inside the local civil day, including 23- and 25-hour days.
function sunTimes(
	local: Temporal.ZonedDateTime,
	latitude: number,
	longitude: number,
	dec: number,
	equation: number
) {
	const limit =
		(Math.sin((-0.833 * Math.PI) / 180) -
			Math.sin(latitude) * Math.sin(dec)) /
		(Math.cos(latitude) * Math.cos(dec));
	if (limit <= -1 || limit >= 1)
		return {
			daylightHours: limit <= -1 ? 24 : 0,
			sunrise: null,
			sunset: null,
			polar:
				limit <= -1 ? ('Polar day' as const) : ('Polar night' as const),
		};
	const halfDay = ((Math.acos(limit) * 12) / Math.PI) * 3600000;
	const noon =
		Date.UTC(local.year, local.month - 1, local.day, 12) -
		(4 * longitude + equation) * 60000;
	const start = local.startOfDay().epochMilliseconds;
	const end = local.add({ days: 1 }).startOfDay().epochMilliseconds;
	function crossing(time: number) {
		const candidate =
			time + Math.ceil((start - time) / 86400000) * 86400000;
		return candidate < end ? Math.round(candidate) : null;
	}
	return {
		daylightHours: (2 * halfDay) / 3600000,
		sunrise: crossing(noon - halfDay),
		sunset: crossing(noon + halfDay),
		polar: null,
	};
}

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
	function sunlight(elevation: number, cloud: number) {
		const daylight = smooth((elevation + 0.118) / 0.42);
		const twilight = Math.exp(-Math.pow((elevation - 0.025) / 0.135, 2));
		const direct = daylight * (1 - smooth((cloud - 0.23) / 0.55));
		const mode = daylight < 0.21 ? 'Night' : direct < 0.34 ? 'Cloud' : 'Sun';
		return { elevation, daylight, twilight, direct, mode };
	}
	function state(
		date: Date,
		{ zone, season }: LocalEnvironment,
		time: 'Local' | 'Noon' | 'Midnight' = 'Local',
		sky: 'Local' | 'Clear' | 'Overcast' | 'Rain' | 'Snow' | 'Mist' = 'Local',
		seasonSetting: 'Local' | (typeof seasonNames)[number] = 'Local'
	) {
		let local = Temporal.Instant.fromEpochMilliseconds(
			date.getTime()
		).toZonedDateTimeISO(zone);
		const christmasStockings = local.month === 12 && local.day >= 10 && local.day < 27;
		if (seasonSetting !== 'Local') {
			local = dateInSeason(local, seasonNames.indexOf(seasonSetting) as Season);
			date = new Date(local.epochMilliseconds);
		}
		if (time !== 'Local') {
			local = local.with({
				hour: time === 'Noon' ? 12 : 0,
				minute: 0,
				second: 0,
				millisecond: 0,
			});
			date = new Date(local.epochMilliseconds);
		}
		// When a zone has no representative city, use its standard meridian.
		const [latitude, longitude] = coordinatesForTimeZone(zone) ?? [
			0,
			(local.offsetNanoseconds / 3_600_000_000_000) * 15,
		];
		const day = Date.UTC(local.year, local.month - 1, local.day) / 86400000;
		const doy = local.dayOfYear;
		const localSeason = seasonSetting === 'Local' ? seasonNames[season] : seasonSetting;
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
		if (sky !== 'Local')
			cloud = {
				Clear: 0.07,
				Overcast: 0.85,
				Rain: 0.96,
				// Falling flakes can be seen beneath a broken cloud deck.
				Snow: 0.60,
				Mist: 0.62,
			}[sky];
		const wet =
			sky === 'Rain' || sky === 'Snow'
				? 0.91
				: sky !== 'Local'
					? 0
					: smooth((cloud - 0.61) / 0.2);
		// Snowfall follows the weather front, while gaps in the overhead deck
		// move through it. Use the resulting cover for both the sky and shadows.
		if (sky === 'Local' && wet > 0.19 && temp < 1)
			cloud *= 1 - 0.4 * smooth(noise(t / 3, 417));
		const light = sunlight(elevation, cloud);
		const mist =
			sky === 'Mist'
				? 0.92
				: sky !== 'Local'
					? 0
					: clamp((0.27 - light.daylight) * 1.4 + 0.45 * cloud) *
						Math.exp(-Math.pow((solarHour - 6.6) / 3.0, 2));
		const kind =
			sky !== 'Local'
				? {
						Clear: 'fair',
						Overcast: 'overcast',
						Rain: 'rain',
						Snow: 'snow',
						Mist: 'mist',
					}[sky]
				: wet > 0.19
					? temp < 1
						? 'snow'
						: 'rain'
					: mist > 0.23
						? 'mist'
						: cloud > 0.55
							? 'overcast'
							: 'fair';
		const windAngle = 2 * Math.PI * noise(t / 9, 233);
		const windSpeed =
			10 * smooth((noise(t / 4, 91) + front * 0.28 - 0.34) / 0.69);
		const sun = sunTimes(local, lat, longitude, dec, equation);
		function civilMinute(instant: number | null) {
			if (instant === null) return null;
			const time =
				Temporal.Instant.fromEpochMilliseconds(
					instant
				).toZonedDateTimeISO(zone);
			return time.hour * 60 + time.minute;
		}
		return {
			...sun,
			skyEpoch: date.getTime(),
			sunriseMinute: civilMinute(sun.sunrise),
			sunsetMinute: civilMinute(sun.sunset),
			latitude,
			longitude,
			windX: Math.cos(windAngle) * windSpeed,
			windZ: Math.sin(windAngle) * windSpeed,
			gustPhase: longitude * 0.81 + latitude * 1.27,
			zone,
			solarHour,
			day,
			hour,
			cloud,
			wet,
			mist,
			temp:
				sky === 'Snow'
					? Math.min(-1, temp)
					: sky === 'Rain'
						? Math.max(3, temp)
						: temp,
			kind,
			...light,
			season: localSeason,
			// The equivalent northern month (January = 0) follows the displayed
			// season, including the southern hemisphere and season dial.
			orchardMonth: (local.month - 1 + (isSouthernHemisphere(zone) ? 6 : 0)) % 12,
			// March and September are the first month of northern and southern
			// spring respectively. The visitor's local season selects the hemisphere.
			leafCover: Number(localSeason !== 'Winter' &&
				!(localSeason === 'Spring' && (local.month === 3 || local.month === 9))),
			winter: Number(localSeason === 'Winter'),
			spring: Number(localSeason === 'Spring'),
			summer: Number(localSeason === 'Summer'),
			autumn: Number(localSeason === 'Autumn'),
			fallenLeafCover: Number(kind !== 'snow' && (localSeason === 'Winter' || localSeason === 'Autumn')),
			christmasStockings,
			localHour: local.hour,
			localMinute: local.minute,
		};
	}
	return { state, sunlight };
})();

export type Climate = ReturnType<typeof studyClimate.state>;
