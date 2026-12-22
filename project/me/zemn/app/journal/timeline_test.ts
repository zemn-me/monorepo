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
		recordingCount: 1,
		wordCount,
		excerpt: '',
	};
}

test('short-note and long-form months give proportional entries the same weight', () => {
	const [nov, oct] = layoutJournalTimeline([
		entry(4),
		entry(10),
		entry(20),
		entry(400, '2026-10-20T12:00:00Z'),
		entry(1000, '2026-10-19T12:00:00Z'),
		entry(2000, '2026-10-18T12:00:00Z'),
	]);
	const weights = nov!.items.map(item => item.weight);
	expect(weights).toEqual(oct!.items.map(item => item.weight));
	expect(weights[0]).toBeLessThan(1);
	expect(weights[1]).toBe(1);
	expect(weights[2]).toBeGreaterThan(1);
});

test('empty transcripts keep the smallest share and do not skew the monthly median', () => {
	const [month] = layoutJournalTimeline([
		entry(0),
		entry(0),
		entry(1),
		entry(10000),
		entry(10000000),
	]);
	const weights = month!.items.map(item => item.weight);
	expect(weights[0]).toBeGreaterThan(0);
	expect(weights[0]).toBe(weights[2]);
	expect(weights[3]).toBe(1);
	expect(weights[4]).toBeLessThanOrEqual(2);
	expect(layoutJournalTimeline([entry(0)])[0]!.items[0]!.weight).toBe(
		weights[0]
	);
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
	expect(initial[0]!.items[0]!.weight).toBe(1);
	expect(expanded[0]!.items[0]!.weight).toBeGreaterThan(1);
	expect(expanded[1]!.items[0]!.weight).toBe(initial[1]!.items[0]!.weight);
});
