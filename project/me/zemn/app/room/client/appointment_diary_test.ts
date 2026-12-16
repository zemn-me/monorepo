import { expect, test } from '@jest/globals';
import { diaryPages } from './appointment-diary.js';

test('the diary enters a midnight crossing on both dates and keeps an all-day entry on its civil date', () => {
	const shared = { startsAt: new Date('2026-03-08T07:30Z'), endsAt: new Date('2026-03-08T10:30Z'), allDay: false };
	const spreads = diaryPages([
		shared, shared,
		{ startsAt: new Date('2026-03-08T00:00Z'), endsAt: new Date('2026-03-09T00:00Z'), allDay: true },
	], 'America/Los_Angeles', ['en-GB'], new Date('2026-03-07T20:00Z'));
	expect(spreads[0]!.pages).toEqual([
		['Saturday 7 March', '23:30 – 00:00   Engaged'],
		['Sunday 8 March', 'All day   Engaged', '00:00 – 03:30   Engaged'],
	]);
	expect(spreads[1]!.pages[0]).toEqual(['Monday 9 March', 'No engagements']);
});
