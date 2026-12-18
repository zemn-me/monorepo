import * as T from 'three';
import { closedCase } from './book-binding.js';
import { annualMatter, annualVolumes, titleLeaf } from './book-matter.js';
import { expect, test } from '@jest/globals';
import { edition, journalPageTarget } from './book-layout.js';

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

test.each([4, 98])('the exposed head of a spine-out volume shows paper between both cloth boards (%i spreads)', count => {
	const format = edition('shelf', Array.from({ length: count }, () => ({ label: '', pages: [[], []] })), 'hardcover');
	const cloth = new T.MeshStandardMaterial(), paper = new T.MeshStandardMaterial();
	const book = new T.Mesh(closedCase(format, true), [cloth, paper]);
	book.scale.set(format.depth, format.height, format.width);
	book.updateMatrixWorld();
	const topHit = (x: number) => new T.Raycaster(new T.Vector3(x, 1, 0), new T.Vector3(0, -1, 0)).intersectObject(book)[0]!;
	const pages = topHit(0);
	expect(book.material[pages.face!.materialIndex]).toBe(paper);
	expect(pages.point.y).toBeCloseTo(format.trimHeight / 2, 6);
	for (const side of [-1, 1]) {
		const board = topHit(side * (format.depth - format.board) / 2);
		expect(book.material[board.face!.materialIndex]).toBe(cloth);
		expect(board.point.y).toBeCloseTo(format.height / 2, 6);
	}
	const spine = new T.Raycaster(new T.Vector3(0, 0, 1), new T.Vector3(0, 0, -1)).intersectObject(book)[0]!;
	expect(book.material[spine.face!.materialIndex]).toBe(cloth);
	const foreEdge = new T.Raycaster(new T.Vector3(0, 0, -1), new T.Vector3(0, 0, 1)).intersectObject(book)[0]!;
	expect(book.material[foreEdge.face!.materialIndex]).toBe(paper);
});

test('the last printed side of a pamphlet still takes a whole leaf', () => {
	const book = edition('test', [{ label: '', pages: [[]] }], 'pamphlet');
	expect(book.spreads.map(s => !!s.endpaper)).toEqual([true, false, true]);
	expect(book.depth * 1000).toBeCloseTo(3 * 0.127 + 2 * 0.55, 4);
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

test('annual bindings follow recording dates across years and count their finished directories', () => {
	const measure = { measureText: (line: string) => ({ width: line.length * 18 }) } as CanvasRenderingContext2D;
	const entries = Array.from({ length: 100 }, (_, i) => {
		const date = new Date(Date.UTC(2019, 0, i * 10 + 1));
		return { id: String(i), date: date.toISOString(), year: String(date.getUTCFullYear()),
			dateLabel: date.toISOString().slice(0, 10), title: 'Record ' + i, description: 'Body ' + i,
			subjects: ['Journal'], manuscript: null };
	});
	const books = annualVolumes([...entries].reverse(), measure, 'Author', key => key, ['en']);
	expect(books).toHaveLength(2);
	expect(books[0]!.year).toMatch(/^2019.*2020/);
	for (const book of books) {
		expect(book.width).toBe(0.145);
		expect(book.height).toBe(0.19);
		expect(book.pages).toBe(2 * book.spreads.length);
		expect(book.pages).toBeLessThanOrEqual(journalPageTarget);
	}
	const pages = books.flatMap(book => book.spreads.filter(s => /^20/.test(s.label)).flatMap(s => s.pages.flat()));
	expect(pages.filter(line => line.startsWith('Record '))).toEqual(entries.map(e => e.title));
	expect(pages.filter(line => line.startsWith('Body '))).toEqual(entries.map(e => e.description));
});

test('a catalogue from the previous server binds its dated entries in reading order', () => {
	const measure = {measureText: (line: string) => ({width: line.length * 18})} as CanvasRenderingContext2D;
	const archive = [
		{id: 'a', year: '2020', dateLabel: 'March 2020', title: 'Spring planting', description: '', manuscript: null},
		{id: 'z', year: '2020', dateLabel: 'January 2020', title: 'Winter pruning', description: '', manuscript: null},
		{id: 'b', year: '2019', dateLabel: 'December 2019', title: 'Orchard plan', description: '', manuscript: null},
	];
	const [volume] = annualVolumes(archive, measure, 'Author', text => text, ['en']);
	expect(volume!.year).toBe('December 2019 – March 2020');
	const contents = volume!.spreads.filter(page => page.label === 'Contents').flatMap(page => page.directory!.flat());
	expect(contents.map(row => row.label)).toEqual(['Orchard plan', 'Winter pruning', 'Spring planting']);
});
