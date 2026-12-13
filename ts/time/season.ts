import { Temporal } from 'temporal-polyfill';

import { isNorthernHemisphere } from './hemisphere.js';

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

export function getSeason(
	date: Date = new Date(),
	timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
	isNorthernHemi: boolean = isNorthernHemisphere(timeZone)
): Season {
	const month = Temporal.Instant.fromEpochMilliseconds(date.getTime())
		.toZonedDateTimeISO(timeZone).month;
	return northernSeasons[(month - 1 + (isNorthernHemi ? 0 : 6)) % 12]!;
}
