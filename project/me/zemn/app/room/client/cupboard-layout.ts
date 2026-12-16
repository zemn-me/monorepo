import { minSpine } from './book-layout.js';
import { journalDepth, type JournalVolume } from './journal-volume.js';

export type CabinetVolume = 'Appointments' | 'Key register' | JournalVolume;
const gap = 0.006, endMargin = 0.012;

export function cabinetBinding(book: CabinetVolume) {
	const depth = typeof book === 'string' ? 0.018 : journalDepth(book.pages);
	const spineOut = depth >= minSpine;
	return { depth, spineOut, width: spineOut ? depth : 0.145, reach: spineOut ? 0.145 : depth };
}

// Estimate the number of ordinary hardbacks for the journal binder. The
// finished bindings below are packed using their individual measurements.
export function cupboardCapacity(width: number) {
	return Math.floor((width - 2 * endMargin + gap) / (cabinetBinding('Appointments').width + gap));
}

export function allocateCupboards(books: readonly CabinetVolume[], width: number) {
	const bays: { book: CabinetVolume; offset: number }[][] = [];
	let row: { book: CabinetVolume; offset: number }[] = [];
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
		if (row.length && used + binding.width > width - 2 * endMargin) finishRow();
		row.push({ book, offset: used + binding.width / 2 });
		used += binding.width + gap;
	}
	if (row.length) finishRow();
	return bays;
}
