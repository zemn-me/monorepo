import { expect, test } from '@jest/globals';
import { checkRequest } from '#root/project/me/zemn/app/experiments/csp/policy.js';
import { effective, minify, parseHeaders } from '#root/ts/csp-diff/index.js';

const origin = new URL('http://app.example');

test('a request must match the first applicable directive in each enforced policy', () => {
	const policies = parseHeaders(
		"Content-Security-Policy: default-src 'none'; IMG-src https:; img-src 'none', img-src 'self'"
	);
	const request = new URL('https://cdn.example/logo.svg');
	expect(
		policies.map(policy => checkRequest(policy, 'img-src', origin, request))
	).toEqual(['Matches', 'Blocked']);
	expect(
		checkRequest(
			policies[1]!,
			'img-src',
			origin,
			new URL('https://app.example/logo.svg')
		)
	).toBe('Matches');
});

test('workers and frames honor their distinct nested fallbacks and explicit empty lists', () => {
	const [policy] = parseHeaders(
		"default-src https:; script-src 'self'; frame-src"
	);
	expect(effective(policy!, 'worker-src')).toEqual({
		name: 'script-src',
		value: "'self'",
	});
	expect(effective(policy!, 'frame-src')).toEqual({
		name: 'frame-src',
		value: '',
	});
	expect(effective(policy!, 'frame-ancestors')).toBeUndefined();
});

test('minification preserves separate policies, independent controls and empty overrides', () => {
	const policies = parseHeaders(
		"default-src https: https:; img-src https:; font-src; report-to a\nchild-src 'self'; frame-src 'self'; sandbox"
	);
	expect(policies.map(minify)).toEqual([
		'default-src https:;font-src;report-to a',
		"child-src 'self';sandbox",
	]);
});

test('an enforced input cannot silently accept a report-only header', () => {
	expect(() =>
		parseHeaders("Content-Security-Policy-Report-Only: default-src 'none'")
	).toThrow();
});

test.each([
	['https://static.example:8443/assets/icon.svg', 'Matches'],
	['https://example:8443/assets/icon.svg', 'Blocked'],
	['https://static.example/assets/icon.svg', 'Blocked'],
	['https://static.example:8443/assets%2Ficon.svg', 'Needs browser check'],
	['http://static.example:8443/assets/icon.svg', 'Blocked'],
])('host, port and path restrictions for %s', (request, verdict) => {
	const [policy] = parseHeaders('img-src https://*.example:8443/%61ssets/');
	expect(checkRequest(policy!, 'img-src', origin, new URL(request))).toBe(
		verdict
	);
});

test('strict-dynamic blocks a parser-inserted external script without credentials', () => {
	const [policy] = parseHeaders("default-src https: 'strict-dynamic'");
	expect(
		checkRequest(
			policy!,
			'script-src-elem',
			origin,
			new URL('https://app.example/script.js')
		)
	).toBe('Blocked');
	expect(
		checkRequest(
			policy!,
			'img-src',
			origin,
			new URL('https://app.example/logo.svg')
		)
	).toBe('Matches');
});

test.each([
	['ws:', 'https://cdn.example/icon', 'Needs browser check'],
	['ws:', 'http://cdn.example/icon', 'Needs browser check'],
	['wss:', 'https://cdn.example/icon', 'Needs browser check'],
	['wss:', 'http://cdn.example/icon', 'Blocked'],
	[
		'http://cdn.example:80',
		'https://cdn.example/icon',
		'Needs browser check',
	],
	[
		'http://cdn.example:8443',
		'https://cdn.example:8443/icon',
		'Needs browser check',
	],
	['http://cdn.example:80', 'https://other.example/icon', 'Blocked'],
	['http://cdn.example', 'https://cdn.example/icon', 'Matches'],
	['https://cdn.example:443', 'https://cdn.example/icon', 'Matches'],
	[
		'https://cdn.example:80',
		'https://cdn.example/icon',
		'Needs browser check',
	],
	[
		'https://cdn.example:0443',
		'https://cdn.example/icon',
		'Needs browser check',
	],
	[
		'http://cdn.example',
		'https://cdn.example:80/icon',
		'Needs browser check',
	],
	[
		'http://cdn.example',
		'http://cdn.example:443/icon',
		'Needs browser check',
	],
	["'self'", 'http://app.example:443/icon', 'Needs browser check'],
	["'self'", 'https://app.example:80/icon', 'Needs browser check'],
	["'self'", 'http://app.example:8443/icon', 'Blocked'],
	['https://cdn.example:*', 'https://cdn.example:8443/icon', 'Matches'],
])(
	'scheme and port interpretation of %s for %s',
	(source, request, expected) => {
		const [policy] = parseHeaders('connect-src ' + source);
		expect(
			checkRequest(policy!, 'connect-src', origin, new URL(request))
		).toBe(expected);
	}
);

test('minification compares source sets independent of order and duplication', () => {
	const [policy] = parseHeaders(
		"default-src https: 'self'; img-src 'self' https: https:; font-src https:"
	);
	expect(minify(policy!)).toBe("default-src 'self' https:;font-src https:");
});

test.each([
	['caf%E9.png', 'caf%C3%A9.png', 'Needs browser check'],
	['caf%C3%A9.png', 'caf%E9.png', 'Needs browser check'],
	['caf%C3%A9.png', 'caf%C3%A9.png', 'Matches'],
	['caf%C3%A9.png', 'cafe.png', 'Blocked'],
])('path decoding for %s against %s', (source, path, expected) => {
	const [policy] = parseHeaders('img-src https://cdn.example/' + source);
	expect(
		checkRequest(
			policy!,
			'img-src',
			origin,
			new URL('https://cdn.example/' + path)
		)
	).toBe(expected);
});

test.each([
	["'url-sha256-YWJj'", 'Needs browser check'],
	["'strict-dynamic' 'url-sha256-YWJj'", 'Needs browser check'],
	["'nonce-YWJj' 'sha256-YWJj' 'unsafe-inline'", 'Blocked'],
])('quoted sources in an external script list: %s', (sources, expected) => {
	const [policy] = parseHeaders('script-src ' + sources);
	expect(
		checkRequest(
			policy!,
			'script-src-elem',
			origin,
			new URL('https://cdn.example/script.js')
		)
	).toBe(expected);
});

test.each([
	['//assets/logo', '//assets/logo', 'Needs browser check'],
	['/assets//logo', '/assets//logo', 'Matches'],
	['/assets//logo', '/assets/logo', 'Blocked'],
	['/assets/%3B%2C', '/assets/%3B%2C', 'Matches'],
	['/assets/%2', '/assets/%2', 'Needs browser check'],
	['/assets?key=value', '/assets?key=value', 'Needs browser check'],
	['/assets#logo', '/assets#logo', 'Needs browser check'],
])('host-source path syntax %s for %s', (sourcePath, requestPath, expected) => {
	const host = 'https://cdn.example.';
	const [policy] = parseHeaders('img-src ' + host + sourcePath);
	expect(
		checkRequest(policy!, 'img-src', origin, new URL(host + requestPath))
	).toBe(expected);
});

test('script hash reporting keywords do not authorize or restrict an external URL', () => {
	const policies = parseHeaders(
		"script-src 'report-sha256'; img-src 'none'\nscript-src https: 'report-sha384' 'report-sha512'"
	);
	expect(
		policies.map(policy =>
			checkRequest(
				policy,
				'script-src-elem',
				origin,
				new URL('https://cdn.example/script.js')
			)
		)
	).toEqual(['Blocked', 'Matches']);
});
