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
		entry(10, '2026-11-09T12:00:00Z'),
		entry(20, '2026-11-08T12:00:00Z'),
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
		entry(0, '2026-11-09T12:00:00Z'),
		entry(1, '2026-11-08T12:00:00Z'),
		entry(10000, '2026-11-07T12:00:00Z'),
		entry(10000000, '2026-11-06T12:00:00Z'),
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

test('simultaneous recordings can have different local dates', () => {
	const instant = '2026-11-01T06:00:00Z';
	const [november, october] = layoutJournalTimeline([
		entry(150, instant, 'Asia/Tokyo'),
		entry(50, instant, 'America/Los_Angeles'),
	]);
	expect(november!.items[0]!.date.toString()).toBe('2026-11-01');
	expect(october!.items[0]!.date.toString()).toBe('2026-10-31');
});
