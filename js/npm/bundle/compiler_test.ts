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

test('inlines imported generic calls without changing argument evaluation order', async () => {
	writeFileSync(
		join(dir, 'helpers.ts'),
		`
export const identity = <T>(x: T) => x;
export const apply = <T>(fn: (a:T, b:T) => T, a:T, b:T) => fn(a, b);
`
	);
	const js = await emit(`
import { apply as call, identity } from './helpers.js';
const subtract = (a:number,b:number) => a-b;
const initialValue = 7;
let value = identity(initialValue);
export const result = call(subtract, value++, value++);
export const count = value;
`);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.result, -1);
	assert.equal(mod.count, 9);
});

test('keeps imports with side effects and preserves unbound method calls', async () => {
	writeFileSync(
		join(dir, 'effect.ts'),
		`
console.log('initialized');
export const id = <T>(x: T) => x;
`
	);
	writeFileSync(
		join(dir, 'invoke.ts'),
		'export const invoke = (fn:()=>number) => fn();'
	);
	const js = await emit(`
import {id} from './effect.js';
import {invoke} from './invoke.js';
const obj = { value: 1, read() { return this.value; } };
export const run = () => id(invoke(obj.read));
`);
	assert.match(js, /from ['"]\.\/effect.js['"]/);
	assert.match(js, /invoke\(obj.read\)/);
});

test('only substitutes fields of closed records and respects mutation and shadowing', async () => {
	const js = await emit(`
const size = { width:2, height:3 } as const;
const mutable = { width: 2 };
const shared = { width: 4 };
export const holder = {shared};
const enabled = true;
export const area = () => enabled ? size.width * size.height : 0;
export const getWidth = () => mutable.width + shared.width;
mutable.width += 3;
export const shadow = (enabled: boolean) => enabled ? 1 : 0;
`);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.area(), 6);
	assert.equal(mod.shadow(false), 0);
	mod.holder.shared.width = 9;
	assert.equal(mod.getWidth(), 14);
	const bundle = await build({
		stdin: { contents: js },
		bundle: true,
		format: 'esm',
		write: false,
		minifySyntax: true,
	});
	assert.doesNotMatch(bundle.outputFiles[0]!.text, /height/);
});

test('follows local forwarding chains and retains side-effectful re-exports', async () => {
	writeFileSync(
		join(dir, 'identity.ts'),
		`
const id = <T>(value:T) => value;
export const forward = <T>(value:T) => id(value);
`
	);
	writeFileSync(
		join(dir, 'barrel.ts'),
		`
console.log('initialized');
export { forward } from './identity.js';
`
	);
	const js = await emit(`
import { forward as direct } from './identity.js';
import { forward as indirect } from './barrel.js';
export const first = direct(1);
export const second = indirect(2);
`);
	assert.doesNotMatch(js, /direct\(1\)/);
	assert.match(js, /from ['"]\.\/barrel.js['"]/);
	assert.match(js, /indirect\(2\)/);
});

test('preserves record reads across computed writes and direct eval', async () => {
	const js = await emit(`
const record = { value: 1 };
const key = 'value';
record[key] = 2;
export const read = () => record.value;
`);
	assert.match(js, /=> record\.value/);
	const dynamic = await emit(`
const record = { value: 1 };
eval("record.value = 2");
export const read = () => record.value;
`);
	assert.match(dynamic, /=> record\.value/);
});
