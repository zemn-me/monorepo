import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { type DefaultTreeAdapterTypes, parseFragment } from 'parse5';
import type { Event } from '#root/project/me/zemn/bio/bio.js';

type Node = DefaultTreeAdapterTypes.Node;

function text(node: Node): string {
	if ('value' in node) return node.value;
	if (node.nodeName === 'br') return '\n';
	return 'childNodes' in node ? node.childNodes.map(text).join('') : '';
}

// Preserve paragraph and letter layout while printing the same MDX that the
// article route renders, including emphasis, links and JSX inside a paragraph.
export async function readManuscript(load: NonNullable<Event['manuscript']>) {
	const { default: Content, frontmatter } = await load();
	const tree = parseFragment(
		renderToStaticMarkup(createElement(Content, {}))
	);
	const paragraphs: string[] = [];
	function visit(node: Node) {
		if (
			'tagName' in node &&
			(['p', 'li', 'address', 'h2', 'h3'].includes(node.tagName) ||
				node.attrs.some(attr => attr.name.startsWith('data-letter-')))
		) {
			const paragraph = text(node).trim();
			if (paragraph) paragraphs.push(paragraph);
		} else if ('childNodes' in node) node.childNodes.forEach(visit);
	}
	visit(tree);
	return { paragraphs, letter: frontmatter.layout === 'letter' };
}
