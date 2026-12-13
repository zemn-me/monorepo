import { southernTimeZones } from './hemispheres.js';

export const north = 'north',
	south = 'south';

export type Hemisphere = typeof north | typeof south;

export const winter = 'winter',
	spring = 'spring',
	summer = 'summer',
	autumn = 'autumn';

export type Season =
	| typeof winter
	| typeof spring
	| typeof summer
	| typeof autumn;

const northernSeasons = [
	winter, // January
	winter, // February
	spring, // March
	spring, // April
	summer, // May
	summer, // June
	summer, // July
	summer, // August
	autumn, // September
	autumn, // October
	autumn, // November
	winter, // December
] as const;

/**
 * Estimates the user's hemisphere from their IANA time zone.
 * Unknown time zones (including UTC) default to north.
 */
export function getHemisphere(
	timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone
): Hemisphere {
	return southernTimeZones.has(timeZone.toLowerCase()) ? south : north;
}

/**
 * Estimates the season for the date in the specified time zone.
 * Southern seasons are offset by six months.
 */
export function getSeason(
	date: Date = new Date(),
	timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone
): Season {
	const month = Number(
		new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
			month: 'numeric',
			timeZone,
		}).format(date)
	) - 1;

	const offset = getHemisphere(timeZone) === south ? 6 : 0;
	return northernSeasons[(month + offset) % 12]!;
}
