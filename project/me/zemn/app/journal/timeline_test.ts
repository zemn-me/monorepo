import { expect, test } from '@jest/globals';

import { layoutJournalTimeline } from '#root/project/me/zemn/app/journal/timeline.js';

function entry(
	wordCount: number,
	recordedAt = '2026-11-10T12:00:00Z',
	timeZone = 'UTC'
) {
	return {
		id: recordedAt + wordCount,
		recordedAt,
		timeZone,
		wordCount,
		excerpt: '',
	};
}

function sizes(
	items: ReturnType<typeof layoutJournalTimeline>[number]['items']
) {
	return items.map(({ rows, wide }) => ({ rows, wide }));
}

test('short-note and long-form months give proportional entries the same footprint', () => {
	const [nov, oct] = layoutJournalTimeline([
		entry(4),
		entry(10),
		entry(20),
		entry(400, '2026-10-20T12:00:00Z'),
		entry(1000, '2026-10-19T12:00:00Z'),
		entry(2000, '2026-10-18T12:00:00Z'),
	]);
	const [short, typical, long] = nov!.items;
	expect(sizes(nov!.items)).toEqual(sizes(oct!.items));
	expect(short!.rows).toBeLessThan(typical!.rows);
	expect(long!.rows).toBeGreaterThan(typical!.rows);
	expect(nov!.items.map(item => item.wide)).toEqual([false, false, true]);
});

test('a singleton and near-equal entries stay at ordinary size; extremes remain bounded', () => {
	const [single] = layoutJournalTimeline([entry(10000)]);
	const ordinary = sizes(single!.items)[0]!;
	const [flat] = layoutJournalTimeline([
		entry(9999),
		entry(10000),
		entry(10001),
	]);
	expect(sizes(flat!.items)).toEqual([ordinary, ordinary, ordinary]);
	expect(ordinary.wide).toBe(false);
	const [mixed] = layoutJournalTimeline([
		entry(0),
		entry(0),
		entry(1),
		entry(10000),
		entry(10000000),
	]);
	expect(sizes(mixed!.items)).toEqual([
		{ rows: 13, wide: false },
		{ rows: 13, wide: false },
		{ rows: 13, wide: false },
		ordinary,
		{ rows: 40, wide: true },
	]);
	expect(layoutJournalTimeline([entry(0)])[0]!.items[0]).toMatchObject({
		rows: 13,
		wide: false,
	});
});

test('loading another page updates the matching local month, even across a month boundary while traveling', () => {
	const first = entry(150, '2026-11-01T09:00:00Z');
	const october = entry(150, '2026-11-01T06:00:00Z', 'America/Los_Angeles');
	const initial = layoutJournalTimeline([first, october]);
	const expanded = layoutJournalTimeline([
		first,
		october,
		entry(50, '2026-11-01T05:00:00Z'),
		entry(50, '2026-11-01T04:00:00Z'),
	]);
	expect(expanded.map(run => run.month)).toEqual([
		'2026-11',
		'2026-10',
		'2026-11',
	]);
	expect(initial[0]!.items[0]!.wide).toBe(false);
	expect(expanded[0]!.items[0]!.wide).toBe(true);
	expect(sizes(expanded[1]!.items)).toEqual(sizes(initial[1]!.items));
});
