import { useEffect, useRef, useState } from 'react';
import type { Parser } from 'web-tree-sitter';
import styles from '#root/project/me/zemn/app/experiments/csp/page.module.css';
import {
	grammarURL,
	runtimeURL,
} from '#root/project/me/zemn/app/experiments/csp/syntax_assets.js';

async function loadParser() {
	const { Language, Parser } = await import('web-tree-sitter');
	await Parser.init({ locateFile: () => runtimeURL });
	return new Parser().setLanguage(await Language.load(grammarURL));
}

// Share a single language and parser between the two views. Trees never
// outlive a render, and no editor content is sent to the asset server.
let loading: Promise<Parser> | undefined;
export function useParser() {
	const [parser, setParser] = useState<Parser>();
	useEffect(() => {
		let active = true;
		loading ??= loadParser();
		loading
			.then(result => {
				if (active) setParser(result);
			})
			.catch(() => {
				// The native editor and expansion work without WebAssembly.
				loading = undefined;
			});
		return () => {
			active = false;
		};
	}, []);
	return parser;
}

const tokens = [
	'header',
	'directive_name',
	'keyword',
	'scheme',
	'source',
	'nonce',
	'hash',
	'separator',
];

export function Syntax({ text, parser }: { text: string; parser?: Parser }) {
	const tree = parser?.parse(text);
	if (!tree) return text;
	try {
		const parts = [];
		let position = 0;
		// Preserve every gap verbatim, including whitespace and incomplete
		// tokens skipped by Tree-sitter's recovery while the user is typing.
		for (const node of tree.rootNode.descendantsOfType(tokens)) {
			if (node.isMissing) continue;
			if (node.startIndex > position)
				parts.push(text.slice(position, node.startIndex));
			parts.push(
				<span key={node.startIndex} data-token={node.type}>
					{text.slice(node.startIndex, node.endIndex)}
				</span>
			);
			position = node.endIndex;
		}
		parts.push(text.slice(position));
		return <>{parts}</>;
	} finally {
		tree.delete();
	}
}

export function Editor({
	text,
	parser,
	onChange,
}: {
	text: string;
	parser?: Parser;
	onChange: (text: string) => void;
}) {
	const mirror = useRef<HTMLPreElement>(null);
	const editor = useRef<HTMLTextAreaElement>(null);
	function syncScroll() {
		if (mirror.current && editor.current) {
			mirror.current.scrollTop = editor.current.scrollTop;
			mirror.current.scrollLeft = editor.current.scrollLeft;
		}
	}
	useEffect(syncScroll, [parser, text]);
	return (
		<div className={styles.editor}>
			{parser && (
				<pre ref={mirror} aria-hidden="true">
					<Syntax text={text} parser={parser} />
					{'\n'}
				</pre>
			)}
			<textarea
				ref={editor}
				id="policy"
				rows={4}
				placeholder="default-src 'self'"
				autoCapitalize="off"
				autoCorrect="off"
				spellCheck={false}
				value={text}
				onScroll={syncScroll}
				onChange={e => onChange(e.target.value)}
			/>
		</div>
	);
}
