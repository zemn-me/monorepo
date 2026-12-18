import type { Nodes } from 'mdast';
import { remark } from 'remark';
import type { journalWikiReader } from '#root/project/me/zemn/hook/useZemnMeApi.js';
import { paginate, type BookSpread } from './book-layout.js';
import { indexedCabinetBook, titleLeaf } from './book-matter.js';
import type { Inscription } from './language.js';

type Wiki = ReturnType<typeof journalWikiReader>;
type Article = NonNullable<Awaited<ReturnType<Wiki['page']>>>;
type Paragraph = string | { label: string; href: string };

function articleParagraphs(page: Article | null, titles: Map<string, string>, text: (key: Inscription) => string, languages: readonly string[]) {
	const back = { label: text('Index'), href: 'all' };
	if (!page) return [text('Article unavailable.'), back];
	const paragraphs: Paragraph[] = [page.title];
	if (page.aliases.length) paragraphs.push(text('Also known as') + ' · ' + page.aliases.join(', '));
	const references = new Set<string>();
	function printedText(node: Nodes): string {
		if (node.type === 'link' && node.url.startsWith('/journal?')) {
			const id = new URLSearchParams(node.url.slice('/journal?'.length)).get('wiki');
			if (id && titles.has(id)) references.add(id);
		}
		if (node.type === 'break') return '\n';
		if ('value' in node) return node.value;
		if (!('children' in node)) return '';
		const separate = ['root', 'list', 'listItem', 'blockquote'].includes(node.type);
		return node.children.map(printedText).join(separate ? '\n' : '');
	}
	const sourceKey = (entry: string, segment: string) => JSON.stringify([entry, segment]);
	const sources = new Map(page.sources.map(source => [sourceKey(source.entryId, source.segmentId), source]));
	for (const block of page.blocks) {
		const prose = printedText(remark().parse(block.markdown)).replace(/\[\^(\d+)\]/g, '[$1]');
		paragraphs.push(...prose.split(/\n+/).filter(Boolean));
		for (const [i, citation] of block.citations.entries()) {
			const source = sources.get(sourceKey(citation.entryId, citation.segmentId));
			const date = source && new Intl.DateTimeFormat(languages, { timeZone: source.timeZone, dateStyle: 'medium' }).format(new Date(source.recordedAt));
			const seconds = Math.floor((source?.startMs ?? 0) / 1000);
			const stamp = source && Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
			paragraphs.push(['[' + (i + 1) + ']', date, source?.title, stamp, citation.quote].filter(Boolean).join(' '));
		}
	}
	if (references.size) paragraphs.push(text('See also'));
	for (const id of references) paragraphs.push({ label: titles.get(id)!, href: id });
	paragraphs.push(back);
	return paragraphs;
}

export async function openWikiBook(wiki: Wiki, signal: AbortSignal, current: () => boolean,
	bind: (spreads: BookSpread[]) => void, clear: () => void, text: (key: Inscription) => string, languages: readonly string[]) {
	const index = await wiki.index(signal);
	if (!current()) return;
	const front = titleLeaf(text('Diary wiki'), '');
	const measure = document.createElement('canvas').getContext('2d')!;
	const titles = new Map(index.pages.map(page => [page.id, page.title]));
	const chapters = index.pages.map(({ id, title }) => ({
		id, title, requested: false, pages: [{ label: title, loading: 'continuation', pages: [[text('Reading article…')]] }] as BookSpread[],
	}));
	let openings: BookSpread[] = [];
	function bindChapters() {
		const contents: BookSpread[] = [];
		const rows = chapters.map(chapter => {
			const spread = contents.length;
			contents.push(...chapter.pages);
			return { label: chapter.title, spread };
		});
		if (!contents.length) contents.push(...paginate(measure, text('Index'), [text('No wiki articles yet.')]));
		openings = indexedCabinetBook(front, text('Index'), contents, rows);
		const firstArticle = openings.indexOf(contents[0]!);
		const folios = new Map(chapters.map((chapter, i) => [chapter.id, 2 * (firstArticle + rows[i]!.spread)]));
		const directory = 2 * openings.findIndex(s => s.directory);
		for (const spread of contents) {
			for (const link of spread.links ?? []) {
				link.folio = link.href === 'all' ? directory : folios.get(link.href!);
			}
		}
		bind(openings);
	}
	async function print(chapter: typeof chapters[number]) {
		chapter.requested = true;
		let pages: BookSpread[];
		try {
			const article = await wiki.page(chapter.id, signal);
			if (!current()) return;
			pages = paginate(measure, chapter.title, articleParagraphs(article, titles, text, languages));
		} catch (error) {
			if (!current()) return;
			if (error instanceof DOMException && error.name === 'NotAllowedError') { clear(); return; }
			pages = paginate(measure, chapter.title, articleParagraphs(null, titles, text, languages));
		}
		// Keep the first leaf's identity so a held opening or a folio in flight
		// follows its chapter when another article gains continuation leaves.
		Object.assign(chapter.pages[0]!, pages[0], { loading: false });
		chapter.pages.push(...pages.slice(1));
		bindChapters();
	}
	bindChapters();
	return (spread: number) => {
		if (!current()) return;
		const upcoming = openings.slice(spread, spread + 4);
		for (const chapter of chapters) {
			if (!chapter.requested && upcoming.includes(chapter.pages[0]!)) void print(chapter);
		}
	};
}
