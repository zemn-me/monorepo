import { expect, test } from '@jest/globals';

import {
	diffCSP,
	expandCSP,
	parseHeaders,
	parseSerializedCSP,
	serializeExpandedCSP,
} from '#root/ts/csp-diff/index.js';

test('worker fallback searches original directives in order', () => {
	const start = "default-src 'none'; script-src 'self'";
	const children = start + '; child-src https:';
	expect(expandCSP(start).get('worker-src')).toEqual([
		{ name: 'script-src', value: "'self'" },
	]);
	expect(expandCSP(start).get('frame-src')).toEqual([
		{ name: 'default-src', value: "'none'" },
	]);
	expect(diffCSP(start, children).changes.map(row => row.directive)).toEqual([
		'frame-src',
		'worker-src',
	]);
	expect(diffCSP(children, children + '; worker-src').changes).toEqual([
		{
			directive: 'worker-src',
			before: [{ name: 'child-src', value: 'https:' }],
			after: [{ name: 'worker-src', value: '' }],
		},
	]);
});

test('script and style overrides win regardless of position', () => {
	const policy =
		"script-src-elem 'none'; style-src-attr 'self'; default-src https:; script-src cdn.example; style-src";
	const expanded = expandCSP(policy);
	expect(expanded.get('script-src-attr')).toEqual([
		{ name: 'script-src', value: 'cdn.example' },
	]);
	expect(expanded.get('style-src-elem')).toEqual([
		{ name: 'style-src', value: '' },
	]);
	expect(expanded.get('script-src-elem')).toEqual([
		{ name: 'script-src-elem', value: "'none'" },
	]);
	expect(expanded.get('style-src-attr')).toEqual([
		{ name: 'style-src-attr', value: "'self'" },
	]);
	expect(expanded.has('frame-ancestors')).toBe(false);
});

test('fully shadowed parents and reporting changes have no effect', () => {
	const fixed = "frame-src 'self'; worker-src 'none'";
	expect(
		diffCSP(fixed, fixed + '; child-src *; report-to endpoint').changed
	).toBe(false);
});

test('source sets ignore order, repetition, case of hosts, and redundant overrides', () => {
	const a = "default-src HTTPS://CDN.example/File 'self' 'report-sample'";
	const b =
		a +
		"; IMG-src 'SELF' https://cdn.example/File 'none' 'self'; img-src *";
	expect(diffCSP(a, b).changed).toBe(false);
	expect(diffCSP(b, b.replace('/File', '/file')).changed).toBe(true);
});

test('nonce and hash payloads remain case-sensitive', () => {
	expect(
		diffCSP("script-src 'nonce-ABC'", "script-src 'nonce-abc'").changed
	).toBe(true);
	expect(
		diffCSP("script-src 'sha256-ABC='", "script-src 'sha256-abc='").changed
	).toBe(true);
});

test('absence, empty source lists and empty sandbox are distinct', () => {
	expect(diffCSP("img-src 'none'", 'img-src').changed).toBe(false);
	expect(
		diffCSP('', 'img-src; sandbox').changes.map(row => row.directive)
	).toEqual(['img-src', 'sandbox']);
	expect(
		diffCSP(
			"default-src 'none'",
			"default-src 'none'; form-action 'none'"
		).changes.map(row => row.directive)
	).toEqual(['form-action']);
});

test('policies stay separate even when grouped into one HTTP field', () => {
	const headers =
		"Content-Security-Policy: img-src https:\nContent-Security-Policy: img-src 'self'";
	expect(
		diffCSP(headers, "img-src 'self', img-src https:, img-src https:")
			.changed
	).toBe(false);
	expect(diffCSP(headers, "img-src 'self' https:").changed).toBe(true);
	expect(() =>
		diffCSP(headers, 'Content-Security-Policy-Report-Only: img-src *')
	).toThrow();
});

