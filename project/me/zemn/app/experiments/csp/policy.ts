import { effective, type Policy } from '#root/ts/csp-diff/index.js';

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

function checkScheme(scheme: string, protocol: string): Verdict {
	if (scheme === protocol || (scheme === 'http:' && protocol === 'https:'))
		return 'Matches';
	// CSP3 permits some WebSocket sources for HTTP fetches. Chromium distinguishes them.
	if (scheme === 'ws:' || (scheme === 'wss:' && protocol === 'https:'))
		return 'Needs browser check';
	return 'Blocked';
}

function checkPort(
	scheme: string,
	port: string | undefined,
	url: URL
): Verdict {
	if (port === '*' || (!port && !url.port)) return 'Matches';
	// Browsers normalize port spellings and combine scheme and port upgrades differently.
	if (
		scheme !== url.protocol ||
		(port && (/^0\d/.test(port) || Number(port) > 65535))
	)
		return 'Needs browser check';
	const defaultPort = scheme === 'https:' ? '443' : '80';
	const expected = port || defaultPort;
	const actual = url.port || defaultPort;
	if (expected === actual) return 'Matches';
	if (expected === '80' && actual === '443') return 'Needs browser check';
	return 'Blocked';
}

function checkPath(pattern: string, path: string): Verdict {
	// Engines differ on encoded separators and on the decoding of invalid UTF-8.
	if (/%2f/i.test(pattern) || /%2f/i.test(path)) return 'Needs browser check';
	try {
		const prefix = decodeURIComponent(pattern);
		const actual = decodeURIComponent(path);
		const matches = pattern.endsWith('/')
			? actual.startsWith(prefix)
			: actual === prefix;
		return matches ? 'Matches' : 'Blocked';
	} catch {
		return 'Needs browser check';
	}
}

const knownKeywords = new Set([
	"'self'",
	"'none'",
	"'strict-dynamic'",
	"'unsafe-inline'",
	"'unsafe-eval'",
	"'wasm-unsafe-eval'",
	"'unsafe-hashes'",
	"'report-sample'",
	"'report-sha256'",
	"'report-sha384'",
	"'report-sha512'",
	"'unsafe-allow-redirects'",
	"'inline-speculation-rules'",
	"'trusted-types-eval'",
]);

function unknownQuotedSource(source: string) {
	return (
		source.startsWith("'") &&
		!knownKeywords.has(source.toLowerCase()) &&
		!/^'(?:nonce-|sha(?:256|384|512)-)[a-z0-9+/_-]+={0,2}'$/i.test(source)
	);
}

function matchesSource(source: string, origin: URL, url: URL): Verdict {
	const token = source.toLowerCase();
	if (token === '*') return 'Matches';
	if (token === "'self'") {
		if (url.origin === origin.origin) return 'Matches';
		if (
			url.hostname !== origin.hostname ||
			checkScheme(origin.protocol, url.protocol) === 'Blocked'
		)
			return 'Blocked';
		return checkPort(origin.protocol, origin.port || undefined, url);
	}
	if (token.startsWith("'")) return 'Blocked';
	if (/^[a-z][a-z0-9+.-]*:$/.test(token))
		return checkScheme(token, url.protocol);
	// CSP3 host-source. Validate path-absolute separately from the authority.
	const match =
		/^(?:([a-z][a-z0-9+.-]*:)\/\/)?(\*|(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.?)(?::(\*|\d+))?(\/.*)?$/i.exec(
			source
		);
	if (!match) return 'Needs browser check';
	const [, scheme, host, port, path] = match;
	// RFC 3986 §3.3 permits an empty segment after the first segment.
	// CSP excludes literal commas and semicolons from pchar.
	if (
		path &&
		!/^\/(?!\/)(?:[a-z0-9._~!$&'()*+=:@/-]|%[0-9a-f]{2})*$/i.test(path)
	)
		return 'Needs browser check';
	const sourceScheme = scheme?.toLowerCase() ?? origin.protocol;
	const schemeResult = checkScheme(sourceScheme, url.protocol);
	if (schemeResult === 'Blocked') return 'Blocked';
	const pattern = host?.toLowerCase();
	if (pattern?.startsWith('*.')) {
		if (!url.hostname.endsWith(pattern.slice(1))) return 'Blocked';
	} else if (pattern !== '*' && pattern !== url.hostname) return 'Blocked';
	if (url.hostname.startsWith('[') || /^[\d.]+$/.test(url.hostname))
		return 'Needs browser check';
	const portResult = checkPort(sourceScheme, port, url);
	if (portResult === 'Blocked') return 'Blocked';
	if (path) {
		const pathResult = checkPath(path, url.pathname);
		if (pathResult !== 'Matches') return pathResult;
	}
	return portResult === 'Matches' ? schemeResult : portResult;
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
	// An extension such as a script URL hash can affect the request independently of host matching.
	if (sources.some(unknownQuotedSource)) return 'Needs browser check';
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
