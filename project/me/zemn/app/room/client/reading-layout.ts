import { bodyTypePixels, paginate, type BookSpread } from './book-layout.js';

// Loading another wiki chapter can rebind the volume repeatedly. Reuse
// measured lines while their source is live, never the changing folios.
const measured = new WeakMap<NonNullable<BookSpread['flow']>, { typeSize: number; pages: BookSpread[] }>();

// Keep the bound edition stable. Display folios change with the viewport,
// while the register fetches and the shelf still refer to the bound leaves.
export function layoutBook(source: BookSpread[], typeSize: number) {
	const spreads: BookSpread[] = [];
	const original: number[] = [];
	const display: number[] = [];
	const anchors: { section: BookSpread; offset: number }[] = [];
	let measure: CanvasRenderingContext2D | undefined;
	for (let start = 0; start < source.length;) {
		const section = source[start]!;
		const flow = section.flow;
		// A long annual entry may be split across separately bound volumes.
		const count = flow && start + flow.count <= source.length &&
			source.slice(start + 1, start + flow.count).every(s => !s.flow && !s.directory && !s.endpaper)
			? flow.count : 1;
		const bound = source.slice(start, start + count);
		let pages = bound;
		if (flow && flow.count === count && typeSize < bodyTypePixels) {
			let cached = measured.get(flow);
			if (cached?.typeSize !== typeSize) {
				measure ??= document.createElement('canvas').getContext('2d')!;
				cached = { typeSize, pages: paginate(measure, section.label, flow.paragraphs, typeSize) };
				measured.set(flow, cached);
			}
			const references = new Map(bound.flatMap(s => s.links ?? []).map(link => [link.href, link.folio]));
			pages = cached.pages.map(page => page.links ? {
				...page, links: page.links.map(link => ({ ...link, folio: references.get(link.href) })),
			} : page);
			if (bound.at(-1)!.closingRule) pages[pages.length - 1] = { ...pages.at(-1)!, closingRule: true };
		}
		const first = spreads.length;
		let offset = 0;
		for (const [i, page] of pages.entries()) {
			anchors.push({ section, offset });
			offset += page.pages.flat().join('').replace(/\s/g, '').length;
			original.push(start + Math.floor(i * count / pages.length));
			spreads.push(page);
		}
		for (let i = 0; i < count; i++) display.push(first + Math.floor(i * pages.length / count));
		start += count;
	}

	for (const [i, page] of spreads.entries()) {
		if (!page.links && !page.directory) continue;
		const copy = spreads[i] = { ...page };
		if (page.directory) copy.directory = page.directory.map(rows => rows.map(row => ({
			...row, targets: row.targets.map(t => display[t] ?? t),
		})));
		if (page.links) copy.links = page.links.map(link => {
			if (link.folio === undefined) return link;
			const index = Math.floor(link.folio / 2);
			return { ...link, folio: 2 * (display[index] ?? index) + link.folio % 2 };
		});
	}
	const runningType = source.some(s => s.flow) ? typeSize : bodyTypePixels;
	return { source, spreads, original, anchors, runningType };
}