test('overridden script and style lists still govern evaluation', () => {
	const explicit =
		"script-src-elem 'self'; script-src-attr 'none'; worker-src 'none'; style-src-elem 'self'; style-src-attr 'none'";
	const a = explicit + '; script-src https:; style-src https:';
	const b = explicit + "; script-src 'self'; style-src 'none'";
	expect(diffCSP(a, b).changed).toBe(false);
	expect(
		diffCSP(
			a,
			b.replace("script-src 'self'", "script-src 'unsafe-eval'")
		).changes.map(row => row.directive)
	).toEqual(['script-src']);
});

test('adding a global JS evaluation flag does not change resource lists', () => {
	const a = "default-src 'self'";
	expect(
		diffCSP(a, a + " 'wasm-unsafe-eval'").changes.map(row => row.directive)
	).toEqual(['script-src']);
});

test('a shadowed default never appears as a change in its own right', () => {
	const overrides =
		'connect-src *; font-src *; img-src *; manifest-src *; media-src *; object-src *; child-src *; script-src *; style-src *';
	expect(diffCSP(overrides, "default-src 'none'; " + overrides).changed).toBe(
		false
	);
});

test('a worker falling back to a script check can apply strict-dynamic', () => {
	const a = "script-src 'strict-dynamic' https:";
	expect(
		diffCSP(a, a + "; worker-src 'strict-dynamic' https:").changes.map(
			row => row.directive
		)
	).toEqual(['worker-src']);
});

test('maximal serialisation resolves the whole fallback chain before writing any overrides', () => {
	const source =
		"default-src 'none'; script-src 'self'; style-src-attr; img-src https:; base-uri 'self'; sandbox";
	const expanded = serializeExpandedCSP(source);
	expect(expanded).toBe(
		[
			"base-uri 'self'",
			"child-src 'none'",
			"connect-src 'none'",
			"default-src 'none'",
			"font-src 'none'",
			"frame-src 'none'",
			'img-src https:',
			"manifest-src 'none'",
			"media-src 'none'",
			"object-src 'none'",
			'sandbox',
			"script-src 'self'",
			"script-src-attr 'self'",
			"script-src-elem 'self'",
			"style-src 'none'",
			'style-src-attr',
			"style-src-elem 'none'",
			"worker-src 'self'",
		].join('; ')
	);
	expect(serializeExpandedCSP(expanded)).toBe(expanded);
	expect(diffCSP(source, expanded).changed).toBe(false);
});

test('serialisation retains independent headers, empty overrides and extension values', () => {
	const source =
		"Content-Security-Policy: CHILD-src https:; worker-src; child-src *; report-to Log\nContent-Security-Policy: x-test ABC; style-src 'self'";
	expect(serializeExpandedCSP(source)).toBe(
		"child-src https:; frame-src https:; report-to Log; worker-src, style-src 'self'; style-src-attr 'self'; style-src-elem 'self'; x-test ABC"
	);
	expect(serializeExpandedCSP(' ; ')).toBe('');
});

test('CSP3 splits on ASCII whitespace and retains the case of directive values', () => {
	expect(
		parseSerializedCSP(
			" \fIMG-SRC\t\r\nhttps://Example/Path\f'self'; sandbox;"
		)
	).toEqual(
		new Map([
			['img-src', "https://Example/Path 'self'"],
			['sandbox', ''],
		])
	);
});

test('a non-ASCII directive is skipped before duplicate resolution', () => {
	const warnings: string[] = [];
	expect(
		serializeExpandedCSP(
			"img-src café; IMG-src https:; img-src *; font-src 'none'\u00a0; sandbox",
			message => warnings.push(message)
		)
	).toBe('img-src https:; sandbox');
	expect(warnings).toHaveLength(3);
});

test('a malformed ASCII name does not suppress valid neighbouring directives', () => {
	expect(
		parseSerializedCSP('IMG_SRC a; img-src; IMG-src https:; sandbox')
	).toEqual(
		new Map([
			['img_src', 'a'],
			['img-src', ''],
			['sandbox', ''],
		])
	);
});

test('skip empty policies and separate HTTP fields before parsing directives', () => {
	expect(
		parseHeaders(
			' ; ;, , img-src *, ;,\r\nContent-Security-Policy: font-src https:, ;'
		)
	).toEqual([new Map([['img-src', '*']]), new Map([['font-src', 'https:']])]);
});
