import type { Nodes } from 'mdast';
import { remark } from 'remark';
import type { journalWikiReader } from '#root/project/me/zemn/hook/useZemnMeApi.js';
import { paginate, type BookSpread } from './book-layout.js';
import { titleLeaf } from './book-matter.js';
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
	bind: (spreads: BookSpread[]) => void, clear: () => void, text: (key: Inscription) => string, languages: readonly string[]) {
	const index = await wiki.index(signal);
	if (!current()) return;
	const title = text('Diary wiki');
	const front = titleLeaf(title, '');
	const measure = document.createElement('canvas').getContext('2d')!;
	const titles = new Map(index.pages.map(page => [page.id, page.title]));
	const directory = paginate(measure, text('Index'), index.pages.length
		? index.pages.map(page => ({ label: page.title, href: page.id }))
		: [text('No wiki articles yet.')]);
	bind([front, ...directory]);
	let request: AbortController | undefined;
	let returnSpread = 2;
	let atIndex = true;

	return (id: string, spread: number) => {
		if (!current() || (id !== 'all' && !titles.has(id))) return;
		request?.abort();
		if (id === 'all') {
			atIndex = true;
			bind([front, ...directory]);
			return returnSpread;
		}
		if (atIndex) returnSpread = spread;
		atIndex = false;
		request = new AbortController();
		const read = AbortSignal.any([signal, request.signal]);
		const heading = titles.get(id)!;
		const back = { label: text('Index'), href: 'all' };
		const print = (paragraphs: Paragraph[]) => bind([front, ...paginate(measure, heading, paragraphs)]);
		const pending = paginate(measure, heading, [text('Reading article…'), back]);
		bind([front, ...pending.map(spread => ({ ...spread, loading: true }))]);
		void wiki.page(id, read).then(page => {
			if (!read.aborted && current()) print(page ? articleParagraphs(page, titles, text, languages) : [text('Article unavailable.'), back]);
		}).catch(error => {
			if (read.aborted || !current()) return;
			if (error instanceof DOMException && error.name === 'NotAllowedError') clear();
			else print([text('Article unavailable.'), back]);
		});
		return 2; // The front endpaper and title leaf precede either view.
	};
}
