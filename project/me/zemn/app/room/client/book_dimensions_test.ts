import { annualMatter, titleLeaf } from './book-matter.js';
import { expect, test } from '@jest/globals';
import { edition } from './book-layout.js';

test('a 200-page casebound volume includes 100 leaves and both boards', () => {
	const spreads = Array.from({ length: 98 }, () => ({
		label: '',
		pages: [[], []],
	}));
	const book = edition('test', spreads, 'hardcover');
	expect(book.depth * 1000).toBeCloseTo(12.7 + 2 * 2.4892, 4);
	expect(book.width * 1000).toBeCloseTo(219.075, 3);
	expect(book.height * 1000).toBeCloseTo(285.75, 3);
});

test('the last printed side of a leaflet still takes a whole leaf', () => {
	const book = edition('test', [{ label: '', pages: [[]] }], 'leaflet');
	expect(book.spreads.map(s => !!s.endpaper)).toEqual([true, false, true]);
	expect(book.depth * 1000).toBeCloseTo(3 * 0.127 + 2 * 0.16, 4);
	expect(book.height).toBe(book.trimHeight);
});

test('contents and subject locators still reach their entries across multiple directory openings', () => {
	const entries = Array.from({ length: 20 }, (_, i) => ({
		title: 'Record ' + i,
		subjects: ['Shared subject'],
		spreads: Array.from({ length: 1 + (i % 2) }, () => ({
			label: 'Record ' + i,
			pages: [[], []],
		})),
	}));
	const book = annualMatter(
		entries,
		titleLeaf('Annual record', 'Compiler'),
		'Contents',
		'Index',
		['en']
	);
	const directory = (name: string) =>
		book.filter(s => s.label === name).flatMap(s => s.directory!.flat());
	const contents = directory('Contents');
	expect(contents.map(row => book[row.targets[0]!]!.label)).toEqual(
		entries.map(e => e.title)
	);
	expect(directory('Index').flatMap(row => row.targets)).toEqual(
		contents.map(row => row.targets[0])
	);
	expect(book.at(-1)?.endpaper).toBe(true);
});
