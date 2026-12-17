import { Temporal } from 'temporal-polyfill';

import { isNorthernHemisphere } from './hemisphere.js';

export const winter = 0;
export const spring = 1;
export const summer = 2;
export const autumn = 3;

export type Season = typeof winter | typeof spring | typeof summer | typeof autumn;

// Month zero begins the local winter in December or June.
const seasonsByMonth = [
	winter, winter, winter, spring, spring, summer,
	summer, summer, summer, autumn, autumn, autumn,
] as const;

function monthInSeasonalYear(month: number, northern: boolean) {
	return (month + (northern ? 0 : 6)) % 12;
}

export function getSeason(
	date: Date = new Date(),
	timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
	isNorthernHemi: boolean = isNorthernHemisphere(timeZone)
): Season {
	const localMonth = Temporal.Instant.fromEpochMilliseconds(date.getTime())
		.toZonedDateTimeISO(timeZone).month;
	return seasonsByMonth[monthInSeasonalYear(localMonth, isNorthernHemi)]!;
}

export function dateInSeason(local: Temporal.ZonedDateTime, target: Season) {
	const month = monthInSeasonalYear(local.month, isNorthernHemisphere(local.timeZoneId));
	const source = seasonsByMonth[month]!;
	if (target === source) return local;
	const today = local.toPlainDate();
	const yearStart = today.with({ day: 1 }).subtract({ months: month });
	function bounds(season: Season) {
		const start = yearStart.add({ months: seasonsByMonth.indexOf(season) });
		const end = yearStart.add({ months: seasonsByMonth.lastIndexOf(season) + 1 });
		return { start, days: start.until(end).days };
	}
	const from = bounds(source), to = bounds(target);
	// Match progress between the first and last civil days, even across leap day
	// or seasons of different lengths. Keep the local clock time.
	const progress = from.start.until(today).days / (from.days - 1);
	const date = to.start.add({ days: Math.round(progress * (to.days - 1)) });
	return local.with({ year: date.year, month: date.month, day: date.day });
}
