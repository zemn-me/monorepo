import { Temporal } from 'temporal-polyfill';
import type { components } from '#root/project/me/zemn/api/api_client.gen.js';
import { directorySpreads, indexedCabinetBook, titleLeaf, type CabinetIndexRow } from './book-matter.js';
import { roomText } from './language.js';
import { collate, journalPageTarget, type BookSpread } from './book-layout.js';

export interface JournalInventory {
	revision: string;
	recordings: components['schemas']['JournalPrintMeasure'][];
	zone: string;
	owner: string;
}
export interface JournalVolume {
	number: number;
	recordings: { id: string; revision: string; recordedAt: string; spreads: number; summarySpreads: number; firstCharacter: number; endCharacter: number }[];
	pages: number;
	zone: string;
	owner: string;
}
export type Transcript = components['schemas']['JournalPrintedEntry'];

// Use the same word breaks for the shelf measurement and the actual impression.
// Long unbroken words may continue onto the next line, including across a spread.
function transcriptLines(words: readonly number[][], place: (word: number, offset: number, count: number, line: number) => void) {
	let line = 0, used = 0;
	for (const [word, runs] of words.entries()) {
		const width = runs.reduce((sum, n) => sum + (n > 0 ? n : -2 * n), 0);
		if (used && used + 1 + width > 30) { line++; used = 0; }
		if (used) used++;
		let offset = 0;
		for (const run of runs) {
			const advance = run > 0 ? 1 : 2;
			let left = Math.abs(run);
			while (left > 0) {
				if (30 - used < advance) { line++; used = 0; }
				const count = Math.min(Math.floor((30 - used) / advance), left);
				place(word, offset, count, line);
				used += count * advance;
				offset += count;
				left -= count;
			}
		}
	}
	return line + Number(used > 0);
}

export function journalVolumes({ recordings, zone, owner }: JournalInventory): JournalVolume[] {
	const capacity = journalPageTarget / 2 - 3 - directorySpreads(1);
	const ordered = [...recordings].sort((a, b) => Temporal.Instant.compare(a.recordedAt, b.recordedAt) ||
		(a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	const parts = ordered.flatMap(({ id, revision, recordedAt, wordRuns, summaryWordRuns }) => {
		// Addresses count non-whitespace Unicode scalars. The service can cut a
		// recording at either edge of a volume without knowing the page layout.
		const boundaries: number[] = [];
		let characters = 0;
		function measure(words: number[][]) {
			const first = boundaries.length;
			transcriptLines(words, (_word, _offset, count, line) => {
				if (line % 28 === 0) boundaries[first + line / 28] ??= characters;
				characters += count;
			});
		}
		measure(summaryWordRuns ?? []);
		const summaryEnd = boundaries.length;
		measure(wordRuns);
		const spreads = boundaries.length;
		if (!spreads) return [];
		boundaries.push(characters);
		const parts = [];
		const span = Math.ceil(spreads / Math.ceil(spreads / capacity));
		for (let start = 0; start < spreads; start += span) {
			const end = Math.min(spreads, start + span);
			parts.push({ id, revision, recordedAt, spreads: end - start, summarySpreads: Math.max(0, Math.min(summaryEnd, end) - start), firstCharacter: boundaries[start]!, endCharacter: boundaries[end]! });
		}
		return parts;
	});
	const pages = (group: typeof parts) => 6 + 2 * directorySpreads(group.length) + 2 * group.reduce((n, r) => n + r.spreads, 0);
	return collate(parts, pages).map((group, i) => ({
		number: i + 1,
		recordings: group, owner, zone, pages: pages(group),
	}));
}

// Numbering may change when earlier volumes are inserted. A held copy still
// contains the same edition if its recording slices and local dates agree.
export function sameJournalContents(a: JournalVolume, b: JournalVolume) {
	return a.owner === b.owner && a.zone === b.zone && a.recordings.length === b.recordings.length &&
		a.recordings.every((part, i) => {
			const next = b.recordings[i]!;
			return part.id === next.id && part.recordedAt === next.recordedAt && part.revision === next.revision &&
				part.firstCharacter === next.firstCharacter && part.endCharacter === next.endCharacter;
		});
}

export class JournalInventoryChanged extends Error {
	constructor() { super('Journal inventory changed'); }
}

export function journalSpreads(volume: JournalVolume, entries: readonly Transcript[], languages: readonly string[]) {
	const translate = roomText(languages);
	const rows: CabinetIndexRow[] = [];
	const stamp = new Intl.DateTimeFormat(languages, { timeZone: volume.zone, dateStyle: 'long' });
	const spreads: BookSpread[] = [];
	if (entries.length !== volume.recordings.length) throw new JournalInventoryChanged();
	for (const [i, entry] of entries.entries()) {
		const part = volume.recordings[i]!;
		if (entry.id !== part.id || entry.revision !== part.revision || entry.recordedAt !== part.recordedAt) throw new JournalInventoryChanged();
		const label = [stamp.format(new Date(entry.recordedAt)), entry.title].filter(Boolean).join(' · ');
		rows.push({ label, spread: spreads.length });
		const summary = part.summarySpreads ? entry.paragraphs.slice(0, 1) : [];
		const text = part.summarySpreads ? entry.paragraphs.slice(1) : entry.paragraphs;
		const summaryPages = printedSpreads(summary, label + ' · ' + translate('Summary'));
		const body = printedSpreads(text, label);
		const finalSummary = summaryPages.at(-1);
		if (finalSummary && body.length) finalSummary.closingRule = true;
		const length = entry.paragraphs.reduce((n, p) => n + Array.from(p.replace(/\p{White_Space}/gu, '')).length, 0);
		if (summaryPages.length !== part.summarySpreads || body.length + summaryPages.length !== part.spreads ||
			length !== part.endCharacter - part.firstCharacter) throw new JournalInventoryChanged();
		spreads.push(...summaryPages, ...body);
	}
	const range = stamp.formatRange(new Date(entries[0]!.recordedAt), new Date(entries.at(-1)!.recordedAt));
	return indexedCabinetBook(titleLeaf(translate('Journal') + ' · ' + volume.number, '', range), translate('Index'), spreads, rows);
}

function printedSpreads(paragraphs: readonly string[], label: string) {
	const result: BookSpread[] = [];
	const words = paragraphs.flatMap(p => p.match(/[^\p{White_Space}]+/gu) ?? []);
	const runs = words.map(word => (word.match(/[\u0000-\u00ff]+|[^\u0000-\u00ff]+/gu) ?? []).map(run =>
		run.charCodeAt(0) <= 255 ? run.length : -Array.from(run).length));
	const characters = words.map(word => Array.from(word));
	const lines: string[] = [];
	transcriptLines(runs, (word, offset, n, line) => {
		const piece = characters[word]!.slice(offset, offset + n).join('');
		lines[line] = (lines[line] ?? '') + (offset === 0 && lines[line] ? ' ' : '') + piece;
	});
	for (let j = 0; j < lines.length; j += 28)
		result.push({ label, pages: [lines.slice(j, j + 14), lines.slice(j + 14, j + 28)] });
	if (result.length) result[0]!.flow = { paragraphs, count: result.length };
	return result;
}
