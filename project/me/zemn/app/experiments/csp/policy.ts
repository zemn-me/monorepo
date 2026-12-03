type Policy = ReadonlyMap<string, string>;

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
	['frame-src', ['child-src', ...direct]],
	['script-src-elem', ['script-src', ...direct]],
	['script-src-attr', ['script-src', ...direct]],
	['style-src-elem', ['style-src', ...direct]],
	['style-src-attr', ['style-src', ...direct]],
	['worker-src', ['child-src', 'script-src', ...direct]],
	['script-src', direct],
	['style-src', direct],
]);

export const effectiveDirectives = [...fallbacks.keys()];

export function parseHeaders(text: string): Policy[] {
	const policies: Policy[] = [];
	for (const line of text.split(/\r?\n/)) {
		const value = line.replace(
			/^[\t ]*Content-Security-Policy:[\t ]*/i,
			''
		);
		for (const header of value.split(',')) {
			if (!header.trim()) continue;
			const policy = new Map<string, string>();
			for (const section of header.split(';')) {
				const [name, ...tokens] = section.trim().split(/[\t ]+/);
				if (!name) continue;
				if (
					!/^[a-z0-9-]+$/i.test(name) ||
					/[^\t\x20-\x7e]/.test(section)
				) {
					throw new Error(
						'Enter enforced Content-Security-Policy headers or their values, one per line.'
					);
				}
				const key = name.toLowerCase();
				if (!policy.has(key)) policy.set(key, tokens.join(' '));
			}
			policies.push(policy);
		}
	}
	return policies;
}

// CSP3 §6.8.3. An explicit empty directive blocks every source.
export function effective(policy: Policy, directive: string) {
	const name = [directive, ...(fallbacks.get(directive) ?? [])].find(key =>
		policy.has(key)
	);
	return name === undefined
		? undefined
		: { name, value: policy.get(name) ?? '' };
}

function uniqueSources(value: string) {
	return [...new Set(value.split(' '))].join(' ');
}

export function minify(policy: Policy) {
	const parts = [];
	for (const [name, raw] of policy) {
		const isSourceList =
			fallbacks.has(name) ||
			name === 'child-src' ||
			name === 'default-src';
		const value = isSourceList ? uniqueSources(raw) : raw;
		// Only elide leaf URL checks. A parent can also govern evaluation or
		// change which algorithm handles a worker, even with identical tokens.
		if (name === 'frame-src' || urlLeaves.includes(name)) {
			const parent = fallbacks.get(name)?.find(key => policy.has(key));
			if (parent && value === uniqueSources(policy.get(parent)!))
				continue;
		}
		parts.push(value ? name + ' ' + value : name);
	}
	return parts.join(';');
}

export const requestTypes = new Map([
	['img-src', 'Image'],
	['script-src-elem', 'Script element'],
	['style-src-elem', 'Stylesheet'],
	['connect-src', 'Connection'],
	['font-src', 'Font'],
	['media-src', 'Media'],
	['manifest-src', 'Manifest'],
	['frame-src', 'Frame'],
	['object-src', 'Object'],
]);

export type Verdict = 'Matches' | 'Blocked' | 'Needs browser check';

function schemeMatches(scheme: string, protocol: string) {
	return (
		scheme === protocol ||
		scheme === 'ws:' ||
		(protocol === 'https:' && (scheme === 'http:' || scheme === 'wss:'))
	);
}

// Compare percent-decoded octets segment by segment so %2F stays inside a segment.
function pathMatches(pattern: string, path: string) {
	const segments = pattern.split('/');
	const actual = path.split('/');
	if (segments.length > actual.length) return false;
	if (pattern.endsWith('/')) segments.pop();
	else if (segments.length !== actual.length) return false;
	const decode = (s: string) =>
		s.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
			String.fromCharCode(parseInt(hex, 16))
		);
	return segments.every((s, i) => decode(s) === decode(actual[i] ?? ''));
}

function matchesSource(source: string, origin: URL, url: URL): Verdict {
	const token = source.toLowerCase();
	if (token === '*') return 'Matches';
	if (token === "'self'") {
		const sameHostAndPort =
			url.hostname === origin.hostname && url.port === origin.port;
		return sameHostAndPort && schemeMatches(origin.protocol, url.protocol)
			? 'Matches'
			: 'Blocked';
	}
	if (token.startsWith("'")) return 'Blocked';
	if (/^[a-z][a-z0-9+.-]*:$/.test(token))
		return schemeMatches(token, url.protocol) ? 'Matches' : 'Blocked';
	const match =
		/^(?:([a-z][a-z0-9+.-]*:)\/\/)?(\*|(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::(\*|\d+))?(\/[a-z0-9._~!$&'()*+=:@%/-]*)?$/i.exec(
			source
		);
	if (!match) return 'Needs browser check';
	const [, scheme, host, port, path] = match;
	if (!schemeMatches(scheme?.toLowerCase() ?? origin.protocol, url.protocol))
		return 'Blocked';
	const pattern = host?.toLowerCase();
	if (pattern?.startsWith('*.')) {
		if (!url.hostname.endsWith(pattern.slice(1))) return 'Blocked';
	} else if (pattern !== '*' && pattern !== url.hostname) return 'Blocked';
	if (url.hostname.startsWith('[') || /^[\d.]+$/.test(url.hostname))
		return 'Needs browser check';
	const actualPort = url.port || (url.protocol === 'https:' ? '443' : '80');
	if (
		port !== '*' &&
		(port ? Number(port) !== Number(actualPort) : url.port !== '')
	)
		return 'Blocked';
	return !path || pathMatches(path, url.pathname) ? 'Matches' : 'Blocked';
}

export function checkRequest(
	policy: Policy,
	directive: string,
	origin: URL,
	url: URL
): Verdict {
	if (
		![origin.protocol, url.protocol].every(
			p => p === 'https:' || p === 'http:'
		)
	)
		return 'Needs browser check';
	const rule = effective(policy, directive);
	if (!rule) return 'Matches';
	const sources = rule.value.split(' ').filter(Boolean);
	if (
		directive === 'script-src-elem' &&
		sources.some(s => s.toLowerCase() === "'strict-dynamic'")
	)
		return 'Blocked';
	const verdicts = sources.map(s => matchesSource(s, origin, url));
	if (verdicts.includes('Matches')) return 'Matches';
	return verdicts.includes('Needs browser check')
		? 'Needs browser check'
		: 'Blocked';
}
