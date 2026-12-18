import type { CatalogueEntry } from './entry.js';
import type { Inscription } from './language.js';
import { collate, edition, endpaper, journalPageTarget, paginate } from './book-layout.js';
import type { BookSpread } from './book-layout.js';

export type Locator = NonNullable<BookSpread['directory']>[number][number];

type Entry = {
	title: string;
	detail?: string;
	subjects?: string[];
	spreads: BookSpread[];
};
const rowsPerPage = 6;

export { endpaper } from './book-layout.js';

export function titleLeaf(
	title: string,
	author: string,
	subtitle = ''
): BookSpread {
	return {
		label: '',
		pages: [[], [title, subtitle, author]],
		titleLeaf: true,
	};
}

export function directorySpreads(rows: number) {
	return Math.ceil(rows / (2 * rowsPerPage));
}

export interface CabinetIndexRow {
	label: string;
	spread: number;
	side?: number;
}

export function indexedCabinetBook(title: BookSpread, heading: string, contents: BookSpread[], rows: CabinetIndexRow[]) {
	const first = 2 + directorySpreads(rows.length);
	return [endpaper(), title, ...directory(heading, rows.map(({ label, spread, side }) =>
		({ label, targets: [first + spread], ...(side === undefined ? {} : { side }) }))), ...contents, endpaper()];
}

function directory(heading: string, rows: Locator[]): BookSpread[] {
	const result: BookSpread[] = [];
	for (let i = 0; i < rows.length; i += rowsPerPage * 2) {
		result.push({
			label: heading,
			pages: [[], []],
			directory: [
				rows.slice(i, i + rowsPerPage),
				rows.slice(i + rowsPerPage, i + rowsPerPage * 2),
			],
		});
	}
	return result;
}

export function annualMatter(
	entries: Entry[],
	title: BookSpread,
	contents: string,
	index: string,
	languages: readonly string[]
): BookSpread[] {
	const front = [endpaper(), title];
	let target = front.length + directorySpreads(entries.length);
	const subjects = new Map<string, number[]>();
	const titles = new Set<string>();
	const repeated = new Set<string>();
	for (const entry of entries) {
		if (titles.has(entry.title)) repeated.add(entry.title);
		titles.add(entry.title);
	}
	const rows = entries.map(entry => {
		const start = target;
		target += entry.spreads.length;
		for (const term of new Set(entry.subjects)) {
			const refs = subjects.get(term) ?? [];
			refs.push(start);
			subjects.set(term, refs);
		}
		return {
			label: entry.title,
			detail: repeated.has(entry.title) ? entry.detail : undefined,
			targets: [start],
		};
	});
	const collator = new Intl.Collator([...languages]);
	const terms = [...subjects]
		.sort(([a], [b]) => collator.compare(a, b))
		.flatMap(([label, refs]) => {
			const rows: Locator[] = [];
			for (let i = 0; i < refs.length; i += 4)
				rows.push({ label, targets: refs.slice(i, i + 4) });
			return rows;
		});
	return [
		...front,
		...directory(contents, rows),
		...entries.flatMap(e => e.spreads),
		...directory(index, terms),
		endpaper(),
	];
}

function catalogueLink(label: string) {
	try {
		const url = new URL(label, globalThis.location?.origin ?? 'https://zemn.me');
		if (url.protocol === 'http:' || url.protocol === 'https:') return { label, href: url.href };
	} catch {
		// Keep an unresolvable catalogue reference legible on the page.
	}
	return label;
}

export function annualVolumes(archive: readonly CatalogueEntry[], measure: CanvasRenderingContext2D,
	author: string, text: (label: Inscription) => string, languages: readonly string[]) {
	// Older catalogues supplied the newest entries first and omitted the ISO date.
	const entries = [...archive].reverse().sort((a, b) =>
		(a.date ?? a.year).localeCompare(b.date ?? b.year) ||
		(a.date && b.date ? a.id.localeCompare(b.id) : 0))
		.map(entry => ({
			...entry,
			detail: [entry.dateLabel, entry.publisher].filter(Boolean).join(' · '),
			spreads: paginate(measure, entry.dateLabel, [
				...[entry.title, entry.publisher, entry.description].flatMap(line => line ? [line] : []),
				...(entry.href ? [catalogueLink(entry.href)] : []),
			]),
		}));
	type Section = typeof entries[number];
	function dateRange(group: Section[]) {
		const start = group[0]!.dateLabel, end = group.at(-1)!.dateLabel;
		return start === end ? start : start + ' – ' + end;
	}
	function matter(group: Section[]) {
		return annualMatter(group, titleLeaf(text('Annual record'), author, dateRange(group) + ' · ' + text('Compiled by')),
			text('Contents'), text('Index'), languages);
	}
	const sections = entries.flatMap(entry => {
		const overhead = matter([entry]).length - entry.spreads.length;
		const capacity = Math.max(1, journalPageTarget / 2 - overhead);
		if (entry.spreads.length <= capacity) return [entry];
		const span = Math.ceil(entry.spreads.length / Math.ceil(entry.spreads.length / capacity));
		const sections = [];
		for (let start = 0; start < entry.spreads.length; start += span)
			sections.push({ ...entry, id: entry.id + '/' + start, spreads: entry.spreads.slice(start, start + span) });
		return sections;
	});
	return collate(sections, group => 2 * matter(group).length).map(group => ({
		...edition('annual/' + group[0]!.id, matter(group), 'journal'),
		year: dateRange(group), title: '', letter: false,
	}));
}
