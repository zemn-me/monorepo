import { availabilityDays } from '#root/project/me/zemn/app/availability/calendar.js';
import { Temporal } from 'temporal-polyfill';
import { busyEventsForRange, type CalendarEvent } from '#root/project/me/zemn/app/availability/ical.js';
import type { BookSpread } from './book-layout.js';
import { roomText } from './language.js';

export function diaryPages(events: readonly CalendarEvent[], zone: string, languages: readonly string[], now = new Date()): BookSpread[] {
	const text = roomText(languages);
	const today = Temporal.Instant.fromEpochMilliseconds(now.getTime()).toZonedDateTimeISO(zone).startOfDay();
	const heading = new Intl.DateTimeFormat(languages, { timeZone: zone, weekday: 'long', day: 'numeric', month: 'long' });
	const clock = new Intl.DateTimeFormat(languages, { timeZone: zone, hour: '2-digit', minute: '2-digit' });
	const pages: string[][] = [];
	for (let i = 0; i < availabilityDays; i++) {
		const day = today.add({ days: i });
		const start = new Date(day.epochMilliseconds);
		const end = new Date(day.add({ days: 1 }).epochMilliseconds);
		// An iCalendar DATE is a civil date in every zone, with an exclusive end.
		const civilDate = day.toPlainDate().toString();
		const allDay = events.some(e => e.allDay && e.startsAt.toISOString().slice(0, 10) <= civilDate &&
			civilDate < e.endsAt.toISOString().slice(0, 10));
		const rows = [...new Set(busyEventsForRange(events, start, end).map(event => {
			const from = new Date(Math.max(+start, +event.startsAt));
			const until = new Date(Math.min(+end, +event.endsAt));
			return clock.format(from) + ' – ' + clock.format(until) + '   ' + text('Engaged');
		}))];
		if (allDay) rows.unshift(text('All day') + '   ' + text('Engaged'));
		if (!rows.length) rows.push(text('No engagements'));
		for (let j = 0; j < rows.length; j += 10)
			pages.push([heading.format(start), ...rows.slice(j, j + 10)]);
	}
	const spreads: BookSpread[] = [];
	for (let i = 0; i < pages.length; i += 2)
		spreads.push({ diary: true, label: text('Appointments') + ' · ' + zone, pages: [pages[i]!, pages[i + 1] ?? []] });
	return spreads;
}
