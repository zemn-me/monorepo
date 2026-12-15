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

// Two printed pages per leaf, with 0.11 mm paper and a separate allowance for the cover.
export const leafCaliper = 0.00011;
export const thickness = (pages: number, cover: number) =>
	cover + Math.ceil(pages / 2) * leafCaliper;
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
export function edition(
	spreads: { label: string; pages: string[][] }[],
	cover: number
) {
	const pages = spreads.reduce((sum, spread) => sum + spread.pages.length, 0);
	return { spreads, pages, cover, depth: thickness(pages, cover) };
}
