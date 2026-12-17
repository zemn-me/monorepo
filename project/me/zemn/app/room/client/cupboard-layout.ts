import { journalFormat, minSpine } from './book-layout.js';
import type { JournalVolume } from './journal-volume.js';

export type CabinetVolume = 'Appointments' | 'Key register' | 'Diary wiki' | JournalVolume;
const gap = 0.006, endMargin = 0.012;

export function cabinetBinding(book: CabinetVolume) {
	const format = typeof book === 'string'
		? { ...journalFormat(0), depth: 0.018, grams: 210 }
		: journalFormat(book.pages);
	const spineOut = format.depth >= minSpine;
	return {
		format, spineOut, shelfWidth: spineOut ? format.depth : format.width,
		reach: spineOut ? format.width : format.depth,
	};
}

export function allocateCupboards<V extends CabinetVolume>(books: readonly V[], width: number) {
	const bays: { book: V; offset: number }[][] = [];
	let row: { book: V; offset: number }[] = [];
	let used = 0;
	function finishRow() {
		// Centre a short run between the open doors, keeping both ends within reach.
		const centre = (used - gap) / 2;
		for (const place of row) place.offset -= centre;
		bays.push(row);
		row = [];
		used = 0;
	}
	for (const book of books) {
		const binding = cabinetBinding(book);
		if (row.length && used + binding.shelfWidth > width - 2 * endMargin) finishRow();
		row.push({ book, offset: used + binding.shelfWidth / 2 });
		used += binding.shelfWidth + gap;
	}
	if (row.length) finishRow();
	return bays;
}
