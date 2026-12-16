import { expect, test } from '@jest/globals';
import { allocateCupboards } from './cupboard-layout.js';
import { journalDepth, journalVolumes } from './journal-volume.js';

test('date ranges cross New Year and the short tail joins the last full binding', () => {
	const books = journalVolumes({ counts: {
		'2025-12-31': 90, '2026-01-02': 101, '2026-03-08': 190, '2026-08-09': 7,
	}, zone: 'America/Los_Angeles', owner: 'reader' }, 10);
	expect(books.map(v => v.pages)).toEqual([191, 197]);
	expect(journalDepth(books[0]!.pages)).toBeGreaterThanOrEqual(0.017);
	expect(books[0]!.days).toEqual(['2025-12-31T20:00:00Z', '2026-01-02T20:00:00Z']);
	expect(books[1]!.days[0]).toBe('2026-03-08T19:00:00Z');
	const bays = allocateCupboards(['Appointments', 'Key register', ...books], 0.484);
	expect(bays.map(row => row.length)).toEqual([4]);
	const journalSpacing = bays[0]![3]!.offset - bays[0]![2]!.offset;
	expect(journalSpacing).toBeCloseTo((journalDepth(191) + journalDepth(197)) / 2 + 0.006, 6);
	expect(allocateCupboards(Array(24).fill(books[0]!), 0.484).map(row => row.length)).toEqual([19, 5]);
});

test('a short journal gets one volume and a large journal fits the available places', () => {
	const inventory = { counts: { '2025-04-04': 2 }, zone: 'UTC', owner: 'reader' };
	expect(journalVolumes(inventory, 4)[0]?.pages).toBe(2);
	expect(journalVolumes({ ...inventory, counts: {} }, 4)).toEqual([]);
	expect(journalVolumes({ ...inventory, counts: {
		'2025-01-01': 200, '2025-02-02': 200, '2025-03-03': 200, '2025-04-04': 200,
	} }, 2).map(v => v.pages)).toEqual([400, 400]);
});
