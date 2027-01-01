import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const server = path.resolve('project/me/zemn/server');
const { handleRequest, handler } = await import(
	pathToFileURL(path.join(server, 'handler.mjs')).href
);
const request = (route, options) =>
	handleRequest(new Request(`https://zemn.me${route}`, options));

test('production artifact serves prerendered HTML and navigation data', async () => {
	const home = await request('/');
	assert.equal(home.status, 200);
	assert.match(home.headers.get('cache-control'), /s-maxage=300/);
	assert.match(await home.text(), /Thomas/);
	const data = await request('/article.data');
	assert.equal(data.status, 200);
	assert.match(data.headers.get('content-type'), /text\/x-script/);
	assert.match(await data.text(), /Kasimir/);
	const head = await request('/article', { method: 'HEAD' });
	assert.equal(head.status, 200);
	assert.equal(await head.text(), '');
});

test('only the room route serves the study loading screen', async () => {
	const home = await request('/');
	const homeHtml = await home.text();
	assert.doesNotMatch(homeHtml, /Opening the study…/);
	const response = await request('/room');
	assert.equal(response.status, 200);
	const html = await response.text();
	const maps = html.match(/<link\b[^>]*rel="preload"[^>]*as="image"[^>]*\.avif"[^>]*>/g) ?? [];
	assert.equal(maps.length, 4);
	for (const map of maps) {
		assert.match(map, /crossorigin="anonymous"/);
		assert.ok(!homeHtml.includes(map.match(/href="([^"]+)"/)[1]));
	}
	assert.match(html, /role="status"[^>]*>.*?Opening the study…/s);
});

test('the room can load its catalogue on demand', async () => {
	const response = await request('/resources/room-catalogue.json');
	assert.match(response.headers.get('content-type'), /application\/json/);
	assert.equal(response.status, 200);
	const { entries } = await response.json();
	assert.ok(entries.some(e => e.year === '2009'));
});

test('room books use the requested language for dates, biography and link captions', async () => {
	const localized = async lang => (await request('/resources/room-catalogue.json?lang=' + lang)).json();
	const chinese = await localized('zh-CN');
	assert.match(chinese.entries[0].dateLabel, /年.*月/);
	assert.match(chinese.profile.biography[0], /计算机安全/);
	const cvLabel = data => data.profile.links.find(link => link.href.endsWith('/cv')).label;
	assert.equal(cvLabel(chinese), '简历');
	assert.equal(cvLabel(await localized('en-US')), 'resume');
	assert.equal(cvLabel(await localized('en-GB')), 'CV');
});

test('the rug rail publishes its printable template alongside the native design', async () => {
	const page = await request('/experiments/freecad/magnetic-rug-hanger');
	assert.equal(page.status, 200);
	const html = (await page.text()).replaceAll('<!-- -->', '');
	const link = html.match(/href="(\/sha256\/[a-f0-9]{64}\.pdf)"[^>]*>Full-size marking template \(PDF\)<\/a>/);
	assert.ok(link, 'rug hanger template link');
	assert.match(html, /aria-label="Parts"[\s\S]+?<h2[^>]*>Printables<\/h2>/);
	assert.ok(html.includes('removable brass strap'));
	const gallery = await request('/experiments/freecad');
	assert.equal(gallery.status, 200);
	const index = (await gallery.text()).replaceAll('<!-- -->', '');
	assert.match(index, /aria-label="Parts"[\s\S]+?<h2[^>]*>Printables<\/h2>/);
	assert.ok(index.includes(`href="${link[1]}">Magnetic rug hanger — Full-size marking template (PDF)</a>`));
	const desk = await request('/experiments/freecad/field-desk');
	assert.doesNotMatch(await desk.text(), /<h2[^>]*>Printables<\/h2>/);
	const pdf = await readFile(path.join('project/me/zemn/build', link[1]));
	assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
	// A fontless Qt worker once emitted a valid PDF containing only rectangles.
	assert.ok(pdf.includes('/FontFile2'), 'template embeds its TrueType font');
	assert.ok(pdf.includes('/ToUnicode'), 'template includes a text character map');
});

test('print footers receive the page title in the initial HTML', async () => {
	for (const [route, title] of [
		['/article', 'Articles'],
		['/experiments/astrological-chart', 'Astrological Chart'],
		['/2026/endings', 'Endings'],
	]) {
		const response = await request(route);
		assert.ok((await response.text()).includes(`data-print-title="${title}"`), route);
	}
});

test('the Latin motto appears wherever the shared site footer is rendered', async () => {
	const motto = /<i\b[^>]*lang="la"[^>]*>fortis esto; mitis esto<\/i>/g;
	for (const [route, expected] of [
		['/', 1],
		['/article', 1],
		['/experiments/astrological-chart', 1],
		['/2026/endings', 0],
		['/experiments/tiberian-sun', 0],
	]) {
		const response = await request(route);
		assert.equal(response.status, 200, route);
		assert.equal((await response.text()).match(motto)?.length ?? 0, expected, route);
	}
});

test('unprerendered routes and query-dependent loader requests reach the live router', async () => {
	await assert.rejects(access(path.join(server, 'prerendered/healthz.html')));
	await assert.rejects(access(path.join(server, 'prerendered/journal.html')));
	for (const route of [
		'/healthz',
		'/journal?wiki=all',
		'/article?refresh=1',
		'/article.data?_routes=app/article/page',
	]) {
		const response = await request(route);
		assert.equal(response.status, 200, route);
		assert.equal(
			response.headers.get('cache-control'),
			'private, no-store',
			route
		);
		assert.ok((await response.text()).length > 0);
	}
	const response = await request('/article', {
		headers: { authorization: 'Bearer two' },
	});
	assert.equal(response.status, 200);
	assert.equal(response.headers.get('cache-control'), 'private, no-store');
});

test('runtime errors preserve status and cannot be cached', async () => {
	const response = await request('/this-route-does-not-exist');
	assert.equal(response.status, 404);
	assert.equal(response.headers.get('cache-control'), 'private, no-store');
	const post = await request('/article', { method: 'POST', body: 'test' });
	assert.equal(post.status, 405);
	assert.equal(post.headers.get('cache-control'), 'private, no-store');
});

test('the self-contained deployment artifact runs through the Lambda entry point', async () => {
	process.env.PUBLIC_ORIGIN = 'https://zemn.me';
	process.env.REMIX_ORIGIN_SECRET = 'integration-test-secret';
	const event = {
		rawPath: '/healthz',
		rawQueryString: '',
		headers: { 'x-remix-origin-secret': 'integration-test-secret' },
		requestContext: { http: { method: 'GET' } },
	};
	const response = await handler(event);
	assert.equal(response.statusCode, 200);
	assert.match(Buffer.from(response.body, 'base64').toString(), /OK/);
	assert.equal((await handler({ ...event, headers: {} })).statusCode, 403);
});

test('legacy cookies neither personalise documents nor fragment public caching', async () => {
	for (const route of ['/article', '/journal?wiki=all', '/journal.data']) {
		const response = await request(route, {
			headers: { cookie: '__Host-zemn-authorization=obsolete' },
		});
		assert.equal(response.status, 200, route);
		assert.doesNotMatch(response.headers.get('vary') ?? '', /cookie/i);
		assert.match(response.headers.get('vary'), /authorization/i);
		assert.equal(response.headers.get('set-cookie'), null);
		if (route === '/article')
			assert.match(response.headers.get('cache-control'), /s-maxage=300/);
		else {
			assert.equal(response.headers.get('cache-control'), 'private, no-store');
			assert.doesNotMatch(await response.text(), /obsolete|aria-label="Diary wiki"/);
		}
	}
});

test('Tiberian Sun renders a hydratable React page with source-compiled assets', async () => {
    const response = await request('/experiments/tiberian-sun');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/);
    const html = await response.text();
    assert.match(html, /wasm-unsafe-eval/);
    assert.match(html, /Loading Tiberian Sun…/);
    assert.match(html, /role="status"/);
    assert.match(html, /\/assets\/[^" ]+\.js/);
    assert.doesNotMatch(html, /type="file"/);

    const assets = await import(pathToFileURL(path.resolve('project/me/zemn/app/experiments/tiberian_sun/assets.js')).href);
    for (const name of ['engineJavaScript', 'engineWasm', 'engineData', 'gameData']) {
        const bytes = await readFile(path.join('project/me/zemn/build', assets[name]));
        assert.ok(bytes.length > 0, name);
        if (name === 'engineWasm') {
            assert.equal(WebAssembly.validate(bytes), true);
            const module = await WebAssembly.compile(bytes);
            const exports = WebAssembly.Module.exports(module);
            assert.ok(exports.some(entry => entry.name === '__main_argc_argv'));
            assert.ok(exports.some(entry => entry.name === 'Web_Request_Stop'));
        }
    }
});
