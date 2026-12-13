import { Temporal } from 'temporal-polyfill';

import { isNorthernHemisphere } from './hemisphere.js';

type SeasonNumber<N extends number> = N & { readonly __brand: 'down-under/Season' };

/** A season, represented by one of the four exported numeric constants. */
export type Season = SeasonNumber<0 | 1 | 2 | 3>;

export const winter = 0 as SeasonNumber<0>;
export const spring = 1 as SeasonNumber<1>;
export const summer = 2 as SeasonNumber<2>;
export const autumn = 3 as SeasonNumber<3>;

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
