export type Policy = ReadonlyMap<string, string>;

const direct = ['default-src'];
const urlLeaves = [
	'connect-src',
	'font-src',
	'img-src',
	'manifest-src',
	'media-src',
	'object-src',
];
const fallbacks = new Map<string, readonly string[]>([
	...urlLeaves.map(name => [name, direct] as const),
	['child-src', direct],
	['frame-src', ['child-src', ...direct]],
	['script-src-elem', ['script-src', ...direct]],
	['script-src-attr', ['script-src', ...direct]],
	['style-src-elem', ['style-src', ...direct]],
	['style-src-attr', ['style-src', ...direct]],
	['worker-src', ['child-src', 'script-src', ...direct]],
	['script-src', direct],
	['style-src', direct],
]);

export interface Rule {
	readonly name: string;
	readonly value: string;
}

// CSP3 §2.2.1 parses a single policy, independently of HTTP field framing.
// JavaScript trim() and \s also consume non-ASCII characters such as NBSP.
export function parseSerializedCSP(
	serialized: string,
	warn?: (message: string) => void
): Policy {
	const policy = new Map<string, string>();
	for (const section of serialized.split(';')) {
		if (/[\x80-\uffff]/.test(section)) {
			warn?.('Ignored a directive containing non-ASCII text.');
			continue;
		}
		const [first, ...values] = section.match(/[^\t\n\f\r ]+/g) ?? [];
		if (!first) continue;
		const name = first.toLowerCase();
		if (policy.has(name)) {
			warn?.(`Ignored duplicate ${name}. The first occurrence wins.`);
			continue;
		}
		// The parsing algorithm retains unknown names. The authoring grammar
		// in §2.3 is narrower than the parser's error recovery rules.
		if (!/^[a-z0-9-]+$/.test(name)) {
			warn?.(`Invalid directive name “${first}”. Check the separators.`);
		}
		policy.set(name, values.join(' '));
	}
	return policy;
}

export function parseHeaders(
	text: string,
	warn?: (message: string) => void
): Policy[] {
	const policies: Policy[] = [];
	for (const line of text.split(/\r?\n/)) {
		if (/^[\t ]*Content-Security-Policy-Report-Only:/i.test(line)) {
			throw new Error(
				'Report-only headers are not enforced. Enter an enforced policy.'
			);
		}
		const value = line.replace(/^[\t ]*Content-Security-Policy:/i, '');
		for (const header of value.split(',')) {
			const policy = parseSerializedCSP(header, warn);
			if (policy.size) policies.push(policy);
		}
	}
	return policies;
}

// CSP3 §6.8.3. An explicit empty directive blocks every source.
export function effective(policy: Policy, directive: string): Rule | undefined {
	const name = [directive, ...(fallbacks.get(directive) ?? [])].find(key =>
		policy.has(key)
	);
	return name === undefined
		? undefined
		: { name, value: policy.get(name) ?? '' };
}

function serializeDirective(name: string, value: string) {
	return value ? name + ' ' + value : name;
}

/** Spell out inherited lists in a single CSP header value for inspection. */
export function serializeExpandedCSP(
	headers: string,
	warn?: (message: string) => void
): string {
	return parseHeaders(headers, warn)
		.map(policy => {
			const expanded = new Map(policy);
			// Resolve against the original map. An inferred child-src would
			// otherwise take precedence over script-src for workers.
			for (const directive of fallbacks.keys()) {
				const rule = effective(policy, directive);
				if (rule) expanded.set(directive, rule.value);
			}
			return [...expanded.keys()]
				.sort()
				.map(name => serializeDirective(name, expanded.get(name)!))
				.join('; ');
		})
		.filter(Boolean)
		.join(', ');
}

function uniqueSources(value: string) {
	return [...new Set(value.split(' '))].sort().join(' ');
}

export function minify(policy: Policy) {
	const parts = [];
	for (const [name, raw] of policy) {
		const isSourceList = fallbacks.has(name) || name === 'default-src';
		const value = isSourceList ? uniqueSources(raw) : raw;
		// Only elide leaf URL checks. A parent can also govern evaluation or
		// change which algorithm handles a worker, even with identical tokens.
		if (name === 'frame-src' || urlLeaves.includes(name)) {
			const parent = fallbacks.get(name)?.find(key => policy.has(key));
			if (parent && value === uniqueSources(policy.get(parent)!))
				continue;
		}
		parts.push(serializeDirective(name, value));
	}
	return parts.join(';');
}

