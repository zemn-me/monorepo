import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { test } from 'node:test';

test('private browser maps trace a Closure function and its TSX route', () => {
	const site = 'ts/remix/testing/example';
	const assets = site + '/build/assets';
	const files = readdirSync(assets);
	assert.ok(!files.some(name => name.endsWith('.map')));
	const page = files.find(name => /^page-.*\.js$/.test(name));
	assert.ok(page);
	const code = readFileSync(assets + '/' + page, 'utf8');
	assert.doesNotMatch(code, /sourceMappingURL=/);
	// A plain Vite build leaves the imported class's private field intact.
	assert.doesNotMatch(code, /\bprevious\b/);
	const map = new SourceMap(
		JSON.parse(
			readFileSync(site + '/sourcemaps/assets/' + page + '.map', 'utf8')
		)
	);
	function check(token: string, source: string, line: number, column = 0) {
		const offset = code.indexOf(token);
		assert.ok(offset >= 0, token);
		const lines = code.slice(0, offset + column).split('\n');
		const entry = map.findEntry(lines.length - 1, lines.at(-1)!.length);
		assert.ok('originalSource' in entry);
		assert.equal(entry.originalSource, '../../app/' + source);
		assert.equal(entry.originalLine + 1, line);
		const index = map.payload.sources.indexOf(entry.originalSource);
		assert.ok(
			map.payload.sourcesContent?.[index]?.includes(
				token === '+1'
					? column
						? 'value + 1'
						: 'previous: number'
					: token
			)
		);
	}
	check('+1', 'count.ts', 7);
	// The helper is also used by About. The literal in Home must trace
	// through the inlined helper, across the original module boundary.
	check('+1', 'step.ts', 3, 1);
	check('Hello, world!', 'page.tsx', 10);
});

test('a separately linked worker optimises its imports and keeps private maps', () => {
	const site = 'ts/remix/testing/example';
	const assets = site + '/build/assets';
	const file = readdirSync(assets).find(
		name =>
			/^counter-worker-.*\.js$/.test(name) &&
			readFileSync(assets + '/' + name, 'utf8').includes('postMessage')
	);
	assert.ok(file);
	const code = readFileSync(assets + '/' + file, 'utf8');
	assert.doesNotMatch(code, /sourceMappingURL=|\bprevious\b/);
	const map = new SourceMap(
		JSON.parse(
			readFileSync(site + '/sourcemaps/assets/' + file + '.map', 'utf8')
		)
	);
	assert.ok(map.payload.sources.includes('../../app/counter-worker.ts'));
	assert.ok(map.payload.sources.includes('../../app/count.ts'));
});

test('the lazy route keeps native private fields in a separate dependency', () => {
	const site = 'ts/remix/testing/example';
	const maps = site + '/sourcemaps/assets/';
	for (const name of readdirSync(maps)) {
		if (!name.endsWith('.js.map')) continue;
		const map = new SourceMap(
			JSON.parse(readFileSync(maps + name, 'utf8'))
		);
		if (
			!map.payload.sources.some(source =>
				source?.endsWith('/onlineManager.js')
			)
		)
			continue;
		assert.ok(
			!map.payload.sources.some(source =>
				source?.startsWith('../../app/')
			)
		);
		const code = readFileSync(
			site + '/build/assets/' + name.slice(0, -4),
			'utf8'
		);
		for (const match of code.matchAll(/this\.#/g)) {
			const lines = code.slice(0, match.index).split('\n');
			const entry = map.findEntry(lines.length - 1, lines.at(-1)!.length);
			if (
				'originalSource' in entry &&
				entry.originalSource?.endsWith('/onlineManager.js')
			)
				return;
		}
	}
	assert.fail('No native private access mapped to the online manager');
});

test('shared Closure helpers retain their original TypeScript maps', () => {
	const site = 'ts/remix/testing/example';
	const assets = site + '/build/assets/';
	let found = false;
	for (const name of readdirSync(assets)) {
		if (!name.endsWith('.js')) continue;
		const code = readFileSync(assets + name, 'utf8');
		assert.doesNotMatch(code, /__tscc\$\d+|JSCompiler_renameProperty/);
		const offset = code.indexOf('Increment to ');
		if (offset < 0) continue;
		const map = new SourceMap(
			JSON.parse(
				readFileSync(
					site + '/sourcemaps/assets/' + name + '.map',
					'utf8'
				)
			)
		);
		const lines = code.slice(0, offset).split('\n');
		const entry = map.findEntry(lines.length - 1, lines.at(-1)!.length);
		assert.ok('originalSource' in entry);
		assert.equal(entry.originalSource, '../../app/step.ts');
		assert.equal(entry.originalLine + 1, 7);
		found = true;
	}
	assert.ok(found);
});
