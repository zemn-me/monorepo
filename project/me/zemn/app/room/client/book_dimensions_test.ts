import { expect, test } from '@jest/globals';
import { edition } from './book-layout.js';

test('a 200-page casebound volume includes 100 leaves and both boards', () => {
	const spreads = Array.from({ length: 100 }, () => ({
		label: '',
		pages: [[], []],
	}));
	const book = edition(spreads, 'hardcover');
	expect(book.depth * 1000).toBeCloseTo(12.7 + 2 * 2.4892, 4);
	expect(book.width * 1000).toBeCloseTo(219.075, 3);
	expect(book.height * 1000).toBeCloseTo(285.75, 3);
});

test('the last printed side of a leaflet still takes a whole leaf', () => {
	const book = edition([{ label: '', pages: [[]] }], 'leaflet');
	expect(book.depth * 1000).toBeCloseTo(0.127 + 2 * 0.16, 4);
	expect(book.height).toBe(book.trimHeight);
});
