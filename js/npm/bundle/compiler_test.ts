import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { build } from 'esbuild';
import { SourceMapConsumer } from 'source-map';

import { compile } from './compiler.js';

const dir = mkdtempSync(
	join(process.env.TEST_TMPDIR ?? tmpdir(), 'typed-emit-')
);
const config = join(dir, 'tsconfig.json');
writeFileSync(
	config,
	JSON.stringify({ compilerOptions: { module: 'preserve', types: [] } })
);

async function emit(source: string) {
	const path = join(dir, 'example.ts');
	writeFileSync(path, source);
	const js = (await compile([path], config)).get(path);
	assert.ok(js);
	return js;
}

test('folds literal tables, keeps computed values and maps back to the original program', async () => {
	const source = `const first = 1;
const second = 2;
function computed(): number { return 3 }
export const table = [first, second, computed()] as const;
`;
	const js = await emit(source);
	assert.match(js, /@return \{number\}/);
	assert.match(js, /\[1, 2, computed\(\)\]/);
	const data = js.split('base64,').at(-1);
	assert.ok(data);
	await SourceMapConsumer.with(
		Buffer.from(data, 'base64').toString(),
		null,
		map => {
			assert.equal(map.sourceContentFor('example.ts'), source);
			const lines = js.split('\n');
			const line = lines.findIndex(text => text.includes('[1, 2'));
			const position = map.originalPositionFor({
				line: line + 1,
				column: lines[line]!.indexOf('computed'),
			});
			assert.equal(position.line, 4);
			assert.equal(
				position.column,
				'export const table = [first, second, '.length
			);
		}
	);
});

test('eliminates a forwarding wrapper without capturing a shadowed target or dropping defaults', async () => {
	const js = await emit(`
const twice = (n: number) => n * 2;
const forward = (n: number) => twice(n);
const fallback = (n = 4) => forward(n);
export const direct = forward(3);
export function nested(twice: number) { return forward(twice); }
export const defaulted = fallback();
`);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.direct, 6);
	assert.equal(mod.nested(7), 14);
	assert.equal(mod.defaulted, 8);
	const bundle = await build({
		stdin: { contents: js },
		bundle: true,
		format: 'esm',
		write: false,
		treeShaking: true,
	});
	assert.match(bundle.outputFiles[0]!.text, /direct = twice\(3\)/);
});

test('rejects invalid input before optimization', async () => {
	await assert.rejects(emit('export const value: string = 3;'), /TS2322/);
});
