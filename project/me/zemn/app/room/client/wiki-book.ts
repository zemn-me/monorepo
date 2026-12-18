import type { Nodes } from 'mdast';
import { remark } from 'remark';
import type { journalWikiReader } from '#root/project/me/zemn/hook/useZemnMeApi.js';
import { paginate, type BookSpread } from './book-layout.js';
import { directorySpreads, indexedCabinetBook, titleLeaf, type CabinetIndexRow } from './book-matter.js';
import type { Inscription } from './language.js';

type Wiki = ReturnType<typeof journalWikiReader>;
type Article = NonNullable<Awaited<ReturnType<Wiki['page']>>>;
type Paragraph = string | { label: string; href: string };

function articleParagraphs(page: Article, titles: Map<string, string>, text: (key: Inscription) => string, languages: readonly string[]) {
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
	paragraphs.push({ label: text('Index'), href: 'all' });
	return paragraphs;
}

export async function openWikiBook(wiki: Wiki, signal: AbortSignal, current: () => boolean,
	text: (key: Inscription) => string, languages: readonly string[]) {
	const index = await wiki.index(signal);
	if (!current()) return;
	const front = titleLeaf(text('Diary wiki'), '');
	const measure = document.createElement('canvas').getContext('2d')!;
	const titles = new Map(index.pages.map(page => [page.id, page.title]));
	const contents: BookSpread[] = [], rows: CabinetIndexRow[] = [];
	const folios = new Map<string, number>();
	const firstArticle = 2 + directorySpreads(index.pages.length);
	// Keep pickup latency bounded per batch without issuing a request for every
	// entry at once. Promise.all preserves the printed order of the index.
	const batchSize = 4;
	for (let start = 0; start < index.pages.length; start += batchSize) {
		const entries = index.pages.slice(start, start + batchSize);
		const articles = await Promise.all(entries.map(({ id }) => wiki.page(id, signal).catch(error => {
			if (signal.aborted || (error instanceof DOMException && error.name === 'NotAllowedError')) throw error;
			return null;
		})));
		if (!current()) return;
		for (const [i, { id, title }] of entries.entries()) {
			rows.push({ label: title, spread: contents.length });
			folios.set(id, 2 * (firstArticle + contents.length));
			const page = articles[i];
			const paragraphs = page ? articleParagraphs(page, titles, text, languages) : [text('Article unavailable.')];
			contents.push(...paginate(measure, title, paragraphs));
		}
	}
	for (const spread of contents) {
		for (const link of spread.links ?? []) {
			link.folio = link.href === 'all' ? 4 : folios.get(link.href!);
			delete link.href;
		}
	}
	if (!contents.length) contents.push(...paginate(measure, text('Index'), [text('No wiki articles yet.')]));
	return indexedCabinetBook(front, text('Index'), contents, rows);
}
