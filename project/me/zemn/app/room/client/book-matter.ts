import type { BookSpread } from './book-layout.js';

export type Locator = { label: string; detail?: string; targets: number[] };

type Entry = {
	title: string;
	detail?: string;
	subjects?: string[];
	spreads: BookSpread[];
};
const rowsPerPage = 6;

export function endpaper(): BookSpread {
	return { label: '', pages: [[], []], endpaper: true };
}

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
	let target = front.length + Math.ceil(entries.length / (2 * rowsPerPage));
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
