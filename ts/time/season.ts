import { Temporal } from 'temporal-polyfill';

import { isNorthernHemisphere } from './hemisphere.js';

/** Selects the corresponding value in winter, spring, summer, autumn order. */
export type Season = <T>(winter: T, spring: T, summer: T, autumn: T) => T;

export const winter: Season = value => value;
export const spring: Season = (_, value) => value;
export const summer: Season = (_, __, value) => value;
export const autumn: Season = (_, __, ___, value) => value;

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