// These source lists have no fallback. In particular, default-src never
// restricts who can frame the document or where forms may be submitted.
const independentSources = ['base-uri', 'form-action', 'frame-ancestors'];
const controls = [
	'sandbox',
	'upgrade-insecure-requests',
	'trusted-types',
	'require-trusted-types-for',
];

/** Resolve each policy separately. Every applicable list must be satisfied. */
export function expandCSP(
	headers: string
): ReadonlyMap<string, readonly Rule[]> {
	const expanded = new Map<string, Rule[]>();
	for (const policy of parseHeaders(headers)) {
		// Always resolve against the original policy. Synthesising child-src
		// from default-src first would hide script-src for workers.
		for (const directive of [
			...fallbacks.keys(),
			...independentSources,
			...controls,
		]) {
			const rule = effective(policy, directive);
			if (!rule) continue;
			const rules = expanded.get(directive) ?? [];
			rules.push(rule);
			expanded.set(directive, rules);
		}
	}
	return expanded;
}

function canonicalSource(source: string) {
	// Fold only the prefix. Paths and the payloads of nonces and hashes
	// are case-sensitive.
	if (source.startsWith("'")) {
		return source.replace(
			/^'(?:nonce-|(?:url-)?sha(?:256|384|512)-|[^']*'$)/i,
			prefix => prefix.toLowerCase()
		);
	}
	return source.replace(/^(?:[a-z][a-z0-9+.-]*:\/\/)?[^/]*/i, authority =>
		authority.toLowerCase()
	);
}

// Element, attribute and worker checks are compared under their own names.
// Even when they all override the parent, evaluation still uses the parent.
const scriptEvaluation = new Set([
	"'unsafe-eval'",
	"'wasm-unsafe-eval'",
	"'trusted-types-eval'",
]);

function canonicalValue(directive: string, { name, value }: Rule) {
	if (directive === 'upgrade-insecure-requests') return '';
	if (directive === 'sandbox') return uniqueSources(value.toLowerCase());
	if (controls.includes(directive)) return uniqueSources(value);
	const sources = value.split(' ').map(canonicalSource);
	if (directive === 'script-src')
		return uniqueSources(
			sources.filter(source => scriptEvaluation.has(source)).join(' ')
		);
	if (directive === 'style-src')
		return sources.includes("'unsafe-eval'") ? "'unsafe-eval'" : '';
	// A script fallback runs the script request check, whereas an explicit
	// worker list uses URL matching even with the same strict-dynamic token.
	const scriptWorker =
		directive === 'worker-src' &&
		name === 'script-src' &&
		sources.includes("'strict-dynamic'");
	const list = sources.filter(
		source =>
			source !== "'none'" &&
			!scriptEvaluation.has(source) &&
			!/^'report-(?:sample|sha256|sha384|sha512)'$/.test(source)
	);
	return JSON.stringify([scriptWorker, uniqueSources(list.join(' '))]);
}

export interface DirectiveComparison {
	readonly directive: string;
	readonly before: readonly Rule[];
	readonly after: readonly Rule[];
}

/** Compare effective directive lists, independently of header order or provenance. */
export function diffCSP(before: string, after: string) {
	const previous = expandCSP(before);
	const next = expandCSP(after);
	const changes: DirectiveComparison[] = [];
	const unchanged: DirectiveComparison[] = [];
	for (const directive of new Set([...previous.keys(), ...next.keys()])) {
		// child-src only participates through the frame and worker checks.
		if (directive === 'child-src') continue;
		const row = {
			directive,
			before: previous.get(directive) ?? [],
			after: next.get(directive) ?? [],
		};
		const values = (rules: readonly Rule[]) =>
			new Set(rules.map(rule => canonicalValue(directive, rule)));
		const left = values(row.before);
		const right = values(row.after);
		if (
			left.size === right.size &&
			[...left].every(value => right.has(value))
		) {
			unchanged.push(row);
		} else {
			changes.push(row);
		}
	}
	return { changed: changes.length > 0, changes, unchanged };
}
