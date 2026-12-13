import { Temporal } from 'temporal-polyfill';

import { isNorthernHemisphere } from './hemisphere.js';

export const winter = 0;
export const spring = 1;
export const summer = 2;
export const autumn = 3;

export type Season = typeof winter | typeof spring | typeof summer | typeof autumn;

export function getSeason(
	date: Date = new Date(),
	timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
	isNorthernHemi: boolean = isNorthernHemisphere(timeZone)
): Season {
	const localMonth = Temporal.Instant.fromEpochMilliseconds(date.getTime())
		.toZonedDateTimeISO(timeZone).month;
	// December is zero so winter spans one continuous range.
	const month = (localMonth + (isNorthernHemi ? 0 : 6)) % 12;
	if (month < 3) return winter;
	if (month < 5) return spring;
	if (month < 9) return summer;
	return autumn;
}
