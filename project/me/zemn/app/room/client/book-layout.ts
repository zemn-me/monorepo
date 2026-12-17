export interface BookSpread {
	label: string;
	pages: string[][];
	titleLeaf?: boolean;
	diary?: boolean;
	reference?: { label: string; href: string } | undefined;
	plate?: () => HTMLCanvasElement;
	endpaper?: boolean;
	directory?: { label: string; detail?: string; targets: number[] }[][];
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
	leaflet: { board: 0.00016, square: 0 },
	pamphlet: { board: 0.00055, square: 0 },
	hardcover: { board: 0.098 * inch, square: inch / 8 },
};
export function paginate(
	c: CanvasRenderingContext2D,
	label: string,
	paragraphs: string[]
) {
	c.font = '35px Georgia';
	const lines = paragraphs.flatMap(p => [...wrap(c, p, 643), '']);
	const pages = [];
	for (let i = 0; i < lines.length; i += 14)
		pages.push(lines.slice(i, i + 14));
	const result = [];
	for (let i = 0; i < pages.length; i += 2)
		result.push({ label, pages: pages.slice(i, i + 2) });
	return result;
}
export function endpaper(): BookSpread {
	return { label: '', pages: [[], []], endpaper: true };
}

export function edition(id: string, contents: BookSpread[], binding: keyof typeof bindings) {
	const spreads = [
		...(contents[0]?.endpaper ? [] : [endpaper()]),
		...contents,
		...(contents.at(-1)?.endpaper ? [] : [endpaper()]),
	];
	const pages = spreads.reduce((sum, spread) => sum + spread.pages.length, 0);
	const { board, square } = bindings[binding];
	const leaves = Math.ceil(pages / 2);
	const width = trimWidth + square,
		height = trimHeight + 2 * square;
	const depth = 2 * board + leaves * leafCaliper;
	// 85 g/m² paper and an estimated 700 kg/m³ cover stock.
	const grams =
		leaves * trimWidth * trimHeight * 85 +
		2 * width * height * board * 700000;
	return {
		id,
		spreads,
		pages,
		board,
		width,
		height,
		trimWidth,
		trimHeight,
		depth,
		grams,
	};
}
