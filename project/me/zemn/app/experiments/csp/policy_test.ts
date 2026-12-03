import { expect, test } from '@jest/globals';

import {
	checkRequest,
	effective,
	minify,
	parseHeaders,
} from '#root/project/me/zemn/app/experiments/csp/policy.js';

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
	['https://static.example:8443/assets%2Ficon.svg', 'Blocked'],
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
