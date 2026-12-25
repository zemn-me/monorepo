type Paragraph = string | { label: string; href: string } | { heading: string };

export interface BookSpread {
	// Only the first spread carries the source of a complete section.
	flow?: { paragraphs: readonly Paragraph[]; count: number };
	typeSize?: number;
	rightLabel?: string;
	label: string;
	pages: string[][];
	titleLeaf?: boolean;
	diary?: boolean;
	closingRule?: boolean;
	loading?: boolean | 'continuation';
	reference?: { label: string; href: string } | undefined;
	links?: { page: number; line: number; label: string; href: string; folio?: number | undefined }[];
	plate?: () => HTMLCanvasElement;
	endpaper?: boolean;
	directory?: { label: string; detail?: string; side?: number; targets: number[] }[][];
}
export function wrap(
	c: CanvasRenderingContext2D,
	text: string,
	max: number
): string[] {
	const lines = [];
	let line = '';
	for (const word of text.split(/\s+/)) {
		const next = line ? line + ' ' + word : word;
		if (line && c.measureText(next).width > max) {
			lines.push(line);
			line = word;
		} else line = next;
		// CJK prose and long links can exceed a line without any whitespace.
		if (c.measureText(line).width > max) {
			const run = line;
			line = '';
			for (const character of run) {
				if (line && c.measureText(line + character).width > max) {
					lines.push(line);
					line = '';
				}
				line += character;
			}
		}
	}
	lines.push(line);
	return lines;
}

// Bookmobile's 8½ × 11 inch casebound format uses .098 inch boards
// and a ⅛ inch square at the head, tail and fore edge.
const inch = 0.0254;
const trimWidth = 8.5 * inch;
const trimHeight = 11 * inch;
// KDP cream stock adds .0025 inches per printed page (two pages per leaf).
export const leafCaliper = 2 * 0.0025 * inch;
// Lengthwise lettering needs a 2.5 mm type body and clearance on both sides.
export const spineMargin = 0.00025;
export const minSpine = 0.0025 + 2 * spineMargin;

const bindings = {
	pamphlet: { board: 0.00055, square: 0 },
	hardcover: { board: 0.098 * inch, square: inch / 8 },
};
export const bodyTypePixels = 35;
export function paginate(
	c: CanvasRenderingContext2D,
	label: string,
	paragraphs: readonly Paragraph[],
	typeSize = bodyTypePixels
): BookSpread[] {
	c.font = typeSize + 'px Georgia';
	const rows = Math.floor(610 / lineHeight(typeSize)) + 1;
	const result: BookSpread[] = [];
	let position = 0;
	for (const paragraph of paragraphs) {
		if (typeof paragraph !== 'string' && 'heading' in paragraph) {
			position = Math.ceil(position / rows) * rows;
			label = paragraph.heading;
			continue;
		}
		const link = typeof paragraph === 'string' ? undefined : paragraph;
		for (const line of [...wrap(c, typeof paragraph === 'string' ? paragraph : paragraph.label, 643), '']) {
			const page = Math.floor(position / rows) % 2;
			const row = position++ % rows;
			if (page === 0 && row === 0) result.push({ label, pages: [], typeSize });
			const spread = result.at(-1)!;
			if (row === 0) {
				spread.pages.push([]);
				if (page && label !== spread.label) spread.rightLabel = label;
			}
			spread.pages[page]!.push(line);
			if (line && link) (spread.links ??= []).push({ ...link, page, line: row });
		}
	}
	if (result.length) result[0]!.flow = { paragraphs, count: result.length };
	return result;
}
export function lineHeight(typeSize: number) {
	return Math.ceil(45 * typeSize / bodyTypePixels);
}
export function endpaper(): BookSpread {
	return { label: '', pages: [[], []], endpaper: true };
}

function dimensions(pages: number, trimWidth: number, trimHeight: number, width: number, height: number, board: number) {
	const leaves = Math.ceil(pages / 2);
	const depth = 2 * board + leaves * leafCaliper;
	// 85 g/m² paper and an estimated 700 kg/m³ cover stock.
	const grams = leaves * trimWidth * trimHeight * 85 + 2 * width * height * board * 700000;
	return { board, width, height, trimWidth, trimHeight, depth, grams };
}

export function foldedSheet(id: string, spread: BookSpread, width: number, height: number) {
	// A single folded sheet has two panels of cover stock without a text block.
	return { id, spreads: [spread], pages: 4, ...dimensions(0, width, height, width, height, leafCaliper) };
}

export function journalFormat(pages: number) {
	return dimensions(pages, 0.14, 0.185, 0.145, 0.19, 0.0025);
}

export function edition(id: string, contents: BookSpread[], binding: keyof typeof bindings | 'journal') {
	const spreads = [
		...(contents[0]?.endpaper ? [] : [endpaper()]),
		...contents,
		...(contents.at(-1)?.endpaper ? [] : [endpaper()]),
	];
	const pages = 2 * spreads.length;
	return { id, spreads, pages, ...boundFormat(pages,binding) };
}

export function boundFormat(pages:number,binding:keyof typeof bindings | 'journal') {
	if (binding === 'journal') return journalFormat(pages);
	const { board, square } = bindings[binding];
	return dimensions(pages, trimWidth, trimHeight, trimWidth + square, trimHeight + 2 * square, board);
}

// About 12 mm of paper in a hand-sized journal, including its endpapers.
export const journalPageTarget = 192;

// Keep records together where possible. Measure the finished candidate so that
// changing the contents or index can itself move an entry to the next volume.
export function collate<T>(items: readonly T[], pages: (group: T[]) => number) {
	const volumes: T[][] = [];
	let current: T[] = [];
	for (const item of items) {
		const candidate = [...current, item];
		if (current.length && pages(candidate) > journalPageTarget) {
			volumes.push(current);
			current = [item];
		} else current = candidate;
	}
	if (current.length) volumes.push(current);
	// Share the short final gathering with its neighbours, preserving date order.
	for (let i = volumes.length - 1; i > 0; i--) {
		const left = volumes[i - 1]!, right = volumes[i]!;
		while (left.length > 1) {
			const next = [left.at(-1)!, ...right];
			const nextPages = pages(next);
			if (nextPages > journalPageTarget || Math.abs(pages(left.slice(0, -1)) - nextPages) >= pages(left) - pages(right)) break;
			right.unshift(left.pop()!);
		}
	}
	return volumes;
}
