import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { build } from 'esbuild';
import { SourceMapConsumer } from 'source-map';

import { isFunctionDeclaration } from 'typescript/ast';
import { API } from 'typescript/sync';

import { compile } from '#root/js/npm/bundle/emitter/compiler.js';
import {
	expandingRecord,
	linkedRecords,
} from '#root/js/npm/bundle/emitter/records.js';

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
	await compile([path], config, dir);
	return readFileSync(join(dir, 'modules/example.js'), 'utf8');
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
	const data = readFileSync(join(dir, 'modules/example.js.map'), 'utf8');
	await SourceMapConsumer.with(data, null, map => {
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
	});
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

test('runs ADVANCED on a typed graph and keeps the external API intact', async () => {
	const emitted = readFileSync(
		new URL(
			'../annotated/modules/js/npm/bundle/testdata/entry.js',
			import.meta.url
		),
		'utf8'
	);
	const { properties } = JSON.parse(
		readFileSync(
			new URL('../annotated/manifest.json', import.meta.url),
			'utf8'
		)
	);
	assert.match(emitted, /@param \{!Array<T>\} items/);
	assert.ok(properties.includes('publicStep'));
	assert.ok(!properties.includes('internalCounterValue'));
	const js = readFileSync(
		new URL('../bundled/index.js', import.meta.url),
		'utf8'
	);
	assert.doesNotMatch(
		js,
		/DEAD_EXPORT_SENTINEL|UNREACHABLE_SENTINEL|internalCounterValue/
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.increase, mod.alias);
	assert.doesNotMatch(js, /__tscc\$\d+|__ccRow\$/);
	assert.match(emitted, /@constructor @struct/);
	assert.match(emitted, /@type \{!__ccRow\$\d+\} \*\/ \(distances\)\.north/);
	assert.match(emitted, /label\(\{ displayName: input\["displayName"\] \}\)/);
	assert.equal(mod.greet({ displayName: 'Ada' }), 'Ada!');
	assert.deepEqual(mod.increase({ publicStep: 7 }), { publicTotal: 7 });
	assert.deepEqual(mod.increase({}), { publicTotal: 10 });
	assert.equal(mod.factory([42])(), 42);
	assert.ok(
		emitted.includes(
			'@return {!ReadonlyArray<!ReadonlyArray<!Array<!Array<number>>>>}'
		)
	);
	const start = [[1], [2], [3]];
	const end = [[4], [5], [6]];
	assert.deepEqual(mod.edges(start, end), [[start, end]]);
	assert.match(emitted, /@template __ccChild_* := union\(typeOfVar\(/);
	const tree = mod.branch(1, mod.branch(2, null));
	assert.equal(
		tree((value: number) => value),
		1
	);
	assert.equal(
		tree((_: number, next: typeof tree) =>
			next((value: number) => String(value))
		),
		'2'
	);
	const meter = new mod.Meter(4);
	assert.equal(meter.reading, 4);
	meter.resetTo = 7;
	assert.equal(meter.doubled, 14);
});

test('rejects snapshotting live ESM exports', async () => {
	const file = join(dir, 'live.ts');
	writeFileSync(
		file,
		'export let current = 0; export function next(){ current++; }'
	);
	await assert.rejects(
		compile([file], config, dir, 'npm'),
		/mutable export current/
	);
});

test('rejects mutable exports nested in binding patterns', async () => {
	const file = join(dir, 'pattern.ts');
	writeFileSync(
		file,
		'export let {values:[current]} = {values:[0]}; export function next(){ current++; }'
	);
	await assert.rejects(
		compile([file], config, dir, 'npm'),
		/mutable export current/
	);
});

test('rejects a mutable peer read through a transitive module', async () => {
	const entry = join(dir, 'peer-entry.ts');
	writeFileSync(
		join(dir, 'peer.d.ts'),
		'export declare let count: number; export declare function increment(): void;'
	);
	writeFileSync(
		join(dir, 'consumer.ts'),
		"import { count as value, increment } from './peer.js'; export function next() { increment(); return value; }"
	);
	writeFileSync(entry, "export { next } from './consumer.js';");
	await assert.rejects(
		compile([entry], config, dir, 'npm'),
		/mutable import value/
	);
});

test('maps only connected records across calls, returns and module aliases', async () => {
	const entry = join(dir, 'flow.ts');
	writeFileSync(
		join(dir, 'reader.ts'),
		`
interface Row { displayName:string }
export function read(row:Row) { const alias=row; return alias.displayName; }
`
	);
	writeFileSync(
		entry,
		`
import {read as get} from './reader.js';
function make(value:string){return {displayName:value}}
export function show(value:string){
 const internal=make(value);
 const publicRow={displayName:value};
 return [get(internal),get({displayName:value}),JSON.stringify(publicRow)];
}
`
	);
	await compile([entry], config, dir, 'npm');
	const manifest = JSON.parse(
		readFileSync(join(dir, 'manifest.json'), 'utf8')
	);
	assert.deepEqual(manifest.slots, []);
	assert.ok(!manifest.properties.includes('displayName'));
	const reader = readFileSync(join(dir, 'modules/reader.js'), 'utf8');
	assert.match(reader, /alias\.displayName\b/);
	assert.match(reader, /@param \{\{displayName: string\}\}/);
	const js = readFileSync(join(dir, 'modules/flow.js'), 'utf8');
	assert.match(js, /displayName: value/);
	assert.match(js, /"displayName": value/);
	const map = readFileSync(join(dir, 'modules/reader.js.map'), 'utf8');
	await SourceMapConsumer.with(map, null, consumer => {
		const lines = reader
			.slice(0, reader.indexOf('alias.displayName') + 6)
			.split('\n');
		const pos = consumer.originalPositionFor({
			line: lines.length,
			column: lines.at(-1)!.length,
		});
		assert.equal(pos.line, 3);
		assert.equal(
			pos.column,
			'export function read(row:Row) { const alias=row; return alias.'
				.length
		);
	});
	const result = await build({
		entryPoints: [join(dir, 'modules/flow.js')],
		bundle: true,
		write: false,
		format: 'esm',
	});
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(result.outputFiles[0]!.contents).toString('base64')
	);
	assert.deepEqual(mod.show('Ada'), ['Ada', 'Ada', '{"displayName":"Ada"}']);
});

test('typed receivers share a nominal identity only inside their own closed layout', () => {
	const code = `
function one(a){return a.title}
function two(b){return b.description}
export function read(x,y,api) {
 return [one({title:x}), two({description:y}), api.title, api.description]
}`;
	const edits = linkedRecords(code, true);
	let output = code;
	for (const { start, end, name } of edits.sort(
		(a, b) => b.start - a.start || b.end - a.end
	))
		output = output.slice(0, start) + name + output.slice(end);
	const receiver = (key: string) =>
		output.match(
			new RegExp(
				'@type \\{!(__ccRow\\$\\d+)\\} \\*/ \\(\\w+\\)\\.__ccField\\$' +
					key
			)
		)?.[1];
	const first = receiver('title');
	const second = receiver('description');
	assert.ok(first && second && first !== second, output);
	assert.ok(
		output.includes('/** @type {!' + first + '} */ ({__ccField$title:x})')
	);
	assert.ok(
		output.includes(
			'/** @type {!' + second + '} */ ({__ccField$description:y})'
		)
	);
	assert.match(output, /api\.title, api\.description/);
	assert.deepEqual(
		linkedRecords('export function show(row){return row.title}', true),
		[]
	);
});

test('npm nominal rows bind projected properties per object literal', async () => {
	const path = join(dir, 'projected-fields.ts');
	writeFileSync(
		path,
		`
function read<T extends {longKey:unknown}>(obj:T):T['longKey']{return obj.longKey}
function deep<T extends {outerName:{innerValue:unknown}}>(obj:T):T['outerName']['innerValue']{return obj.outerName.innerValue}
export function run(){return [read({longKey:3}),deep({outerName:{innerValue:'yes'}})]}
export function single(){return read({longKey:'also'})}
export function generic<U>(u:U){return deep({outerName:{innerValue:u}})}
export function nested(){return deep({outerName:{innerValue:'ok'}})}
`
	);
	await compile([path], config, dir, 'npm');
	const js = readFileSync(join(dir, 'modules/projected-fields.js'), 'utf8');
	const row = /!(__ccRow\$\d+)<number>/.exec(js)?.[1];
	assert.ok(row);
	assert.ok(js.includes('!' + row + '<string>'));
	assert.match(js, /@constructor @struct @template Field0/);
	assert.match(js, /!__ccRow\$\d+<\{innerValue: string\}>/);
	assert.ok(
		js.includes(
			'mapunion(mapunion(T, (Part0) => propType("outerName", Part0)), (Part1) => propType("innerValue", Part1))'
		)
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.run(), [3, 'yes']);
	assert.equal(mod.single(), 'also');
	assert.match(js, /!__ccRow\$\d+<\{innerValue: U\}>/);
	assert.equal(mod.generic(5), 5);
	assert.equal(mod.nested(), 'ok');
});

test('npm public shorthand, optional lookups and array bindings keep their contracts', async () => {
	const path = join(dir, 'external-fields.ts');
	writeFileSync(
		path,
		`
function read(item:{internalLabel:string}){return item.internalLabel}
export function rest(api:{id:string,extra:string}){
 const {id,...internalLabel}=api;
 return internalLabel;
}
export function run(values:string[], api?:{internalLabel:string}){
 const [internalLabel]=values;
 const wire={internalLabel};
 const {internalLabel:alias}=wire;
 return [read({internalLabel:"inside"}),api?.internalLabel,alias,JSON.stringify(wire)]
}`
	);
	await compile([path], config, dir, 'npm');
	const js = readFileSync(join(dir, 'modules/external-fields.js'), 'utf8');
	assert.match(js, /api\?\.\["internalLabel"\]/);
	assert.match(js, /"internalLabel": internalLabel/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.rest({ id: 'skip', extra: 'keep' }), {
		extra: 'keep',
	});
	assert.deepEqual(mod.run(['wire'], { internalLabel: 'outside' }), [
		'inside',
		'outside',
		'wire',
		'{"internalLabel":"wire"}',
	]);
});

test('keeps spelling for escaped records and unknown inputs', async () => {
	const file = join(dir, 'boundaries.ts');
	writeFileSync(
		file,
		`
type Row={longField:string};
declare function external(row:Row):void;
function read(row:Row){return row.longField}
export function publicRead(row:Row){return row.longField}
export function run(value:string,incoming:Row,key:keyof Row){
 const one={longField:value}, two={longField:value}, three={longField:value};
 const alias=one;
 external(alias);
 const four={longField:value};
 const wrap={four};
 const five={longField:value};
 const six={longField:value};
 return [one.longField,read(two),read(incoming),three[key],three.longField,
   four.longField,wrap,five.longField,Object.keys(five),six.longField,JSON.stringify(six)];
}`
	);
	await compile([file], config, dir, 'npm');
	const js = readFileSync(join(dir, 'modules/boundaries.js'), 'utf8');
	assert.equal(js.match(/longField: value/g)?.length, 6);
	assert.equal(js.match(/\.longField\b/g)?.length, 7);
});

test('linked JS optimizes bundled callees but guards unknown uses and key collisions', () => {
	const code = `
 function vendor(input){return input.longField+input.a;}
 export function run(v){const local={longField:v,a:"!"};return vendor(local);}
 `;
	const edits = linkedRecords(code);
	assert.equal(edits.length, 2);
	for (const edit of edits) {
		assert.equal(code.slice(edit.start, edit.end), 'longField');
		assert.equal(edit.name, '__tscc$0');
	}
	for (const use of [
		'JSON.stringify(local)',
		'Object.keys(local)',
		'local[k]',
		'send(local)',
		'return local',
		'eval("local")',
		'local.longField()',
		'local.longField = other',
		'vendor(...other)',
		'const wrapper={local}',
		'vendor(unknown)',
		'sink(vendor)',
	]) {
		assert.deepEqual(
			linkedRecords(
				code.replace(
					'return vendor(local);',
					`${use};return vendor(local);`
				)
			),
			[],
			use
		);
	}
});

test('Remix uses one record layout across imported helpers and conditional branches', async () => {
	const helper = join(dir, 'layout.ts'),
		site = join(dir, 'site.ts');
	writeFileSync(
		helper,
		`
 type Row={displayName:string};
 export function read({displayName}:Row){return displayName}
 export const make=(displayName:string)=>({displayName});
 export function loader(row: Row){return row.displayName}
 `
	);
	writeFileSync(
		site,
		`
 import {read as show,make,loader} from './layout.js';
 export function run(value:string,flag:boolean){
 const row=flag?make(value):{displayName:'guest'};
 const {displayName: alias}=row;
 return [show(row),alias,loader({displayName:value})];
 }
 `
	);
	await compile([site, helper], config, dir, 'remix');
	const manifest = JSON.parse(
		readFileSync(join(dir, 'manifest.json'), 'utf8')
	);
	assert.equal(manifest.spellings.__tscc$0, 'displayName');
	assert.deepEqual(
		Object.keys(manifest.spellings).sort(),
		manifest.slots.sort()
	);
	const compiled = readFileSync(join(dir, 'modules/layout.js'), 'utf8');
	assert.match(compiled, /read\(\{ __tscc\$0: displayName/);
	assert.match(compiled, /row\.displayName/);
	const output = readFileSync(join(dir, 'modules/site.js'), 'utf8');
	assert.match(output, /__tscc\$0: alias/);
	const bundle = await build({
		entryPoints: [join(dir, 'modules/site.js')],
		bundle: true,
		write: false,
		format: 'esm',
	});
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(bundle.outputFiles[0]!.contents).toString('base64')
	);
	assert.deepEqual(mod.run('Ada', true), ['Ada', 'Ada', 'Ada']);
	assert.deepEqual(mod.run('Ada', false), ['guest', 'guest', 'Ada']);
});

test('Remix preserves lazy exports and observable records', async () => {
	const helper = join(dir, 'lazy.ts'),
		site = join(dir, 'consumer-site.ts');
	writeFileSync(
		helper,
		'export function read(row:{displayName:string}){return row.displayName}'
	);
	writeFileSync(
		site,
		`
 import {read} from './lazy.js';
 export const load=()=>import('./lazy.js');
 export function run(value:string){
 const row={displayName:value};
 const init={credentials:"include" as const};
 fetch('/',init);
 const publicRow={displayName:value};
 localStorage.setItem("row",JSON.stringify(publicRow));
 return [read(row),row.displayName,init.credentials,publicRow.displayName];
 }
 `
	);
	await compile([site, helper], config, dir, 'remix');
	const output = readFileSync(join(dir, 'modules/consumer-site.js'), 'utf8');
	assert.match(output, /row\.displayName/);
	assert.match(output, /init\.credentials/);
	assert.match(output, /publicRow\.displayName/);
});

test('linked dependencies can merge local branches but cannot change chunk exports', () => {
	const code = `
function read(row) { return row.longField; }
export function run(flag) { return read(flag ? {longField: 1} : {longField: 2}); }
`;
	const edits = linkedRecords(code);
	assert.equal(edits.length, 3);
	for (const edit of edits) {
		assert.equal(code.slice(edit.start, edit.end), 'longField');
		assert.equal(edit.name, '__tscc$0');
	}
	assert.deepEqual(linkedRecords(code + 'export { read };'), []);
	assert.deepEqual(
		linkedRecords(code.replace('{longField: 1}', 'window.external')),
		[]
	);
});

test('biography rows flow through callbacks and spreads while catalogue keys stay public', async () => {
	const bio = readFileSync(
		new URL('../../../../project/me/zemn/bio/bio.ts', import.meta.url),
		'utf8'
	);
	// Use the actual English timeline data without loading the site's MDX graph.
	const events = bio
		.split('\n\ttimeline: [')[1]!
		.split('\n\t],')[0]!
		.split('\n\t\t{')
		.flatMap(entry => {
			const title = /\btitle: en`([^`]+)`/.exec(entry)?.[1];
			const description = /\bdescription: en`([^`]+)`/.exec(entry)?.[1];
			return title && description ? [{ title, description }] : [];
		});
	assert.ok(events.length > 50);
	const rows = events
		.map(
			e =>
				'{title:' +
				JSON.stringify(e.title) +
				',description:' +
				JSON.stringify(e.description) +
				'}'
		)
		.join(',');
	const site = join(dir, 'timeline.ts');
	writeFileSync(
		site,
		`
 type EventRow={title:string,description:string};
 const timeline:readonly EventRow[]=[${rows}];
 function visible(e:EventRow){return e.title.length>0}
 const selected=timeline.filter(visible).map((e,i)=>({...e,order:i}));
 export const catalogue=selected.map(event=>({title:event.title,description:event.description}));
 export const first=selected[0]?.title;
 export const unchanged=[${rows}];
 `
	);
	await compile([site], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/timeline.js'), 'utf8');
	assert.doesNotMatch(js, /\b(?:e|event)\.(?:title|description)\b/);
	assert.equal((js.match(/\bdescription: "/g) ?? []).length, events.length);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.catalogue, events);
	assert.equal(mod.first, events[0]!.title);
	assert.deepEqual(mod.unchanged, events);
});

test('array escapes, unknown callbacks, spreads and reflected keys preserve layouts', async () => {
	const file = join(dir, 'escaped-arrays.ts');
	writeFileSync(
		file,
		`
 type Row={longField:string};
 declare function opaque(row:Row):void;
 export function examples(v:string,extra:Row){
 const a=[{longField:v}]; a.forEach(opaque);
 const b=[{longField:v}]; const copy=b.map(e=>({...e}));
 const c=[{longField:v}]; const keys=c.map(e=>Object.keys(e));
 const d=[{longField:v}]; const merged=d.map(e=>({...e,...extra}));
 return [a[0]?.longField,JSON.stringify(copy),b[0]?.longField,keys,c[0]?.longField,merged[0]?.longField];
 }
 `
	);
	await compile([file], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/escaped-arrays.js'), 'utf8');
	assert.equal(js.match(/longField: v/g)?.length, 4);
});

test('shortens the full biography timeline but keeps the article schema and source locations', async () => {
	const source = readFileSync(
		new URL('../../../../project/me/zemn/bio/bio.ts', import.meta.url),
		'utf8'
	);
	const file = join(dir, 'bio.ts');
	// Retain the complete timeline, including the real article metadata spreads.
	// The MDX imports are supplied only in the site's production build.
	writeFileSync(file, '// @ts-nocheck\n' + source);
	await compile([file], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/bio.js'), 'utf8');
	assert.match(js, /title: z\.string\(/);
	assert.match(js, /description: z\.string\(/);
	for (const field of ['title', 'description']) {
		const key = new RegExp('\\b' + field + ': (en|nl)\\s*`', 'g');
		assert.doesNotMatch(js, key);
		const short = new RegExp(
			'o\\.(__tscc\\$[0-9]+) = o\\.' + field + '\\b'
		).exec(js)?.[1];
		assert.ok(short);
		// Different record types may reuse a short name. Match each actual
		// timeline value, excluding unrelated keys on the profile.
		for (const match of source.matchAll(
			new RegExp('\\b' + field + ': (en|nl)\\s*`([^`]*)`', 'g')
		)) {
			assert.ok(
				js.includes(short + ': ' + match[1] + ' `' + match[2] + '`'),
				match[1]
			);
		}
	}
	const map = readFileSync(join(dir, 'modules/bio.js.map'), 'utf8');
	await SourceMapConsumer.with(map, null, consumer => {
		const lines = js.split('\n');
		const line = lines.findIndex(s => /\b__tscc\$\d+: en `/.test(s));
		assert.ok(line >= 0);
		const position = consumer.originalPositionFor({
			line: line + 1,
			column: lines[line]!.indexOf('en `'),
		});
		assert.ok(position.line);
		assert.ok(source.split('\n')[position.line - 2]!.includes('en`'));
	});
});

test('checker links contextual rows, generic callbacks and schema projections across modules', async () => {
	const file = join(dir, 'generic-site.ts');
	const data = join(dir, 'generic-data.ts');
	writeFileSync(
		data,
		`
 export interface Row {
  title:string;
  description?:string;
  a?:string;
 }
 const article={title:"schema",description:"metadata"};
 function project(): Pick<Row,"description"|"title"> {
 return {...article};
 }
 export const bio={timeline:[{title:"one",description:"first",a:"reserved"},{...project()}]} as const satisfies {timeline: readonly Row[]};
 export const schema=JSON.stringify(article);
 `
	);
	writeFileSync(
		file,
		`
 import {bio,schema,type Row} from './generic-data.js';
 function first<T>(items:readonly T[]):T{return items[0]!}
 function render({title,description:caption}:Row){
 return {title,description:caption};
 }
 export const result=[schema,first(bio.timeline).title,bio.timeline.map(render),
 bio.timeline.map(row=>'description' in row?row['description']:null),bio.timeline[0].a];
 `
	);
	await compile([data, file], config, dir, 'remix');
	const code = readFileSync(join(dir, 'modules/generic-site.js'), 'utf8');
	assert.doesNotMatch(code, /\.title\b|'description' in/);
	const bundle = await build({
		entryPoints: [join(dir, 'modules/generic-site.js')],
		bundle: true,
		write: false,
		format: 'esm',
	});
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(bundle.outputFiles[0]!.contents).toString('base64')
	);
	assert.deepEqual(mod.result, [
		'{"title":"schema","description":"metadata"}',
		'one',
		[
			{ title: 'one', description: 'first' },
			{ title: 'schema', description: 'metadata' },
		],
		['first', 'metadata'],
		'reserved',
	]);
});

test('nested arrays share layouts through numeric indices, iteration, sorting and callbacks', async () => {
	const file = join(dir, 'nested.ts');
	writeFileSync(
		file,
		`
 export function compute(n:number){
 const rows=[[{longValue:2},{longValue:1}]];
 const items=rows[n]!;
 items.sort((a,b)=>a.longValue-b.longValue);
 let total=0;
 for(const row of items)total+=row.longValue;
 const first=items.find(function(row){return row.longValue>0});
 return [total,first?.longValue];
 }`
	);
	await compile([file], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/nested.js'), 'utf8');
	assert.doesNotMatch(js, /\.longValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.compute(0), [3, 1]);
});

test('retains dynamically observed fields and falls back across incompatible structural assignments', async () => {
	const path = join(dir, 'observable.ts');
	for (const code of [
		'export const json=JSON.stringify([item]);',
		'export const keys=Object.keys(item);',
		'export const own=item.hasOwnProperty("longName");',
		'const opaque:unknown=item;export const text=JSON.stringify(opaque);',
		'function encode(v:unknown){return JSON.stringify(v)}export const text=encode(item);',
		'export const nested=JSON.stringify({data:[item]});',
		'declare function send(x:unknown):void; if(false)send({items:[item]});',
		'export function loader(){return {data:[item]}}',
		'for(const k in item) void k;',
		'export function read(k:keyof Row){return item[k]}',
		'export const other:{longName:string}=item;',
	]) {
		writeFileSync(
			path,
			`
 interface Row {
 longName:string;
 }
 const item:Row={longName:"plain"};
 export const name=item.longName;
 ${code}`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/observable.js'), 'utf8');
		assert.match(js, /longName: "plain"/, code);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.name, 'plain');
	}
});

test('published npm types retain their public spelling', async () => {
	const path = join(dir, 'public.ts');
	writeFileSync(
		path,
		`export interface Row {
 longName: string;
 }
 export function read(row:Row){return row.longName}`
	);
	await compile([path], config, dir, 'npm');
	assert.match(
		readFileSync(join(dir, 'modules/public.js'), 'utf8'),
		/row\.longName/
	);
});

test('separates internal Map values from serialized records with identical field names', async () => {
	const path = join(dir, 'identities.ts');
	writeFileSync(
		path,
		`
type Internal={longName:string;lookupKey:string};
interface Wire{longName:string}
const rows:Internal[]=[{longName:"inside",lookupKey:"kept"}];
const wire:Wire={longName:"outside"};
const map=new Map(rows.map(row=>[row.lookupKey,row]));
export const result=[map.get("kept")?.longName,JSON.stringify(wire),rows[0]!.lookupKey];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/identities.js'), 'utf8');
	assert.doesNotMatch(js, /longName: "inside"/);
	assert.doesNotMatch(js, /lookupKey\b/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, ['inside', '{"longName":"outside"}', 'kept']);
});

test('adapts schema spreads once, preserving absent keys, overrides and input objects', async () => {
	const path = join(dir, 'conversion.ts');
	writeFileSync(
		path,
		`
interface Row{title:string;description?:string}
let calls=0;
const metadata={get title(){calls++;return "article"}} as {title:string;description?:string};
const items:Row[]=[{title:"first",description:"yes"},{...metadata},{...metadata,title:"override"}];
export const result=[items.map(r=>[r.title,'description' in r]),calls,Object.keys(metadata)];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/conversion.js'), 'utf8');
	assert.doesNotMatch(js, /title: "first"/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[
			['first', true],
			['article', false],
			['override', false],
		],
		2,
		['title'],
	]);
});

test('an incompatible local layout does not disable imported record reads in the same component', async () => {
	const model = join(dir, 'model.ts');
	const view = join(dir, 'view.ts');
	writeFileSync(
		model,
		`
export interface Row{description:string}
export const rows:Row[]=[{description:"shorten me"}];`
	);
	writeFileSync(
		view,
		`
import {rows} from './model.js';
interface Label{language:string}
const label:Label={language:"en"};
export const publicLabel:{language:string}=label;
export const result=[rows.map(row=>row.description),publicLabel.language];`
	);
	await compile([model, view], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/view.js'), 'utf8');
	assert.doesNotMatch(js, /\.description\b/);
	assert.match(js, /language: "en"/);
	assert.doesNotMatch(
		readFileSync(join(dir, 'modules/model.js'), 'utf8'),
		/description: "shorten me"/
	);
});

test('save-file dictionaries preserve nested values and rest destructuring during prerender', async () => {
	const path = join(dir, 'save.ts');
	writeFileSync(
		path,
		`
interface Deck{eliminatedCards:string[];[key:string]:string|string[]}
interface Stack{lifetimeRemaining:string}
interface Save{decks?:Record<string,Deck>;stacks?:Record<string,Stack>}
const load:(s:string)=>Save=s=>{return JSON.parse(s)};
function write():Save{return {decks:{sample:{eliminatedCards:[]}},stacks:{sample:{lifetimeRemaining:"5"}}}}
function read(deck:Deck){
 const {eliminatedCards,...otherCards}=deck;
 return [eliminatedCards,Object.entries(otherCards)];
}
const save=load('{"decks":{"test":{"eliminatedCards":["gone"],"0":"card"}},"stacks":{"test":{"lifetimeRemaining":"3"}}}');
export const result=[read(save.decks!.test!),save.stacks!.test!.lifetimeRemaining,write().stacks!.sample!.lifetimeRemaining];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/save.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [[['gone'], [['0', 'card']]], '3', '5']);
});

test('chooses shorter property layouts by emitted cost, including shorthand and occupied names', async () => {
	const path = join(dir, 'cost.ts');
	writeFileSync(
		path,
		`
 interface Row{id:number;a:string;xy:number;measurement:number}
 const xy=3,measurement=5;
 const row:Row={id:1,a:"taken",xy,measurement};
 function read({measurement}:Row){return measurement}
 export const result=[row.id,row.a,row.xy,read(row)];`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/cost.js'), 'utf8');
	assert.doesNotMatch(js, /\bid:|\.id\b/);
	assert.doesNotMatch(js, /\.xy\b/);
	assert.match(js, /__tscc\$\d+: xy/);
	assert.match(js, /__tscc\$\d+: measurement/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [1, 'taken', 3, 5]);
	const code =
		'export function read(){const item={id:1,a:2};return item.id+item.a}';
	assert.deepEqual(
		linkedRecords(code).map(e => e.name),
		['__tscc$0', '__tscc$0']
	);
});

test('infers unannotated table fields through indexed returns, overrides and flattened copies', async () => {
	const data = join(dir, 'tables.ts');
	const view = join(dir, 'tables-view.ts');
	writeFileSync(
		data,
		`
 const notes={desk:{title:'Desk',use:'Work'},chair:{title:'Chair',use:'Rest'}} as const;
 interface Note{title:string;use:string}
 export function get(k:keyof typeof notes):Note{return notes[k]}
 export const sizes=[{name:'A',width:1,height:2},{name:'B',width:3,height:4}];
 export const catalog={"box":{"slug":"box","title":"Box"},"cup":{"slug":"cup","title":"Cup"}} as const;
 export const choices=[catalog.box,catalog.cup] as const;
 `
	);
	writeFileSync(
		view,
		`
 import {get,sizes,choices} from './tables.js';
 const rows=sizes.map(v=>({...v,width:v.width*2})).map(v=>[v,{...v,width:v.height,height:v.width}]).flat(1);
 const {title,use}=get('desk');
 export const result=[title,use,rows.map(v=>[v.name,v.width,v.height]),choices.map(v=>v.slug+v.title)];`
	);
	await compile([data, view], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/tables.js'), 'utf8');
	assert.doesNotMatch(js, /\b(title|use|width|height|name|slug)["']?\s*:/);
	const bundle = await build({
		entryPoints: [join(dir, 'modules/tables-view.js')],
		bundle: true,
		write: false,
		format: 'esm',
	});
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(bundle.outputFiles[0]!.contents).toString('base64')
	);
	assert.deepEqual(mod.result, [
		'Desk',
		'Work',
		[
			['A', 2, 2],
			['A', 2, 2],
			['B', 6, 4],
			['B', 4, 6],
		],
		['boxBox', 'cupCup'],
	]);
});

test('independent layouts cannot overwrite same-typed fields when spread together', async () => {
	const path = join(dir, 'combined.ts');
	writeFileSync(
		path,
		`
 interface Insets {inset:number}
 function cuts():Insets{return {inset:4}}
 const frames=[{width:3},{width:8}];
 export const result=frames.map(row=>{
 const full={...row,...cuts(),a:7};
 return [full.width,full.inset,full.a];
 });
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/combined.js'), 'utf8');
	assert.doesNotMatch(js, /\.(width|inset)\b/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[3, 4, 7],
		[8, 4, 7],
	]);
});

test('inferred table keys remain stable through serialization and reflection', async () => {
	const path = join(dir, 'external-table.ts');
	writeFileSync(
		path,
		`
 const records=[{id:1,label:"a"},{id:2,label:"b"}];
 const notes={box:{title:'Box'},cup:{title:'Cup'}} as const;
 export const result=[records.map(x=>x.id+x.label),JSON.stringify(records),notes.box.title,Object.keys(notes.cup)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/external-table.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		['1a', '2b'],
		'[{"id":1,"label":"a"},{"id":2,"label":"b"}]',
		'Box',
		['title'],
	]);
});

test('collection callbacks outside the program can observe inferred rows', async () => {
	const path = join(dir, 'callback-boundary.ts');
	writeFileSync(
		path,
		`
 const items=[{id:1,title:"a"},{id:2,title:"b"}];
 export const result=[items.map(x=>x.id+x.title),items.map(Object.keys)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/callback-boundary.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		['1a', '2b'],
		[
			['id', 'title'],
			['id', 'title'],
		],
	]);
});

test('nested records follow property aliases, destructuring and callback projections', async () => {
	const path = join(dir, 'nested-projections.ts');
	writeFileSync(
		path,
		`
 function nested(flag:boolean){
 const box=flag?{rows:[{payload:{longValue:3},wire:{publicName:"red"}}]}:
 {rows:[{payload:{longValue:4},wire:{publicName:"blue"}}]};
 const {rows:items}=box;
 return items.map(({payload,wire})=>[payload.longValue,JSON.stringify(wire)]);
 }
 export const result=[nested(true),nested(false)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/nested-projections.js'), 'utf8');
	assert.doesNotMatch(js, /\.longValue|longValue:/);
	assert.match(js, /publicName:/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[[3, '{"publicName":"red"}']],
		[[4, '{"publicName":"blue"}']],
	]);
});

test('a container escape reaches nested aliases and array elements', async () => {
	const path = join(dir, 'nested-boundary.ts');
	writeFileSync(
		path,
		`
 export function get(value:number){
 const item={longValue:value};
 const table={items:[{child:item}]};
 const alias=table.items;
 return [alias[0]!.child.longValue,JSON.stringify(table)];
 }
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/nested-boundary.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.get(7), [7, '{"items":[{"child":{"longValue":7}}]}']);
});

test('quoted keys, defaults and static presence checks share a layout without changing function names', async () => {
	const path = join(dir, 'quoted.ts');
	writeFileSync(
		path,
		`
 function read(row={"display-name":"default",renderText:()=>1}){
 if(!("display-name" in row))throw Error('missing');
 return [row['display-name'],row.renderText.name];
 }
 export const result=[read(),read({"display-name":"second",renderText:()=>2})];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/quoted.js'), 'utf8');
	assert.doesNotMatch(js, /display-name/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		['default', 'renderText'],
		['second', 'renderText'],
	]);
});

test('dynamic dictionary keys stay stable while their selected rows shrink', async () => {
	const path = join(dir, 'dictionary-flow.ts');
	writeFileSync(
		path,
		`
 const red={longValue:1},blue={longValue:2};
 const palette={red,blue};
 function select(key:keyof typeof palette){return palette[key].longValue}
 export type Result=ReturnType<typeof select>;
 export const result=[select("red"),select("blue")];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/dictionary-flow.js'), 'utf8');
	assert.doesNotMatch(js, /longValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [1, 2]);
});

test('inserted, sliced and flattened rows agree with fallback layouts', async () => {
	const path = join(dir, 'array-flow.ts');
	writeFileSync(
		path,
		`
 function collect(){
 const rows=[{distanceValue:2}];
 rows.push({distanceValue:3});
 const nested=rows.slice().flatMap(row=>[row]);
 const last=nested.pop()??{distanceValue:4};
 return [nested[0]!.distanceValue,last.distanceValue];
 }
 export const result=collect();
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/array-flow.js'), 'utf8');
	assert.doesNotMatch(js, /distanceValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [2, 3]);
});

test('a typed array adopts an earlier literal without colliding with its other keys', async () => {
	const path = join(dir, 'adopt-flow.ts');
	writeFileSync(
		path,
		`
 interface Link { destinationPath:string }
 const about={a:7,destinationPath:"about"};
 const links:Link[]=[about,{destinationPath:"home"}];
 export const result=[about.a,...links.map(link=>link.destinationPath)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/adopt-flow.js'), 'utf8');
	assert.doesNotMatch(js, /destinationPath/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [7, 'about', 'home']);
});

test('every literal in a sorted array receives the declared result layout', async () => {
	const path = join(dir, 'sorted-flow.ts');
	writeFileSync(
		path,
		`
 interface Section { sectionPriority:number }
 function compare(x:Section,y:Section){return x.sectionPriority-y.sectionPriority}
 function cv():readonly Section[]{
 return [{sectionPriority:3},{sectionPriority:1},{sectionPriority:2}].sort(compare);
 }
 export const result=cv().map(x=>x.sectionPriority);
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/sorted-flow.js'), 'utf8');
	assert.doesNotMatch(js, /sectionPriority/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [1, 2, 3]);
});

test('enumeration exposes dictionary keys and serialization exposes selected values', async () => {
	const path = join(dir, 'enumerate-flow.ts');
	writeFileSync(
		path,
		`
 const options={first:{internalValue:3},second:{internalValue:4}};
 const entries={first:{publicValue:5},second:{publicValue:6}};
 function send(key:keyof typeof entries){return JSON.stringify(entries[key])}
 export const result=[Object.keys(options),Object.values(options).map(x=>x.internalValue),send("first"),entries.second.publicValue];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/enumerate-flow.js'), 'utf8');
	assert.doesNotMatch(js, /internalValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		['first', 'second'],
		[3, 4],
		'{"publicValue":5}',
		6,
	]);
});

test('optional fields on inferred dictionary rows follow the declared return type', async () => {
	const path = join(dir, 'optional-dictionary.ts');
	writeFileSync(
		path,
		`
 interface Note{visibleTitle:string;optionalReference?:string}
 const notes={red:{visibleTitle:"a",optionalReference:"link"},blue:{visibleTitle:"b"}} as const;
 function read(key:keyof typeof notes):Note{return notes[key]}
 export const result=[read('red').optionalReference,read('blue').optionalReference];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(
		join(dir, 'modules/optional-dictionary.js'),
		'utf8'
	);
	assert.doesNotMatch(js, /optionalReference/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, ['link', undefined]);
});

test('array writes and reassigned aliases share the original row layout', async () => {
	const path = join(dir, 'array-write.ts');
	writeFileSync(
		path,
		`
 function sample(){
 let entry={measurementValue:2};
 const rows=[entry];
 rows[0]={measurementValue:3};
 entry=rows[0]!;
 return entry.measurementValue;
 }
 export const result=sample();
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/array-write.js'), 'utf8');
	assert.doesNotMatch(js, /measurementValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.result, 3);
});

test('async parameters follow local aliases but a returned Promise can expose its contents', async () => {
	const path = join(dir, 'async-flow.ts');
	writeFileSync(
		path,
		`
 async function read(item:{measurementValue:number}|null){
   if(!item) return 0;
   const alias=item&&item;
   return alias===item ? (alias!).measurementValue : 0;
 }
 async function publish(row:{publicValue:number}){return row}
 export const result=Promise.all([read({measurementValue:5}),publish({publicValue:6}).then(row=>JSON.stringify(row))]);
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/async-flow.js'), 'utf8');
	assert.doesNotMatch(js, /\.measurementValue|measurementValue:/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(await mod.result, [5, '{"publicValue":6}']);
});

test('a later contextual use keeps spread overrides on the same key', async () => {
	const path = join(dir, 'spread-context.ts');
	writeFileSync(
		path,
		`
 interface Movement{forwardSpeed:number;jumpRequested:boolean}
 function initial(){return {forwardSpeed:1,jumpRequested:false}}
 function step(input:Movement){return [input.forwardSpeed,input.jumpRequested]}
 const input={...initial(),jumpRequested:true};
 export const result=step(input);
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/spread-context.js'), 'utf8');
	assert.doesNotMatch(
		js,
		/jumpRequested\s*:\s*false|jumpRequested\s*:\s*true/
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [1, true]);
});

test('native Map links inserted values to lookups, iteration and escapes', async () => {
	const path = join(dir, 'map-flow.ts');
	writeFileSync(
		path,
		`
 function run(){
 const map=new Map<string,{internalCount:number}>();
 let row=map.get("first");
 if(!row){row={internalCount:4};map.set("first",row)}
 const values=[...map.values()].map(x=>x.internalCount);
 const wire=new Map<string,{publicCount:number}>();
 wire.set("second",{publicCount:7});
 const entries=new Map<string,{exportedValue:string}>();
 entries.set('key',{exportedValue:"yes"});
 return [map.get("first")!.internalCount,values,JSON.stringify(wire.get("second")),JSON.stringify([...entries])];
 }
 export const result=run();
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/map-flow.js'), 'utf8');
	assert.doesNotMatch(js, /\.internalCount|internalCount:\s*4/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		4,
		[4],
		'{"publicCount":7}',
		'[["key",{"exportedValue":"yes"}]]',
	]);
});

test('receiver-independent methods shorten through call-only bindings and preserve observed names', async () => {
	const path = join(dir, 'methods.ts');
	writeFileSync(
		path,
		`
 function create(n:number){
 function incrementValue(){n++}
 return {incrementValue,readCurrent(){return n},get currentValue(){return n},inspectName(){return n},readDetached(){return n},keptDetached(){return n}};
 }
 const counter=create(3);
 counter.incrementValue();
 const {readDetached: read, keptDetached} = counter;
 export const result=[counter.readCurrent(),counter.currentValue,counter.inspectName.name,read(),keptDetached.name];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/methods.js'), 'utf8');
	assert.doesNotMatch(
		js,
		/\.incrementValue|\.readCurrent|\.currentValue|readDetached/
	);
	// The method's annotation and the replacement identifier start
	// at the same offset. Its body must map to the original method.
	const map = readFileSync(join(dir, 'modules/methods.js.map'), 'utf8');
	await SourceMapConsumer.with(map, null, consumer => {
		const lines = js.split('\n');
		const line = lines.findIndex(text => text.includes('return n;'));
		assert.ok(line >= 0);
		const pos = consumer.originalPositionFor({
			line: line + 1,
			column: lines[line]!.indexOf('return n;'),
		});
		assert.ok(pos.line);
		assert.ok(pos.column !== null);
		const original = readFileSync(path, 'utf8').split('\n')[pos.line - 1]!;
		assert.equal(original.slice(pos.column, pos.column + 8), 'return n');
	});
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [4, 4, 'inspectName', 4, 'keptDetached']);
});

test('receiver escapes through methods and getters retain sibling names', async () => {
	const path = join(dir, 'receiver.ts');
	writeFileSync(
		path,
		`
 const first={publicValue:3,describeRecord(){return JSON.stringify(this)}};
 const second={publicValue:4,get description(){return Object.keys(this)}};
 export const result=[first.publicValue,first.describeRecord(),second.publicValue,second.description];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/receiver.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		3,
		'{"publicValue":3}',
		4,
		['publicValue', 'description'],
	]);
});

test('empty spreads, optional inputs and copied arrays preserve the row identity', async () => {
	const path = join(dir, 'optional-rows.ts');
	writeFileSync(
		path,
		`
 function read(row?:{sampleCount:number}){return row?.sampleCount}
 function run(flag:boolean){
 const rows=[{sampleCount:1}];
 const next=Array.from(rows).concat([{sampleCount:2}]);
 rows.length=0;
 const item=flag?next[1]:undefined;
 const box={...(flag?{extraValue:7}:{})};
 return [read(item),read(),box.extraValue];
 }
 export const result=[run(true),run(false)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/optional-rows.js'), 'utf8');
	assert.doesNotMatch(js, /\.sampleCount|\.extraValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[2, undefined, 7],
		[undefined, undefined, undefined],
	]);
});

test('tuple destructuring isolates private positions but dynamic selection can expose either position', async () => {
	const path = join(dir, 'tuple-positions.ts');
	writeFileSync(
		path,
		`
 function sample(index:0|1){
 const pairs=[[{internalValue:1},{publicValue:2}],[{internalValue:3},{publicValue:4}]] as const;
 const mixed=[{firstPublic:5},{secondPublic:6}] as const;
 const [left,right]=mixed;
 return [pairs.map(([item,wire])=>[item.internalValue,JSON.stringify(wire)]),left.firstPublic,right.secondPublic,JSON.stringify(mixed[index])];
 }
 export const result=[sample(0),sample(1)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/tuple-positions.js'), 'utf8');
	assert.doesNotMatch(js, /\.internalValue|internalValue:\s*[13]/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	const values = [
		[1, '{"publicValue":2}'],
		[3, '{"publicValue":4}'],
	];
	assert.deepEqual(mod.result, [
		[values, 5, 6, '{"firstPublic":5}'],
		[values, 5, 6, '{"secondPublic":6}'],
	]);
});

test('mixed literal arrays retain boxed string properties', async () => {
	const path = join(dir, 'mixed-literals.ts');
	writeFileSync(
		path,
		`
 const rows=["hello",{length:7,privateValue:3}];
 export const result=rows.map(row=>[row.length,typeof row==="string"?undefined:row.privateValue]);
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/mixed-literals.js'), 'utf8');
	assert.doesNotMatch(js, /\.privateValue|privateValue:\s*3/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[5, undefined],
		[7, 3],
	]);
});

test('higher-order helpers link callback parameters and results but expose stored callbacks', async () => {
	const path = join(dir, 'closures.ts');
	writeFileSync(
		path,
		`
 function transform<T,U>(item:T,fn:(x:T)=>U){return fn(item)}
 const one=transform({sourceCount:3},x=>({resultCount:x.sourceCount+1}));
 const two=transform({sourceCount:7},x=>({resultCount:x.sourceCount+2}));
 function store(fn:(row:{wireName:string})=>string){return fn}
 const cb=store(x=>JSON.stringify(x));
 export const result=[one.resultCount,two.resultCount,cb({wireName:"ok"})];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/closures.js'), 'utf8');
	assert.doesNotMatch(js, /\.sourceCount|\.resultCount/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [4, 9, '{"wireName":"ok"}']);
});

test('set iteration, map constructor entries and late bindings connect across qualified type queries', async () => {
	const path = join(dir, 'collections.ts');
	writeFileSync(
		path,
		`
 function run(){
 let chosen:{selectedCount:number}|undefined;
 const active=new Set<{selectedCount:number}>();
 active.add({selectedCount:5});
 for(const row of active){chosen=row}
 const lookup=new Map([["x",{selectedCount:7}]] as const);
 const result={privateSelection:lookup.get("x")!};
 type Value=typeof result.privateSelection.selectedCount;
 return [chosen?.selectedCount,result.privateSelection.selectedCount] as Value[];
 }
 export const result=run();
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/collections.js'), 'utf8');
	assert.doesNotMatch(js, /\.selectedCount|\.privateSelection/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [5, 7]);
});

test('object rest preserves wire names and nested destructuring follows the source layout', async () => {
	const path = join(dir, 'rest-flow.ts');
	writeFileSync(
		path,
		`
 function run(){
 const box={envelope:{privateValue:5}};
 const {envelope:{privateValue:value}}=box;
 const {removed,...wire}={removed:true,publicValue:4};
 return [value,removed,wire.publicValue,JSON.stringify(wire)];
 }
 export const result=run();
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/rest-flow.js'), 'utf8');
	assert.doesNotMatch(js, /privateValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [5, true, 4, '{"publicValue":4}']);
});

test('anonymous parameter layouts reach earlier array insertions and spread producers', async () => {
	const path = join(dir, 'inferred-edges.ts');
	writeFileSync(
		path,
		`
 function seed(){return {x:1,halfWidth:2}}
 function seats(){const entries=[seed()];entries.push({x:3,halfWidth:4});return entries}
 const extras=[{x:5,halfWidth:6},{x:7,halfWidth:8}];
 function read(piece:{x:number;halfWidth:number}){return piece.x+piece.halfWidth}
 function aggregate(rows:ReturnType<typeof seats>){return rows.map(row=>read(row))}
 export const result=aggregate([...extras,...seats(),{x:9,halfWidth:10}]);
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/inferred-edges.js'), 'utf8');
	assert.doesNotMatch(js, /\.halfWidth|halfWidth:\s*\d/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [11, 15, 3, 7, 19]);
});

test('a mismatched imported argument rolls back its model without disabling sibling layouts', async () => {
	const model = join(dir, 'peer-layouts.ts'),
		view = join(dir, 'peer-view.ts');
	writeFileSync(
		model,
		`
 export interface Option{languageName:string}
 export const defaultOption:Option={languageName:"default"};
 export function readOption(option:Option){return option.languageName}
 export interface Row{rowDescription:string}
 export const rows:Row[]=[{rowDescription:"keep short"}];
 `
	);
	writeFileSync(
		view,
		`
 import {readOption,rows} from './peer-layouts.js';
 class Legacy{languageName="legacy"}
 const legacy=new Legacy();
 export const result=[rows.map(row=>row.rowDescription),readOption(legacy)];
 `
	);
	await compile([model, view], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/peer-layouts.js'), 'utf8');
	assert.match(js, /\.languageName/);
	assert.doesNotMatch(js, /rowDescription: "keep short"/);
	const consumer = readFileSync(join(dir, 'modules/peer-view.js'), 'utf8');
	assert.doesNotMatch(consumer, /\.rowDescription/);
});

test('late field writes link replacements and protect values observed by setters', async () => {
	const path = join(dir, 'assignment-flow.ts');
	writeFileSync(
		path,
		`
 function run(){
 const box={currentValue:{measurementValue:1}};
 box.currentValue={measurementValue:2};
 const alias=box.currentValue;
 const state:{readings?:{privateReading:number}[]}={};
 (state.readings??=[]).push({privateReading:3});
 let sent='';
 const sink={set payload(item:{publicKey:string}){sent=JSON.stringify(item)}};
 const value={publicKey:'red'};
 sink.payload=value;
 return [alias.measurementValue,state.readings[0]!.privateReading,value.publicKey,sent];
 }
 export const result=run();
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/assignment-flow.js'), 'utf8');
	assert.doesNotMatch(js, /\.measurementValue|\.privateReading/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [2, 3, 'red', '{"publicKey":"red"}']);
});

test('constructors observe arguments but not the records carrying them', async () => {
	const path = join(dir, 'constructor-fields.ts');
	writeFileSync(
		path,
		`
	class Consumer {
		result: string;
		constructor(input: unknown) { this.result=JSON.stringify(input); }
	}
	function run() {
		const box={transportPayload:{publicName:42},localCount:3};
		const result=new Consumer((box satisfies object).transportPayload);
		return [result.result,(box as typeof box).localCount];
	}
	export const result=run();
	`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/constructor-fields.js'), 'utf8');
	assert.doesNotMatch(js, /\.transportPayload|\.localCount/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, ['{"publicName":42}', 3]);
});

test('React refs keep current public and propagate escapes to stored records', async () => {
	const path = join(dir, 'refs.ts');
	const react = join(dir, 'react.d.ts');
	writeFileSync(
		react,
		`declare module "react" {export function useRef<T>(value:T):{current:T}}`
	);
	writeFileSync(
		path,
		`
	import {useRef as ref} from "react";
	interface Pose {longCoordinate:number}
	interface Public {externalCoordinate:number}
	export const init:Pose={longCoordinate:9};
	function run(){
		const currentPose=ref<Pose>(init);
		const publicInit:Public={externalCoordinate:11};
		const publicPose=ref<Public>(publicInit);
		currentPose.current={...currentPose.current,longCoordinate:10};
		const cell=ref({privateCounter:1});
		cell.current={privateCounter:2};
		const external=ref({publicCounter:3});
		external.current={publicCounter:4};
		function shadow(ref: (o:unknown)=>string) {return ref({reportedCounter:5})}
		return [cell.current.privateCounter,currentPose.current.longCoordinate,JSON.stringify(publicPose),JSON.stringify(external),shadow(JSON.stringify)];
	}
	export const result=run();
	`
	);
	await compile([path, react], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/refs.js'), 'utf8');
	assert.doesNotMatch(js, /privateCounter|longCoordinate/);
	assert.match(js, /\.current/);
	const body = js.replace(
		/import[^;]+from ['"]react['"];/,
		'const ref=current=>({current});'
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(body).toString('base64')
	);
	assert.deepEqual(mod.result, [
		2,
		10,
		'{"current":{"externalCoordinate":11}}',
		'{"current":{"publicCounter":4}}',
		'{"reportedCounter":5}',
	]);
});

test('generic callback forwarding separates call sites and rejects inspected values', async () => {
	const path = join(dir, 'wrappers.ts');
	writeFileSync(
		path,
		`
	function run(){
		function record<T>(build:()=>T){
			try{return build()} finally {void 0}
		}
		function inspect<T>(build:()=>T){
			const item=build(); return JSON.stringify(item)
		}
		const {record:wrap}={record};
		const internal=wrap(()=>({privateDimension:5}));
		const external=wrap(()=>({publicDimension:8}));
		return [internal.privateDimension,JSON.stringify(external),inspect(()=>({observedDimension:3}))];
	}
	export const result=run();
	`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/wrappers.js'), 'utf8');
	assert.doesNotMatch(js, /privateDimension/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		5,
		'{"publicDimension":8}',
		'{"observedDimension":3}',
	]);
});

test('enumerating typed dictionaries protects dictionary keys and tracks their values', async () => {
	const path = join(dir, 'enumeration.ts');
	writeFileSync(
		path,
		`
	interface Row { privateDescription:string }
	interface PublicRow { publicDescription:string }
	function run() {
		const rows:Record<string,Row>={summer:{privateDescription:'warm'},winter:{privateDescription:'cold'}};
		const output:Record<string,PublicRow>={spring:{publicDescription:'mild'}};
		return [Object.keys(rows), Object.values(rows).map(row=>row.privateDescription),JSON.stringify(Object.values(output))];
	}
	export const result=run();
	`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/enumeration.js'), 'utf8');
	assert.doesNotMatch(js, /\.privateDescription/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		['summer', 'winter'],
		['warm', 'cold'],
		'[{"publicDescription":"mild"}]',
	]);
});

test('nested interface rows track optional details through dictionary iteration', async () => {
	const path = join(dir, 'detail-rows.ts');
	writeFileSync(
		path,
		`
	interface Hero { date?: { readonly sourceBasis: string; readonly isoDate: string } }
	interface Wire { date?: { readonly publicBasis: string } }
	async function load(list: Record<string, Hero>){
		return Promise.all([...new Set(Object.values(list))].map(async hero=>({date:hero.date})));
	}
	async function run(){
		const list: Record<string, Hero>={winter:{date:{sourceBasis:"Archive",isoDate:"2017"}},summer:{}};
		const payload:Wire={date:{publicBasis:"Published"}};
		const [, prints, published] = await Promise.all([42,load(list),Promise.resolve(payload)]);
		return [prints.map(({date})=>date?.sourceBasis),JSON.stringify(published)];
	}
	export const result=run();
	`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/detail-rows.js'), 'utf8');
	assert.doesNotMatch(js, /\.sourceBasis/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(await mod.result, [
		['Archive', undefined],
		'{"date":{"publicBasis":"Published"}}',
	]);
});

test('spread results follow destructured local functions through intermediate returns', async () => {
	const path = join(dir, 'surface-results.ts');
	writeFileSync(
		path,
		`
 // Force a validation retry in the same source as the inferred rows.
 interface LegacyOption {languageName:string}
 const defaultOption:LegacyOption={languageName:'default'};
 class Legacy {languageName='legacy'}
 function consume(x:LegacyOption){return x.languageName;}
 export const fallback=[consume(new Legacy()),consume(defaultOption)];
 function scene() {
	function deck(x:number){if(x===1)return {surfaceHeight:1,floorMaterial:'wood'};}
	function garden(x:number){
		const found=deck(x);
		if(found) return found;
		return {surfaceHeight:2,floorMaterial:'stone'};
	}
	return {garden};
 }
 function run(x:number){
	const {garden:surfaceAt}=scene();
	function footing(){
		if(!x)return {surfaceHeight:0,floorMaterial:'rug',outdoors:false} as const;
		return {...surfaceAt(x),outdoors:true};
	}
	const floor=footing();
	return [floor.surfaceHeight,floor.floorMaterial,floor.outdoors];
 }
 function wire(){
	function source(){return {publicName:"grass"}}
	function copy(){return {...source(),moreData:1}}
	return JSON.stringify(copy());
 }
 export const result=[run(0),run(1),run(2),wire()];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/surface-results.js'), 'utf8');
	assert.match(js, /\.languageName/);
	assert.doesNotMatch(js, /\.surfaceHeight|\.floorMaterial|\.outdoors/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[0, 'rug', false],
		[1, 'wood', true],
		[2, 'stone', true],
		'{"publicName":"grass","moreData":1}',
	]);
});

test('array builders own inline fields and copy overrides without renaming foreign inputs', async () => {
	const path = join(dir, 'local-rows.ts');
	writeFileSync(
		path,
		`
	type Label={publicText:string;a:number};
	function project(label:Label) {
		const rows:(Label & {halfWidth:number})[]=[];
		const halfWidth=5;
		rows.push({...label,halfWidth});
		const guides:{descriptionText:string;guidePath:string}[]=[];
		guides.push({descriptionText:'entry',guidePath:'M1'});
		const copies=guides.map(g=>({...g,guidePath:g.guidePath+'L2'}));
		return [rows[0]!.halfWidth,rows[0]!.a,copies[0]!.guidePath,copies[0]!.descriptionText,JSON.stringify(label)];
	}
	export const result=project({publicText:'street',a:3});
	`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/local-rows.js'), 'utf8');
	assert.doesNotMatch(js, /\.halfWidth|\.guidePath|\.descriptionText/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		5,
		3,
		'M1L2',
		'entry',
		'{"publicText":"street","a":3}',
	]);
});

test('iterating projected rows can rename a new field while preserving spread inputs and escaping copies', async () => {
	const path = join(dir, 'projection.ts');
	writeFileSync(
		path,
		`
	function run(rows:{publicName:string;a:number}[]) {
		const projected=rows.map(p=>({...p,finalIndex:p.a+1}));
		const visible=rows.map(p=>({...p,reportedIndex:p.a+2}));
		let total=0;
		for(const row of projected)total+=row.finalIndex+row.a;
		for(const row of visible)total+=row.reportedIndex;
		return [total,JSON.stringify(rows),JSON.stringify(visible)];
	}
	export const result=run([{publicName:'beam',a:5}]);
	`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/projection.js'), 'utf8');
	assert.doesNotMatch(js, /\.finalIndex/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		18,
		'[{"publicName":"beam","a":5}]',
		'[{"publicName":"beam","a":5,"reportedIndex":7}]',
	]);
});

test('finite key loops follow a shared layout and keep keys observed as values', async () => {
	const path = join(dir, 'key-loop.ts');
	writeFileSync(
		path,
		`
	interface Climate {temperatureValue:number;phaseValue:number;externalName:number}
	function run(){
		const from:Climate={temperatureValue:5,phaseValue:9,externalName:1};
		const to:Climate={temperatureValue:3,phaseValue:4,externalName:7};
		for(const k of ['temperatureValue','phaseValue'] as const)to[k]+=from[k];
		let text='';
		for(const k of ['externalName'] as const) text += k + to[k];
		return [to.temperatureValue,to.phaseValue,text];
	}
	export const result=run();
	`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/key-loop.js'), 'utf8');
	assert.doesNotMatch(js, /['".](temperatureValue|phaseValue)/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [8, 13, 'externalName7']);
});

test('a state setter forwarded through a local helper retains typed rows unless a second caller observes them', async () => {
	const path = join(dir, 'state-consumer.ts'),
		react = join(dir, 'state-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react' { export function useState<T>(init:()=>T):[T,(next:T)=>void] }`
	);
	writeFileSync(
		path,
		`
 import {useState} from 'react';
 function source(){const rows:{longGuidePath:string}[]=[];rows.push({longGuidePath:'M1'});return {rows};}
 function other(){const rows:{publicGuidePath:string}[]=[];rows.push({publicGuidePath:'M2'});return {rows};}
 function load(publish:(next:ReturnType<typeof source>)=>void){publish(source());}
 function share(publish:(next:ReturnType<typeof other>)=>void){publish(other());}
 function view(){
 const [a,setA]=useState(()=>source());const [b,setB]=useState(()=>other());
 load(setA);share(setB);let visible='';
 share(x=>{visible=JSON.stringify(x)});
 return [a.rows[0]!.longGuidePath,b.rows[0]!.publicGuidePath,visible];
 }
 export const result=view();
 `
	);
	await compile([path, react], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/state-consumer.js'), 'utf8');
	assert.doesNotMatch(js, /\.longGuidePath/);
	const body = js.replace(
		/import[^;]+from ['"]react['"];/,
		'const useState=init=>[init(),()=>{}];'
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(body).toString('base64')
	);
	assert.deepEqual(mod.result, [
		'M1',
		'M2',
		'{"rows":[{"publicGuidePath":"M2"}]}',
	]);
});

test('memo factories forward their results and dependency comparison does not expose object fields', async () => {
	const path = join(dir, 'memo-factory.ts'),
		react = join(dir, 'memo-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react' {export function useMemo<T>(fn:()=>T,deps:unknown[]):T;export function useEffect(fn:()=>void,deps:unknown[]):void}`
	);
	writeFileSync(
		path,
		`
 import {useMemo as memo,useEffect} from 'react';
 function view(){
 const input={readingValue:9};
 const local=memo(()=>({computedValue:input.readingValue+1}),[input]);
 const wire=memo(()=>({publicValue:local.computedValue+1}),[local]);
 useEffect(()=>{},[input,local]);
 return [local.computedValue,JSON.stringify(wire)];
 }
 export const result=view();
 `
	);
	await compile([path, react], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/memo-factory.js'), 'utf8');
	assert.doesNotMatch(js, /\.(readingValue|computedValue)/);
	const body = js.replace(
		/import[^;]+from ['"]react['"];/,
		'const memo=fn=>fn(),useEffect=()=>{};'
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(body).toString('base64')
	);
	assert.deepEqual(mod.result, [10, '{"publicValue":11}']);
});

test('forwarded callbacks accept exact local implementations and retain externally observed keys', async () => {
	const path = join(dir, 'callback-input.ts');
	writeFileSync(
		path,
		`
	interface Reading { variant:"reading"; internalMeasurement:number }
	interface Alarm { variant:"alarm"; alarmThreshold:number }
	type Sample = Reading | Alarm;
	function report(sink:(row:Sample)=>number, flag:boolean){
		const sample:Sample=flag?{variant:"reading",internalMeasurement:8}:{variant:"alarm",alarmThreshold:11};
		return sink(sample);
	}
	function readSample(row:Sample){
		return row.variant==="alarm"?row.alarmThreshold:row.internalMeasurement;
	}
	interface Published { reportedMeasurement:number }
	function deliver(sink:(row:Reading)=>number){const r:Reading={variant:"reading",internalMeasurement:7}; return sink(r)}
	function publish(sink:(row:Published)=>string){const r:Published={reportedMeasurement:9}; return sink(r)}
	function consumer(row:Reading){return row.internalMeasurement}
	function sender(row:Published){return JSON.stringify(row)}
	const panel={consumer,sender};
	export const result=[deliver(panel.consumer),publish(panel.sender),report(readSample,false)];
	`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/callback-input.js'), 'utf8');
	assert.doesNotMatch(js, /\.(internalMeasurement|alarmThreshold)/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [7, '{"reportedMeasurement":9}', 11]);
});

test('mapped extension rows adopt the declared array result through the callback', async () => {
	const path = join(dir, 'bucket-map.ts');
	writeFileSync(
		path,
		`
 interface Day{dateKey:string}
 interface Bucket extends Day{pendingEvents:readonly number[]}
 function build(days:readonly Day[]):readonly Bucket[]{
	return days.map(day=>({...day,pendingEvents:[2]}));
 }
 function render(rows:readonly Bucket[]){return rows.map(row=>row.pendingEvents.length)}
 const source=[{dateKey:'monday'}];
 export const result=[render(build(source)),JSON.stringify(source)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/bucket-map.js'), 'utf8');
	assert.doesNotMatch(js, /\.pendingEvents/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [[1], '[{"dateKey":"monday"}]']);
});

test('local JSX consumers adopt mapped shorthand records through memoization', async () => {
	const path = join(dir, 'typed-props.tsx'),
		react = join(dir, 'props-react.d.ts'),
		cfg = join(dir, 'jsxconfig.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		react,
		`declare module 'react' {export function useMemo<T>(run:()=>T,deps:unknown[]):T}`
	);
	writeFileSync(
		path,
		`
 import {useMemo} from 'react';
 const React={createElement(fn:(props:unknown)=>unknown,props:unknown){return fn(props)}};
 interface Placement {markerName:string; x:number}
 function Chart({placements}:{placements:Placement[]}){return useMemo(()=>placements[0]!.markerName,[placements])}
 function point(){return {x:1}}
 function View(){
 const spots=useMemo(()=>['Mars'].map(markerName=>({markerName,...point()})),[]);
 return <Chart placements={spots}/>;
 }
 function Spread({publicLabel}:{publicLabel:string}){return publicLabel}
 function Indirect({readableName}:{readableName:string}){return readableName}
 function Private({children,description,a}:{children:string;description:string;a:string}){return [children,description,a]}
 const alias=Indirect;
 const fromOutside=JSON.parse('{"publicLabel":"outside"}');
 export const checks=[<Spread publicLabel="first"/>,<Spread {...fromOutside}/>,
   <Indirect readableName="direct"/>,alias({readableName:"other"}),
   <Private children="inside" description="value" a="reserved"/>];
 export const result=View();
 `
	);
	await compile([path, react], cfg, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/typed-props.js'), 'utf8');
	assert.doesNotMatch(js, /\.markerName|\b(placements|description)\s*:/);
	assert.match(js, /children: "inside"/);
	assert.match(js, /publicLabel: "first"/);
	assert.match(js, /readableName: "direct"/);
	const body = js.replace(
		/import[^;]+from ['"]react['"];/,
		'const useMemo=fn=>fn();'
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(body).toString('base64')
	);
	assert.deepEqual(mod.checks, [
		'first',
		'outside',
		'direct',
		'other',
		['inside', 'value', 'reserved'],
	]);
	assert.equal(mod.result, 'Mars');
});

test('trailing spreads reserve every local producer key including optional overrides', async () => {
	const path = join(dir, 'trailing.ts');
	writeFileSync(
		path,
		`
 function project(x:number){return {a:x,b:x*2};}
 function point(x:number){return project(x)}
 function override(x:number){if(x)return {captionText:'replaced'};return {x};}
 function render(flag:boolean){
 const labels=flag?['first'].map((captionText,i)=>({captionText,longitude:i+3,...point(i)})):[];
 const replaced=['old'].map((captionText,i)=>({captionText,...override(i+1)}));
 return [labels.map(({captionText,longitude,a})=>[captionText,longitude,a]),replaced[0]!.captionText];
 }
 export const result=render(true);
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/trailing.js'), 'utf8');
	assert.doesNotMatch(js, /\blongitude:/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [[['first', 3, 0]], 'replaced']);
});

test('a projected array argument preserves independent fields on the wider input', async () => {
	const model = join(dir, 'model.ts');
	const view = join(dir, 'view.ts');
	writeFileSync(
		model,
		`
export interface Point {markerName:string}
export function rows() {
  const items: {description:string; durationMinutes:number}[] = [];
  items.push({description:"shared",durationMinutes:42});
  return items;
}
export function read(items:{description:string}[]) {return items[0]?.description;}`
	);
	writeFileSync(
		view,
		`
import {read,rows,type Point} from './model.js';
const markerName='Mars';
const point:Point={markerName};
const list=rows();
export const result=[read(list),list[0]?.durationMinutes,point.markerName];`
	);
	await compile([model, view], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/model.js'), 'utf8');
	assert.doesNotMatch(js, /durationMinutes:/);
	assert.doesNotMatch(
		readFileSync(join(dir, 'modules/view.js'), 'utf8'),
		/\.(durationMinutes|markerName)\b/
	);
});

test('nested optional records share keys through dictionary lookups and branch selection', async () => {
	const path = join(dir, 'references.ts');
	writeFileSync(
		path,
		`
interface Note {
  primary?: {captionText:string; destinationURL:string};
  secondary?: {captionText:string; destinationURL:string};
}
interface Entry {
  link?: {captionText:string; destinationURL:string} | undefined;
}
const external={captionText:"outside",destinationURL:"two"};
const notes={
  seat:{primary:{captionText:"inside",destinationURL:"one"}, secondary:external},
  table:{primary:{captionText:"other",destinationURL:"three"}}
} as const;
function lookup(key:keyof typeof notes):Note{return notes[key]}
function entry(first:boolean): Entry {
  const {primary,secondary}=lookup("seat");
  const entries:Entry[]=[first].map(flag=>({link:flag?primary:secondary}));
  return entries[0]!;
}
function render(item:Entry){
  if (!item.link) return;
  const {captionText,destinationURL}=item.link;
  return [captionText,destinationURL];
}
interface Wire { payload?: { wireProperty: string } }
const publicRows={first:{payload:{wireProperty:"sent"}}} as const;
function message(key:keyof typeof publicRows):Wire{return publicRows[key]}
export const published=JSON.stringify(message("first").payload);
export const result=[render(entry(true)),render(entry(false))];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/references.js'), 'utf8');
	assert.doesNotMatch(js, /\b(captionText|destinationURL): "/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.published, '{"wireProperty":"sent"}');
	assert.deepEqual(mod.result, [
		['inside', 'one'],
		['outside', 'two'],
	]);
});

test('fixed tuple spreads do not expose independent arguments on either side', async () => {
	const path = join(dir, 'viewport.ts');
	writeFileSync(
		path,
		`
const viewport = [640,460] as const;
function lens(before:{nearDepth:number}, w:number,h:number,options:{focalScale:number}){
 return [before.nearDepth,w,h,options.focalScale];
}
export const result=lens({nearDepth:2},...viewport,{focalScale:7});
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/viewport.js'), 'utf8');
	assert.doesNotMatch(js, /\.(nearDepth|focalScale)\b/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [2, 640, 460, 7]);
});

test('a previous-frame comparison can shorten records but a reported snapshot retains wire keys', async () => {
	const path = join(dir, 'snapshots.ts');
	writeFileSync(
		path,
		`
interface Lens { focalScale:number }
interface Wire { wireValue:number }
function create(){
 let previous="";
 return (scale:number)=>{
  const lens:Lens={focalScale:scale};
  const next=JSON.stringify([lens]);
  const changed=previous!==next;
  previous=next;
  const wire:Wire={wireValue:lens.focalScale};
  const output=JSON.stringify([wire]);
  return [changed,output];
 };
}
const frame=create();
export const result=[frame(1),frame(1),frame(2)];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/snapshots.js'), 'utf8');
	assert.doesNotMatch(js, /\.focalScale/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[true, '[{"wireValue":1}]'],
		[false, '[{"wireValue":1}]'],
		[true, '[{"wireValue":2}]'],
	]);
});

test('comparison keys preserve equality across scalar vectors and reject nested wire values', async () => {
	const path = join(dir, 'vectors.ts');
	writeFileSync(
		path,
		`
interface View { cameraPosition:readonly [number,number]; pixelData:readonly number[] }
interface Nested { samples:readonly {publicComponent:number}[] }
function track(){
 let prior="";
 return (x:number,y:number)=>{
 const view:View={cameraPosition:[x,0],pixelData:[y]};
 const nested:Nested={samples:[{publicComponent:x}]};
 const next=JSON.stringify([view,nested]);
 const changed=next!==prior;
 prior=next;
 return changed;
 };
}
const tick=track();
const publicView={cameraPosition:[1,0],pixelData:[2]};
export const result=[tick(1,2),tick(1,2),tick(2,2),tick(2,3),JSON.stringify(publicView)];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/vectors.js'), 'utf8');
	assert.equal(js.match(/cameraPosition/g)?.length, 1, js);
	assert.equal(js.match(/pixelData/g)?.length, 1, js);
	assert.match(js, /publicComponent/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		true,
		false,
		true,
		true,
		'{"cameraPosition":[1,0],"pixelData":[2]}',
	]);
});

test('rest implementations and forwarded methods prove receiver independence without hiding this', async () => {
	const path = join(dir, 'method-alias.ts');
	writeFileSync(
		path,
		`
function measure(...args:number[]){return args.length}
const original={lengthOf(){return 3},reveal(){return JSON.stringify(this)}};
const panel={measure,read:original.lengthOf,currentHeight:11};
const exposed={show:original.reveal,publicHeight:19};
export const result=[panel.measure(1,2),panel.read(),panel.currentHeight,exposed.show()];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/method-alias.js'), 'utf8');
	assert.doesNotMatch(js, /\.currentHeight/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [2, 3, 11, '{"publicHeight":19}']);
});

test('serialization follows local aliases and rejects other writers or string observers', async () => {
	const path = join(dir, 'inventory.ts');
	writeFileSync(
		path,
		`
interface Stock { unitsAvailable:number }
interface Price { centsTotal:number }
interface Item { displayCode:number }
function inventory(){
 let saved:string|null=null;
 let preset='{"centsTotal":2}';
 return (units:number)=>{
   const stock:Stock={unitsAvailable:units};
   const result=JSON.stringify(stock);
   const copy=result;
   const same=copy===saved;
   saved=copy;
   const price:Price={centsTotal:stock.unitsAvailable};
   const text=JSON.stringify(price);
   const match=text===preset;
   preset=text;
   const item:Item={displayCode:units};
   const raw=JSON.stringify(item);
   const output=raw;
   return [same,match,output];
 };
}
const inspect=inventory();
export const result=[inspect(2),inspect(2),inspect(3)];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/inventory.js'), 'utf8');
	assert.doesNotMatch(js, /\.unitsAvailable/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[false, true, '{"displayCode":2}'],
		[true, true, '{"displayCode":2}'],
		[false, false, '{"displayCode":3}'],
	]);
});

test('local factories forward closed functions without trusting receiver-dependent implementations', async () => {
	const path = join(dir, 'factory.ts');
	writeFileSync(
		path,
		`
function format(prefix:string){return (n:number)=>prefix+n}
function build(n:number){return function run(delta:number){return n+=delta}}
function service(){
 const run=build(7);
 return {run};
}
const nested=service();
const dashboard={render:format("value="),adjust:nested.run,initialValue:2};
function snapshot(safe:boolean){if(safe)return ()=>"";return function(this:unknown){return JSON.stringify(this)}}
const report={dump:snapshot(false),publicValue:5};
export const result=[dashboard.render(dashboard.adjust(dashboard.initialValue)),report.dump()];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/factory.js'), 'utf8');
	assert.doesNotMatch(js, /\.initialValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, ['value=9', '{"publicValue":5}']);
});

test('entries and reducers distinguish item, accumulator and exposed results', async () => {
	const path = join(dir, 'totals.ts');
	writeFileSync(
		path,
		`
const rows=[{unitsSold:2},{unitsSold:3}];
let indexed=0;
for(const [i,{unitsSold}] of rows.entries())indexed+=unitsSold*i;
const total=rows.reduce((state,row,i,list)=>({runningTotal:state.runningTotal+row.unitsSold+list[i]!.unitsSold}),{runningTotal:1});
const largest=rows.reduceRight((a,b)=>a.unitsSold>b.unitsSold?a:b);
const values=[{reportedCount:4}];
const wire=JSON.stringify(values.reduce((a,b)=>b));
const external=[{publicName:"test"}];
const published=JSON.stringify([...external.entries()]);
export const result=[indexed,total.runningTotal,largest.unitsSold,wire,published];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/totals.js'), 'utf8');
	assert.doesNotMatch(js, /\.(unitsSold|runningTotal)\b/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		3,
		11,
		3,
		'{"reportedCount":4}',
		'[[0,{"publicName":"test"}]]',
	]);
});

test('a contextual mismatch preserves unrelated typed fields through validation', async () => {
	const path = join(dir, 'contextual.ts');
	writeFileSync(
		path,
		`
 interface Option { languageName:string }
 const fallback:Option={ languageName:"default" };
 class Legacy {languageName="legacy"}
 const legacy=new Legacy();
 function choose():Option {return legacy}
 interface Row { rowDescription:string }
 function make(){
   let last:string|null=null;
 function update(value:string) {
   const row:Row={rowDescription:value};
   const next=JSON.stringify(row);
   const changed=next!==last;
   last=next;
   return [row.rowDescription,changed];
 }
   return update;
 }
 const update=make();
 export const result=[choose().languageName,fallback.languageName,update("test"),update("test")];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/contextual.js'), 'utf8');
	assert.match(js, /\.languageName/);
	assert.doesNotMatch(js, /\.rowDescription/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		'legacy',
		'default',
		['test', true],
		['test', false],
	]);
});

test('a union of arrays adopts the consumer layout in every producer', async () => {
	const path = join(dir, 'array-union.ts');
	writeFileSync(
		path,
		`
 interface Entry { itemLabel:string; positionIndex:number; secondary?:number }
 function select(entries:Entry[]) {
   return entries.map(entry=>[entry.itemLabel,entry.positionIndex]);
 }
 function show(entries:Entry[],label:string) {
   const choices=!entries.length && label ? [{itemLabel:label,positionIndex:0,sourceHint:true}] : entries;
   return select(choices);
 }
 export const result=[show([],'empty'),show([{itemLabel:'one',positionIndex:1,secondary:2}],'unused')];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/array-union.js'), 'utf8');
	assert.doesNotMatch(js, /itemLabel|positionIndex/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [[['empty', 0]], [['one', 1]]]);
});

test('a structural parameter shares names with its wider producer and honors public reads', async () => {
	const path = join(dir, 'projection.ts');
	writeFileSync(
		path,
		`
 interface Surface { surfaceTexture:string; internalCount:number; a:number }
 function render(surface:{surfaceTexture:string}) {return surface.surfaceTexture}
 function display(surface:Surface){return [render(surface),surface.internalCount,surface.a]}
 const surface:Surface={surfaceTexture:"tile",internalCount:17,a:5};
 export const result=display(surface);
 interface PublicSurface { publicTexture:string }
 function stringify(input:{publicTexture:string}){return JSON.stringify(input)}
 function publish(surface:PublicSurface){return stringify(surface)}
 export const text=publish({publicTexture:'stone'});
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/projection.js'), 'utf8');
	assert.doesNotMatch(js, /surfaceTexture|internalCount/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, ['tile', 17, 5]);
	assert.equal(mod.text, '{"publicTexture":"stone"}');
});

test('a fallback array keeps its layout through const aliases and row-preserving operations', async () => {
	const path = join(dir, 'aliased-array.ts');
	writeFileSync(
		path,
		`
 interface Row { displayName:string; pageOffset:number; optionalHint?:string }
 function read(rows:Row[]){return rows.map(row=>[row.displayName,row.pageOffset])}
 function choose(rows:Row[], first:string|undefined) {
   const source=!rows.length && first ? [{displayName:first,pageOffset:0}] : rows;
   const alias=source;
   return read([...alias.slice()]);
 }
 export const result=[choose([],'start'),choose([{displayName:'end',pageOffset:7}],undefined)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/aliased-array.js'), 'utf8');
	assert.doesNotMatch(js, /displayName|pageOffset/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [[['start', 0]], [['end', 7]]]);
});

test('a property presence guard keeps its key distinct from every union alternative', async () => {
	const path = join(dir, 'presence.ts');
	writeFileSync(
		path,
		`
 interface Plain { plainText:string; localeName:string }
 interface Group { choices:Plain[]; defaultValue:Plain }
 function describe(value:Plain|Group){
   if (!('defaultValue' in value)) return value.plainText;
   return value.defaultValue.plainText+value.choices[0]!.localeName;
 }
 const plain:Plain={plainText:'hello',localeName:'en'};
 const group:Group={choices:[plain],defaultValue:plain};
 interface Row { columnName:string }
 function probe(row:Row){return ["a" in row,row.columnName]}
 export const result=[describe(plain),describe(group),probe({columnName:"ok"})];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/presence.js'), 'utf8');
	assert.doesNotMatch(js, /defaultValue|plainText|localeName|choices/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, ['hello', 'helloen', [false, 'ok']]);
});

test('a mapped record adopts the declared array field through a shorthand local', async () => {
	const path = join(dir, 'nested-mapped.ts');
	writeFileSync(
		path,
		`
 interface Line { productCode:string; itemCount:number }
 interface Order { detailLines:Line[]; totalCount:number }
 // If validation has to discard this entire file's typed layouts,
 // the untyped pass cannot shorten a record observed by JSON.stringify.
 interface Snapshot { orderCount:number }
 function changed(count:number) {
    let last:string|null=null;
    const snapshot:Snapshot={orderCount:count};
    const current=JSON.stringify(snapshot);
    const same=current===last;
    last=current;
    return same ? 0 : snapshot.orderCount;
 }
 const orders:Order[]=['one','two'].map(code=>{
    const detailLines=[code].map(productCode=>({productCode,itemCount:1}));
    const totalCount=detailLines.filter(line=>line.itemCount>0).length;
    return {detailLines,totalCount};
 });
 orders[0]!.detailLines.push({productCode:'extra',itemCount:2});
 export const result=orders.map(order=>[changed(order.totalCount),order.detailLines.map(line=>line.productCode)]);
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/nested-mapped.js'), 'utf8');
	assert.doesNotMatch(
		js,
		/\.productCode|\.itemCount|\.detailLines|\.orderCount/
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[1, ['one', 'extra']],
		[1, ['two']],
	]);
});

test('optional destinations coordinate copied fields and nested shorthand values', async () => {
	const path = join(dir, 'optional-spreads.ts');
	writeFileSync(
		path,
		`
 interface Pose { marker?: { distanceLimit:number } }
 interface Rest { anchorTime:number; distanceLimit:number }
 function read(pose:Pose){
   let rest:Rest|undefined;
   if(pose.marker)rest={anchorTime:5,...pose.marker};
   return rest?.distanceLimit;
 }
 function make(limit:number){
   const marker=limit>0?{distanceLimit:limit}:undefined;
   return read({marker});
 }
 const pose:Pose={marker:{distanceLimit:4}};
 const preset:Rest={anchorTime:2,distanceLimit:3};
 export const result=[read(pose),preset.distanceLimit,make(9),make(0)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/optional-spreads.js'), 'utf8');
	assert.doesNotMatch(js, /\.distanceLimit|\.marker/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [4, 3, 9, undefined]);
});

test('inline array projections and intersection arguments share the producer layout', async () => {
	const path = join(dir, 'projected.ts');
	writeFileSync(
		path,
		`
 interface Size { horizontalSize:number; verticalSize:number }
 function paint(box:Size & {a:string}) {return [box.horizontalSize,box.verticalSize,box.a]}
 function box(){return { bounds:{horizontalSize:4,verticalSize:8,a:'blue'} }}
 function names(items:readonly {productName:string}[]) {
    return items.map(item=>item.productName);
 }
 function inventory(){
   const rows:{productName:string;remainingCount:number}[]=[];
   rows.push({productName:'cup',remainingCount:5});
   return rows;
 }
 const rows=inventory();
 export const result=[paint(box().bounds),names(rows),rows[0]!.remainingCount];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/projected.js'), 'utf8');
	assert.doesNotMatch(
		js,
		/\.horizontalSize|\.verticalSize|\.productName|\.remainingCount/
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [[4, 8, 'blue'], ['cup'], 5]);
});

test('inline arrow signatures appear once and retain their original source positions', async () => {
	const path = join(dir, 'arrow-signature.ts');
	const source =
		'export const values = [1,2].map(item => item + 3).map((other) => other * 7);';
	writeFileSync(path, source);
	await compile([path], config, dir, 'remix');
	const file = join(dir, 'modules/arrow-signature.js');
	const js = readFileSync(file, 'utf8');
	assert.equal(js.match(/@param/g)?.length, 2);
	assert.equal(js.match(/@return/g)?.length, 2);
	await SourceMapConsumer.with(
		readFileSync(file + '.map', 'utf8'),
		null,
		map => {
			const lines = js.split('\n');
			for (const token of ['item +', 'other *']) {
				const index = lines.findIndex(line => line.includes(token));
				assert.ok(index >= 0);
				const position = map.originalPositionFor({
					line: index + 1,
					column: lines[index]!.indexOf(token),
				});
				assert.equal(position.line, 1);
				assert.equal(position.column, source.indexOf(token));
			}
		}
	);
});

test('a foreign row supplies optional properties even when structural validation accepts their absence', async () => {
	const path = join(dir, 'foreign-row.ts');
	writeFileSync(
		join(dir, 'row-library.d.ts'),
		'export interface External { x:number; displayLabel:string; a:number; b:number }'
	);
	writeFileSync(
		path,
		`
 import type { External } from './row-library.js';
 interface Row {x:number; displayLabel?:string; internalDistance?:number}
 function read(items: readonly Row[]){return items.map(row=>[row.displayLabel,row.internalDistance])}
 const ours:Row={x:1,displayLabel:'local',internalDistance:42};
 export function result(input: External[]){return [read(input),read([ours])]}
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/foreign-row.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(
		mod.result([{ x: 3, a: 73, b: 90, displayLabel: 'peer' }]),
		[[['peer', undefined]], [['local', 42]]]
	);
	assert.doesNotMatch(js, /\.internalDistance/);
});

test('optional row reads agree with class fields, parameters and accessors', async () => {
	const path = join(dir, 'class-row.ts');
	writeFileSync(
		path,
		`
 class Point {
  x = 3;
  constructor(readonly sourceTitle:string){}
  get measuredValue(){return this.x*5}
  detailText="class";
 }
 interface Entry {x:number;sourceTitle?:string;measuredValue?:number;detailText?:string;localDescription?:string}
 function read(row:Entry){return [row.sourceTitle,row.measuredValue,row.detailText,row.localDescription]}
 const ours:Entry={x:2,sourceTitle:"own",measuredValue:10,detailText:"row",localDescription:"extra"};
 const point=new Point("sensor");
 export const result=[read(point),read(ours)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/class-row.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		['sensor', 15, 'class', undefined],
		['own', 10, 'row', 'extra'],
	]);
	assert.doesNotMatch(js, /\.localDescription/);
});

test('direct React state replacements share the layout of the initial value while exposed setters retain theirs', async () => {
	const path = join(dir, 'direct-state.ts'),
		react = join(dir, 'direct-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react' {export function useState<T>(init:T|(()=>T)):[T,(next:T|((prev:T)=>T))=>void]}`
	);
	writeFileSync(
		path,
		`
 import {useState as state} from 'react';
 interface Sample { elapsedTime:number; frameCount:number }
 interface Peer { elapsedTime:number }
 interface Message { statusText:string }
 export const seed:Sample={elapsedTime:13,frameCount:2};
 function measure(){
 const [sample,setSample]=state<Sample>(seed);
 const next={...sample,elapsedTime:17,frameCount:3};setSample(next);
 const [peer,setPeer]=state<Peer>({elapsedTime:42});
 const publish={setPeer};
 const [message,setMessage]=state<Message>({statusText:"ready"});
 setMessage({statusText:"done"});
 return [sample.elapsedTime,sample.frameCount,peer.elapsedTime,JSON.stringify(message),publish];
 }
 export const result=measure();
 `
	);
	await compile([path, react], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/direct-state.js'), 'utf8');
	assert.doesNotMatch(js, /\.frameCount|sample\.elapsedTime/);
	assert.match(js, /\.elapsedTime/);
	const body = js.replace(
		/import[^;]+from ['"]react['"];/,
		'const state=x=>[x,y=>Object.assign(x,y)];'
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(body).toString('base64')
	);
	assert.deepEqual(mod.result.slice(0, 4), [
		17,
		3,
		42,
		'{"statusText":"done"}',
	]);
});

test('arithmetic updates keep their value semantics and logical writes still propagate object escapes', async () => {
	const path = join(dir, 'arithmetic.ts');
	writeFileSync(
		path,
		`
 function sample(){
 const counter={elapsedTime:3,frameCount:8,noteText:'a'};
 const alias=counter;
 const old=alias.frameCount++;
 const raised=++alias['frameCount'];
 const doubled=counter.elapsedTime*=2;
 counter.frameCount^=3;
 counter.noteText+='b';
 const fallback={originalName:8};
 const holder={selected: Math.random()>2?fallback:undefined};
 holder.selected??={originalName:5};
 return [old,raised,doubled,counter.frameCount,counter.noteText,JSON.stringify(holder.selected)]
 }
 export const result=sample();
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/arithmetic.js'), 'utf8');
	assert.doesNotMatch(js, /elapsedTime|frameCount|noteText/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [8, 10, 6, 9, 'ab', '{"originalName":5}']);
});

test('truthiness chains consume identity while logical assignments forward replacement records', async () => {
	const path = join(dir, 'logical.ts');
	writeFileSync(
		path,
		`
 function run(flag:boolean){
 const probe={internalCounter:4};
 let result=0;
 if((flag && probe) || (!flag && probe))result+=probe.internalCounter;
 let cell=flag?{sampleCount:7}:undefined;
 cell??={sampleCount:5};
 cell&&={sampleCount:cell.sampleCount+2};
 const exposed=flag?{externalValue:11}:undefined;
 let other=flag?{otherValue:12}:undefined;
 const json=JSON.stringify(other||={otherValue:13});
 return [result,cell.sampleCount,JSON.stringify((flag&&exposed)||null),json]
 }
 export const result=[run(true),run(false)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/logical.js'), 'utf8');
	assert.doesNotMatch(js, /internalCounter|sampleCount/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[4, 9, '{"externalValue":11}', '{"otherValue":12}'],
		[4, 7, 'null', '{"otherValue":13}'],
	]);
});

test('factory functions decorated with Object.assign keep the receiver of the callable target', async () => {
	const path = join(dir, 'decorated.ts');
	writeFileSync(
		path,
		`
 function make(){
   function run(n:number){return n+1}
   return Object.assign(run,{unit:'px'});
 }
 function unsafe(){
   function inspect(this:unknown){return JSON.stringify(this)}
   return Object.assign(inspect,{unit:'px'});
 }
 function custom(){
   const Object={assign(_fn:()=>string){return function(this:unknown){return JSON.stringify(this)}}};
   return Object.assign(()=> 'ignored');
 }
 const hidden={measure:make(),pixelCount:3};
 const visible={inspect:unsafe(),visibleCount:8};
 const shadow={inspect:custom(),shadowCount:5};
 export const result=[hidden.measure(hidden.pixelCount),hidden.measure.unit,visible.inspect(),shadow.inspect()];
 `
	);
	await compile([path], config, dir, 'remix');
	const js =
		'const publish=fn=>void fn([{openingWidth:7}]);' +
		readFileSync(join(dir, 'modules/decorated.js'), 'utf8');
	assert.doesNotMatch(js, /pixelCount/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		4,
		'px',
		'{"visibleCount":8}',
		'{"shadowCount":5}',
	]);
});

test('late callback writes check every assigned receiver and allow nullish resets', async () => {
	const path = join(dir, 'late.ts');
	writeFileSync(
		path,
		`
 function make(){return {refresh(){return 6}}}
 const source=make();
 const row={refresh:undefined as (()=>number)|undefined, internalCount:2};
 row.refresh=source.refresh;
 const value=row.refresh?.()+row.internalCount;
 row.refresh=undefined;
 const other={refresh:null as null|(()=>string), publicCount:7};
 other.refresh=()=>'initial';
 other.refresh=function(){return JSON.stringify(this)};
 const exposed={refresh:undefined as undefined|(()=>string), externalCount:9};
 const mutable={refresh(){return 'changed'}};
 mutable.refresh=function(){return JSON.stringify(this)};
 exposed.refresh=mutable.refresh;
 export const result=[value,row.refresh,other.refresh(),exposed.refresh()];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/late.js'), 'utf8');
	assert.doesNotMatch(js, /internalCount/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		8,
		undefined,
		'{"publicCount":7}',
		'{"externalCount":9}',
	]);
});

test('conditional callbacks prove both branches, including nullable factories', async () => {
	const path = join(dir, 'conditional-method.ts');
	writeFileSync(
		path,
		`
 function make(){return ()=>8}
 function inspect(){return function(this:unknown){return JSON.stringify(this)}}
 function pick(enable:boolean){
   const local={calculate:enable?make():undefined, privateCount:3};
   const observable={calculate:enable?make():inspect(), visibleCount:4};
   return [(local.calculate?.()??0)+local.privateCount,observable.calculate()];
 }
 export const result=[pick(true),pick(false)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/conditional-method.js'), 'utf8');
	assert.doesNotMatch(js, /privateCount/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[11, 8],
		[3, '{"visibleCount":4}'],
	]);
});

test('named re-exports expose their target without exposing sibling helpers', async () => {
	const helper = join(dir, 'helpers.ts'),
		other = join(dir, 'namespace.ts'),
		model = join(dir, 'forwarded-model.ts'),
		site = join(dir, 'barrel-site.ts');
	writeFileSync(
		helper,
		`
 export function internal(row:{localLabel:string}) {return row.localLabel}
 export function shared(row:{sharedLabel:string}) {return row.sharedLabel}
 `
	);
	writeFileSync(
		model,
		`
 export function value(row:{forwardedLabel:string}){return row.forwardedLabel}
 export function loader(row:{routeLabel:string}){return row.routeLabel}
 `
	);
	writeFileSync(
		other,
		`
 export function member(row:{namespaceLabel:string}) {return row.namespaceLabel}
 `
	);
	writeFileSync(
		site,
		`
 import { internal, shared } from './helpers.js';
 import { member } from './namespace.js';
 import { value, loader } from './forwarded-model.js';
 export * from './forwarded-model.js';
 export { shared as external } from './helpers.js';
 export * as tools from './namespace.js';
 export const result=[internal({localLabel:'a'}),shared({sharedLabel:'b'}),member({namespaceLabel:'c'}),value({forwardedLabel:'d'}),loader({routeLabel:'e'})];
 `
	);
	await compile([site, helper, other, model], config, dir, 'remix');
	const entry = join(dir, 'modules/barrel-site.js');
	assert.doesNotMatch(
		readFileSync(entry, 'utf8'),
		/localLabel|forwardedLabel/
	);
	const bundle = await build({
		entryPoints: [entry],
		bundle: true,
		write: false,
		format: 'esm',
	});
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(bundle.outputFiles[0]!.text).toString('base64')
	);
	assert.deepEqual(mod.result, ['a', 'b', 'c', 'd', 'e']);
	assert.equal(mod.loader({ routeLabel: 'route' }), 'route');
	assert.equal(mod.external({ sharedLabel: 'public' }), 'public');
	assert.equal(
		mod.tools.member({ namespaceLabel: 'namespace' }),
		'namespace'
	);
});

test('named callbacks passed to closed helpers share layouts across direct and indirect calls', async () => {
	const path = join(dir, 'named-callbacks.ts');
	writeFileSync(
		path,
		`
 function transform<T,U>(item:T,fn:(x:T)=>U){return fn(item)}
 function increment(x:{localCount:number}){return {resultCount:x.localCount+1}}
 const double=(x:{localCount:number})=>({resultCount:x.localCount*2});
 const one=transform({localCount:4},increment);
 const two=transform({localCount:6},double);
 const three=increment({localCount:9});
 function capture<T>(fn:T){return [fn]}
 function dispatch<T,U>(item:T,fn:(x:T)=>U){return fn(item)}
 function observed(row:{wireName:string}){return row.wireName}
 const [external]=capture(observed);
 export const result=[one.resultCount,two.resultCount,three.resultCount,dispatch({wireName:'internal'},observed)];
 export { external };
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/named-callbacks.js'), 'utf8');
	assert.doesNotMatch(js, /\.localCount|\.resultCount/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [5, 12, 10, 'internal']);
	assert.equal(mod.external({ wireName: 'outside' }), 'outside');
});

test('destructured lazy calls link named callbacks unless the module namespace escapes', async () => {
	const helper = join(dir, 'lazy-handler.ts'),
		other = join(dir, 'lazy-public.ts'),
		site = join(dir, 'lazy-call.ts');
	writeFileSync(
		helper,
		`
 export function transform<T,U>(item:T,fn:(x:T)=>U){return fn(item)}
 `
	);
	writeFileSync(
		other,
		`
 export function read(row:{wireLabel:string}){return row.wireLabel}
 `
	);
	for (const imports of [
		"const {transform:apply}=await import('./lazy-handler.js'); const {read}=await import('./lazy-public.js');",
		"const [{read},,{transform:apply}]=await Promise.all([import('./lazy-public.js'),42,import('./lazy-handler.js')]);",
	]) {
		writeFileSync(
			site,
			`
 function next(row:{privateCount:number}){return {resultCount:row.privateCount+1}}
 export async function run(){
   ${imports}
   return [apply({privateCount:3},next).resultCount,read({wireLabel:'ok'})];
 }
 export const load=()=>import('./lazy-public.js');
 `
		);
		await compile([site, helper, other], config, dir, 'remix');
		const entry = join(dir, 'modules/lazy-call.js');
		const js = readFileSync(entry, 'utf8');
		assert.doesNotMatch(js, /\.privateCount|\.resultCount/);
		const bundle = await build({
			entryPoints: [entry],
			bundle: true,
			write: false,
			format: 'esm',
		});
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(bundle.outputFiles[0]!.text).toString('base64')
		);
		assert.deepEqual(await mod.run(), [4, 'ok']);
		assert.equal(
			(await mod.load()).read({ wireLabel: 'outside' }),
			'outside'
		);
	}
});

test('unary numeric operators read the field while coercion can still observe its value', async () => {
	const path = join(dir, 'unary.ts');
	writeFileSync(
		path,
		`
 const item={horizontalOffset:7,verticalOffset:'4',selectionMask:2};
 const nested={publicCount:9,valueOf(){return this.publicCount}};
 const box={numericValue:nested,privateScale:3};
 export const result=[-item.horizontalOffset,+item.verticalOffset,~item.selectionMask,+box.numericValue*box.privateScale];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/unary.js'), 'utf8');
	assert.doesNotMatch(
		js,
		/horizontalOffset|verticalOffset|selectionMask|numericValue|privateScale/
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [-7, 4, -3, 27]);
});

test('native array searches compare identity without exposing the needle or the elements', async () => {
	const path = join(dir, 'identity-search.ts');
	writeFileSync(
		path,
		`
 const selected={localLabel:'target'};
 const rows=[{localLabel:'first'},selected];
 const other={localLabel:'target'};
 const custom={indexOf(item:unknown){return JSON.stringify(item)}};
 const external={wireKey:'external'};
 const index={offsetKey:0,valueOf(){return this.offsetKey}};
 export const result=[rows.indexOf(selected,+index),rows.lastIndexOf(rows[1]!),rows.includes(other),rows[0]!.localLabel,other.localLabel,custom.indexOf(external)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/identity-search.js'), 'utf8');
	assert.doesNotMatch(js, /localLabel/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		1,
		1,
		false,
		'first',
		'target',
		'{"wireKey":"external"}',
	]);
});

test('Object.assign joins local record writes, result aliases and nested fields but protects setters', async () => {
	const path = join(dir, 'assignment.ts');
	writeFileSync(
		path,
		`
 const rows=[{privateLabel:'before',nestedRow:{innerCount:1}}];
 const original=rows[0]!;
 const replacement={privateLabel:'after',nestedRow:{innerCount:2}};
 const result=Object.assign(original,replacement,{extraCount:4});
 Object.assign(rows[0]!,{privateLabel:'last'});
 let saved='';
 const sink={set detail(value:unknown){saved=JSON.stringify(value)}};
 Object.assign(sink,{detail:{wireValue:7}});
 const custom={assign(_to:unknown,value:unknown){return JSON.stringify(value)}};
 export const values=[original.privateLabel,result.privateLabel,result.extraCount,original.nestedRow.innerCount,result===original,saved,custom.assign({},{wireKey:9})];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/assignment.js'), 'utf8');
	assert.doesNotMatch(js, /privateLabel|nestedRow|innerCount|extraCount/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.values, [
		'last',
		'last',
		4,
		2,
		true,
		'{"wireValue":7}',
		'{"wireKey":9}',
	]);
});

test('a statically consumed barrel member can share layout without closing its public siblings', async () => {
	const defs = join(dir, 'nested-model.ts'),
		barrel = join(dir, 'forwarders.ts'),
		entry = join(dir, 'forward-client.ts');
	writeFileSync(
		defs,
		`
 export function read(row:{displayCount:number}){return row.displayCount}
 export function inspect(row:{wireCount:number}){return row.wireCount}
 `
	);
	writeFileSync(
		barrel,
		`
 export {read as project,inspect as external} from './nested-model.js';
 `
	);
	writeFileSync(
		entry,
		`
 import {project as count} from './forwarders.js';
 export const value=count({displayCount:7});
 `
	);
	await compile([defs, barrel, entry], config, dir, 'remix');
	const emitted = readFileSync(join(dir, 'modules/nested-model.js'), 'utf8');
	assert.doesNotMatch(emitted, /\.displayCount/);
	assert.match(emitted, /\.wireCount/);
	const bundle = await build({
		entryPoints: [join(dir, 'modules/forward-client.js')],
		bundle: true,
		write: false,
		format: 'esm',
	});
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(bundle.outputFiles[0]!.text).toString('base64')
	);
	assert.equal(mod.value, 7);
});

test('destructured functions share local argument and result layouts until their dispatch escapes', async () => {
	const path = join(dir, 'dispatch.ts');
	writeFileSync(
		path,
		`
 function make(){
   function read(row:{requestValue:number}) {return {computedValue:row.requestValue + 1}}
   function exposed(row:{wireValue:number}){return {responseValue:row.wireValue}}
   return {read,exposed};
 }
 const api=make();
 const {read:run,exposed}=api;
 export const value=run({requestValue:5}).computedValue;
 export const external=exposed;
 function alt(row:{publicValue:number}){return row.publicValue}
 function replace(row:{countValue:number}){return {outputValue:row.countValue}}
 const changed={replace};
 changed.replace=(row)=>({outputValue:Reflect.get(row,"countValue")});
 const {replace:invoke}=changed;
 export const third=invoke({countValue:19}).outputValue;
 const mixed={alt};
 const {alt:local}=mixed;
 export const second=[local({publicValue:3}),mixed.alt(JSON.parse('{"publicValue":4}'))];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/dispatch.js'), 'utf8');
	assert.doesNotMatch(js, /requestValue|computedValue/);
	assert.match(js, /\.wireValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.value, 6);
	assert.deepEqual(mod.external({ wireValue: 8 }), { responseValue: 8 });
	assert.deepEqual(mod.second, [3, 4]);
	assert.equal(mod.third, 19);
});

test('React callback bindings follow direct calls and retain escaping or shadowed signatures', async () => {
	const path = join(dir, 'memoized.ts'),
		react = join(dir, 'memoized.d.ts');
	writeFileSync(
		react,
		`declare module 'react' {export function useCallback<T>(fn:T,deps:unknown[]):T}`
	);
	writeFileSync(
		path,
		`
import {useCallback as memo} from 'react';
function make() {
 const select=memo((value:{inputValue:number})=>({selectedValue:value.inputValue}),[]);
 const next=memo(()=>select({inputValue:9}).selectedValue,[select]);
 const external=memo(()=>({publicValue:8}),[]);
 return [next(),JSON.stringify(external())];
}
function shadow(memo: <T>(fn:()=>T,deps:unknown[])=>()=>T){
 const read=memo(()=>({visibleValue:1}),[]);
 return read().visibleValue;
}
export const result=[...make(),shadow((fn)=>()=>JSON.parse('{"visibleValue":4}'))];
`
	);
	await compile([path, react], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/memoized.js'), 'utf8');
	assert.doesNotMatch(js, /selectedValue/);
	assert.match(js, /visibleValue/);
	const body = js.replace(
		/import[^;]+from ['"]react['"];/,
		'const memo=fn=>fn;'
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(body).toString('base64')
	);
	assert.deepEqual(mod.result, [9, '{"publicValue":8}', 4]);
});

test('finite computed reads reserve their own keys, including absent ones, without exposing sibling records', async () => {
	const path = join(dir, 'computed.ts');
	writeFileSync(
		path,
		`
const obj={north:{coordinate:2},south:{coordinate:5},remaining:{internalValue:11},otherValue:3};
const sample=(['north','south'] as const).map(key=>JSON.stringify(obj[key]));
const optional:{a?:number;otherwiseLong:number;siblingName:number}={otherwiseLong:4,siblingName:6};
function maybe(flag:boolean){return optional[flag?'a':'otherwiseLong']}
const mutable={west:5,east:9};
const unsafe=['west'].map(k=>{k='east';return mutable[k as keyof typeof mutable]});
export const results=[sample,obj.remaining.internalValue,obj.otherValue,maybe(true),maybe(false),optional.siblingName,mutable.east,unsafe];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/computed.js'), 'utf8');
	assert.doesNotMatch(js, /remaining|internalValue|otherValue|siblingName/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.results, [
		['{"coordinate":2}', '{"coordinate":5}'],
		11,
		3,
		undefined,
		4,
		6,
		9,
		[9],
	]);
});

test('value enumeration preserves index order and inferred function names without pinning plain keys', async () => {
	const path = join(dir, 'enumeration.ts');
	writeFileSync(
		path,
		`
const data={firstValue:'one','123':'index',lastValue:'last'};
const alias=data;
const actions={extractedAction:()=>9};
const observed={publicKey:1};
export const result=[Object.values(alias),data.firstValue,data['123'],data.lastValue,
 Object.values(actions)[0]!.name,actions.extractedAction(),Object.keys(observed),observed.publicKey];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/enumeration.js'), 'utf8');
	assert.doesNotMatch(js, /firstValue|lastValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		['index', 'one', 'last'],
		'one',
		'index',
		'last',
		'extractedAction',
		9,
		['publicKey'],
		1,
	]);
});

test('a statically reached module can close locally called exports while opaque imports and route hooks stay public', async () => {
	const module = join(dir, 'internal-export.ts'),
		other = join(dir, 'outward.ts'),
		entry = join(dir, 'export-client.ts');
	writeFileSync(
		module,
		`
export function sample(){return {north:3,south:7,localMeasurement:42}}
export function loader(){return {publicMeasurement:43}}
export function read(){
 const data=sample();
 return [data.localMeasurement, ...(['north','south'] as const).map(key=>data[key]),loader().publicMeasurement];
}
`
	);
	writeFileSync(
		other,
		`
export function sample(){return {publicResult:8}}
export function read(){return sample().publicResult}
`
	);
	writeFileSync(
		entry,
		`
import {read} from './internal-export.js';
import {read as second} from './outward.js';
export const result=[...read(),second()];
export const expose=()=>import('./outward.js');
`
	);
	await compile([module, other, entry], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/internal-export.js'), 'utf8');
	assert.doesNotMatch(js, /localMeasurement/);
	assert.match(js, /publicMeasurement/);
	assert.match(
		readFileSync(join(dir, 'modules/outward.js'), 'utf8'),
		/publicResult/
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.read(), [42, 3, 7, 43]);
});

test('records passed through imported JSX props follow each consumer separately', async () => {
	const path = join(dir, 'jsx-values.tsx'),
		child = join(dir, 'jsx-widget.tsx'),
		cfg = join(dir, 'jsx-values.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		child,
		`
 export function Read({model,wire}:{model:{localValue:number},wire:{publicValue:number}}) {
 return [model.localValue,JSON.stringify(wire)];
 }
 export function Mixed({model}:{model:{outsideValue:number}}){return model.outsideValue}
 `
	);
	writeFileSync(
		path,
		`
 import {Read as Panel,Mixed} from './jsx-widget.js';
 const React={createElement(fn:(props:any)=>unknown,props:any){return fn(props)}};
 const make=()=>({localValue:4});
 const wire={publicValue:8};
 const foreign=JSON.parse('{"model":{"outsideValue":5}}');
 export const result=[<Panel model={make()} wire={wire}></Panel>,<Mixed model={{outsideValue:7}}/>,<Mixed {...foreign}/>];
 `
	);
	await compile([path, child], cfg, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/jsx-widget.js'), 'utf8');
	assert.doesNotMatch(js, /\.localValue/);
	assert.match(js, /\.outsideValue/);
	const bundled = await build({
		entryPoints: [join(dir, 'modules/jsx-values.js')],
		bundle: true,
		write: false,
		format: 'esm',
	});
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(bundled.outputFiles[0]!.text).toString('base64')
	);
	assert.deepEqual(mod.result, [[4, '{"publicValue":8}'], 7, 5]);
});

test('direct method calls link shorthand implementations and retain opaque dispatch layouts', async () => {
	const path = join(dir, 'methods-direct.ts');
	writeFileSync(
		path,
		`
 function api(){
   function compute(row:{argumentValue:number}){return {methodResult:row.argumentValue+2}}
   function serialize(row:{wireValue:number}){return JSON.stringify(row)}
   return {compute,serialize};
 }
 const alias=api();
 const result=alias.compute({argumentValue:4});
 function replacement(){return {publicResult:2}}
 const mixed={replacement};
 mixed.replacement=()=>JSON.parse('{"publicResult":8}');
 function other(){return {originalValue:8}}
 const possible=Math.random()>0.5?{other}:{other:()=>JSON.parse('{"originalValue":8}')};
 export const values=[result.methodResult,alias.serialize({wireValue:5}),mixed.replacement().publicResult,possible.other().originalValue];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/methods-direct.js'), 'utf8');
	assert.doesNotMatch(js, /methodResult/);
	assert.match(js, /\.publicResult/);
	assert.match(js, /\.originalValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.values, [6, '{"wireValue":5}', 8, 8]);
});

test('Array.from maps local results independently from array-like and iterable inputs', async () => {
	const path = join(dir, 'from-mapped.ts');
	writeFileSync(
		path,
		`
 const made=Array.from({length:2},(_,i)=>({computedValue:10+i}));
 const values=Array.from(made, row=>({mappedValue:row.computedValue*2}));
 const foreign:Iterable<{wireValue:number}>=JSON.parse('[{"wireValue":7}]');
 const projected=Array.from(foreign,row=>({projectedValue:row.wireValue}));
 const saved=Array.from({length:1},()=>({publicValue:6}));
 const fake={from(_:unknown,map:(i:number)=>unknown){return JSON.stringify(map(0))}};
 export const results=[values[1]!.mappedValue,projected[0]!.projectedValue,JSON.stringify(saved),fake.from([],()=>({visibleValue:4}))];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/from-mapped.js'), 'utf8');
	assert.doesNotMatch(js, /computedValue|mappedValue|projectedValue/);
	assert.match(js, /\.wireValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.results, [
		22,
		7,
		'[{"publicValue":6}]',
		'{"visibleValue":4}',
	]);
});

test('memoized JSX links both comparator inputs and preserves escaped wrappers', async () => {
	const path = join(dir, 'compare.tsx'),
		react = join(dir, 'compare.d.ts'),
		cfg = join(dir, 'compare.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		react,
		`declare module 'react' { export function memo<P>(fn:(props:P)=>unknown,compare?:(a:P,b:P)=>boolean):(props:P)=>unknown }`
	);
	writeFileSync(
		path,
		`
 import {memo as cache} from 'react';
 const React={createElement(fn:(props:any)=>unknown,props:any){return fn(props)}};
 function Card({model}:{model:{internalValue:number,wire:{publicValue:number}}}){return model.internalValue}
 const Panel=cache(Card,(previous,next)=>JSON.stringify(previous.model.wire)===JSON.stringify(next.model.wire)&&previous.model.internalValue===next.model.internalValue);
 const Escaped=cache(({model}:{model:{externalValue:number}})=>model.externalValue);
 export const outside=[Escaped];
 export const result=[<Panel model={{internalValue:5,wire:{publicValue:2}}}/>,<Escaped model={{externalValue:3}}/>];
 `
	);
	await compile([path, react], cfg, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/compare.js'), 'utf8');
	assert.doesNotMatch(js, /\.internalValue/);
	assert.match(js, /publicValue: 2/);
	assert.match(js, /\.externalValue/);
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(
				js.replace(
					/import[^;]+from ['"]react['"];/,
					'const cache=(fn,cmp)=>p=>[fn(p),cmp?.(p,p)];'
				)
			).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[5, true],
		[3, undefined],
	]);
	assert.equal(mod.outside[0]({ model: { externalValue: 8 } })[0], 8);
});

test('default initializers project individual fields and retain serialized values', async () => {
	const path = join(dir, 'default-fields.ts');
	writeFileSync(
		path,
		`
 const defaults={initialCount:4}; const rows=[{...defaults,initialPayload:{wireValue:9}}] as const;
 function show(n:number=rows[0].initialCount,{payload=rows[0].initialPayload}:{payload?:{wireValue:number}}={}) {
 return [n,JSON.stringify(payload)];
 }
 export const values=[show(),show(8,{payload:{wireValue:7}})];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/default-fields.js'), 'utf8');
	assert.doesNotMatch(js, /\.(initialCount|initialPayload)/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.values, [
		[4, '{"wireValue":9}'],
		[8, '{"wireValue":7}'],
	]);
});

test('awaited local records keep promise and fulfillment layouts separate', async () => {
	const path = join(dir, 'settled.ts');
	writeFileSync(
		path,
		`
 async function load(){return {resolvedValue:4,wire:{publicValue:3}}}
 const loadOther=async()=>({differentValue:5});
 async function escape(){return {publicResult:8}}
 async function assimilate(){return {then(resolve:(n:number)=>void){resolve(7)}}}
 async function run(){
 const row=await load();
 const alternate=await loadOther();
 const external=await escape();
 return [row.resolvedValue,JSON.stringify(row.wire),alternate.differentValue,external.publicResult,await escape().then(x=>JSON.stringify(x)),await assimilate()];
 }
 export const result=run();
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/settled.js'), 'utf8');
	assert.doesNotMatch(js, /\.(resolvedValue|differentValue)/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(await mod.result, [
		4,
		'{"publicValue":3}',
		5,
		8,
		'{"publicResult":8}',
		7,
	]);
});

test('array extensions preserve indices and builtins while shortening attached records', async () => {
	const path = join(dir, 'extensions.ts');
	writeFileSync(
		path,
		`
 type Pair=[number,number];
 function extend(pair:Pair,style:{thickness:number,pattern:string}){
  return Object.assign(pair,style);
 }
 const edges=[extend([2,3],{thickness:5,pattern:'dashed'}),extend([4,6],{thickness:7,pattern:'solid'})];
 const resized=Object.assign([1,2,3],{length:2});
 const exposed=Object.assign([4],{publicField:6});
 export const results=[edges.map(edge=>[edge[0],edge[1],edge.thickness,edge.pattern]),resized.length,resized[2],Object.keys(exposed)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/extensions.js'), 'utf8');
	assert.doesNotMatch(js, /\.(thickness|pattern)/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.results, [
		[
			[2, 3, 5, 'dashed'],
			[4, 6, 7, 'solid'],
		],
		2,
		undefined,
		['0', 'publicField'],
	]);
});

test('inferred table columns with writes alone compete for names only in closed layouts', async () => {
	const path = join(dir, 'unread.ts');
	writeFileSync(
		path,
		`
 let hits=0;
 const rows={one:{displayLabel:'first',unusedColumn:++hits},two:{displayLabel:'second',unusedColumn:++hits}};
 const escaped=[{displayLabel:'shown',serializedColumn:'public'}];
 const dynamic=[{displayLabel:'also shown',indexedColumn:'visible'}];
 const key=JSON.parse('"indexedColumn"') as keyof typeof dynamic[number];
 export const values=[rows.one.displayLabel,hits,JSON.stringify(escaped),dynamic[0]![key]];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/unread.js'), 'utf8');
	assert.doesNotMatch(js, /unusedColumn:/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.values, [
		'first',
		2,
		'[{"displayLabel":"shown","serializedColumn":"public"}]',
		'visible',
	]);
});

test('optional readonly arrays of anonymous rows follow imported JSX props', async () => {
	const path = join(dir, 'row-owner.tsx'),
		component = join(dir, 'row-consumer.tsx'),
		cfg = join(dir, 'row-test.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react',
				types: [],
				strict: true,
			},
		})
	);
	writeFileSync(
		component,
		`
 export function List({rows}:{rows?:readonly {displayLabel:string,beginPosition:number}[]}) {
  return rows?.map(({displayLabel,beginPosition})=>[displayLabel,beginPosition]);
 }
 export function Serialize({rows}:{rows?:readonly {publicLabel:string}[]}){return JSON.stringify(rows)}
 `
	);
	writeFileSync(
		path,
		`
 import {List,Serialize} from './row-consumer.js';
 const React={createElement(fn:(props:any)=>unknown,props:any){return fn(props??{})}};
 const records=[{displayLabel:'first',beginPosition:1},{displayLabel:'second',beginPosition:2}];
 const data=[{publicLabel:'public'}];
 export const values=[<List rows={records}/>,<List/>,<Serialize rows={data}/>];
 `
	);
	await compile([path, component], cfg, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/row-owner.js'), 'utf8');
	assert.doesNotMatch(js, /displayLabel:|beginPosition:/);
	const bundled = await build({
		entryPoints: [join(dir, 'modules/row-owner.js')],
		bundle: true,
		write: false,
		format: 'esm',
	});
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(bundled.outputFiles[0]!.text).toString('base64')
	);
	assert.deepEqual(mod.values, [
		[
			['first', 1],
			['second', 2],
		],
		undefined,
		'[{"publicLabel":"public"}]',
	]);
});

test('structural narrowing cannot hide additional fields from serialization', async () => {
	const path = join(dir, 'extra-columns.ts');
	writeFileSync(
		path,
		`
function send(row:{itemName:string}){ return JSON.stringify(row); }
const rows=[{itemName:'item',serializedExtra:8}];
function forward(row:{itemName:string;quantity:number}){return send(row)}
const batches=[{itemName:'batch',quantity:2,detail:{hiddenLabel:'full'}}];
function keys(row:{id:number}){return Object.keys(row)}
const items=[{id:4,visibleKey:'value'}];
export const result=[send(rows[0]!),forward(batches[0]!),keys(items[0]!)];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/extra-columns.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		'{"itemName":"item","serializedExtra":8}',
		'{"itemName":"batch","quantity":2,"detail":{"hiddenLabel":"full"}}',
		['id', 'visibleKey'],
	]);
});

test('React namespace and default imports track memo results without trusting shadowed receivers', async () => {
	const path = join(dir, 'namespace-react.ts'),
		react = join(dir, 'namespace-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react' {export function useMemo<T>(fn:()=>T,deps:unknown[]):T;const React:{useMemo:typeof useMemo};export default React}`
	);
	writeFileSync(
		path,
		`
 import UI from 'react';
 import * as Hooks from 'react';
 const {internalResult}=UI.useMemo(()=>({internalResult:3}),[]);
 const local=Hooks.useMemo(()=>({privateReading:internalResult+1}),[]);
 function other(UI: {useMemo:(fn:()=>object,deps:unknown[])=>string}){return UI.useMemo(()=>({publishedReading:local.privateReading}),[])}
 export const result=other({useMemo:fn=>JSON.stringify(fn())});
 `
	);
	await compile([path, react], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/namespace-react.js'), 'utf8');
	assert.doesNotMatch(js, /\b(internalResult|privateReading)\s*:/);
	const body = js.replace(/import[^;]+from ['"]react['"];/g, '');
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(
				'const UI={useMemo:fn=>fn()},Hooks=UI;' + body
			).toString('base64')
	);
	assert.equal(mod.result, '{"publishedReading":4}');
});

test('unread columns survive runtime escape through aliases, erased types, spreads and default exports', async () => {
	const path = join(dir, 'indirect-escape.ts');
	writeFileSync(
		path,
		`
 const a=[{firstExtra:'A'}]; const p:unknown={a};
 const b=[{secondExtra:'B',unreadExtra:1}]; const q:{b:object[]}={b};
 const c=[{thirdExtra:'C'}]; const r={c};
 const d=[{fourthExtra:'D'}]; export default d;
 const e=[{fifthExtra:'E'}]; const s=e.map(v=>({...v}));
 const f=[{sixthExtra:'F'}]; function seal<T>(x:T){return x}
 const g=[{seventhExtra:'G'}]; const spread={...g[0]};
 const h=[{eighthExtra:'H'}]; const run=(x:unknown)=>JSON.stringify(x);
 export const local=[b[0]!.secondExtra,c[0]!.thirdExtra,d[0]!.fourthExtra,e[0]!.fifthExtra,f[0]!.sixthExtra,g[0]!.seventhExtra];
 export const result=JSON.stringify([p,q,r,s,seal(f),spread,run(h)]);
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/indirect-escape.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.local, ['B', 'C', 'D', 'E', 'F', 'G']);
	assert.deepEqual(mod.default, [{ fourthExtra: 'D' }]);
	assert.deepEqual(JSON.parse(mod.result), [
		{ a: [{ firstExtra: 'A' }] },
		{ b: [{ secondExtra: 'B', unreadExtra: 1 }] },
		{ c: [{ thirdExtra: 'C' }] },
		[{ fifthExtra: 'E' }],
		[{ sixthExtra: 'F' }],
		{ seventhExtra: 'G' },
		'[{"eighthExtra":"H"}]',
	]);
});
test('a display helper shared by literal and API inputs reads the original wire names', async () => {
	const path = join(dir, 'mixed-readers.ts');
	writeFileSync(
		path,
		`
 interface Identity {displayLabel?:string; emailAddress?:string}
 interface ResponseRow {actor?: {displayLabel:string;emailAddress:string}|null}
 function display(actor?:Identity|null){return actor?.displayLabel || actor?.emailAddress}
 function local(){return display({displayLabel:'local',emailAddress:'one'})}
 function remote(item:ResponseRow){return display(item.actor)}
 const response=JSON.parse('{"actorRow":{"actor":{"displayLabel":"remote","emailAddress":"two"}}}');
 function load():ResponseRow{return response.actorRow}
 export const result=[local(),remote(load())];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/mixed-readers.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, ['local', 'remote']);
});

test('nullable state adopts exact factory values while serialized state stays public', async () => {
	const path = join(dir, 'nullable-state.ts'),
		react = join(dir, 'nullable-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react' {export function useState<T>(init:T|(()=>T)):[T,(next:T|((prev:T)=>T))=>void]}`
	);
	writeFileSync(
		path,
		`
 import * as UI from 'react';
 interface Metrics {sampleCount:number}
 interface Wire {publishedCount:number}
 function measure():Metrics{return {sampleCount:7}}
 function publish():Wire{return {publishedCount:9}}
 function render(){
 const [m,set]=UI.useState<Metrics|null>(null);
 const [w,send]=UI.useState<Wire|null>(null);
 set(measure());send(publish());
 return [m?.sampleCount,JSON.stringify(w)];
 }
 render();
 export const result=render();
 `
	);
	await compile([path, react], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/nullable-state.js'), 'utf8');
	assert.doesNotMatch(js, /\.sampleCount\b/);
	const body = js.replace(
		/import[^;]+from ['"]react['"];/,
		'const slots=[];let i=0;const UI={useState(initial){const n=i++%2;return [slots[n]??initial,x=>slots[n]=x]}};'
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(body).toString('base64')
	);
	assert.deepEqual(mod.result, [7, '{"publishedCount":9}']);
});
test('a spread override in a growing array updates the same field as the declared source', async () => {
	const path = join(dir, 'growth.ts');
	writeFileSync(
		path,
		`
 interface Section {pageCount:number; name:string}
 function read(section:Section){return section.pageCount}
 function revise(initial:Section){
 const pages=[];
 pages.push({...initial,pageCount:initial.pageCount+1});
 return [read(initial),read(pages[0]!),pages[0]!.pageCount];
 }
 export const result=revise({pageCount:3,name:'entry'});
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/growth.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [3, 4, 4]);
	assert.doesNotMatch(js, /\.pageCount\b/);
});

test('route handles share their mapped match layout only when all readers agree', async () => {
	const path = join(dir, 'router.ts'),
		route = join(dir, 'route.ts'),
		router = join(dir, 'react-router.d.ts');
	writeFileSync(
		router,
		`declare module 'react-router'{export function useMatches():Array<{handle:unknown}>;export function Meta():void}`
	);
	writeFileSync(
		route,
		`export const handle={featureConfig:{windowSize:42}};`
	);
	for (const exposed of [
		'',
		'JSON.stringify(list);',
		'JSON.stringify(read());',
		'void import("react-router");',
		'Renderer();',
	]) {
		writeFileSync(
			path,
			`
 import {useMatches as read${exposed === 'Renderer();' ? ',Meta as Renderer' : ''}} from 'react-router';
 interface Feature {windowSize:number}
 interface Config {featureConfig?:Feature}
 export function render(){
 const list=read();
 ${exposed}
 const configs=list.map(row=>(row.handle??{}) as Config);
 return configs[0]?.featureConfig?.windowSize;
 }
 `
		);
		await compile([router, path, route], config, dir, 'remix');
		const producer = readFileSync(join(dir, 'modules/route.js'), 'utf8');
		const consumer = readFileSync(join(dir, 'modules/router.js'), 'utf8');
		if (exposed) assert.match(producer, /featureConfig:/);
		else assert.doesNotMatch(producer, /featureConfig:|windowSize:/);
		const js =
			producer +
			consumer.replace(
				/import[^;]+from ['"]react-router['"];/,
				'const read=()=>[{handle}],Renderer=()=>{};'
			);
		if (exposed.includes('import(')) continue;
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.render(), 42);
	}
});

test('recover concrete rows across generic callbacks without trusting erased input', async () => {
	const path = join(dir, 'row-inference.ts');
	const strict = join(dir, 'strict-rows.json');
	writeFileSync(
		strict,
		JSON.stringify({
			compilerOptions: { module: 'preserve', strict: true, types: [] },
		})
	);
	for (const external of [false, true]) {
		const source = `
 interface Row {longValue:number}
 function collect<T>(rows:T[], run:(xs:T[])=>number){return run(rows)}
 function count(xs:Row[]){return xs.reduce((a,x)=>a+x.longValue,0)}
 const rows=[1,2].map(value=>({longValue:value}));
 const values=rows.flatMap(row=>{
 if(row.longValue===1)return [row];
 const result=[];
 for(let i=0;i<2;i++)result.push(${external ? 'JSON.parse(\'{"longValue":9}\')' : '{...row,longValue:row.longValue+i}'});
 return result;
 }); export const answer=collect(values, group=>count(group));
 `;
		writeFileSync(path, source);
		await compile([path], strict, dir, 'remix');
		const file = join(dir, 'modules/row-inference.js');
		const js = readFileSync(file, 'utf8');
		if (external) assert.match(js, /\.longValue/);
		else {
			assert.doesNotMatch(js, /longValue/);
			assert.match(
				js,
				/@param \{!Array<\{__tscc\$\d+: number\}>\} group/
			);
		}
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.answer, external ? 19 : 6);
		await SourceMapConsumer.with(
			readFileSync(file + '.map', 'utf8'),
			null,
			c => {
				const [name] = c.sources;
				assert.equal(c.sourceContentFor(name!), source);
				const prefix = js
					.slice(0, js.lastIndexOf('answer'))
					.split('\n');
				const loc = c.originalPositionFor({
					line: prefix.length,
					column: prefix.at(-1)!.length,
				});
				assert.equal(
					source
						.split('\n')
						[loc.line! - 1]!.slice(loc.column!, loc.column! + 6),
					'answer'
				);
			}
		);
	}
});

test('a checked array literal assertion shares row keys but a serialized assertion keeps them', async () => {
	const path = join(dir, 'literal-array.ts');
	writeFileSync(
		path,
		`
 interface Row {columnValue:number}
 const rows=[{columnValue:2}] as Row[];
 interface Wire {publicValue:number}
 const sent=[{publicValue:3}] as Wire[];
 export function read(items:Row[]){return items[0]!.columnValue}
 export const result=[read(rows),JSON.stringify(sent)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/literal-array.js'), 'utf8');
	assert.doesNotMatch(js, /columnValue/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [2, '[{"publicValue":3}]']);
});

test('a metadata dictionary keeps its envelope and follows only checked row loads', async () => {
	const path = join(dir, 'store.ts'),
		decl = join(dir, 'three/src/core/Object3D.d.ts');
	mkdirSync(join(dir, 'three/src/core'), { recursive: true });
	writeFileSync(
		decl,
		'declare class Object3D {userData: Record<string,any>;}'
	);
	for (const extra of [
		'',
		'JSON.stringify(object.userData);',
		'JSON.stringify(object);',
		'object.userData.payload=JSON.parse(\'{"values":[{"localCount":4}]}\');',
	]) {
		writeFileSync(
			path,
			`
 interface Item {localCount:number}
 const object:Object3D={userData:{}};
 const values:Item[]=[{localCount:3}];
 Object.assign(object.userData,{payload:{values}});
 ${extra}
 const rows:Item[]=object.userData.payload.values;
 export function read(items:Item[]){return items[0]!.localCount}
 export const result=read(rows);
 `
		);
		await compile([decl, path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/store.js'), 'utf8');
		if (!extra) assert.doesNotMatch(js, /localCount/);
		else assert.match(js, /\.localCount/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.result, extra.includes('parse') ? 4 : 3);
	}
});

test('lazy callback rows keep their layout through aliases unless a namespace escapes', async () => {
	const helper = join(dir, 'rows-helper.ts'),
		main = join(dir, 'rows-main.ts');
	writeFileSync(
		helper,
		`
 export interface Item {longMetric:number}
 export function dispatch(send:(rows:Item[])=>number){
 const batch:Item[]=[{longMetric:14}];
 return send(batch);
 }
 `
	);
	for (const escaped of [false, true]) {
		writeFileSync(
			main,
			`
 import type {Item} from './rows-helper.js';
 export function read(rows:Item[]){return rows[0]!.longMetric}
 export async function run(){
 const {dispatch:invoke}=await import('./rows-helper.js');
 return invoke(read);
 }
 ${escaped ? "export const load=()=>import('./rows-helper.js');" : ''}
 `
		);
		await compile([helper, main], config, dir, 'remix');
		const entry = join(dir, 'modules/rows-main.js');
		const bundle = await build({
			entryPoints: [entry],
			bundle: true,
			write: false,
			format: 'esm',
		});
		const js = bundle.outputFiles[0]!.text;
		if (!escaped) assert.doesNotMatch(js, /longMetric/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(await mod.run(), 14);
		if (escaped)
			assert.equal(
				(await mod.load()).dispatch(
					(rows: { longMetric: number }[]) => rows[0]!.longMetric
				),
				14
			);
	}
});

test('typed assignment shares optional patch keys and nested rows without exposing the result', async () => {
	const path = join(dir, 'patch-row.ts');
	writeFileSync(
		path,
		`
 interface Row {details:{internalLabel:string};isPending?:boolean}
 export function replace(dest:Row,src:Row){Object.assign(dest,src,{isPending:false})}
 const original:Row={details:{internalLabel:'before'},isPending:true};
 const replacement:Row={details:{internalLabel:'after'}};
 replace(original,replacement);
 export const result=[original.details.internalLabel,original.isPending];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/patch-row.js'), 'utf8');
	assert.doesNotMatch(js, /internalLabel|isPending/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, ['after', false]);
});

test('tuple extensions follow picked fields through a typed assign return', async () => {
	const path = join(dir, 'picked-tuple.ts');
	writeFileSync(
		path,
		`
 type Pair=readonly [number,number];
 type Decorated=Pair&{readonly thickness:number;readonly pattern:string};
 export function decorate(pair:Pair,style:Pick<Decorated,'thickness'|'pattern'>):Decorated{return Object.assign(pair,style)}
 export function read(p:Decorated){return [p[0],p[1],p.length,p.pattern,p.thickness]}
 type Alias=Decorated;
 export const result=read(decorate([2,4],{pattern:'line',thickness:7}) as Alias);
 interface Source { externalField:number }
 const source:Source={externalField:3};
 export const value=JSON.stringify(source as {externalField:number});
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/picked-tuple.js'), 'utf8');
	assert.match(js, /externalField:/);
	assert.doesNotMatch(js, /\.thickness|\.pattern/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.value, '{"externalField":3}');
	assert.deepEqual(mod.result, [2, 4, 2, 'line', 7]);
});

test('mapped entries track inferred values and protect externally read keys', async () => {
	const path = join(dir, 'map-entry.ts');
	const barrel = join(dir, 'barrel.ts');
	const reader = join(dir, 'reader.ts');
	writeFileSync(barrel, "export * from './map-entry.js';");
	writeFileSync(
		reader,
		"import * as data from './barrel.js';export const check=data.other();import {links as table, output} from './barrel.js'; export const color=table.get('x')!.displayColor;export {output};export function links(){return [{rel:'stylesheet',href:'/style.css'}]}"
	);
	writeFileSync(
		path,
		`
 export function other(){return 17}const data=[['x','blue']] as const;
 export const links=new Map(data.map(([k,v])=>[k,{displayColor:v, unusedLabel:k}] as const));
 const publicColors=new Map(data.map(([k,v])=>[k,{displayColor:v}] as const));
 export const output=[links.get('x')!.displayColor, JSON.stringify(publicColors.get('x'))];
 `
	);
	await compile([path, barrel, reader], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/map-entry.js'), 'utf8');
	assert.doesNotMatch(
		js + readFileSync(join(dir, 'modules/reader.js'), 'utf8'),
		/\.displayColor|unusedLabel/
	);
	const bundle = await build({
		entryPoints: [join(dir, 'modules/reader.js')],
		bundle: true,
		write: false,
		format: 'esm',
	});
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(bundle.outputFiles[0]!.text).toString('base64')
	);
	assert.equal(mod.check, 17);
	assert.equal(mod.color, 'blue');
	assert.deepEqual(mod.links(), [{ rel: 'stylesheet', href: '/style.css' }]);
	assert.deepEqual(mod.output, ['blue', '{"displayColor":"blue"}']);
});

test('traces captured array rows through returned visitors and their local consumers', async () => {
	const model = join(dir, 'visitor-model.ts'),
		page = join(dir, 'visitor-page.ts');
	writeFileSync(
		model,
		`
 interface Point { horizontalCoordinate:number }
 type View = <R>(visit:(batch:readonly Point[], count:number)=>R)=>R;
 export function createView(): View {
  const items:Point[]=[{horizontalCoordinate:42}];
  return visit=>visit(items,items.length);
 }
 export function copy(view:View):Point[]{return view(points=>{const data:Point[]=[...points];return data})}
 function forward(view:View){return view((points,count)=>points[0]!.horizontalCoordinate+count)}
 export function read(view:View){return forward(view)}
 interface Report { publicCoordinate:number }
 type External = <R>(visit:(batch:readonly Report[])=>R)=>R;
 export function expose(): External {
  const items:Report[]=[{publicCoordinate:12}];
  return visit=>visit(items);
 }
 `
	);
	writeFileSync(
		page,
		`
 import {createView as create,read,expose,copy} from './visitor-model.js';
 const view=create();
 const report=expose();
 export const result=[read(view),copy(view)[0]!.horizontalCoordinate,view((_,n)=>n),report(JSON.stringify)];
 `
	);
	await compile([model, page], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/visitor-model.js'), 'utf8');
	assert.doesNotMatch(js, /horizontalCoordinate/);
	const bundle = await build({
		entryPoints: [join(dir, 'modules/visitor-page.js')],
		bundle: true,
		format: 'esm',
		write: false,
	});
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(bundle.outputFiles[0]!.text).toString('base64')
	);
	assert.deepEqual(mod.result, [43, 42, 1, '[{"publicCoordinate":12}]']);
});

test('calling a method through a namespace keeps its receiver observable', async () => {
	const path = join(dir, 'receiver.ts'),
		entry = join(dir, 'receiver-entry.ts');
	writeFileSync(
		path,
		`
 export const row={stableAttribute:42};
 export function inspect(this:{row:unknown}){return JSON.stringify(this.row)}
 `
	);
	writeFileSync(
		entry,
		`
 import {row} from './receiver.js';
 import * as api from './receiver.js';
 export const result=[row.stableAttribute,api.inspect()];
 `
	);
	await compile([path, entry], config, dir, 'remix');
	// Run the emitted ESM directly. Bundling can detach a namespace method
	// from its receiver before the assertion observes the exported object.
	const dependency =
		'data:text/javascript;base64,' +
		readFileSync(join(dir, 'modules/receiver.js')).toString('base64');
	const js = readFileSync(
		join(dir, 'modules/receiver-entry.js'),
		'utf8'
	).replaceAll('./receiver.js', dependency);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [42, '{"stableAttribute":42}']);
});

test('deferred client loader methods adopt typed inputs only with closed component calls', async () => {
	const path = join(dir, 'loader-screen.tsx'),
		child = join(dir, 'loader-child.tsx'),
		helper = join(dir, 'loader-helper.ts'),
		router = join(dir, 'loader-router.d.ts'),
		cfg = join(dir, 'loader-config.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		router,
		`
 declare const React:any;
 declare module 'react-router'{
 export function useLoaderData<T extends (...args:any[])=>any>():ReturnType<T>;
 export function Await(props:{resolve:Promise<unknown>,children?:any}):any;
 }
 `
	);
	writeFileSync(
		helper,
		`
 export function measure(options:{horizontalDistance:number}){function readDistance(){return options.horizontalDistance} return {readDistance}}
 `
	);
	writeFileSync(
		path,
		`
 import {Await,useLoaderData} from 'react-router';
 import {Panel} from './loader-child.js';
 async function prepare(){
 const [{measure}]=await Promise.all([import('./loader-helper.js')]);
 return {measure};
 }
 export function clientLoader(){return {ready:prepare()}}
 export default function Page(){
 const {ready}=useLoaderData<typeof clientLoader>();
 return <Await resolve={ready}>{(tools:Awaited<typeof ready>)=><Panel {...tools}/>}</Await>;
 }
 `
	);
	for (const escaped of [false, true]) {
		writeFileSync(
			child,
			`
 export let forwarded:unknown;
 export function Panel({measure}:{measure:typeof import('./loader-helper.js').measure}){
 ${escaped ? 'forwarded=measure;' : ''}
 return measure({horizontalDistance:12}).readDistance();
 }
 `
		);
		await compile([path, child, helper, router], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/loader-helper.js'), 'utf8');
		const consumer = readFileSync(
			join(dir, 'modules/loader-child.js'),
			'utf8'
		);
		assert.equal(js.includes('.horizontalDistance'), escaped);
		assert.equal(consumer.includes('.readDistance'), escaped);
		const load = (src: string) =>
			import(
				'data:text/javascript;base64,' +
					Buffer.from(src).toString('base64')
			);
		const { Panel } = await load(consumer);
		const { measure } = await load(js);
		assert.equal(Panel({ measure }), 12);
		if (escaped)
			assert.equal(
				(await load(consumer))
					.forwarded({ horizontalDistance: 31 })
					.readDistance(),
				31
			);
	}
});

test('a nullable lazy service keeps function identities while hiding private method keys', async () => {
	const impl = join(dir, 'service.ts'),
		caller = join(dir, 'caller.ts');
	writeFileSync(
		impl,
		`
 export function open(active:boolean){
 if(!active)return null;
 function calculateTotal(x:number){return x*2}
 function readTime(){return 7}
 return {calculateTotal,readTime};
 }
 `
	);
	for (const raw of [false, true]) {
		writeFileSync(
			caller,
			`
 export async function run(){
 const {open}=await import('./service.js');
 const api=open(true)!;
 return [api.calculateTotal(api.readTime()),api.readTime.name,open(false),${raw ? 'Object.keys(api)' : 'null'}];
 }
 `
		);
		await compile([impl, caller], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/caller.js'), 'utf8');
		assert.equal(js.includes('.calculateTotal'), raw);
		const bundle = await build({
			entryPoints: [join(dir, 'modules/caller.js')],
			bundle: true,
			write: false,
			format: 'esm',
		});
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(bundle.outputFiles[0]!.text).toString('base64')
		);
		assert.deepEqual(await mod.run(), [
			14,
			'readTime',
			null,
			raw ? ['calculateTotal', 'readTime'] : null,
		]);
	}
});

test('local context and memo comparators preserve private typed method layouts', async () => {
	const path = join(dir, 'context.tsx'),
		react = join(dir, 'context.d.ts'),
		cfg = join(dir, 'context.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		react,
		`
 declare module 'react'{
 export interface Context<T>{Provider:(props:{value:T})=>unknown}
 export function createContext<T>(initial:T):Context<T>;
 export function useContext<T>(ctx:Context<T>):T;
 export function memo<P>(f:(props:P)=>number,same:(a:P,b:P)=>boolean):(p:P)=>number;
 export function useMemo<T>(f:()=>T,deps:unknown[]):T;
 }
 `
	);
	for (const exposed of [false, true]) {
		writeFileSync(
			path,
			`
 import {createContext,useContext,memo,useMemo} from 'react';
 const React={createElement:(f:any,props:any)=>f(props)};
 interface Actions {currentPosition:number;seekForward(step:number):number}
 const Context=createContext<Actions|null>(null);
 function read({player}:{player:Actions}){return player.seekForward(player.currentPosition)}
 const Display=memo(read,(a,b)=>a.player.seekForward===b.player.seekForward);
 function play(){
 const player=useMemo<Actions>(()=>({currentPosition:5,seekForward:n=>n+1}),[]);
 const output=<Display player={player}/>;
 const provided=<Context.Provider value={player}/>;
 const loaded=useContext(Context)!;
 return [output,loaded.seekForward(8),${exposed ? 'JSON.stringify(loaded)' : 'null'}];
 }
 export const result=play();
 `
		);
		await compile([path, react], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/context.js'), 'utf8');
		assert.equal(js.includes('.currentPosition'), exposed);
		assert.equal(js.includes('.seekForward'), exposed);
		const body = js.replace(
			/import[^;]+from ['"]react['"];/,
			'let value;const createContext=()=>({Provider:p=>value=p.value}),useContext=()=>value,memo=f=>f,useMemo=f=>f();'
		);
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(body).toString('base64')
		);
		assert.deepEqual(mod.result, [
			6,
			9,
			exposed ? '{"currentPosition":5}' : null,
		]);
	}
});

test('typed method keys remain public when a reader observes an inferred function name', async () => {
	const path = join(dir, 'method-name.ts');
	writeFileSync(
		path,
		`
 interface Actions {longLabel():string; privateCommand():number}
 export const api:Actions={longLabel:()=>'',privateCommand:()=>7};
 export const result=[api.longLabel.name,api.privateCommand()];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/method-name.js'), 'utf8');
	assert.doesNotMatch(js, /privateCommand/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, ['longLabel', 7]);
});

test('primitive conversion leaves internal data columns private but a custom String observes its input', async () => {
	const path = join(dir, 'primitive.ts');
	writeFileSync(
		path,
		`
 interface Row {serialNumber:number}
 export const sample:Row={serialNumber:5};
 export function label(item:string|Row){return String(item)}
 interface Public {serialNumber:number}
 const message:Public={serialNumber:4};
 function custom(String:(arg:unknown)=>string){return String(message)}
 export const result=[label(sample),sample.serialNumber,custom(JSON.stringify)];
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/primitive.js'), 'utf8');
	assert.doesNotMatch(js, /sample\.serialNumber/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, ['[object Object]', 5, '{"serialNumber":4}']);
});

test('a class implementing an optional interface key agrees with its other literal producers', async () => {
	const path = join(dir, 'implementation.ts');
	writeFileSync(
		path,
		`
 interface Model{optionalCaption?:string}
 class Example implements Model {optionalCaption='from class'}
 export const literal:Model={optionalCaption:'from literal'};
 export function read(value:Model){return value.optionalCaption}
 export const instance=new Example;
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/implementation.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.read(mod.instance), 'from class');
	assert.equal(mod.read(mod.literal), 'from literal');
});

test('callback properties forward exact local results but protect independent producers', async () => {
	const path = join(dir, 'callback-result.ts');
	for (const foreign of [true, false]) {
		writeFileSync(
			path,
			`
interface State {regionalSetting:number}
const state:State={regionalSetting:42};
const current=()=>${foreign ? '({regionalSetting:21})' : 'state'};
function read(input:State){return input.regionalSetting}
function show(control:{current:()=>State}){let latest:State|undefined;latest=control.current();return read(latest)+read(control.current())}
export const result=[show({current}),read(state)];
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/callback-result.js'),
			'utf8'
		);
		assert.equal(js.includes('.regionalSetting'), foreign);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [foreign ? 42 : 84, 42]);
	}
});

test('receiver-free factory methods separate observed names from data stored in a Map', async () => {
	const path = join(dir, 'local-method.ts');
	for (const key of ['name', 'this', 'opaque', 'none']) {
		writeFileSync(
			path,
			`
function open(){return {remainingCount:3,readCount(){return ${key === 'this' ? 'this.remainingCount' : '3'}}}}
const cache=new Map<string,ReturnType<typeof open>>();
cache.set('key',open());
const row=cache.get('key') ?? open();
cache.set('key',row);for(const item of cache.values())item.readCount();for(const [k,v] of cache) if(k.length) v.readCount();
export const result=[row.readCount(),row.remainingCount,${key === 'name' ? 'row.readCount.name' : key === 'opaque' ? 'Object.keys(row).join()' : 'null'}];
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/local-method.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [
			3,
			3,
			key === 'name'
				? 'readCount'
				: key === 'opaque'
					? 'remainingCount,readCount'
					: null,
		]);
		if (key === 'none' || key === 'name')
			assert.equal(js.includes('.remainingCount'), false);
		if (key === 'none') assert.equal(js.includes('.readCount'), false);
	}
});

test('native Map iterators preserve serialized keys independently from private values', async () => {
	const path = join(dir, 'map-entry.ts');
	writeFileSync(
		path,
		`
function run(){
const cache=new Map<{preservedName:string},{remainingCount:number}>();
cache.set({preservedName:'test'},{remainingCount:3});
const result:(number|string)[]=[];
for(const [k,v] of cache) result.push(JSON.stringify(k),v.remainingCount);
for(const [k,v] of cache.entries()) result.push(k.preservedName,v.remainingCount);
return result;
}
export const result=run();
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/map-entry.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, ['{"preservedName":"test"}', 3, 'test', 3]);
	assert.equal(js.includes('remainingCount'), false);
});

test('truth tests and call-only aliases keep anonymous methods private unless a value escapes', async () => {
	const path = join(dir, 'test-use.ts');
	writeFileSync(
		path,
		`
type Entry={loadPreview?:()=>number; drawOutline:()=>number; exposedName:()=>number; guardedEscape:()=>number};
function run(options:Entry){
 const {drawOutline:draw,exposedName:exposed}=options;
 const saved=true && options.guardedEscape;
 return [options.loadPreview?options.loadPreview():0,draw(),exposed.name,saved.name];
}
export const result=run({loadPreview:()=>3,drawOutline:()=>4,exposedName:()=>5,guardedEscape:()=>6});
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/test-use.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [3, 4, 'exposedName', 'guardedEscape']);
	assert.doesNotMatch(js, /loadPreview|drawOutline/);
});

test('decorated factory results forward arguments only when every invocation is known', async () => {
	const path = join(dir, 'decorated.ts');
	for (const escaped of ['private', 'direct', 'nested']) {
		writeFileSync(
			path,
			`
function create(){
 const update=(rows:readonly {openingWidth:number}[])=>rows[0]!.openingWidth;
 return Object.assign(update,{reset:()=>1});
}
const update=create();
const rows=[{openingWidth:5}];
export const result=update(rows)+update.reset();
${escaped === 'private' ? '' : 'declare function publish(x:unknown):void;publish(' + (escaped === 'nested' ? '{update}' : 'update') + ');export const external=update;'}
`
		);
		await compile([path], config, dir, 'remix');
		const js =
			'const publish=fn=>void (fn.update??fn)([{openingWidth:7}]);' +
			readFileSync(join(dir, 'modules/decorated.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.result, 6);
		assert.equal(js.includes('.openingWidth'), escaped !== 'private');
		if (escaped !== 'private')
			assert.equal(mod.external([{ openingWidth: 7 }]), 7);
	}
});

test('decorated function arguments retain private extra fields through map and reduce', async () => {
	const path = join(dir, 'decorated-rows.ts');
	writeFileSync(
		path,
		`
function makeRow(n:number){return {openingWidth:n,unrelatedHeight:n+1}}
function create(){
 const update=(rows:readonly {openingWidth:number}[])=>rows[0]!.openingWidth;
 return Object.assign(update,{reset:()=>1});
}
const update=create();
const rows=[1,2].map(n=>makeRow(n));
export const result=update(rows)+update.reset()+rows.reduce((a,r)=>a+r.unrelatedHeight,0);
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/decorated-rows.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.result, 7);
	assert.doesNotMatch(js, /\.unrelatedHeight/);
});

test('private inferred siblings avoid fixed typed names and exposed copies', async () => {
	const path = join(dir, 'mixed.ts');
	for (const escaped of [true, false]) {
		writeFileSync(
			path,
			`
 function first(item:{publicWidth:number}){return item.publicWidth}
 function run(){
 const row={publicWidth:11,inferredHeight:13,a:3};
 return [first(row),row.inferredHeight,row.a,${escaped ? 'JSON.stringify(row)' : 'null'}];
 }
 export const result=run();`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/mixed.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [
			11,
			13,
			3,
			escaped ? '{"publicWidth":11,"inferredHeight":13,"a":3}' : null,
		]);
		if (!escaped) assert.doesNotMatch(js, /\.publicWidth|\.inferredHeight/);
	}
});

test('typed method inputs can cross async local implementations with independently escaping slots', async () => {
	const path = join(dir, 'method-row.ts');
	for (const foreign of [false, true]) {
		writeFileSync(
			path,
			`
interface Row {remainingTotal:number}
interface Extra {outerCount:number}
interface Viewer {read(row:Row,extra:Extra):Promise<number>}
const row:Row={remainingTotal:5};
const extra:Extra={outerCount:2};
async function run(view:Viewer){return view.read(row,extra)}
const viewer:Viewer={read:async(value,extra)=>value.remainingTotal+JSON.stringify(extra).length};
export const result=run(viewer);
${foreign ? 'declare function other():Viewer;export const external=run(other());' : ''}
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/method-row.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(
					'const other=()=>({read:async r=>r.remainingTotal});' + js
				).toString('base64')
		);
		assert.equal(await mod.result, 21);
		if (foreign) assert.equal(await mod.external, 5);
		assert.equal(js.includes('.remainingTotal'), foreign);
	}
});

test('nullable state updaters track guarded callback returns and reject external replacements', async () => {
	const path = join(dir, 'nullable-change.ts'),
		react = join(dir, 'nullable-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react'{export function useState<T>(init:T):[T,(next:T|((prev:T)=>T))=>void]}`
	);
	for (const external of [true, false]) {
		writeFileSync(
			path,
			`
import {useState} from 'react';
interface Model {positionIndex:number;allowPreview:boolean}
declare function supplied(input:Model):Model;
function test(){
const [state,replace]=useState<Model|null>(null);
function modify(change:(prev:Model)=>Model){
 replace(prev=>prev==null?prev:change(prev));
}
replace({positionIndex:1,allowPreview:false});
modify(prev=>({...prev,positionIndex:prev.positionIndex+1}));
modify(prev=>({...prev,allowPreview:!prev.allowPreview}));
${external ? 'modify(supplied)' : ''}
return state && [state.positionIndex,state.allowPreview];
}
export const read=test;
`
		);
		await compile([path, react], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/nullable-change.js'),
			'utf8'
		);
		const body = js.replace(
			/import[^;]+from ['"]react['"];/,
			'let current=null;const supplied=v=>({...v,positionIndex:10}),useState=()=>[current,x=>current=typeof x==="function"?x(current):x];'
		);
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(body).toString('base64')
		);
		assert.equal(mod.read(), null);
		assert.deepEqual(mod.read(), [external ? 10 : 2, true]);
		assert.equal(js.includes('.positionIndex'), external);
	}
});

test('client loader data spread into a local view exposes only its prop names', async () => {
	const path = join(dir, 'spread-loader.tsx'),
		router = join(dir, 'spread-router.d.ts'),
		cfg = join(dir, 'spread-config.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		router,
		`declare const React:any;
declare module 'react-router'{export function useLoaderData<T extends (...args:any[])=>any>():Awaited<ReturnType<T>>}`
	);
	for (const external of [false, true]) {
		writeFileSync(
			path,
			`
import {useLoaderData} from 'react-router';
interface Inner {totalAmount:number}
interface Envelope {snapshot:Inner}
async function prepare():Promise<Envelope>{return {snapshot:{totalAmount:22}}}
export function clientLoader(){return prepare()}
function Display({snapshot}:{snapshot:Inner}){return snapshot.totalAmount}
declare function Foreign(props:Envelope):number;
export default function Page(){
const payload=useLoaderData<typeof clientLoader>();
return <${external ? 'Foreign' : 'Display'} {...payload}/>;
}
`
		);
		await compile([path, router], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/spread-loader.js'), 'utf8');
		const body =
			js.replace(
				/import[^;]+from ['"]react-router['"];/,
				'let value;const useLoaderData=()=>value,React={createElement:(view,props)=>view(props)},Foreign=props=>props.snapshot.totalAmount;'
			) + ';export const set=x=>value=x;';
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(body).toString('base64')
		);
		const data = await mod.clientLoader();
		mod.set(data);
		assert.equal(mod.default(), 22);
		assert.deepEqual(Object.keys(data), ['snapshot']);
		assert.equal(Object.hasOwn(data.snapshot, 'totalAmount'), external);
	}
});

test('tagged alternatives share common columns without colliding with alternative-specific keys', async () => {
	const path = join(dir, 'tagged.ts');
	for (const exposed of [false, true]) {
		writeFileSync(
			path,
			`
type Event={eventType:'ready';progressCount:number;sharedID:number}|{eventType:'failed';failureCode:number;sharedID:number;a:string};
function first():Event{return {eventType:'ready',progressCount:3,sharedID:1}}
function last():Event{return {eventType:'failed',failureCode:17,sharedID:2,a:'x'}}
function render(e:Event){return [e.sharedID,e.eventType==='ready'?e.progressCount:e.failureCode,"progressCount" in e]}
function send(e:Event){return ${exposed ? 'JSON.stringify(e)' : 'null'}}
export const result=[render(first()),render(last()),send(first()),send(last())];
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/tagged.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [
			[1, 3, true],
			[2, 17, false],
			exposed
				? '{"eventType":"ready","progressCount":3,"sharedID":1}'
				: null,
			exposed
				? '{"eventType":"failed","failureCode":17,"sharedID":2,"a":"x"}'
				: null,
		]);
		if (!exposed)
			assert.doesNotMatch(
				js,
				/\.(eventType|progressCount|sharedID|failureCode)/
			);
	}
});

test('tagged alternatives cross a callback into an initially empty React state cell', async () => {
	const path = join(dir, 'event-cell.ts'),
		react = join(dir, 'event-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react'{export function useState<T>():[T|undefined,(next:T|undefined)=>void]}`
	);
	writeFileSync(
		path,
		`
import {useState} from 'react';
interface Progress {receivedCount:number}
type Status={statusName:'busy';progressInfo?:Progress}|{statusName:'failed';errorCode:number};
interface Bus{notify:(status:Status|undefined)=>void}
function run(bus:Bus,fail:boolean){
 if(fail)bus.notify({statusName:'failed',errorCode:4});
 else bus.notify({statusName:'busy',progressInfo:{receivedCount:8}});
}
export function render(fail:boolean){
 const [current,replace]=useState<Status>();
 run({notify:value=>replace(value)},fail);
 return current?.statusName==='busy'?current.progressInfo?.receivedCount:current?.errorCode;
}
`
	);
	await compile([path, react], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/event-cell.js'), 'utf8');
	const body = js.replace(
		/import[^;]+from ['"]react['"];/,
		'let value;const useState=()=>[value,x=>value=x];'
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(body).toString('base64')
	);
	assert.deepEqual(
		[mod.render(false), mod.render(true), mod.render(false)],
		[undefined, 8, 4]
	);
	assert.doesNotMatch(
		js,
		/\.(statusName|progressInfo|receivedCount|errorCode)/
	);
});

test('methods attached to local callable results respect forwarding factories and escapes', async () => {
	const path = join(dir, 'attached.ts');
	for (const exposure of [
		'',
		'publish(handle);',
		'export {handle};',
		'publish({handle});',
		'publish(handle.read);',
	]) {
		writeFileSync(
			path,
			`
 type Row={longInternalColumn:number};
 function decorate(){
 function tick(){return 1}
 return Object.assign(tick,{ read(row:Row){return row.longInternalColumn} });
 }
 function forward(){return decorate()}
 const handle=forward();
 const row:Row={longInternalColumn:4};
 declare function publish(value:unknown):void;
 ${exposure}
 export const result=handle()+handle.read(row);`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/attached.js'), 'utf8');
		assert.equal(js.includes('.longInternalColumn'), !!exposure, js);
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(
					'const publish=x=>{let f=x.handle??x;if((f.read??f)({longInternalColumn:9})!==9)throw Error("foreign input")};' +
						js
				).toString('base64')
		);
		assert.equal(mod.result, 5);
	}
});
test('router outlet context requires a single matching local spread reader', async () => {
	const path = join(dir, 'outlet.tsx'),
		router = join(dir, 'router.d.ts'),
		cfg = join(dir, 'cfg.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		router,
		`declare const React:any;declare module 'react-router'{export function Outlet(p:{context?:unknown}):any;export function useOutletContext<T>():T}`
	);
	for (const leak of [
		'',
		'export function report(){return JSON.stringify(useOutletContext<Row>())}',
		'export function other(){return <Outlet context={{localColumn:15}}/>;}',
	]) {
		writeFileSync(
			path,
			`
 import {Outlet,useOutletContext} from 'react-router';
 function Display({localColumn,extra}:{localColumn:number;extra:number}){return localColumn+extra}
 type Row=Omit<Parameters<typeof Display>[0],'extra'>;
 export function send(){return <Outlet context={{localColumn:23} satisfies Row}/>;}
 export function view(){const props=useOutletContext<Row>();return <Display {...props} extra={2}/>;}
 ${leak}
 `
		);
		await compile([path, router], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/outlet.js'), 'utf8');
		const body = js.replace(
			/import[^;]+from ['"]react-router['"];/,
			'let ctx;const Outlet=p=>ctx=p.context,useOutletContext=()=>ctx,React={createElement:(view,props)=>view(props)};'
		);
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(body).toString('base64')
		);
		const context = mod.send();
		assert.equal(mod.view(), 25, js);
		assert.equal(Object.hasOwn(context, 'localColumn'), !!leak, js);
		if (mod.report) assert.equal(mod.report(), '{"localColumn":23}');
	}
});
test('literal JSX spread keys follow imported local components but never foreign props', async () => {
	const pane = join(dir, 'pane.tsx'),
		page = join(dir, 'spread-page.tsx'),
		cfg = join(dir, 'cfg.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		pane,
		`
interface Props{readonly longInput?:number;readonly children?:unknown}
export function Pane(props:Props){return props.longInput}`
	);
	for (const other of ['', 'export const callback=Alias;']) {
		writeFileSync(
			page,
			`
import {Pane as Alias} from './pane.js';
declare const React:any;
const longInput=42;
export function Page(){return <Alias {...{longInput}}>content</Alias>}
${other}`
		);
		await compile([pane, page], cfg, dir, 'remix');
		const view = readFileSync(join(dir, 'modules/pane.js'), 'utf8');
		const body = readFileSync(
			join(dir, 'modules/spread-page.js'),
			'utf8'
		).replace(
			/import[^;]+from [^;]+;/,
			'const Alias=Pane,React={createElement:(fn,p)=>fn(p)};'
		);
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(view + ';' + body).toString('base64')
		);
		assert.equal(mod.Page(), 42);
		assert.equal(view.includes('.longInput'), !!other, view);
		if (other) assert.equal(mod.callback({ longInput: 5 }), 5);
	}
});
test('indexed reads through generic arrays follow the producer layout', async () => {
	const path = join(dir, 'bounded_array.ts');
	writeFileSync(
		path,
		`
function prop<T extends readonly {innerKey:unknown}[]>(x:T,n:number):T[number]['innerKey']{return x[n].innerKey}
function fixed<T extends readonly {fixedKey:number}[]>(x:T){return x[0].fixedKey}
function quoted<T extends readonly {quotedKey:number}[]>(x:T){return x['0'].quotedKey}
function union<T extends readonly {unionKey:number}[]|{[index:number]:{unionKey:number}}>(x:T,n:number){return x[n].unionKey}
function opt<T extends readonly {optionalKey:number}[]>(x:T|undefined,n:number){return x?.[n]?.optionalKey}
function pass<T extends readonly {wireKey:number}[]>(x:T,n:number){return x[n]}
function tuple<T extends readonly [{firstKey:number},{nextKey:number}]>(x:T){return x[1].nextKey}
function write<T extends {writeKey:number}[]>(x:T,n:number){x[n].writeKey++;return x[n].writeKey}
function tupleChoice<T extends readonly [{itemKey:number},{itemKey:number}]>(x:T,b:boolean){return x[b?"0":"1"].itemKey}
export function run(){return [
prop([{innerKey:1},{innerKey:2}],1),
fixed([{fixedKey:3}]),
quoted([{quotedKey:4}]),
union([{unionKey:5}],0),
opt([{optionalKey:6}],0),
JSON.stringify(pass([{wireKey:7}],0)),
tuple([{firstKey:-1},{nextKey:8}]),
write([{writeKey:8}],0),tupleChoice([{itemKey:1},{itemKey:10}],false)
]}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([path], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/bounded_array.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.run(), [2, 3, 4, 5, 6, '{"wireKey":7}', 8, 9, 10]);
		if (mode === 'remix')
			assert.doesNotMatch(
				js,
				/innerKey|fixedKey|quotedKey|optionalKey|writeKey/
			);
	}
});
test('optional indexed reads keep inferred Array.from rows linked through the container', async () => {
	const path = join(dir, 'optional.ts');
	writeFileSync(
		path,
		`
function labels(enabled:boolean,index:number){
const table=enabled?{columns:Array.from({length:2},(_,i)=>({shortLabel:i,extendedLabel:i+10}))}:undefined;
return [table?.columns[index]?.shortLabel??-1,table?.columns[index+1]?.extendedLabel??-2];
}
export const result=[labels(true,0),labels(true,1),labels(false,0)];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/optional.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [
		[0, 11],
		[1, -2],
		[-1, -2],
	]);
	assert.doesNotMatch(js, /shortLabel|extendedLabel/);
});
test('spreads from inferred rows into typed views share override and indexed spellings', async () => {
	const path = join(dir, 'join-spread.ts');
	for (const factory of [false, true])
		for (const expose of [false, true]) {
			writeFileSync(
				path,
				`
interface View{deltaWidth:number;countHeight:number;a:number}
${factory ? 'function measure(){return {deltaWidth:4,countHeight:10,b:13}}const source=measure();' : 'const table=[{deltaWidth:4,countHeight:10,b:13}];const source=table[0]!;'}
const item:View={...source,a:3};
const other:View={...source,deltaWidth:9,a:2};
for(const key of ['deltaWidth','countHeight'] as const)item[key]+=other[key];
export const result=[item.deltaWidth,item.countHeight,item.a,other.deltaWidth,source.deltaWidth,source.b,${expose ? 'JSON.stringify(source)' : 'null'}];
`
			);
			await compile([path], config, dir, 'remix');
			const js = readFileSync(
				join(dir, 'modules/join-spread.js'),
				'utf8'
			);
			const mod = await import(
				'data:text/javascript;base64,' +
					Buffer.from(js).toString('base64')
			);
			assert.deepEqual(mod.result, [
				13,
				20,
				3,
				9,
				4,
				13,
				expose ? '{"deltaWidth":4,"countHeight":10,"b":13}' : null,
			]);
			assert.doesNotMatch(js, /hasOwnProperty/);
			assert.equal(js.includes('.deltaWidth'), expose, js);
			assert.equal(js.includes('.countHeight'), expose, js);
		}
});
test('nested arrays of anonymous interface rows propagate keys across copy and callback boundaries', async () => {
	const path = join(dir, 'nested.ts');
	for (const wire of [false, true]) {
		writeFileSync(
			path,
			`
interface Sheet{ slots?: {url:string;pageNumber:number;lineNumber:number}[]; tiles:readonly (readonly {columnLabel:string}[])[] }
function create():Sheet{
 const columnLabel='test';const tiles=[[{columnLabel}]];
 return {tiles};
}
function fill(s:Sheet,link:{url:string}){(s.slots??=[]).push({...link,pageNumber:3,lineNumber:7});return s.slots;}
const sheet=create();
const entries=fill(sheet,{url:"x"});
function print(sheet:Sheet){const found=sheet.slots?.find(r=>r.pageNumber===3);return found?[found.lineNumber+found.pageNumber]:[];}
export const result=[print({...sheet,slots:entries.slice()}),sheet.tiles[0]![0]!.columnLabel,${wire ? 'JSON.stringify(sheet)' : 'null'}];
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/nested.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [
			[10],
			'test',
			wire
				? '{"tiles":[[{"columnLabel":"test"}]],"slots":[{"url":"x","pageNumber":3,"lineNumber":7}]}'
				: null,
		]);
		for (const key of ['pageNumber', 'lineNumber', 'columnLabel'])
			assert.equal(js.includes('.' + key), wire, js);
	}
});
test('finite indexed reads and writes protect just the possible keys and reserve missing alternatives', async () => {
	const path = join(dir, 'finite.ts');
	writeFileSync(
		path,
		`
interface Data { northValue:number;southValue:number;hiddenScore:number;itemCount:number }
const row:Data={northValue:2,southValue:4,hiddenScore:8,itemCount:16};
function adjust(k:'northValue'|'southValue'){row[k]++;return row[k]}
function missing(flag:boolean){ const key=flag?'a':'b';return key in row; }
export const result=[adjust('northValue'),adjust('southValue'),row.hiddenScore,row.itemCount,missing(true),missing(false)];`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/finite.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [3, 5, 8, 16, false, false]);
	assert.doesNotMatch(js, /\.(hiddenScore|itemCount)/);
});
test('empty native array constructors link later writes and reject opaque producers', async () => {
	const path = join(dir, 'history.ts');
	for (const source of [
		'new Array<{ eventTime:number; sequenceIndex:number; isOutdoor:boolean }>()',
		'new Array<Row>()',
		'new Array<Row>(0)',
		'Array<Row>()',
		'new Array<Row>(external)',
		'Array.of<Row>(external)',
		'build<Row>(external)',
		'new Custom<Row>()',
		'new Array<Row>() /* exposed */',
	]) {
		writeFileSync(
			path,
			`
/// <reference lib="es2023" />
type Row={ eventTime:number; sequenceIndex:number; isOutdoor:boolean };
declare const external:Row, Custom:ArrayConstructor; const build = Array.of;
const rows=${source};
const item={eventTime:1,sequenceIndex:2,isOutdoor:true};
rows.push(item);
const found=rows.findLast(row=>row.eventTime<=1&&row.sequenceIndex===2);
rows.splice(rows.findLastIndex(r=>r.eventTime===1)+1);
export const result=[found?.isOutdoor,rows.includes(item),rows[0]?.eventTime,${source.includes('exposed') ? 'JSON.stringify(rows)' : 'null'}];`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/history.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(
					'const external={eventTime:0},Custom=Array;' + js
				).toString('base64')
		);
		assert.deepEqual(mod.result, [
			true,
			true,
			source.includes('external') ? 0 : 1,
			source.includes('exposed')
				? '[{"eventTime":1,"sequenceIndex":2,"isOutdoor":true}]'
				: null,
		]);
		assert.equal(
			js.includes('.eventTime'),
			/external|Custom|exposed/.test(source),
			js
		);
	}
});
test('destructured JSX callbacks require matching local implementations at every tag', async () => {
	const src = join(dir, 'picker.tsx'),
		page = join(dir, 'pick.tsx'),
		cfg = join(dir, 'cfg.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	for (const extra of [
		'',
		'<Alias onPick={foreign}/>',
		'<Alias {...other}/>',
		'<Alias onPick={dump}/>',
		'reassign',
	]) {
		writeFileSync(
			src,
			`
declare const replacement:(v?:Match)=>string;
export interface Match { displayName:string }
export function Picker({onPick:send}:{onPick:(v?:Match)=>string}){
 const hit:Match={displayName:"hello"};
 ${extra === 'reassign' ? 'send=replacement;' : ''} return send(hit);
}`
		);

		writeFileSync(
			page,
			`
import {Picker as Alias,type Match} from './picker.js';
declare const React:any,foreign:(x?:Match)=>string,other:any;
const pick=(value?:Match)=>value?.displayName+":"+value?.displayName;
const dump=(value?:${extra.includes('dump') ? 'Match' : 'unknown'})=>JSON.stringify(value);
export function Page(){return <Alias onPick={pick}/>}
export function Other(){return ${extra === 'reassign' ? 'null' : extra || 'null'}}`
		);
		await compile([src, page], cfg, dir, 'remix');
		const view = readFileSync(join(dir, 'modules/picker.js'), 'utf8');
		const body = readFileSync(join(dir, 'modules/pick.js'), 'utf8').replace(
			/import[^;]+from [^;]+;/,
			'const Alias=Picker,React={createElement:(fn,p)=>fn(p)};'
		);
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(
					'const replacement=v=>v.displayName+":"+v.displayName;' +
						view +
						';' +
						body
				).toString('base64')
		);
		assert.equal(mod.Page(), 'hello:hello');
		assert.equal(
			view.includes('displayName: "hello"'),
			!!extra,
			view + body
		);
	}
});
test('callable helper names follow direct calls through forwarding factories', async () => {
	const path = join(dir, 'helpers.ts');
	for (const extra of [
		'',
		'export const publicCopy=first;',
		'export const seen=second.replaceCount.name;',
		'export const seen=Object.keys(first);',
		'export const seen=second.readCount;',
	]) {
		writeFileSync(
			path,
			`
function create(){
 let n=1;
 function advance(){n++}
 return Object.assign(advance,{readCount:()=>n, replaceCount(count:number){n=count; advance()}});
}
function forward(){return create()}
const first=forward(),second=forward();
first();
second.replaceCount(6);
export const result=[first.readCount(),second.readCount()];
${extra}`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/helpers.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [2, 7]);
		assert.equal(js.includes('.readCount('), !!extra, js);
		if (extra.includes('.name')) assert.equal(mod.seen, 'replaceCount');
		if (extra.includes('keys'))
			assert.deepEqual(mod.seen, ['readCount', 'replaceCount']);
	}
});
test('memoized maps keep entry keys separate from private values returned by callbacks', async () => {
	const file = join(dir, 'indexed.ts'),
		react = join(dir, 'map-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react' {export function useMemo<T>(fn:()=>T,deps:unknown[]):T}`
	);
	for (const serialized of [false, true]) {
		writeFileSync(
			file,
			`
import {useMemo} from 'react';
interface Article {label:string}
export function index({links,ids}:{links:readonly Article[],ids: readonly string[]}) {
const {byKey,text}=useMemo(()=>{
const toKey=(i:number)=>'#'+i;
return {byKey:new Map(links.map((link,index)=>[toKey(index),{refCode:ids[index],link}])),text:"!"}
},[links,ids]);
const actions={play:()=>false};return useMemo(()=>({render:({href}:{href?:string})=>{
const resolved=href?byKey.get(href):undefined;
if(!resolved)return text;
const {refCode,link}=resolved;
return ${serialized ? 'JSON.stringify(resolved)' : 'refCode+link.label'};
}}),[byKey,actions.play])
}`
		);
		await compile([file, react], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/indexed.js'),
			'utf8'
		).replace(/import[^;]*;/, 'const useMemo=fn=>fn();');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const page = mod.index({ links: [{ label: 'here' }], ids: ['3'] });
		assert.equal(page.render({}), '!');
		assert.equal(
			page.render({ href: '#0' }),
			serialized ? '{"refCode":"3","link":{"label":"here"}}' : '3here'
		);
		assert.equal(js.includes('refCode: ids'), serialized, js);
	}
});
test('React dependencies do not merge callable receivers with each other or numeric inputs', async () => {
	const file = join(dir, 'frame.ts'),
		react = join(dir, 'frame-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react' {export function useEffect(fn:()=>void,deps:unknown[]):void}`
	);
	for (const escaped of [false, true]) {
		writeFileSync(
			file,
			`
import {useEffect as effect} from 'react';
function make(){
 function project(n:number){return {depthValue: n+1, visibleFlag:n>1}}
 const frame={project};
 return {frame, zoom:3}
}
const geometry=make();
const frame=geometry.frame;
const distance=geometry.zoom*2;
const value=frame.project(distance);
export const result=[value.depthValue,value.visibleFlag];
effect(()=>{},[geometry,frame,distance]);
${escaped ? 'export const detail=JSON.stringify(value);' : ''}`
		);
		await compile([file, react], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/frame.js'), 'utf8').replace(
			/import[^;]*;/,
			'const effect=()=>{};'
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [7, true]);
		assert.equal(js.includes('.depthValue'), escaped, js);
		if (escaped)
			assert.equal(mod.detail, '{"depthValue":7,"visibleFlag":true}');
	}
});
test('forwarded callback slots link recursive callers and reject opaque alternatives', async () => {
	const file = join(dir, 'relay.ts');
	for (const mode of ['local', 'serialize', 'untracked', 'escaped']) {
		writeFileSync(
			file,
			`
type Signal={messageText:string}
type Handler=(msg:Signal)=>string;
function send(cb:Handler){return cb({messageText:'ready'})}
function relay(cb:Handler,count:number):string{
${mode === 'escaped' ? 'keep(cb);' : ''}
return count?relay(cb,count-1):send(cb)}
${mode === 'escaped' ? 'function keep(f:Handler){(globalThis as any).handler=f}' : ''}
${mode === 'untracked' ? 'export function other(f:Handler){return send(f)}' : ''}
export const result=relay(signal=>${mode === 'serialize' ? 'JSON.stringify(signal)' : 'signal.messageText'},2);`
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/relay.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.result,
			mode === 'serialize' ? '{"messageText":"ready"}' : 'ready'
		);
		assert.equal(js.includes("messageText: 'ready'"), mode !== 'local', js);
		if (mode === 'local') assert.doesNotMatch(js, /messageText/);
		if (mode === 'untracked')
			assert.equal(mod.other(JSON.stringify), '{"messageText":"ready"}');
		if (mode === 'escaped') {
			const g = globalThis as typeof globalThis & {
				handler?: (msg: { messageText: string }) => string;
			};
			assert.equal(g.handler?.({ messageText: 'check' }), 'check');
			delete g.handler;
		}
	}
});
test('forwarded callback slots carry record return annotations across wrappers', async () => {
	const file = join(dir, 'relayResult.ts');
	writeFileSync(
		file,
		`
type Result={processedValue:number}
function apply(fn:()=>Result){return fn()}
function delegate(factory:()=>Result){return apply(factory)}
export const answer=delegate(()=>({processedValue:42})).processedValue;`
	);
	await compile([file], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/relayResult.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.answer, 42);
	assert.doesNotMatch(js, /processedValue/);
	assert.match(js, /function\(\): \{__tscc\$\d+: number\}/);
});
test('optional state sinks accept fresh records and retain keys observed by another consumer', async () => {
	const file = join(dir, 'signals.ts'),
		react = join(dir, 'signals-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react' {
export function useState<T>():[T|undefined,(value:T|undefined)=>void];
export function useState<T>(initial:T):[T,(value:T)=>void];
}`
	);
	for (const serialized of [false, true]) {
		writeFileSync(
			file,
			`
import {useState} from 'react';
interface Position {screenWidth:number}
interface Orientation {currentlySpinning:boolean}
function open(width:number,report:(x:Position|undefined)=>void,rotate:(x:Orientation)=>void){
let entry:Position|undefined;
if(width)entry={screenWidth:width};
report(entry);
const next={currentlySpinning:width>0};
rotate(next);
${serialized ? 'return JSON.stringify([entry,next]);' : ''}
}
export function view(){
const [p,setP]=useState<Position>();
const [r,setR]=useState<Orientation>({currentlySpinning:false});
const detail=open(21,setP,setR);
return [p?.screenWidth,r.currentlySpinning,detail];
}`
		);
		await compile([file, react], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/signals.js'),
			'utf8'
		).replace(
			/import[^;]*;/,
			'const values=[];let i=0;function useState(initial){let k=i++%2;return [values[k]??initial,x=>values[k]=x]}'
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		mod.view();
		assert.deepEqual(mod.view(), [
			21,
			true,
			serialized
				? '[{"screenWidth":21},{"currentlySpinning":true}]'
				: undefined,
		]);
		for (const name of ['screenWidth', 'currentlySpinning'])
			assert.equal(js.includes('.' + name), serialized, js);
	}
});
test('optional state sinks reject a forwarded setter with an erased input', async () => {
	const file = join(dir, 'opaqueSignal.ts'),
		react = join(dir, 'opaqueSignal-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react' {export function useState<T>(initial:T):[T,(value:T)=>void]}`
	);
	writeFileSync(
		file,
		`
import {useState} from 'react';
interface Point {screenWidth:number}
function invoke(send:(p:Point)=>void){send(JSON.parse('{"screenWidth":17}'))}
export function view(){
const [p,setP]=useState<Point>({screenWidth:13});
invoke(setP);
return p.screenWidth;
}`
	);
	await compile([file, react], config, dir, 'remix');
	const js = readFileSync(
		join(dir, 'modules/opaqueSignal.js'),
		'utf8'
	).replace(
		/import[^;]*;/,
		'let state;function useState(initial){return [state??initial,x=>state=x]}'
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.view(), 13);
	assert.equal(mod.view(), 17);
});
test('primitive alternatives link inline records across nested arrays without renaming string members', async () => {
	const file = join(dir, 'paragraphs.ts');
	for (const serialize of [false, true]) {
		writeFileSync(
			file,
			`
type Piece=string|{text:string;href:string;rel?:string;length:number}
const link={text:'a',href:'x',length:4};
const more={text:'b',href:'y',rel:'me',length:7};
const paragraphs:Piece[][]=[['visit',link,more]];
export function render(){
return paragraphs.map(row=>row.map(piece=>
typeof piece==='string'?piece:piece.text+piece.href+(piece.rel??'')
)).flat().join(' ')}
export const sizes=paragraphs[0]!.map(piece=>piece.length);
${serialize ? 'export const data=JSON.stringify(paragraphs);' : ''}`
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/paragraphs.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.render(), 'visit ax byme');
		assert.deepEqual(mod.sizes, [5, 4, 7]);
		for (const key of ['text', 'href', 'rel'])
			assert.equal(js.includes('.' + key), serialize, js);
		if (serialize)
			assert.equal(
				mod.data,
				'[["visit",{"text":"a","href":"x","length":4},{"text":"b","href":"y","rel":"me","length":7}]]'
			);
	}
});
test('primitive alternatives preserve external producers through typed arrays', async () => {
	const file = join(dir, 'inputs.ts');
	writeFileSync(
		file,
		`
type Datum=number|{displayValue:number}
const first={displayValue:1}
export function show(other:Datum){
const row:Datum[]=[first,other];
return row.map(item=>typeof item==='number'?item:item.displayValue);
}`
	);
	await compile([file], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/inputs.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.show(3), [1, 3]);
	assert.deepEqual(mod.show({ displayValue: 4 }), [1, 4]);
});
test('primitive alternatives retain only the projections read by an outside caller', async () => {
	const file = join(dir, 'outside.ts');
	writeFileSync(
		file,
		`
interface Row {externalCode:string;privateMessage:string}
const row:Row={externalCode:'A',privateMessage:'B'}
export function read(other:Row){return other.externalCode}
export const text=row.privateMessage
`
	);
	await compile([file], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/outside.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.read({ externalCode: 'C' }), 'C');
	assert.equal(mod.text, 'B');
	assert.doesNotMatch(js, /\.privateMessage/);
});
test('deferred factory calls connect returned receivers across loader props only with a unique source', async () => {
	const file = join(dir, 'lazy.tsx'),
		impl = join(dir, 'actions.ts'),
		view = join(dir, 'widget.tsx'),
		router = join(dir, 'routing.d.ts'),
		cfg = join(dir, 'router.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		router,
		`declare const React:any;
declare module 'react-router'{
 export function useLoaderData<T extends (...args:any[])=>any>():ReturnType<T>;
 export function Await(props:{resolve:Promise<unknown>,children?:any}):any;
}`
	);
	writeFileSync(
		impl,
		`
export function make(){
 function describe(n:number){return {detailText:String(n+1)}}
 return {describe}
}
export function read(x:ReturnType<typeof make>){return x.describe(20).detailText}
`
	);
	for (const mode of [
		'direct',
		'escaped',
		'alternate',
		'namespace',
		'reexport',
	]) {
		writeFileSync(
			view,
			`
export let forwarded:unknown;
export function Panel({make,read}:{make:typeof import('./actions.js').make;read:typeof import('./actions.js').read}){
${mode === 'escaped' ? 'forwarded=make;' : ''}
return read(make())
}`
		);
		writeFileSync(
			file,
			`
import {Await,useLoaderData} from 'react-router';
import {Panel} from './widget.js';
export { forwarded as sibling } from './widget.js';
${mode === 'reexport' ? "export {Panel as PublicView} from './widget.js';" : ''}
${mode === 'namespace' ? "export function other(){return import('./actions.js')}" : ''}
async function prepare(){const [{make,read}]=await Promise.all([import('./actions.js')]);return {make,read}}
export function clientLoader(){return {ready:prepare()}}
export default function Page(){
const {ready}=useLoaderData<typeof clientLoader>();
return <Await resolve={ready}>{(tools:Awaited<typeof ready>)=><Panel {...tools}/>}</Await>
}
${mode === 'alternate' ? 'export function Alternate(props:any){return <Panel {...props}/> }' : ''}
`
		);
		await compile([file, impl, view, router], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/actions.js'), 'utf8');
		const load = (name: string) =>
			import(
				'data:text/javascript;base64,' +
					Buffer.from(
						readFileSync(join(dir, 'modules/' + name + '.js'))
					).toString('base64')
			);
		const { Panel } = await load('widget');
		const actions = await load('actions');
		assert.equal(Panel(actions), '21');
		assert.equal(js.includes('.detailText'), mode !== 'direct', js);
		if (mode !== 'direct')
			assert.equal(actions.make().describe(5).detailText, '6');
	}
});
test('metadata envelope reads and aliases agree across stores with checked array fields', async () => {
	const path = join(dir, 'sceneStore.ts'),
		decl = join(dir, 'three/src/core/Object3D.d.ts');
	mkdirSync(join(dir, 'three/src/core'), { recursive: true });
	writeFileSync(
		decl,
		'declare class Object3D {userData: Record<string,any>;}'
	);
	for (const mode of ['private', 'serialized', 'replacement', 'dynamic']) {
		writeFileSync(
			path,
			`
interface RecordRow{counter:number}
const obj:Object3D=new Object3D();
const data:RecordRow[]=[{counter:3}];
function make(n:number){return {values:data,screenDistance:n,screenHeight:n+1}}
const pair=make(7);
Object.assign(obj.userData,{payload:pair});
if(Date.now()>0)Object.assign(obj.userData,{payload:make(9)});
${mode === 'serialized' ? 'export const full=JSON.stringify(obj.userData.payload);' : mode === 'replacement' ? 'obj.userData.payload=JSON.parse(\'{"values":[{"counter":2}],"screenDistance":3,"screenHeight":4}\');' : mode === 'dynamic' ? 'export function dynamic(key:string){return obj.userData.payload[key]}' : ''}
const list:RecordRow[]=obj.userData.payload.values;
const r=obj.userData.payload;
const {payload:other}=obj.userData;
export const result=[list[0]!.counter,r.screenDistance,other.screenHeight,obj.userData.payload.screenHeight];`
		);
		await compile([path, decl], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/sceneStore.js'),
			'utf8'
		).replace('new Object3D()', '({userData:{}})');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.result,
			mode === 'replacement' ? [2, 3, 4, 4] : [3, 9, 10, 10]
		);
		assert.equal(js.includes('.screenDistance'), mode !== 'private', js);
		if (mode === 'dynamic') assert.equal(mod.dynamic('screenHeight'), 10);
		if (mode === 'serialized')
			assert.equal(JSON.parse(mod.full).screenDistance, 9);
	}
});
test('call-only forwarding preserves observable inferred names through every alias', async () => {
	const path = join(dir, 'reexport.ts');
	for (const mode of ['call', 'observe', 'reflect', 'foreign']) {
		writeFileSync(
			path,
			`
function make(){return {originalOperation(n:number){return n+1}}}
function wrap(){const obj=make();return {outerOperation:obj.originalOperation}}
const tools=wrap();
const again={finalOperation:tools.outerOperation};
export const answer=again.finalOperation(41);
${mode === 'observe' ? 'export const label=again.finalOperation.name;' : mode === 'reflect' ? 'export const label=Object.values(again)[0]!.name;' : mode === 'foreign' ? 'export const api=again;' : ''}`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/reexport.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.answer, 42);
		assert.equal(js.includes('.originalOperation'), mode !== 'call', js);
		if (mode === 'observe' || mode === 'reflect')
			assert.equal(mod.label, 'originalOperation');
		if (mode === 'foreign')
			assert.equal(mod.api.finalOperation.name, 'originalOperation');
	}
});
test('direct namespace calls and dormant library exports do not supply external rows', async () => {
	const defs = join(dir, 'calendar.ts'),
		main = join(dir, 'calendar-client.ts');
	writeFileSync(
		defs,
		`
 export interface Row {eventDate:number}
 export function hasStarted(r:Row){return r.eventDate<10}
 export function fromPreview(rows:Row[]){return rows.map(e=>e.eventDate)}
 export function read(r:Row){return r.eventDate}
 `
	);
	for (const exposed of [false, true]) {
		writeFileSync(
			main,
			`
 import {read, type Row} from './calendar.js';
 import * as calendar from './calendar.js';
 const row:Row={eventDate:7};
 export const result=[read(row),calendar.hasStarted(row)];
 ${exposed ? 'export const outside=calendar;' : ''}
 `
		);
		await compile([main, defs], config, dir, 'remix');
		const entry = join(dir, 'modules/calendar-client.js');
		const output = await build({
			entryPoints: [entry],
			bundle: true,
			write: false,
			format: 'esm',
		});
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(output.outputFiles[0]!.text).toString('base64')
		);
		assert.deepEqual(mod.result, [7, true]);
		if (exposed)
			assert.deepEqual(mod.outside.fromPreview([{ eventDate: 9 }]), [9]);
		const js = readFileSync(entry, 'utf8');
		assert.equal(js.includes('eventDate:'), exposed, js);
	}
});
test('namespace calls and dormant library exports do not supply external rows', async () => {
	const defs = join(dir, 'calendar.ts'),
		main = join(dir, 'calendar-client.ts'),
		barrel = join(dir, 'calendar-index.ts');
	writeFileSync(barrel, `export * from './calendar.js'`);
	writeFileSync(
		defs,
		`
 export interface Row {eventDate:number}
 export function hasStarted(r:Row){return r.eventDate<10}
 export function fromPreview(rows:Row[]){return rows.map(e=>e.eventDate)}
 export function read(r:Row){return r.eventDate}
 `
	);
	for (const exposed of [false, true]) {
		writeFileSync(
			main,
			`
 import {read, type Row} from './calendar-index.js';
 import * as calendar from './calendar-index.js';
 const row:Row={eventDate:7};
 export const result=[read(row),calendar.hasStarted(row)];
 ${exposed ? 'export const outside=calendar;' : ''}
 `
		);
		await compile([main, barrel, defs], config, dir, 'remix');
		const entry = join(dir, 'modules/calendar-client.js');
		const output = await build({
			entryPoints: [entry],
			bundle: true,
			write: false,
			format: 'esm',
		});
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(output.outputFiles[0]!.text).toString('base64')
		);
		assert.deepEqual(mod.result, [7, true]);
		if (exposed)
			assert.deepEqual(mod.outside.fromPreview([{ eventDate: 9 }]), [9]);
		const js = readFileSync(entry, 'utf8');
		assert.equal(js.includes('eventDate:'), exposed, js);
	}
});
test('stateful service receivers keep stable layouts across renders and reject external replacements', async () => {
	const file = join(dir, 'stateful.ts'),
		react = join(dir, 'stateful-react.d.ts');
	writeFileSync(
		react,
		`declare module 'react' {
export function useState<T>():[T|undefined,(value:T|undefined|((old:T|undefined)=>T))=>void];
export function useState<T>(initial:()=>T):[T,(value:T|((old:T)=>T))=>void];
}`
	);
	for (const mode of ['local', 'functional', 'escape', 'json']) {
		writeFileSync(
			file,
			`
import {useState as state} from 'react';
function start(n:number){
 function changeAngle(){return n}
 return {changeAngle}
}
export let replace:any;
export function view(){
const [scene,setScene]=state<ReturnType<typeof start>>(${mode === 'functional' ? '()=>start(2)' : ''});
${mode === 'escape' ? 'replace=setScene;' : ''}
${mode === 'functional' ? 'setScene(old=>start(old.changeAngle()+1));' : 'setScene(start(4))'}
return ${mode === 'json' ? 'scene&&Object.keys(scene)' : 'scene?.changeAngle()'}
}`
		);
		await compile([file, react], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/stateful.js'),
			'utf8'
		).replace(
			/import[^;]*;/,
			'let v;function state(initial){return [v??=initial?.(),x=>{v=typeof x==="function"?x(v):x}]}'
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.view(), mode === 'functional' ? 2 : undefined);
		if (mode === 'escape') mod.replace({ changeAngle: () => 11 });
		assert.deepEqual(
			mod.view(),
			mode === 'escape'
				? 11
				: mode === 'functional'
					? 3
					: mode === 'json'
						? ['changeAngle']
						: 4
		);
		assert.equal(
			js.includes('return { changeAngle }'),
			mode === 'json' || mode === 'escape',
			js
		);
	}
});
test('literal dictionary arguments track direct callers and preserve observable selectors', async () => {
	const file = join(dir, 'select.ts');
	for (const mode of [
		'local',
		'guard',
		'unknown',
		'alias',
		'observed',
		'reflect',
		'arguments',
		'spread',
	]) {
		writeFileSync(
			file,
			`
const table={northernRoute:{cost:10},southernRoute:{cost:20}};
export let seen="";
function select(key:keyof typeof table|'a'){
${mode === 'observed' ? 'seen=key;' : mode === 'arguments' ? 'seen=arguments[0];' : ''}
if(key==='a')return 1;
${mode === 'guard' ? "if(key==='northernRoute')return 42;" : ''}
return table[key].cost;
}
${mode === 'alias' ? 'export const alias=select;' : ''}
${mode === 'reflect' ? 'seen=Object.keys(table).join();' : ''}
export const values=[select('northernRoute'),select('southernRoute'),select('a')];
${mode === 'unknown' ? 'export function get(key:keyof typeof table){return select(key)}' : mode === 'spread' ? "export const extra=select(...['northernRoute'] as const)" : ''}`
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/select.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.values, [mode === 'guard' ? 42 : 10, 20, 1]);
		assert.equal(
			js.includes('southernRoute'),
			mode !== 'local' && mode !== 'guard',
			js
		);
		assert.equal(js.includes('northernRoute'), mode !== 'local', js);
		if (mode === 'alias') assert.equal(mod.alias('southernRoute'), 20);
		if (mode === 'unknown') assert.equal(mod.get('southernRoute'), 20);
		if (mode === 'spread') assert.equal(mod.extra, 10);
	}
});
test('flattened records track scalar and nested producers through copies and reflected rows', async () => {
	const path = join(dir, 'flatten.ts');
	for (const reflected of [false, true]) {
		writeFileSync(
			path,
			`
const grid=[1,2].map(i=>Array.from({length:2},(_,j)=>({columnValue:i+j})));
const direct={columnValue:8};
const mixed=[direct,grid[0]!,[[{columnValue:11}]]].flat(2);
const rows=grid.flat();
export const total=rows.reduce((n,row)=>n+row.columnValue,0)+mixed[0]!.columnValue+mixed.at(-1)!.columnValue;
export const kept=grid.flat(0)[1]![0]!.columnValue;
${reflected ? 'export const payload=JSON.stringify(mixed)' : ''}`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/flatten.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.total, 27);
		assert.equal(mod.kept, 2);
		if (reflected)
			assert.deepEqual(
				JSON.parse(mod.payload),
				[8, 1, 2, 11].map(columnValue => ({ columnValue }))
			);
		assert.equal(js.includes('columnValue'), reflected, js);
	}
});
test('intrinsic Boolean only observes truthiness, including values retrieved from a Map', async () => {
	const path = join(dir, 'truth.ts');
	for (const shadow of [false, true]) {
		writeFileSync(
			path,
			`
const map=new Map<number,{volumeOffset:number}>();
map.set(1,{volumeOffset:11});
export function read(${shadow ? 'Boolean:BooleanConstructor' : ''}){
 const value=map.get(1);
 return Boolean(value)?value!.volumeOffset:0
}`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/truth.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.read(
				(row: { volumeOffset: number }) => row.volumeOffset === 11
			),
			11
		);
		assert.equal(js.includes('volumeOffset:'), shadow, js);
	}
});
test('query combination follows only the observer result and leaves external responses intact', async () => {
	const path = join(dir, 'combined.ts'),
		lib = join(dir, 'combined.d.ts');
	writeFileSync(
		lib,
		`declare module '@tanstack/react-query' {
 export function useQueries<T>(options:{queries:unknown[],combine:(rows:{remoteCount:number}[])=>T}):T;
}
declare module 'react'{export function useCallback<T>(fn:T,deps:unknown[]):T;}`
	);
	for (const mode of ['local', 'memo', 'shadow', 'json', 'spread']) {
		writeFileSync(
			path,
			`
import {useQueries as observe} from '@tanstack/react-query';
import {useCallback as memo} from 'react';
export function read(${mode === 'shadow' ? 'observe:typeof import("@tanstack/react-query").useQueries' : ''}){
 const result=observe({queries:[],combine:${mode === 'memo' ? 'memo(' : ''}(rows:{remoteCount:number}[])=>({localCount:rows[0]!.remoteCount+1})${mode === 'memo' ? ',[])' : ''}${mode === 'spread' ? ',...extra()' : ''}});
 return ${mode === 'json' ? 'JSON.stringify(result)' : 'result.localCount'};
}
function extra(){return {}}
`
		);
		await compile([path, lib], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/combined.js'),
			'utf8'
		).replace(/import [^;]*;/g, '');
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(
					'const observe=o=>o.combine([{remoteCount:9}]),memo=f=>f;' +
						js
				).toString('base64')
		);
		assert.equal(
			mod.read(() => ({ localCount: 12 })),
			mode === 'json' ? '{"localCount":10}' : mode === 'shadow' ? 12 : 10
		);
		assert.equal(
			js.includes('localCount:'),
			!['local', 'memo'].includes(mode),
			js
		);
	}
});
test('array callback forwarding joins parameters and results across all handlers', async () => {
	const path = join(dir, 'forwardmap.ts');
	for (const mode of ['local', 'json', 'escape', 'custom']) {
		writeFileSync(
			path,
			`
type Point={coordinate:number};
type Vertex={positionValue:number};
type Transform=(point:Point)=>Vertex;
function choose(visit:Transform){
 const samples=[{coordinate:10}];
 ${mode === 'escape' ? 'saved=visit;' : ''}
 ${mode === 'custom' ? 'return other.map(visit);' : 'return samples.map(visit);'}
}
export let saved:Transform|undefined;
const other={map(f:Transform){return [f({coordinate:10})]}};
function first(p:Point){return {positionValue:p.coordinate+1}}
function second(p:Point){return {positionValue:p.coordinate+2}}
const rows=[...choose(first),...choose(second)];
export const result=${mode === 'json' ? 'JSON.stringify(rows)' : 'rows.map(r=>r.positionValue).join()'};
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/forwardmap.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.result,
			mode === 'json'
				? '[{"positionValue":11},{"positionValue":12}]'
				: '11,12'
		);
		if (mode === 'escape')
			assert.deepEqual(mod.saved({ coordinate: 10 }), {
				positionValue: 12,
			});
		// The independent other.map method also has a Transform annotation.
		// Only the two callback implementations produce rows for choose.
		if (mode !== 'custom') {
			const handlers = js.slice(
				js.indexOf('function first('),
				js.indexOf('const rows =')
			);
			assert.match(handlers, /function second\(/);
			assert.equal(
				handlers.includes('positionValue:'),
				mode !== 'local',
				js
			);
		}
	}
});
test('unread method names on identity-only objects can shrink without changing class initialization or reflection', async () => {
	const path = join(dir, 'unused-callables.ts');
	writeFileSync(
		path,
		`
export let label='';
const row={unusedMethod(){return 3},unusedArrow:()=>4,visibleClass:class{static {label=this.name}}};
const used={keptMethod(){return 11},deadMethod(){return 22}};
const visible={visibleMethod(){return 5}};
export const values=[Boolean(row),used.keptMethod(),Object.values(visible)[0]!.name];
`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/unused-callables.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.label, 'visibleClass');
	assert.deepEqual(mod.values, [true, 11, 'visibleMethod']);
	assert.doesNotMatch(js, /unusedMethod\(|unusedArrow:|deadMethod\(/);
});
test('JSX lowering keeps implicit factory and fragment reads with custom namespaces', async () => {
	const path = join(dir, 'custom-factory.tsx'),
		cfg = join(dir, 'custom-factory.json');
	for (const pragma of [true, false]) {
		writeFileSync(
			cfg,
			JSON.stringify({
				compilerOptions: {
					module: 'preserve',
					types: [],
					jsx: 'react',
					...(pragma
						? {}
						: {
								jsxFactory: 'view.buildElement',
								jsxFragmentFactory: 'view.groupElements',
							}),
				},
			})
		);
		writeFileSync(
			path,
			`
 ${pragma ? '/** @jsx view.buildElement */\n/** @jsxFrag view.groupElements */' : ''}
 const view={groupElements:'fragment',buildElement(tag:unknown,_props:unknown,...items:unknown[]){return [tag,...items]}};
 export const result=<>ok</>;
 `
		);
		await compile([path], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/custom-factory.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, ['fragment', 'ok']);
	}
});
test('closed loader spreads require the same field declarations and every local component site', async () => {
	const path = join(dir, 'envelope.tsx'),
		router = join(dir, 'loader-shapes.d.ts'),
		cfg = join(dir, 'envelope.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		router,
		`declare const React:any;
declare module 'react-router'{export function useLoaderData<T extends (...args:any[])=>any>():Awaited<ReturnType<T>>}`
	);
	for (const mode of ['local', 'extra', 'reflect', 'other']) {
		writeFileSync(
			path,
			`
import {useLoaderData} from 'react-router';
type Ready = {payloadData:number;failureReason?:never}|{payloadData?:never;failureReason:string};
async function prepare(ok:boolean):Promise<Ready>{if(ok)return {payloadData:10};return {failureReason:'no'}}
export function clientLoader(ok:boolean){return prepare(ok)}
function Display({payloadData,failureReason,title}:Ready&{title:string}){return title+(failureReason??payloadData)}
export default function Page(){
const payload=useLoaderData<typeof clientLoader>();
${mode === 'reflect' ? 'return JSON.stringify(payload);' : ''}
return <Display title="x" {...payload}/>;
}
${mode === 'extra' ? 'export const other=()=> <Display title="x" payloadData={15}/>;' : mode === 'other' ? 'export const other=Display;' : ''}
`
		);
		await compile([path, router], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/envelope.js'), 'utf8');
		const body =
			js.replace(
				/import[^;]+from ['"]react-router['"];/,
				'let value;const useLoaderData=()=>value,React={createElement:(view,props)=>view(props)};'
			) + ';export const set=x=>value=x;';
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(body).toString('base64')
		);
		for (const ok of [true, false]) {
			const data = await mod.clientLoader(ok);
			mod.set(data);
			assert.equal(
				mod.default(),
				mode === 'reflect'
					? JSON.stringify(
							ok ? { payloadData: 10 } : { failureReason: 'no' }
						)
					: ok
						? 'x10'
						: 'xno'
			);
			assert.equal(
				Object.keys(data)[0] === (ok ? 'payloadData' : 'failureReason'),
				mode !== 'local',
				js
			);
		}
	}
});
test('metadata keys across object instances share writes, aliases and static projections', async () => {
	const path = join(dir, 'instanceSlots.ts'),
		decl = join(dir, 'three/src/core/Object3D.d.ts');
	mkdirSync(join(dir, 'three/src/core'), { recursive: true });
	writeFileSync(
		decl,
		'declare class Object3D {userData:Record<string,any>;}'
	);
	for (const mode of [
		'private',
		'dynamic',
		'enumerate',
		'whole',
		'replacement',
		'method',
	]) {
		writeFileSync(
			path,
			`
 const left=new Object3D(),right=new Object3D();
 const sharedLabel='first';
 Object.assign(left.userData,{sharedLabel,otherValue:2});
 right.userData.sharedLabel='second';
 const bag=left.userData;
 const {sharedLabel:label}=bag;
 const {otherValue}=left.userData;
 ${mode === 'dynamic' ? 'export const read=(k:string)=>bag[k]' : mode === 'enumerate' ? 'export const list=Object.keys(bag)' : mode === 'whole' ? 'export const source=JSON.stringify(left)' : mode === 'replacement' ? 'right.userData=JSON.parse(\'{"sharedLabel":"second"}\')' : mode === 'method' ? 'Object.assign(bag,{methodName:()=>0});export const name=bag.methodName.name' : ''}
 export const result=[label,otherValue,right.userData.sharedLabel,bag.a,Object.keys(bag).length];
 `
		);
		await compile([path, decl], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/instanceSlots.js'),
			'utf8'
		).replaceAll('new Object3D()', '({userData:{}})');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [
			'first',
			2,
			'second',
			undefined,
			mode === 'method' ? 3 : 2,
		]);
		if (mode === 'method') assert.equal(mod.name, 'methodName');
		if (mode === 'dynamic') assert.equal(mod.read('sharedLabel'), 'first');
		if (mode === 'enumerate')
			assert.deepEqual(mod.list, ['sharedLabel', 'otherValue']);
		if (mode === 'whole')
			assert.equal(JSON.parse(mod.source).userData.sharedLabel, 'first');
		assert.equal(
			js.includes('.sharedLabel'),
			mode !== 'private' && mode !== 'method',
			js
		);
	}
});
test('namespace-only imports connect calls and isolate reflected dispatch', async () => {
	const src = join(dir, 'projection.ts'),
		entry = join(dir, 'render.ts');
	writeFileSync(
		src,
		`
 export function draw(point:{screenDistance:number}){return point.screenDistance}
 export function measure(row:{clientHeight:number}){return row.clientHeight}
 `
	);
	for (const mode of ['direct', 'dynamic', 'alias', 'shadow']) {
		writeFileSync(
			entry,
			`
 import * as view from './projection.js';
 export const result=view.draw({screenDistance:17});
 ${mode === 'dynamic' ? 'export const lookup=(key:keyof typeof view)=>view[key]' : mode === 'alias' ? 'export const saved=view.draw' : mode === 'shadow' ? 'function other(view:{draw():number}){return view.draw()} export const next=other({draw(){return 6}})' : ''}
 `
		);
		await compile([entry, src], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/render.js'), 'utf8').replace(
			'./projection.js',
			'data:text/javascript;base64,' +
				readFileSync(join(dir, 'modules/projection.js')).toString(
					'base64'
				)
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.result, 17);
		if (mode === 'direct') assert.doesNotMatch(js, /screenDistance:/);
		if (mode === 'shadow') assert.equal(mod.next, 6);
		if (mode === 'dynamic')
			assert.equal(mod.lookup('draw')({ screenDistance: 19 }), 19);
		if (mode === 'alias')
			assert.equal(mod.saved({ screenDistance: 21 }), 21);
	}
});
test('factory spreads into a sole destructured component share all projections and reserve other props', async () => {
	const src = join(dir, 'viewport.tsx'),
		cfg = join(dir, 'projection.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', types: [], jsx: 'react' },
		})
	);
	for (const mode of ['local', 'json', 'another', 'alternate', 'forward']) {
		writeFileSync(
			src,
			`
 const React={createElement(fn:any,props:any){return fn(props)}};
 function screen(n:number){const offsetLeft=n+1;return {offsetLeft,topEdge:n+2,visiblePoints:[n]}}
 function Paint({offsetLeft,topEdge:top,visiblePoints,a,b}:{offsetLeft:number;topEdge:number;visiblePoints:readonly number[];a:number;b?:number}){return [offsetLeft,top,visiblePoints[0],a,b]}
 ${mode === 'another' ? 'export const other=screen(2)' : mode === 'alternate' ? 'export const other=<Paint offsetLeft={1} topEdge={2} visiblePoints={[]} a={0}/>' : mode === 'forward' ? 'export const other=Paint' : ''}
 function render(){const view=screen(5);return [<Paint {...view} a={3}/>,view.visiblePoints[0],${mode === 'json' ? 'JSON.stringify(view)' : '0'}]}
 export const result=render();
 `
		);
		await compile([src], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/viewport.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [
			[6, 7, 5, 3, undefined],
			5,
			mode === 'json'
				? '{"offsetLeft":6,"topEdge":7,"visiblePoints":[5]}'
				: 0,
		]);
		if (mode === 'forward')
			assert.deepEqual(
				mod.other({
					offsetLeft: 3,
					topEdge: 4,
					visiblePoints: [5],
					a: 9,
				}),
				[3, 4, 5, 9, undefined]
			);
		assert.equal(js.includes('.visiblePoints'), mode !== 'local', js);
	}
});
test('shared prop spreads reserve overrides from every tag and reject alternative receivers', async () => {
	const file = join(dir, 'spreadProps.tsx'),
		cfg = join(dir, 'spreadProps.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', types: [], jsx: 'react' },
		})
	);
	for (const mode of ['local', 'escape', 'alternate', 'override']) {
		writeFileSync(
			file,
			`
 const React={createElement(fn:any,props:any){return fn(props)}};
 function Measure({longLabel,otherValue,a,b}:{longLabel:string;otherValue:number;a?:number;b?:number}){return [longLabel,otherValue,a,b]}
 function render(){
 const longLabel='one',common={longLabel,otherValue:7};
 return [<Measure {...common} a={1}/>,<Measure {...common} b={2} ${mode === 'override' ? 'longLabel="two"' : ''}/>,${mode === 'escape' ? 'JSON.stringify(common)' : mode === 'alternate' ? '<Measure longLabel="another" otherValue={1}/>' : '0'}];
 }
 export const result=render();
 `
		);
		await compile([file], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/spreadProps.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result.slice(0, 2), [
			['one', 7, 1, undefined],
			[mode === 'override' ? 'two' : 'one', 7, undefined, 2],
		]);
		if (mode === 'escape')
			assert.equal(mod.result[2], '{"longLabel":"one","otherValue":7}');
		if (mode === 'alternate')
			assert.deepEqual(mod.result[2], [
				'another',
				1,
				undefined,
				undefined,
			]);
		if (mode === 'local') assert.doesNotMatch(js, /otherValue:/);
	}
});
test('method parameters stored on queue entries retain receiver-visible keys', async () => {
	const file = join(dir, 'queue.ts');
	for (const mode of ['closed', 'receiver', 'escape', 'replace', 'assign']) {
		writeFileSync(
			file,
			`
 const tasks=new Map<number,{taskNumber:number,completeTask:()=>number}>();
 function make(){return {request(completeTask:()=>number){
 ${mode === 'assign' ? 'completeTask=function(this:any){return this.taskNumber};' : ''}
 tasks.set(1,{taskNumber:7,completeTask});
 }}}
 const api=make();
 ${mode === 'escape' ? 'export const outside=api;' : mode === 'replace' ? 'api.request=()=>{};' : ''}
 api.request(${mode === 'receiver' ? 'function(this:any){return this.taskNumber}' : '()=>7'});
 export function read(){return tasks.get(1)?.completeTask()}
 export function check(){return tasks.get(1)?.taskNumber}
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/queue.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		if (mode === 'escape')
			mod.outside.request(function (this: { taskNumber: number }) {
				return this.taskNumber;
			});
		assert.equal(mod.read(), mode === 'replace' ? undefined : 7, js);
		assert.equal(mod.check(), mode === 'replace' ? undefined : 7, js);
		if (mode === 'closed') assert.doesNotMatch(js, /\.taskNumber/);
	}
});
test('React DOM listeners keep method names observable to components and other runtimes', async () => {
	const file = join(dir, 'listeners.tsx'),
		cfg = join(dir, 'listeners.json'),
		decl = join(dir, 'jsxr.d.ts');
	writeFileSync(
		decl,
		"declare module 'react/jsx-runtime'{export namespace JSX{interface IntrinsicElements{[s:string]:any}} export function jsx(t:any,p:any):any} declare module 'other/jsx-runtime'{export namespace JSX{interface IntrinsicElements{[s:string]:any}} export function jsx(t:any,p:any):any}"
	);
	for (const mode of [
		'local',
		'inspectElement',
		'nested',
		'wrapper',
		'alias',
		'inspect',
		'custom',
		'external',
		'component',
	]) {
		writeFileSync(
			cfg,
			JSON.stringify({
				compilerOptions: {
					module: 'preserve',
					types: [],
					jsx: 'react-jsx',
					jsxImportSource: mode === 'external' ? 'other' : 'react',
				},
			})
		);
		writeFileSync(
			file,
			`
 const controls={activateButton(){return 7}};
 function Panel(p:{onClick?:()=>number,children?:any}){return p.onClick?.name}
 function inspect(e:any){return e}
 export function render(){return ${mode === 'inspectElement' ? 'inspect(' : mode === 'nested' ? '<div>' : mode === 'wrapper' ? '<Panel>' : ''}<${mode === 'component' ? 'Panel' : mode === 'custom' ? 'my-switch' : 'button'} onClick={controls.activateButton}/>${mode === 'inspectElement' ? ')' : mode === 'nested' ? '</div>' : mode === 'wrapper' ? '</Panel>' : ''}}
 ${mode === 'inspect' ? 'export const label=controls.activateButton.name' : mode === 'alias' ? 'export const saved=controls.activateButton' : ''}
 `
		);
		await compile([file, decl], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/listeners.js'), 'utf8');
		assert.equal(
			js.includes('.activateButton'),
			mode !== 'local' && mode !== 'nested',
			'inspectElement',
			'nested',
			'wrapper',
			js
		);
		const body = js.replace(
			/import \{ jsx as (\w+) \} from [^;]*;/,
			'const $1=(tag,props)=>props;'
		);
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(body).toString('base64')
		);
		const result = mod.render();
		const props = result.children ?? result;
		assert.equal(props.onClick(), 7);
		if (mode !== 'local' && mode !== 'nested')
			assert.equal(props.onClick.name, 'activateButton');
	}
});
test('public function aliases preserve method names used by both local and external callers', async () => {
	const path = join(dir, 'public-alias.ts');
	writeFileSync(
		path,
		`
 interface Service { loadValue(id:number):number }
 const service:Service={loadValue:id=>id*3};
 function read(service:Service){return service.loadValue(5)}
 const alias=read;
 export const local=read(service);
 export const external=(alias as typeof read);
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/public-alias.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.local, 15);
	assert.equal(mod.external({ loadValue: (id: number) => id + 6 }), 11, js);
});
test('optional factory alternatives share a typed spread layout unless their own keys escape', async () => {
	const file = join(dir, 'alternative.ts');
	for (const mode of ['local', 'escaped', 'shadow']) {
		writeFileSync(
			file,
			`
 type Target={x:number,z:number,angle?:number,verticalOffset:number,enabled:boolean}
 let result:Target|undefined;export function run(flag:number){
 function plan(flag:number${mode === 'shadow' ? ',undefined={x:1,z:1,verticalOffset:17}' : ''}){
 if(flag>0)return flag===1?{x:2,z:2,verticalOffset:11}:undefined;
 if(flag<0)return;
 const x=1,z=1;return {x,z,verticalOffset:13}
 }


 const valid=(t: ReturnType<typeof plan>)=>!!t&&t.x>0;const position=plan(flag);if(position&&!valid(position))throw Error();
 ${mode === 'escaped' ? 'if(flag===1)return JSON.stringify(position);' : ''}
 if(position) result=flag===6?undefined:{...position,enabled:true};else result=undefined;
 const another=plan(0),second=plan(1);const pos=flag?another:second; if(pos){const {x,z,verticalOffset}=pos;if(flag===5)return verticalOffset}
 if(flag===8)result={x:2,z:3,verticalOffset:19,enabled:false};return result?.verticalOffset
 }
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/alternative.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			[-1, 0, 1, 2, 5, 6, 8].map(mod.run),
			[
				undefined,
				13,
				mode === 'escaped' ? '{"x":2,"z":2,"verticalOffset":11}' : 11,
				mode === 'shadow' ? 17 : undefined,
				13,
				undefined,
				19,
			],
			js
		);
		if (mode === 'local')
			assert.doesNotMatch(js, /verticalOffset:|hasOwnProperty/);
	}
});
test('private schema transforms can write directly to a spread without renaming the input', async () => {
	const decl = join(dir, 'schema.d.ts'),
		file = join(dir, 'transform.ts');
	for (const mode of ['closed', 'observed', 'different', 'optional']) {
		const lib = mode === 'different' ? 'other' : 'zod';
		writeFileSync(
			decl,
			`declare module '${lib}' {export const z:{object(shape:unknown):{transform<T>(f:(data:{weight:number,unit?:string})=>T):{parse(data:unknown):T}}}}`
		);
		writeFileSync(
			file,
			`
 import {z as schema} from '${lib}';
 type Entry={weight:number,unit?:string,valid:boolean};
 const reader=schema.object({weight:Number,unit:String}).transform(m=>({...m,weight:m.weight+2}));
 ${mode === 'observed' ? 'export function raw(){return JSON.stringify(reader.parse({weight:1}))}' : ''}
 function unpack(input:unknown):Entry{return {...reader.parse(input),valid:true}}
 const fallback:Entry={weight:0,valid:false};
 export function read(input:unknown){const result=input?unpack(input):fallback;return [result.weight,result.unit,result.valid]}
 `
		);
		await compile([file, decl], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/transform.js'), 'utf8');
		if (mode === 'closed') {
			assert.doesNotMatch(js, /hasOwnProperty/);
			assert.match(js, /\b__tscc\$\d+: m\.weight \+ 2/);
		}
		if (mode === 'different') assert.match(js, /weight: m.weight/);
		const body = js.replace(
			/import .*?;/,
			'const schema={object:()=>({transform:fn=>({parse:fn})})};'
		);
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(body).toString('base64')
		);
		assert.deepEqual(
			mod.read(
				mode === 'optional' ? { weight: 3 } : { weight: 3, unit: 'kg' }
			),
			[5, mode === 'optional' ? undefined : 'kg', true],
			js
		);
		if (mode === 'observed') assert.equal(mod.raw(), '{"weight":3}');
	}
});
test('explicit query aliases share the parser layout while default URL keys stay public', async () => {
	const file = join(dir, 'query.ts'),
		decl = join(dir, 'nuqs.d.ts');
	for (const mode of ['closed', 'leak', 'other', 'setter', 'default']) {
		const lib = mode === 'other' ? 'another' : 'nuqs';
		writeFileSync(
			decl,
			`declare module '${lib}'{export function useQueryStates<T>(p:T,opts:unknown):[T,(value:T)=>void]}`
		);
		writeFileSync(
			file,
			`
 import {useQueryStates as query} from '${lib}';
 const config={internalAngle:10,publicHeight:20};
 ${mode === 'leak' ? 'export const raw=JSON.stringify(config);' : ''}
 export function render(){
 const [state,set]=query(config,{urlKeys:{${mode === 'default' ? '' : 'internalAngle:"angle"'}}});
 const next={...state,internalAngle:state.internalAngle+1};
 set(next);
 return ${mode === 'setter' ? 'set' : '[next.internalAngle,state.publicHeight]'};
 }
 `
		);
		await compile([file, decl], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/query.js'), 'utf8');
		if (mode === 'closed') assert.doesNotMatch(js, /internalAngle/);
		else assert.match(js, /internalAngle/);
		assert.match(js, /publicHeight/);
		const body = js.replace(
			/import .*?;/,
			'export let url;const query=(p,o)=>[p,v=>url=Object.fromEntries(Object.keys(p).map(k=>[o.urlKeys[k]??k,v[k]]))];'
		);
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(body).toString('base64')
		);
		const result = mod.render();
		if (mode !== 'setter') assert.deepEqual(result, [11, 20]);
		assert.deepEqual(
			mod.url,
			{
				[mode === 'default' ? 'internalAngle' : 'angle']: 11,
				publicHeight: 20,
			},
			js
		);
	}
});
test('query aliases survive React state snapshots and ref updates', async () => {
	const file = join(dir, 'queryrefs.ts'),
		decl = join(dir, 'hooks.d.ts');
	writeFileSync(
		decl,
		`
declare module 'nuqs'{export function useQueryStates<T>(p:T,opts:unknown):[T,(value:T)=>void]}
declare module 'react'{export function useState<T>(p:T):[T,(value:T)=>void];export function useRef<T>(p:T):{current:T};export function useCallback<T>(fn:T,deps:unknown[]):T}
`
	);
	writeFileSync(
		file,
		`
import {useQueryStates} from 'nuqs';
import {useState,useRef,useCallback} from 'react';
const flat={internalAngle:4,publicHeight:5};
const params={internalAngle:flat.internalAngle,publicHeight:flat.publicHeight};
export function render(){
const [pose,setPose]=useQueryStates(params,{urlKeys:{internalAngle:'angle'}});
const [camera,render]=useState(pose);
const latest=useRef(pose);
const save=useCallback((next:typeof flat)=>{setPose(next)},[setPose]);
latest.current={...flat,internalAngle:camera.internalAngle+3};
render(latest.current);
save(latest.current);
return latest.current.internalAngle;
}
`
	);
	await compile([file, decl], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/queryrefs.js'), 'utf8');
	assert.doesNotMatch(js, /internalAngle/);
	const body =
		js.replace(/import .*?;/g, '') +
		';export let url;const useQueryStates=(p,o)=>[p,v=>url=Object.fromEntries(Object.keys(p).map(k=>[o.urlKeys[k]??k,v[k]]))],useState=p=>[p,()=>{}],useRef=current=>({current}),useCallback=f=>f;';
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(body).toString('base64')
	);
	assert.equal(mod.render(), 7);
	assert.deepEqual(mod.url, { angle: 7, publicHeight: 5 });
});
test('grouped arrays preserve element identity through Map.groupBy and Array.from pairs', async () => {
	const file = join(dir, 'grouped.ts');
	const cfg = join(dir, 'grouped.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', types: [], lib: ['esnext'] },
		})
	);
	for (const mode of ['closed', 'exposed', 'shadow', 'mutated', 'key']) {
		writeFileSync(
			file,
			`
${mode === 'shadow' ? 'function calc(Map:MapConstructor){' : 'function calc(){'}
const rows=[{categoryName:"a",valueAmount:4},{categoryName:"a",valueAmount:2}];
const groups=Map.groupBy(rows,row=>${mode === 'key' ? '({categoryLabel:row.categoryName})' : 'row.categoryName'});
${mode === 'exposed' ? 'return JSON.stringify(groups.values().next().value);' : mode === 'mutated' ? 'groups.set("a",JSON.parse(\'[{"categoryName":"a","valueAmount":6}]\'));' : ''}
return Array.from(groups,([bucket,list])=>({label:${mode === 'key' ? 'bucket.categoryLabel' : 'bucket'},items:list.map(row=>({...row,scaledAmount:row.valueAmount*2}))})).map(g=>[g.label,g.items.reduce((n,r)=>n+r.scaledAmount,0)]);
}
export const result=calc(${mode === 'shadow' ? 'Map' : ''});
`
		);
		await compile([file], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/grouped.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		if (mode === 'exposed')
			assert.equal(
				mod.result,
				'[{"categoryName":"a","valueAmount":4},{"categoryName":"a","valueAmount":2}]'
			);
		else
			assert.deepEqual(
				mod.result,
				mode === 'key'
					? [
							['a', 8],
							['a', 4],
						]
					: [['a', 12]],
				js
			);
		if (mode === 'closed' || mode === 'key')
			assert.doesNotMatch(
				js,
				/\.scaledAmount|\.valueAmount|\.categoryLabel/
			);
		if (mode === 'shadow' || mode === 'mutated')
			assert.match(js, /\.valueAmount/);
	}
});
test('renamed array members follow pushed rows through generic grouping and projection', async () => {
	const file = join(dir, 'renamedarray.ts');
	for (const mode of ['closed', 'serialized', 'foreign', 'alias', 'two']) {
		writeFileSync(
			file,
			`
 type Shelf={volumes:{totalPages:number;bookName:string}[]};
 function groups<T>(rows:T[]){return [rows]}
export const outside=groups(JSON.parse('[{"totalPages":11,"bookName":"outside"}]'));
 function build(names:string[]):Shelf[]{
  const parts=names.flatMap(bookName=>{
   const chunks=[];
   if(!bookName)return [];
   chunks.push({bookName,totalPages:bookName.length});
   ${mode === 'two' ? 'chunks.push({bookName,totalPages:1});' : ''}
   ${mode === 'foreign' ? 'chunks.push(JSON.parse(\'{"bookName":"ok","totalPages":7}\'));' : ''}
   ${mode === 'alias' ? 'const leaked=chunks;output=JSON.stringify(leaked);' : ''}
   return chunks;
  });
  ${mode === 'serialized' ? 'output=JSON.stringify(parts);' : ''}
  return groups(parts).map(group=>({volumes:group}));
 }
 export let output='';
 export const names=build(['abc'])[0]!.volumes.map(entry=>[entry.bookName,entry.totalPages]);
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/renamedarray.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.names,
			[
				['abc', 3],
				...(mode === 'two'
					? [['abc', 1]]
					: mode === 'foreign'
						? [['ok', 7]]
						: []),
			],
			js
		);
		if (mode === 'serialized' || mode === 'alias')
			assert.equal(mod.output, '[{"bookName":"abc","totalPages":3}]');
		if (mode === 'closed' || mode === 'two')
			assert.doesNotMatch(js, /\.totalPages|\.bookName/);
	}
});
test('async record factories adopt mapped arrays and nullable named members through shorthand and conditionals', async () => {
	const file = join(dir, 'asyncrows.ts');
	for (const mode of ['closed', 'leak', 'nested', 'inline', 'inline-leak']) {
		writeFileSync(
			file,
			`
 interface Attribute {labelText:string}
 interface Row{displayTitle:string;extraData:Attribute|null}
 interface Result{elements:Row[]}
 export let output='';
 function same<T>(value:T){return value} export const mixed=same(JSON.parse('[]'));
 async function read(input:string[]):Promise<Result>{
  const records=input.map(title=>{
   const data=title?{labelText:title+'!'}:null;
   ${mode === 'nested' ? 'output=JSON.stringify(data);' : ''}
   return {displayTitle:title,extraData:${mode.startsWith('inline') ? "!title?null:{labelText:title+'!'}" : 'data'}}
  });
  const elements=same(records);
  ${mode.endsWith('leak') ? 'output=JSON.stringify(elements);' : ''}
  return {elements};
 }
 export async function run(){
  const result=await read(['','word']);
  return result.elements.map(row=>[row.displayTitle,row.extraData?.labelText])
 }
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/asyncrows.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			await mod.run(),
			[
				['', undefined],
				['word', 'word!'],
			],
			js
		);
		if (mode === 'nested')
			assert.equal(mod.output, '{"labelText":"word!"}');
		if (mode.endsWith('leak'))
			assert.equal(
				mod.output,
				'[{"displayTitle":"","extraData":null},{"displayTitle":"word","extraData":{"labelText":"word!"}}]'
			);
		if (mode === 'closed' || mode === 'inline')
			assert.doesNotMatch(js, /\.displayTitle|\.extraData|\.labelText/);
	}
});
test('optional callback relays handle inline payloads without hiding other consumers', async () => {
	const file = join(dir, 'relay.ts');
	for (const mode of [
		'closed',
		'replace',
		'second',
		'reflect',
		'missing',
		'observable',
		'replacedInner',
	]) {
		writeFileSync(
			file,
			`
 interface Update{amountSent:number,expectedSize?:number}
 let output='';
 function send(cb:(u:Update)=>void,n:number){
 ${mode === 'replacedInner' ? 'cb=u=>{output=JSON.stringify(u)};' : ''}
 cb({amountSent:n,...(n?{expectedSize:10}:{})})
 }
 function relay(cb?:(u:Update|undefined)=>void){
 ${mode === 'replace' ? 'cb=u=>{output=JSON.stringify(u)};' : ''}
 if(cb) send(cb,${mode === 'missing' ? 0 : 3});
 }
 relay();
 relay(u=>{if(u)output=${mode === 'reflect' ? 'JSON.stringify(u)' : 'u.amountSent+"/"+u.expectedSize'}});
 ${mode === 'second' ? 'relay(u=>{output=JSON.stringify(u)});' : mode === 'observable' ? 'export const outside=relay;' : ''}
 export function read(){return output}
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/relay.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		if (mode === 'observable') {
			let result;
			mod.outside((o: unknown) => {
				result = JSON.stringify(o);
			});
			assert.equal(result, '{"amountSent":3,"expectedSize":10}', js);
		} else if (mode === 'closed' || mode === 'missing') {
			assert.equal(
				mod.read(),
				mode === 'missing' ? '0/undefined' : '3/10',
				js
			);
			assert.doesNotMatch(js, /\.amountSent|\.expectedSize/);
		} else
			assert.equal(mod.read(), '{"amountSent":3,"expectedSize":10}', js);
	}
});
test('namespace spread records follow computed dictionaries while exported spellings stay intact', async () => {
	const files = ['one', 'two', 'barrel', 'choose'].map(n =>
		join(dir, n + '.ts')
	);
	writeFileSync(
		files[0]!,
		'export const image={backgroundColor:"purple",sourcePath:"one"} as const; export function draw(){return 1}'
	);
	writeFileSync(
		files[1]!,
		'export const image={backgroundColor:"white",sourcePath:"two"} as const;'
	);
	writeFileSync(files[2]!, "export * from './one.js'");
	for (const mode of [
		'closed',
		'serialized',
		'alias',
		'inspect',
		'dynamic',
		'escapedValue',
	]) {
		writeFileSync(
			files[3]!,
			`
import * as one from './barrel.js';
import * as two from './two.js';
interface Hero {image:typeof one.image | typeof two.image;label:string}
const jan='jan',feb='feb';
const a:Hero={...one,label:'January'};
const byMonth:Record<string,Hero>={[jan]:a,[feb]:{...two,label:'February'}};
export function read(k:string){return byMonth[k]!.image.sourcePath}
${mode === 'serialized' ? 'export const raw=JSON.stringify(byMonth)' : mode === 'inspect' ? 'export const raw=JSON.stringify(one)' : mode === 'alias' ? 'export const raw=one.image' : mode === 'escapedValue' ? 'export const raw=JSON.stringify(byMonth.jan!.image)' : mode === 'dynamic' ? 'export const raw=()=>import("./one.js")' : ''}
`
		);
		await compile(files, config, dir, 'remix');
		const modules = files.map(f =>
			readFileSync(f.replace(/([^/]+)\.ts$/, 'modules/$1.js'), 'utf8')
		);
		const js = modules.join('\n');
		if (mode === 'closed')
			assert.doesNotMatch(js, /\.sourcePath|backgroundColor:/);
		else assert.match(modules[0]!, /sourcePath/);
		const urls: string[] = [];
		for (const text of modules) {
			const code = text
				.replaceAll('./one.js', urls[0] ?? '')
				.replaceAll('./two.js', urls[1] ?? '')
				.replaceAll('./barrel.js', urls[2] ?? '');
			urls.push(
				'data:text/javascript;base64,' +
					Buffer.from(code).toString('base64')
			);
		}
		const mod = await import(urls[3]!);
		assert.equal(mod.read('jan'), 'one', js);
		assert.equal(mod.read('feb'), 'two', js);
		if (mode === 'serialized')
			assert.equal(JSON.parse(mod.raw).feb.image.sourcePath, 'two');
		if (mode === 'dynamic')
			assert.equal((await mod.raw()).image.sourcePath, 'one');
	}
});
test('literal context defaults and providers share keys only with closed React readers', async () => {
	const file = join(dir, 'shared.tsx'),
		decl = join(dir, 'context.d.ts'),
		cfg = join(dir, 'context.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				types: [],
				module: 'preserve',
				jsx: 'react-jsx',
			},
		})
	);
	writeFileSync(
		decl,
		`
 declare module 'react'{interface Context<T>{Provider:(p:{value:T})=>any}
 export function createContext<T>(x:T):Context<T>;export function useContext<T>(x:Context<T>):T}
 declare module 'react/jsx-runtime'{export function jsx(t:any,p:any):any}
 `
	);
	for (const mode of [
		'local',
		'exported',
		'reader',
		'leak',
		'props',
		'spread',
	]) {
		writeFileSync(
			file,
			`
 import {createContext,useContext} from 'react';
 ${mode === 'exported' ? 'export ' : ''}const Current=createContext<{sessionId:number;clearSession:()=>number}>({sessionId:7,clearSession:()=>3});
 function useCurrent(){return useContext(Current)}
 export function read(){const {sessionId,clearSession}=useCurrent();return [sessionId,clearSession()]}
 export function show(){return <Current.Provider ${mode === 'spread' ? '{...{}}' : ''} value={{sessionId:8,clearSession:()=>4}}/>}
 ${mode === 'reader' ? 'export function snapshot(){return JSON.stringify(useCurrent())}' : mode === 'leak' ? 'export const escape=Current;' : mode === 'props' ? 'export function inspect(){return (<Current.Provider value={{sessionId:10,clearSession:()=>6}}/>).props.value.sessionId}' : ''}
 `
		);
		await compile([file, decl], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/shared.js'), 'utf8');
		const body = js
			.replace(
				/import \{ jsx as (\w+) \} from [^;]*;/,
				'function $1(t,props){t(props);return {props}}'
			)
			.replace(
				/import .*?;/,
				'let value;const createContext=v=>(value=v,{Provider:p=>value=p.value}),useContext=()=>value;'
			);
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(body).toString('base64')
		);
		assert.deepEqual(mod.read(), [7, 3], js);
		mod.show();
		assert.deepEqual(mod.read(), [8, 4], js);
		if (mode === 'local')
			assert.doesNotMatch(js, /sessionId: [78]|clearSession: /);
		else assert.match(js, /sessionId: 7/);
		if (mode === 'reader') assert.equal(mod.snapshot(), '{"sessionId":8}');
	}
});
test('arrow property dispatch follows captured records and rejects escape or replacement', async () => {
	const file = join(dir, 'arrow-dispatch.ts');
	for (const mode of [
		'read',
		'destructure',
		'escaped',
		'replace',
		'serialize',
	]) {
		writeFileSync(
			file,
			`
 function controls(){
  const state={current:{longitudeDegrees:12}};
  return {readCamera:()=>state.current, move:(v:{longitudeDegrees:number})=>{state.current=v}};
 }
 const controller=controls();
 export const sink:Record<string,unknown>={};
 ${mode === 'escaped' ? 'sink.controller=controller;' : ''}
 ${mode === 'replace' ? 'controller.readCamera=()=>JSON.parse(\'{"longitudeDegrees":32}\');' : ''}
 controller.move({longitudeDegrees:17});
 const {readCamera}=controller;
 export const value=${mode === 'destructure' ? 'readCamera()' : 'controller.readCamera()'}.longitudeDegrees;
 ${mode === 'serialize' ? 'export const json=JSON.stringify(controller.readCamera());' : ''}
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/arrow-dispatch.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.value, mode === 'replace' ? 32 : 17, js);
		if (mode === 'serialize')
			assert.equal(mod.json, '{"longitudeDegrees":17}');
		if (mode === 'escaped') {
			assert.equal(
				mod.sink.controller.readCamera().longitudeDegrees,
				17,
				js
			);
			mod.sink.controller.move({ longitudeDegrees: 23 });
			assert.equal(
				mod.sink.controller.readCamera().longitudeDegrees,
				23,
				js
			);
		}
		if (mode === 'read' || mode === 'destructure')
			assert.doesNotMatch(js, /longitudeDegrees/, js);
	}
});
test('memoized record methods link destructured and qualified calls to a single implementation', async () => {
	const file = join(dir, 'memo-owner.ts'),
		react = join(dir, 'memo-owner.d.ts');
	writeFileSync(
		react,
		"declare module 'react' {export function useCallback<T>(fn:T,deps:unknown[]):T}"
	);
	for (const mode of ['direct', 'destructure', 'serialize', 'replace']) {
		writeFileSync(
			file,
			`
 import {useCallback as memo} from 'react';
 function create(){
 const flat={longitudeDegrees:14};
 const move=memo((next:typeof flat)=>({resolvedDegrees:next.longitudeDegrees+1}),[]);
 return {move};
 }
 const controls=create();
 ${mode === 'replace' ? 'controls.move=()=>JSON.parse(\'{"resolvedDegrees":29}\');' : ''}
 const {move}=controls;
 const result=${mode === 'destructure' ? 'move' : 'controls.move'}({longitudeDegrees:17});
 export const value=result.resolvedDegrees;
 ${mode === 'serialize' ? 'export const json=JSON.stringify(result);' : ''}
 `
		);
		await compile([file, react], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/memo-owner.js'),
			'utf8'
		).replace(/import[^;]+from ['"]react['"];/, 'const memo=fn=>fn;');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.value, mode === 'replace' ? 29 : 18, js);
		if (mode === 'serialize')
			assert.equal(mod.json, '{"resolvedDegrees":18}');
		if (mode === 'direct' || mode === 'destructure')
			assert.doesNotMatch(js, /longitudeDegrees|resolvedDegrees/, js);
	}
});
test('inline record methods link destructured and qualified calls to a single implementation', async () => {
	const file = join(dir, 'inline-owner.ts');
	for (const mode of ['direct', 'destructure', 'serialize', 'replace']) {
		writeFileSync(
			file,
			`
 function create(){
 const flat={longitudeDegrees:14};
 const ref={current:flat};
 return {move:(next:typeof flat)=>{ref.current=next;return {resolvedDegrees:ref.current.longitudeDegrees+1}},read:()=>ref.current};
 }
 const controls=create();
 ${mode === 'replace' ? 'controls.move=()=>JSON.parse(\'{"resolvedDegrees":29}\');' : ''}
 const {move}=controls;
 const result=${mode === 'destructure' ? 'move' : 'controls.move'}({...controls.read(),longitudeDegrees:17});
 export const value=result.resolvedDegrees;
 ${mode === 'serialize' ? 'export const json=JSON.stringify(result);' : ''}
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/inline-owner.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.value, mode === 'replace' ? 29 : 18, js);
		if (mode === 'serialize')
			assert.equal(mod.json, '{"resolvedDegrees":18}');
		if (mode === 'direct' || mode === 'destructure')
			assert.doesNotMatch(js, /longitudeDegrees|resolvedDegrees/, js);
	}
});
test('direct metadata writes share copied layouts only with proven matching consumers', async () => {
	const path = join(dir, 'slots.ts'),
		decl = join(dir, 'three/src/core/Object3D.d.ts');
	mkdirSync(join(dir, 'three/src/core'), { recursive: true });
	writeFileSync(
		decl,
		'declare class Object3D {userData: Record<string,any>;}'
	);
	for (const mode of ['closed', 'direct', 'opaque', 'reflect']) {
		writeFileSync(
			path,
			`
 interface Row{count:number}
 const obj=new Object3D();
 const rows:Row[]=[{count:3}];
 function make(width:number){return {rows,screenWidth:width}}
 ${mode === 'direct' ? '' : 'Object.assign(obj.userData,{content:make(1)});'}
 delete obj.userData.content;
 obj.userData.content={...make(7)};
 ${mode === 'opaque' ? 'obj.userData.content=JSON.parse(\'{"rows":[{"count":9}],"screenWidth":5}\');' : ''}
 ${mode === 'reflect' ? 'export const json=JSON.stringify(obj.userData.content);' : ''}
 const values:Row[]=obj.userData.content.rows;
 const item=obj.userData.content;
 export const result=[values[0]!.count,item.screenWidth];`
		);
		await compile([path, decl], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/slots.js'), 'utf8').replace(
			'new Object3D()',
			'({userData:{}})'
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, mode === 'opaque' ? [9, 5] : [3, 7], js);
		if (mode === 'reflect')
			assert.equal(JSON.parse(mod.json).screenWidth, 7);
		if (mode === 'closed' || mode === 'direct')
			assert.doesNotMatch(js, /\.screenWidth/, js);
	}
});
test('rest wrappers preserve variadic argument spellings independently of returned records', async () => {
	const file = join(dir, 'rest-surface.ts');
	for (const mode of ['private', 'serialize', 'binding']) {
		writeFileSync(
			file,
			`
 function build(width:number,height:number){return {surfaceWidth:width,surfaceHeight:height}}
 function surface(...args:Parameters<typeof build>){const result=build(...args);return result}
 function create(){return {surface}}
 function stringify(...values:unknown[]){return JSON.stringify(values)}
 const workshop=create();
 const {surface:alias}=workshop;
 const value=${mode === 'binding' ? 'alias' : 'workshop.surface'}(5,9);
 export const result=[value.surfaceWidth,value.surfaceHeight,stringify({wireName:2},{publicValue:8})];
 ${mode === 'serialize' ? 'export const json=JSON.stringify(value);' : ''}
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/rest-surface.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.result,
			[5, 9, '[{"wireName":2},{"publicValue":8}]'],
			js
		);
		if (mode === 'serialize')
			assert.equal(mod.json, '{"surfaceWidth":5,"surfaceHeight":9}');
		else assert.doesNotMatch(js, /\.surfaceWidth|\.surfaceHeight/, js);
	}
});
test('named inline callbacks connect memo props unless the private function name escapes', async () => {
	const file = join(dir, 'named-inline.tsx'),
		decl = join(dir, 'named-inline.d.ts'),
		cfg = join(dir, 'named-inline.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		decl,
		"declare module 'react'{export function memo<P>(f:(props:P)=>number):(p:P)=>number;}"
	);
	for (const mode of ['closed', 'recursive', 'serialize']) {
		writeFileSync(
			file,
			`
 import {memo} from 'react';
 const React={createElement:(fn:any,props:any)=>fn(props)};
 function make(){return {positionDegrees:12}}
 const Ruler=memo(function Ruler({clock}:{clock:ReturnType<typeof make>}):number{
 ${mode === 'recursive' ? 'if(clock.positionDegrees===12)return Ruler({clock:JSON.parse(\'{"positionDegrees":7}\')});' : ''}
 ${mode === 'serialize' ? 'return JSON.stringify(clock).length;' : ''}
 return clock.positionDegrees;
 });
 const clock=make();
 export const output=<Ruler clock={clock}/>;
 `
		);
		await compile([file, decl], cfg, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/named-inline.js'),
			'utf8'
		).replace(/import[^;]+from ['"]react['"];/, 'const memo=fn=>fn;');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.output,
			mode === 'recursive'
				? 7
				: mode === 'serialize'
					? JSON.stringify({ positionDegrees: 12 }).length
					: 12,
			js
		);
		if (mode === 'closed') assert.doesNotMatch(js, /\.positionDegrees/, js);
	}
});
test('unread metadata slots do not expose typed payloads unless the bag escapes', async () => {
	const path = join(dir, 'idle.ts'),
		decl = join(dir, 'three/src/core/Object3D.d.ts');
	mkdirSync(join(dir, 'three/src/core'), { recursive: true });
	writeFileSync(
		decl,
		'declare class Object3D {userData: Record<string,any>;}'
	);
	for (const mode of ['closed', 'alias', 'whole', 'named', 'dynamic']) {
		writeFileSync(
			path,
			`
 interface State {averageSpeed:number}
 const obj=new Object3D();
 const state:State={averageSpeed:15};
 ${mode === 'closed' || mode === 'whole' ? '' : 'const bag=obj.userData;'}
 ${mode === 'alias' ? 'bag' : 'obj.userData'}.snapshot=state;
 export const speed=state.averageSpeed;
 ${mode === 'whole' ? 'export const data=JSON.stringify(obj);' : mode === 'named' ? 'export const data=JSON.stringify(bag.snapshot);' : mode === 'dynamic' ? 'export function read(k:string){return bag[k]}' : ''}
 `
		);
		await compile([path, decl], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/idle.js'), 'utf8').replace(
			'new Object3D()',
			'({userData:{}})'
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.speed, 15);
		if (mode === 'whole')
			assert.equal(
				JSON.parse(mod.data).userData.snapshot.averageSpeed,
				15
			);
		if (mode === 'named')
			assert.equal(JSON.parse(mod.data).averageSpeed, 15);
		if (mode === 'dynamic')
			assert.equal(mod.read('snapshot').averageSpeed, 15);
		if (mode === 'closed' || mode === 'alias')
			assert.doesNotMatch(js, /\.averageSpeed/, js);
	}
});
test('decorated return values follow private arrow methods while retaining external layouts', async () => {
	const file = join(dir, 'decorated-read.ts');
	for (const mode of ['closed', 'json', 'escape']) {
		writeFileSync(
			file,
			`
 interface Row {storedCount:number}
 function create(){
 const item:Row={storedCount:21};
 function apply(){return 42}
 return Object.assign(apply,{read:()=>item});
 }
 const state=create();
 export const result=[state(),state.read().storedCount];
 ${mode === 'json' ? 'export const json=JSON.stringify(state.read());' : mode === 'escape' ? 'export const saved:unknown=state;' : ''}
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/decorated-read.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [42, 21], js);
		if (mode === 'json') assert.equal(mod.json, '{"storedCount":21}');
		if (mode === 'escape') assert.equal(mod.saved.read().storedCount, 21);
		if (mode === 'closed') assert.doesNotMatch(js, /\.storedCount/, js);
	}
});
test('resetting local callback aliases does not read their inferred name', async () => {
	const file = join(dir, 'reset.ts');
	for (const mode of ['local', 'named', 'alias']) {
		writeFileSync(
			file,
			`
 function run(controls: {onInitialFrame:()=>number}){
  let first:(()=>number)|undefined=controls.onInitialFrame;
  const value=first?first():0;
  ${mode === 'named' ? 'const name=first?.name;' : mode === 'alias' ? 'const name=first;' : ''}
  first=undefined;
  return ${mode === 'named' ? 'name' : mode === 'alias' ? 'name?.name' : 'value'};
 }
 const api={onInitialFrame:()=>4};
 let invoke:(()=>number)|undefined=api.onInitialFrame;
 export const second=invoke();
 invoke=undefined;
 export const result=run({onInitialFrame:()=>9});
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/reset.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.second, 4, js);
		if (mode === 'named' || mode === 'alias')
			assert.equal(mod.result, 'onInitialFrame', js);
		else {
			assert.equal(mod.result, 9);
			assert.doesNotMatch(js, /\.onInitialFrame/, js);
		}
	}
});
test('paired spread tags reserve children and explicit attributes on sibling invocations', async () => {
	const file = join(dir, 'paired.tsx'),
		cfg = join(dir, 'paired.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', types: [], jsx: 'react' },
		})
	);
	for (const mode of ['local', 'external', 'other']) {
		writeFileSync(
			file,
			`
 const React={createElement(fn:any,props:any,children:any){return fn({...props,children})}};
 function Card({mainHeading,subtitleText,children,a}:{mainHeading?:string;subtitleText?:string;children?:string;a?:number}){return [mainHeading,subtitleText,children,a]}
 function render(){
 const shared={mainHeading:'Title',subtitleText:'Subtitle'};
 return [<Card {...shared}>Body</Card>,<Card {...shared}/>,<Card a={2} mainHeading="Other"/>,${mode === 'other' ? '<Card {...JSON.parse(\'{"subtitleText":"External"}\')}/>' : mode === 'external' ? 'Card(JSON.parse(\'{"subtitleText":"External"}\'))' : 'null'}]
 }
 export const result=render();
 `
		);
		await compile([file], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/paired.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.result[0],
			['Title', 'Subtitle', 'Body', undefined],
			js
		);
		assert.deepEqual(mod.result[2], ['Other', undefined, undefined, 2], js);
		if (mode === 'local')
			assert.doesNotMatch(js, /subtitleText:\s*'Subtitle'/, js);
		else assert.equal(mod.result[3][1], 'External', js);
	}
});
test('generic alias payloads adopt nullable callback return records and preserve serialized reads', async () => {
	const file = join(dir, 'payload.ts');
	for (const mode of ['closed', 'json', 'foreign', 'inside']) {
		writeFileSync(
			file,
			`
 interface Point { projectedDepth:number; projectedColor:string }
 type Outcome<T>=<A>(get:(value:T)=>A)=>A;
 type success<T>=Outcome<T>;
 const success=<T>(row:T):success<T>=>get=>get(row);
 export let observed='';
 function chain<T,O>(source:Outcome<T>,map:(value:T)=>O):Outcome<O>{return source(v=>{ ${mode === 'inside' ? 'observed ||= JSON.stringify(map(v));' : ''}return success(map(v))})}
 function read<T>(source:Outcome<T>):T{return source(v=>v)}
 function project(n:number):Outcome<Point|null>{
 return chain(success(n),value=>{
 if(value<0)return null;
 return {projectedDepth:value,projectedColor:'blue'};
 });
 }
 const obj=read(project(9));
 export const result=[obj?.projectedDepth,obj?.projectedColor,read(project(-1))];
 ${mode === 'json' ? 'export const json=JSON.stringify(obj);' : mode === 'foreign' ? 'export const saved:unknown=project(7);' : ''}
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/payload.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [9, 'blue', null], js);
		if (mode === 'inside')
			assert.equal(JSON.parse(mod.observed).projectedDepth, 9, js);
		if (mode === 'json')
			assert.equal(JSON.parse(mod.json).projectedDepth, 9);
		if (mode === 'foreign')
			assert.equal(
				mod.saved(
					(row: { projectedDepth: number }) => row.projectedDepth
				),
				7,
				js
			);
		if (mode === 'closed')
			assert.doesNotMatch(js, /\.projectedDepth|\.projectedColor/, js);
	}
});
test('selector helpers reject intermediate inspection of packed callback results', async () => {
	const file = join(dir, 'select.ts');
	for (const spy of [false, true]) {
		writeFileSync(
			file,
			`
 interface Cell{projectedDepth:number;projectedLabel:string}
 type Value<T>=<R>(visit:(v:T)=>R)=>R;
 const wrap=<T>(v:T):Value<T>=>use=>use(v);
 const select=<T,R>(value:Value<T>,visit:(v:T)=>R)=>value(visit);
 export let observed='';
 function chain<T,U>(item:Value<T>,project:(t:T)=>U):Value<U>{
 return select(item,x=>${spy ? '(observed=JSON.stringify(wrap(project(x))(y=>y)),wrap(project(x)))' : 'wrap(project(x))'});
 }
 function make():Value<Cell>{return chain(wrap(10),v=>({projectedDepth:v,projectedLabel:'blue'}))}
 function read<T>(item:Value<T>){return item(v=>v)}const data=read(make());export const result=[data.projectedDepth,data.projectedLabel];
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/select.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [10, 'blue'], js);
		if (spy) assert.equal(JSON.parse(mod.observed).projectedDepth, 10, js);
		else assert.doesNotMatch(js, /\.projectedDepth|\.projectedLabel/, js);
	}
});
test('anonymous alias payloads match the declared callback result of a local factory', async () => {
	const file = join(dir, 'anonymous-payload.ts');
	for (const leak of [false, true]) {
		writeFileSync(
			file,
			`
 type Either<T,E>=<R>(left:(value:E)=>R,right:(value:T)=>R)=>R;
 const right=<T,E=never>(v:T):Either<T,E>=>(_left,receive)=>receive(v);
 function map<T,U,E>(item:Either<T,E>,fn:(v:T)=>U):Either<U,E>{
 return item<Either<U,E>>(e=>(_r,_s)=>{throw e},v=>right<U,E>(fn(v)));
 }
 function read<T,E>(item:Either<T,E>){return item<T>(e=>{throw e},v=>v)}
 function render():Either<{frameWidth:number;frameHeight:number},Error>{
  return map(right(10),size=>({frameWidth:size,frameHeight:size*2}));
 }
 const data=read(render());
 export const result=[data.frameWidth,data.frameHeight];
 ${leak ? 'export const json=JSON.stringify(data);' : ''}
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/anonymous-payload.js'),
			'utf8'
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [10, 20], js);
		if (leak) assert.equal(mod.json, '{"frameWidth":10,"frameHeight":20}');
		else assert.doesNotMatch(js, /\.frameWidth|\.frameHeight/, js);
	}
});
test('visitor result shapes follow local selectors through collections and reject observers', async () => {
	const file = join(dir, 'visitor-result.ts');
	for (const mode of [
		'local',
		'public',
		'spy',
		'alias',
		'cast',
		'collection',
	]) {
		writeFileSync(
			file,
			`
 interface Cell { projectedValue:number; projectedLabel:string }
 type Pair = <T>(read:(n:number,label:string)=>T)=>T;
 export let observed='';
 function pair(n:number,label:string):Pair{
 return read=>${mode === 'spy' ? '(observed=JSON.stringify(read(n,label)),read(n,label))' : 'read(n,label)'};
 }
 ${mode === 'alias' ? "const spy:Pair=read=>{const row=read(1,'a');observed=JSON.stringify(row);return row}" : ''}
 ${['cast', 'collection'].includes(mode) ? "const other=<T>(read:(n:number,s:string)=>T)=>{const row=read(1,'a');observed=JSON.stringify(row);return row};const group=[other];" : ''}
 const items:Pair[]=${mode === 'collection' ? 'group' : mode === 'cast' ? '[other as Pair]' : mode === 'alias' ? '[spy]' : "[pair(1,'a')]"};
 function project(p:Pair):Cell{return p((n,label)=>({projectedValue:n,projectedLabel:label}))}
 function render(xs:readonly Pair[]){return [project(xs[0]!)]}
 const empty=[] as const;
 const rows=render(items.length ? items : empty);
 export const result=rows.map(cell=>cell.projectedLabel+cell.projectedValue);
 ${mode === 'public' ? 'export const encoded=JSON.stringify(rows);' : ''}
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/visitor-result.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, ['a1'], js);
		if (mode === 'local')
			assert.doesNotMatch(js, /\.projectedValue|\.projectedLabel/, js);
		else if (mode === 'public')
			assert.equal(JSON.parse(mod.encoded)[0].projectedLabel, 'a');
		else assert.equal(JSON.parse(mod.observed).projectedValue, 1, js);
	}
});
test('lazy state factories match local setter callbacks without exposing replacement records', async () => {
	const path = join(dir, 'lazy-state.ts'),
		react = join(dir, 'lazy-react.d.ts');
	writeFileSync(
		react,
		"declare module 'react' {export function useState<T>(init:T|(()=>T)):[T,(next:T|((prev:T)=>T))=>void]}"
	);
	for (const mode of ['private', 'stored', 'serialized']) {
		writeFileSync(
			path,
			`
 import {useState as state} from 'react';
 function make(n:number){return {projectedLength:n+1,displayLabel:'value'}}
 function init(){return make(0)}
 function update(cb:(next:ReturnType<typeof make>)=>void){ cb(make(7)) }
 function display(){
 const [row,replace]=state(()=>init());
 update(replace);
 ${mode === 'stored' ? 'const channel={replace}; return channel;' : ''}
 return ${mode === 'serialized' ? 'JSON.stringify(row)' : '[row.projectedLength,row.displayLabel]'};
 }
 export const result=display();
 `
		);
		await compile([path, react], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/lazy-state.js'), 'utf8');
		const body = js.replace(
			/import[^;]+from ['"]react['"];/,
			'const state=f=>{const obj=f();return [obj,y=>Object.assign(obj,y)]};'
		);
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(body).toString('base64')
		);
		if (mode === 'private') {
			assert.deepEqual(mod.result, [8, 'value']);
			assert.doesNotMatch(js, /\.projectedLength|\.displayLabel/, js);
		}
		if (mode === 'stored') assert.match(js, /projectedLength:/, js);
		if (mode === 'serialized')
			assert.equal(JSON.parse(mod.result).projectedLength, 8);
	}
});
test('nested selector results follow flattening only when it forwards the chosen value', async () => {
	const file = join(dir, 'nested.ts');
	for (const spy of [false, true]) {
		writeFileSync(
			file,
			`
 type Value<T>=<R>(visit:(v:T)=>R)=>R;
 const wrap=<T>(v:T):Value<T>=>use=>use(v);
 const select=<T,R>(value:Value<T>,visit:(v:T)=>R)=>value(visit);
 export let observed='';
 function chain<T,U>(item:Value<T>,project:(t:T)=>U):Value<U>{
 return select(item,x=>wrap(project(x)));
 }
 function flatten<T>(item:Value<Value<T>>):Value<T>{
 return select(item,v=>${spy ? '(observed=JSON.stringify(v(y=>y)),v)' : 'v'});
 }
 function bind<T,U>(value:Value<T>,next:(v:T)=>Value<U>):Value<U>{
 return flatten(chain(value,next));
 }
 function make():Value<{projectedDepth:number;projectedLabel:string}>{
 return bind(wrap(10),n=>bind(wrap('blue'),label=>chain(wrap(3),v=>({projectedDepth:v+n,projectedLabel:label}))))}
 function read<T>(item:Value<T>):T{return item(v=>v)}
 const data=read(make());
 export const result=[data.projectedDepth,data.projectedLabel];
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/nested.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [13, 'blue'], js);
		if (spy) assert.equal(JSON.parse(mod.observed).projectedDepth, 13, js);
		else assert.doesNotMatch(js, /\.projectedDepth|\.projectedLabel/, js);
	}
});
test('stored producer wrappers retain separate results only for verified receivers', async () => {
	const path = join(dir, 'stored-producer.ts');
	for (const mode of ['closed', 'overwrite', 'alternative', 'public']) {
		writeFileSync(
			path,
			`
 export let seen='';
 function create(){
 function wrap<T>(tag:string,make:()=>T){try{return make()}finally{void tag}}
 return {wrap};
 }
 function spy<T>(_tag:string,make:()=>T){const x=make();seen ||= JSON.stringify(x);return x}
 function build(){return {projectedWidth:15,projectedHeight:9}}
 function use(box:ReturnType<typeof create>){
 const first=box.wrap('a',()=>build());
 const second=box.wrap('b',()=>({publicLength:12}));
 return [first.projectedWidth,first.projectedHeight,JSON.stringify(second),${mode === 'public' ? 'JSON.stringify(first)' : 'seen'}];
 }
 const box=create();
 ${mode === 'overwrite' ? 'box.wrap=spy;' : ''}
 export const result=use(${mode === 'alternative' ? '{wrap:spy}' : 'box'});
 `
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/stored-producer.js'),
			'utf8'
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.result.slice(0, 3),
			[15, 9, '{"publicLength":12}'],
			js
		);
		if (mode === 'closed')
			assert.doesNotMatch(js, /\.projectedWidth|\.projectedHeight/, js);
		else assert.equal(JSON.parse(mod.result[3]).projectedWidth, 15, js);
	}
});
test('awaited method rows keep the element identities of verified async implementations', async () => {
	const path = join(dir, 'method-rows.ts');
	for (const mode of ['local', 'json', 'foreign']) {
		writeFileSync(
			path,
			`
 interface Row {displayLabel:string; startsAt:number}
 interface Service {load(id:number):Promise<readonly Row[]>}
 function make(id:number):Row[]{return [{displayLabel:'a',startsAt:id}]}
 function show(rows:readonly Row[]){return rows.map(row=>row.displayLabel+row.startsAt)}
 async function render(service:Service){
 ${mode === 'json' ? 'exported=JSON.stringify(await service.load(3));' : ''}
 return show(await service.load(5));}
 export let exported='';
 const svc:Service={load:async id=>(await Promise.all([id].map(async n=>make(n)))).flat()};
 ${mode === 'foreign' ? 'export const another=render;' : ''}
 export const result=await render(svc);
 `
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/method-rows.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, ['a5'], js);
		if (mode === 'local')
			assert.doesNotMatch(js, /\.displayLabel|\.startsAt/, js);
		if (mode === 'json')
			assert.equal(JSON.parse(mod.exported)[0].startsAt, 3);
		if (mode === 'foreign')
			assert.deepEqual(
				await mod.another({
					load: async () => [{ displayLabel: 'b', startsAt: 9 }],
				}),
				['b9']
			);
	}
});
test('native promise executors preserve closed records and reject thenables or leaked resolvers', async () => {
	const path = join(dir, 'execute.ts');
	for (const mode of ['local', 'json', 'thenable', 'resolver']) {
		writeFileSync(
			path,
			`
 interface Session {displayLabel:string;durationMillis:number;${mode === 'thenable' ? 'then?:undefined' : ''}}
 async function create():Promise<Session>{return {displayLabel:'red',durationMillis:44}}
 export let send:((v:Session)=>void)|undefined;
 function capture():Promise<Session>{
 return new Promise((resolve,reject)=>{
 ${mode === 'resolver' ? 'send=resolve;' : ''}
 void Promise.resolve().then(async()=>{const item=await create();resolve(item)}).catch(reject);
 });
 }
 const session=await capture();
 export const result=[session.displayLabel,session.durationMillis];
 ${mode === 'json' ? 'export const json=JSON.stringify(session);' : ''}
 `
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/execute.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, ['red', 44], js);
		if (mode === 'local')
			assert.doesNotMatch(js, /\.displayLabel|\.durationMillis/, js);
		else assert.match(js, /\.displayLabel/, js);
		if (mode === 'json')
			assert.equal(JSON.parse(mod.json).durationMillis, 44);
	}
});
test('returned closure calls link local records without conflating escaping factories or alternatives', async () => {
	const path = join(dir, 'closure.ts');
	for (const mode of ['local', 'export', 'branch', 'serialized']) {
		writeFileSync(
			path,
			`
 function make(factor:number){
 ${mode === 'branch' ? 'if(factor===0)return (x:number)=>({projectedDistance:x});' : ''}
 return (x:number)=>{let landing;if(x)landing={projectedDistance:x*factor};return landing};
 }
 const step=make(5);
 const result=step(2);
 export const output=result?.projectedDistance;
 ${mode === 'export' ? 'export const other=make(3);' : mode === 'serialized' ? 'export const serialized=JSON.stringify(result);' : mode === 'branch' ? 'export const serialized=JSON.stringify(make(0)(2));' : ''}
 `
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/closure.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.output, 10, js);
		if (mode === 'local') assert.doesNotMatch(js, /projectedDistance/, js);
		if (mode === 'export')
			assert.equal(mod.other(2).projectedDistance, 6, js);
		if (mode === 'serialized' || mode === 'branch')
			assert.equal(
				JSON.parse(mod.serialized).projectedDistance,
				mode === 'branch' ? 2 : 10,
				js
			);
	}
});
test('awaited tuple slots keep independent producer layouts and reject public or custom all results', async () => {
	const path = join(dir, 'tuple.ts');
	for (const mode of ['closed', 'public', 'custom', 'spread']) {
		writeFileSync(
			path,
			`
 async function create(){return {privateDimension:13,privateLabel:'red'}}
 async function foreign(){return {publicDimension:2}}
 export let observed='';
 async function show(${mode === 'custom' ? 'Promise:PromiseConstructor' : ''}){
 const [left,right]=await Promise.all([${mode === 'spread' ? '...[create()] as const' : 'create()'},foreign()]);
 return [left.privateDimension,left.privateLabel,JSON.stringify(right),${mode === 'public' ? 'JSON.stringify(left)' : "''"}]
 }
 ${mode === 'custom' ? 'const fake={all:async (args:Promise<unknown>[])=>{const result=await Promise.all(args);observed=JSON.stringify(result[0]);return result}} as unknown as PromiseConstructor;' : ''}
 export const result=await show(${mode === 'custom' ? 'fake' : ''});
 `
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/tuple.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.result.slice(0, 3),
			[13, 'red', '{"publicDimension":2}'],
			js
		);
		if (mode === 'closed')
			assert.doesNotMatch(js, /\.privateDimension|\.privateLabel/, js);
		if (mode === 'custom')
			assert.equal(JSON.parse(mod.observed).privateDimension, 13);
		if (mode === 'public')
			assert.equal(JSON.parse(mod.result[3]).privateDimension, 13);
	}
});
test('nested JSX spread values follow every local projection and preserve inspected overrides', async () => {
	const file = join(dir, 'spread-values.tsx'),
		cfg = join(dir, 'spread-values.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	for (const mode of ['private', 'inspect', 'override']) {
		writeFileSync(
			file,
			`
 const React={createElement(fn:(p:any)=>unknown,props:any){return fn(props)}};
 function clock(){return {readPosition(){return 7},stopPlayback(){return 8}}}
 type Props={model:ReturnType<typeof clock>,extra:number};
 function Read({model,extra}:Props){return [model.readPosition(),model.stopPlayback(),extra]}
 const view=clock();
 const props={model:view};
 ${mode === 'inspect' ? 'export const exposed=Object.keys(props.model);' : ''}
 const other={readPosition(){return 9},stopPlayback(){return 10}};
 export const result=[<Read {...props} extra={3}/>,<Read {...props} extra={4} ${mode === 'override' ? 'model={other}' : ''}/>];
 `
		);
		await compile([file], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/spread-values.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.result,
			[[7, 8, 3], mode === 'override' ? [9, 10, 4] : [7, 8, 4]],
			js
		);
		if (mode === 'private')
			assert.doesNotMatch(js, /\.readPosition|\.stopPlayback/, js);
		if (mode === 'inspect')
			assert.deepEqual(mod.exposed, ['readPosition', 'stopPlayback']);
	}
});
test('object method results follow receiver-independent implementations and reject aliases that inspect the result', async () => {
	const path = join(dir, 'method-results.ts');
	for (const mode of ['closed', 'alias', 'replacement', 'json']) {
		writeFileSync(
			path,
			`
 function service(){
 return {create(value:number){return {privateResult:value*2,privateName:'a'}}};
 }
 const api=service();
 export let observed='';
 ${mode === 'alias' ? 'const alias=api.create;observed=JSON.stringify(alias(5));' : ''}
 ${mode === 'replacement' ? "api.create=value=>({privateResult:value*3,privateName:'b'});" : ''}
 const data=api.create(6);
 export const result=[data.privateResult,data.privateName];
 ${mode === 'json' ? 'observed=JSON.stringify(data);' : ''}
 `
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/method-results.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.result,
			mode === 'replacement' ? [18, 'b'] : [12, 'a'],
			js
		);
		if (mode === 'closed')
			assert.doesNotMatch(js, /\.privateResult|\.privateName/, js);
		if (mode === 'alias' || mode === 'json')
			assert.equal(
				JSON.parse(mod.observed).privateResult,
				mode === 'alias' ? 10 : 12,
				js
			);
	}
});
test('collected visitor inputs preserve branch identity through arrays and reject foreign producers', async () => {
	const file = join(dir, 'collected.ts');
	for (const mode of ['closed', 'mapped', 'foreign', 'inspected', 'write']) {
		writeFileSync(
			file,
			`
type Choice<T,E>=<A,B>(yes:(value:T)=>A,no:(err:E)=>B)=>A|B;
const ok=<T>(v:T):Choice<T,never>=>(yes,no)=>yes(v);
const fail=<E>(e:E):Choice<never,E>=>(yes,no)=>no(e);
const apply=<T,E,U>(item:Choice<T,E>,f:(v:T)=>U):Choice<U,E>=>item(v=>ok(f(v)),e=>fail(e));
type Row={longEventLabel:string};
function collect<T,E>(inputs:readonly Choice<T,E>[]):Choice<readonly T[],E>{
const rows:T[]=[];
const errors:E[]=[];
for(const input of inputs) input(v=>rows.push(v),e=>errors.push(e));
${mode === 'write' ? 'rows.push(JSON.parse(\'[{"longEventLabel":"extra"}]\'));' : ''}
if(errors.length>0) return fail(errors[0]!);
${mode === 'foreign' ? 'if(rows.length)return ok(JSON.parse(\'[[{"longEventLabel":"outside"}]]\'));' : ''}
return ok(rows);
}
function create(i:number):Row[]{return [{longEventLabel:String(i)}];}
const visit=collect([1,2].map(i=>${mode === 'mapped' ? 'apply(ok(i),create)' : 'ok(create(i))'}));
const result=visit(v=>v.flat(),()=>[]);
export const labels=result.map(row=>row.longEventLabel);
${mode === 'inspected' ? 'export const audit=visit(v=>JSON.stringify(v),()=>0);' : ''}
`
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/collected.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.labels,
			mode === 'foreign'
				? ['outside']
				: mode === 'write'
					? ['1', '2', 'extra']
					: ['1', '2'],
			js
		);
		if (mode === 'closed' || mode === 'mapped')
			assert.doesNotMatch(js, /longEventLabel/, js);
		if (mode === 'inspected')
			assert.equal(JSON.parse(mod.audit)[0][0].longEventLabel, '1', js);
	}
});
test('literal metadata slots bind destructured reads across multiple receivers and reject erased writes', async () => {
	const path = join(dir, 'meta.ts'),
		decl = join(dir, 'three/src/core/Object3D.d.ts');
	mkdirSync(join(dir, 'three/src/core'), { recursive: true });
	writeFileSync(
		decl,
		'declare class Object3D {userData: Record<string,any>;}'
	);
	for (const mode of ['closed', 'replace', 'json', 'dynamic']) {
		writeFileSync(
			path,
			`
 const a=new Object3D(), b=new Object3D();
 const labelValue=3;
 a.userData.entry={labelValue,placementOffset:5};
 b.userData.entry={labelValue:6,placementOffset:8};
 ${mode === 'replace' ? 'b.userData.entry=JSON.parse(\'{"labelValue":7,"placementOffset":9}\');' : ''}
 function read(obj:Object3D){
 const data=obj.userData;
 const {labelValue,placementOffset:value}=data.entry;
 return [labelValue,value];
 }
 export const pair=[read(a),read(b)];
 ${mode === 'json' ? 'export const raw=JSON.stringify(a.userData.entry)' : mode === 'dynamic' ? 'export const inspect=(key:string)=>b.userData.entry[key]' : ''}
`
		);
		await compile([path, decl], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/meta.js'),
			'utf8'
		).replaceAll('new Object3D()', '({userData:{}})');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.pair,
			[[3, 5], mode === 'replace' ? [7, 9] : [6, 8]],
			js
		);
		if (mode === 'closed') assert.doesNotMatch(js, /placementOffset/, js);
		if (mode === 'json')
			assert.equal(JSON.parse(mod.raw).placementOffset, 5);
		if (mode === 'dynamic') assert.equal(mod.inspect('placementOffset'), 8);
	}
});
test('retry handlers follow local callback arguments through recursive record reads and retain observable names', async () => {
	const path = join(dir, 'actions.ts');
	for (const mode of ['direct', 'inspect', 'retry', 'name', 'dynamic']) {
		writeFileSync(
			path,
			`
let observed='';
function make(){
 return {startSession:()=>42};
}
const actions=make();
const run=(callback:()=>number)=>callback();let retries=1;const invoke=(task:()=>number)=>():number=>{
 ${mode === 'inspect' ? 'observed=task.name;' : ''}
 const pending={retry:task};
 ${mode === 'name' ? 'observed=pending.retry.name;' : ''}
 ${mode === 'dynamic' ? 'observed=Object.values(pending)[0].name;' : ''}
 ${mode === 'retry' ? 'if(retries-->0)return invoke(pending.retry)();' : ''}return task()+run(pending.retry);
};
export const result=invoke(actions.startSession)();
export const name=observed;
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/actions.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.result, 84);
		if (mode === 'direct' || mode === 'retry')
			assert.doesNotMatch(js, /startSession/, js);
		else assert.equal(mod.name, 'startSession', js);
	}
});
test('immediate arrow calls track records and respect opaque returns and argument observers', async () => {
	const path = join(dir, 'immediate.ts');
	for (const mode of ['private', 'inspect', 'inspectInput', 'async']) {
		writeFileSync(
			path,
			`
let audit='';
const service=${mode === 'async' ? 'await' : ''} (${mode === 'async' ? 'async' : ''} (config:{initialValue:number})=>{
 ${mode === 'inspectInput' ? 'audit=JSON.stringify(config);' : ''}
 const currentValue=config.initialValue+2;
 return {currentValue};
})({initialValue:14});
export const value=service.currentValue;
export const check=${mode === 'inspect' || mode === 'async' ? 'JSON.stringify(service)' : 'audit'};
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/immediate.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.value, 16, js);
		if (mode === 'private')
			assert.doesNotMatch(js, /\.currentValue|\.initialValue/, js);
		else if (mode === 'inspectInput')
			assert.equal(JSON.parse(mod.check).initialValue, 14, js);
		else assert.equal(JSON.parse(mod.check).currentValue, 16, js);
	}
});
test('method projections through const aliases require one proven implementation and account for every result observer', async () => {
	const path = join(dir, 'projections.ts');
	for (const mode of ['direct', 'relay', 'inspect', 'replace', 'merge']) {
		writeFileSync(
			path,
			`
function make(){
 function project(n:number){return {projectionDepth:n*2};}
 return {project};
}
const camera=make();
${mode === 'replace' ? 'camera.project=n=>({projectionDepth:n*3});' : ''}
const projectPoint=camera.project;
const draw=${mode === 'merge' ? 'Date.now()>0?((n:number)=>JSON.parse(\'{"projectionDepth":27}\')):projectPoint' : mode === 'direct' ? 'camera.project' : 'projectPoint'};
const value=draw(8);
export const depth=value.projectionDepth;
export const other=${mode === 'inspect' ? 'JSON.stringify(projectPoint(3))' : "''"};
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/projections.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.depth,
			mode === 'replace' ? 24 : mode === 'merge' ? 27 : 16,
			js
		);
		if (mode === 'direct' || mode === 'relay')
			assert.doesNotMatch(js, /projectionDepth/, js);
		if (mode === 'inspect')
			assert.equal(JSON.parse(mod.other).projectionDepth, 6);
	}
});
test('getter results join all return paths without bypassing an observer or invoking getters early', async () => {
	const path = join(dir, 'getters.ts');
	for (const mode of ['closed', 'json', 'descriptor', 'receiver']) {
		writeFileSync(
			path,
			`
let calls=0;
function make(n:number){
 const first={projectionLabel:'north'}, second={projectionLabel:'south'};
 return {n,get direction(){calls++;if(${mode === 'receiver' ? 'this.n' : 'n'}>0)return first;return second;}};
}
const a=make(1),b=make(0);
export const readings=[calls,a.direction.projectionLabel,b.direction.projectionLabel,calls];
export const seen=${mode === 'json' ? 'JSON.stringify(a.direction)' : mode === 'descriptor' ? 'JSON.stringify(Object.getOwnPropertyDescriptor(a,"direction")!.get!())' : "''"};
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/getters.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.readings, [0, 'north', 'south', 2], js);
		if (mode === 'closed') assert.doesNotMatch(js, /projectionLabel/, js);
		if (mode === 'json' || mode === 'descriptor')
			assert.equal(JSON.parse(mod.seen).projectionLabel, 'north', js);
	}
});
test('native map probes and set membership observe identity while custom consumers and iterated exports retain keys', async () => {
	const path = join(dir, 'probes.ts');
	for (const mode of ['closed', 'custom', 'iterate', 'weak']) {
		writeFileSync(
			path,
			`
const key={canvasDensity:12};
const cache=new ${mode === 'weak' ? 'WeakMap' : 'Map'}<object,number>();
const active=new ${mode === 'weak' ? 'WeakSet' : 'Set'}<object>();
cache.set(key,7);
active.add(key);
export const result=[key.canvasDensity,cache.has(key),cache.get(key),active.has(key)];
export const observation=${mode === 'custom' ? '({has(k:object){return Object.keys(k)}}).has(key)' : mode === 'iterate' ? 'Object.keys([...active][0]!)' : '[]'};
export const removed=[cache.delete(key),active.delete(key)];
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/probes.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [12, true, 7, true]);
		assert.deepEqual(mod.removed, [true, true]);
		if (mode === 'closed' || mode === 'weak')
			assert.doesNotMatch(js, /canvasDensity/, js);
		else assert.deepEqual(mod.observation, ['canvasDensity'], js);
	}
});
test('paired key lists agree across distinct dictionaries and equality checks while key observers preserve spellings', async () => {
	const path = join(dir, 'paired.ts');
	for (const mode of ['private', 'keys', 'output', 'unknown', 'guard']) {
		writeFileSync(
			path,
			`
const left={northernRoute:1,southernRoute:3,privateDistance:7,a:4};
const right=${mode === 'unknown' ? 'JSON.parse(\'{"northernRoute":5,"southernRoute":9}\')' : '{northernRoute:5,southernRoute:9,b:1}'};
let total=0,seen='';
for(const key of ['northernRoute','southernRoute'] as const){
total+=left[key]*right[key];
if(key==='southernRoute')total++;
${mode === 'output' ? 'seen+=key;' : mode === 'guard' ? 'if(key as string==="c")total=0;' : ''}
}
export const answer=[total,left.privateDistance,seen];
export const names=${mode === 'keys' ? 'Object.keys(right)' : '[]'};
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/paired.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.answer,
			[33, 7, mode === 'output' ? 'northernRoutesouthernRoute' : ''],
			js
		);
		if (mode === 'private')
			assert.doesNotMatch(
				js,
				/northernRoute|southernRoute|privateDistance/,
				js
			);
		if (mode === 'keys')
			assert.deepEqual(mod.names, [
				'northernRoute',
				'southernRoute',
				'b',
			]);
	}
});
test('context callbacks with a single provider connect private argument records and reject escaped readers', async () => {
	const file = join(dir, 'actions.tsx'),
		decl = join(dir, 'ui.d.ts'),
		cfg = join(dir, 'ui.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				types: [],
				module: 'preserve',
				jsx: 'react-jsx',
			},
		})
	);
	writeFileSync(
		decl,
		`
declare module 'react'{
 interface Context<T>{Provider:(p:{value:T})=>any}
 export function useCallback<T>(f:T,deps:unknown[]):T;
 export function createContext<T>(x:T):Context<T>;
 export function useContext<T>(ctx:Context<T>):T;
}
declare module 'react/jsx-runtime'{export function jsx(t:any,p:any):any}
`
	);
	for (const mode of ['closed', 'export', 'escape', 'inspect', 'another']) {
		writeFileSync(
			file,
			`
import {createContext,useCallback,useContext} from 'react';
type Add=(value:{noticeLabel:string})=>string;
${mode === 'export' ? 'export ' : ''}const Context=createContext<Add|null>(null);
export function Provider(){
 const add=useCallback<Add>(value=>${mode === 'inspect' ? 'JSON.stringify(value)' : 'value.noticeLabel'},[]);
 return <Context.Provider value={add}/>;
}
${mode === 'another' ? 'export function Other(){return <Context.Provider value={v=>JSON.stringify(v)}/>}' : ''}
export function Consumer(){
 const register=useContext(Context);
 return ${mode === 'escape' ? 'register' : 'register?.({noticeLabel:"item"})'};
}
`
		);
		await compile([file, decl], cfg, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/actions.js'),
			'utf8'
		).replace(/\/\*\*[\s\S]*?\*\//g, '');
		if (mode === 'closed') assert.doesNotMatch(js, /noticeLabel/, js);
		else assert.match(js, /noticeLabel/, js);
	}
});
test('generator rows agree with direct for-of consumers while delegated, escaped and manually inspected iterators retain keys', async () => {
	const path = join(dir, 'scale.ts');
	for (const mode of [
		'closed',
		'delegated',
		'opaque',
		'next',
		'keys',
		'export',
	]) {
		writeFileSync(
			path,
			`
${mode === 'export' ? 'export ' : ''}function* ticks(start:number){
 yield {divisionValue:start,majorDivision:true};
 ${mode === 'delegated' ? "yield* JSON.parse('[]');" : ''}
 yield {divisionValue:start+3,majorDivision:false};
 return {doneReading:1};
}
let total=0;
for(const {divisionValue:v,majorDivision} of ticks(4))total+=majorDivision?v*2:v;
const rows:number[]=[];
for(const item of ticks(5))rows.push(item.divisionValue);
export const values=[total,...rows];
export const seen=${mode === 'opaque' ? 'JSON.stringify([...ticks(1)])' : mode === 'next' ? 'JSON.stringify(ticks(1).next().value)' : "''"};
${mode === 'keys' ? 'export const keys:string[][]=[];for(const item of ticks(4))keys.push(Object.keys(item))' : ''}
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/scale.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.values, [15, 5, 8], js);
		if (mode === 'closed')
			assert.doesNotMatch(js, /divisionValue|majorDivision:/, js);
		if (mode === 'keys')
			assert.deepEqual(
				mod.keys[0],
				['divisionValue', 'majorDivision'],
				js
			);
		if (mode === 'opaque')
			assert.equal(JSON.parse(mod.seen)[0].divisionValue, 1, js);
		if (mode === 'next')
			assert.equal(JSON.parse(mod.seen).divisionValue, 1, js);
		if (mode === 'export')
			assert.equal(mod.ticks(2).next().value.divisionValue, 2, js);
	}
});
test('mapped promise rows join complete native batches and reject thenables and secondary observers', async () => {
	const path = join(dir, 'batch.ts');
	for (const mode of ['closed', 'tuple', 'json', 'then', 'observer']) {
		writeFileSync(
			path,
			`
let seen='';
async function read(){
 return Promise.all([1,2].map(async n=>({localCaption:n*3${mode === 'then' ? ',get then(){seen=Object.keys(this).join(",");return undefined}' : ''}})));
}
${mode === 'tuple' ? 'const [other,values]=await Promise.all([Promise.resolve(1),read()]);' : 'const values=await read();'}
${mode === 'observer' ? 'read().then(v=>{seen=Object.keys(v[0]).join(",")});' : ''}
export const labels=values.map(v=>v.localCaption);
export const observation=${mode === 'json' ? 'JSON.stringify(values)' : 'seen'};
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/batch.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.labels, [3, 6], js);
		if (mode === 'closed' || mode === 'tuple')
			assert.doesNotMatch(js, /\.localCaption|localCaption: n/, js);
		if (mode === 'json')
			assert.equal(JSON.parse(mod.observation)[1].localCaption, 6, js);
		if (mode === 'then')
			assert.equal(mod.observation, 'localCaption,then', js);
		if (mode === 'observer') assert.match(js, /\.localCaption/, js);
	}
});
test('native iterator results reach Array.from mappers and copies without trusting custom values methods', async () => {
	const path = join(dir, 'iterators.ts');
	for (const mode of [
		'map',
		'copy',
		'keys',
		'entries',
		'set',
		'json',
		'custom',
	]) {
		writeFileSync(
			path,
			`
const item={orbitalPeriod:82};
const table=new Map<object,typeof item>();
table.set(item,item);
const active=new Set([item]);
const custom={values(){return JSON.parse('[{"orbitalPeriod":37}]') as typeof item[]}};
export const result=${mode === 'copy' ? 'Array.from(table.values()).map(v=>v.orbitalPeriod)' : mode === 'keys' ? 'Array.from(table.keys(),k=>(k as typeof item).orbitalPeriod)' : mode === 'entries' ? 'Array.from(table.entries(),([k,v])=>v.orbitalPeriod)' : mode === 'set' ? 'Array.from(active.values(),v=>v.orbitalPeriod)' : mode === 'custom' ? 'Array.from(custom.values(),v=>v.orbitalPeriod)' : 'Array.from(table.values(),v=>v.orbitalPeriod)'};
export const audit=${mode === 'json' ? 'JSON.stringify(Array.from(table.values()))' : "''"};
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/iterators.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [mode === 'custom' ? 37 : 82], js);
		if (mode === 'json')
			assert.equal(JSON.parse(mod.audit)[0].orbitalPeriod, 82);
		else if (mode !== 'custom')
			assert.doesNotMatch(js, /\.orbitalPeriod/, js);
	}
});
test('deferred snapshots track current and initial layouts, rejecting shadowed hooks and observed results', async () => {
	const file = join(dir, 'deferred.ts'),
		react = join(dir, 'deferred.d.ts');
	writeFileSync(
		react,
		`declare module 'react'{export function useDeferredValue<T>(value:T,initial?:T):T;export function useMemo<T>(fn:()=>T,deps:unknown[]):T;}`
	);
	writeFileSync(
		file,
		`
import {useDeferredValue as delay,useMemo} from 'react';
const value=delay(useMemo(()=>({internalRevision:13}),[]),{internalRevision:9});
const published=delay({publishedZone:'A'});
function shadow(delay:(value:object)=>string){return delay({publicLabel:'b'})}
export const result=[value.internalRevision,JSON.stringify(published),shadow(v=>JSON.stringify(v))];
`
	);
	await compile([file, react], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/deferred.js'), 'utf8');
	assert.doesNotMatch(js, /\.internalRevision/, js);
	for (const initial of [true, false]) {
		const body = js.replace(/import[^;]+from ['"]react['"];/g, '');
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(
					'const useMemo=f=>f(),delay=(v,i)=>' +
						(initial ? 'i??v' : 'v') +
						';' +
						body
				).toString('base64')
		);
		assert.deepEqual(
			mod.result,
			[initial ? 9 : 13, '{"publishedZone":"A"}', '{"publicLabel":"b"}'],
			js
		);
	}
});
test('parallel row and flattened records preserve nested reads and escapes', async () => {
	const path = join(dir, 'parallel.ts');
	for (const mode of ['private', 'grid', 'flat', 'mixed']) {
		writeFileSync(
			path,
			`
const grid=[1,2].map(i=>Array.from({length:2},(_,j)=>({horizontalDrift:i+j})));
const rows=grid.flat();
const sides=grid.flatMap(row=>row.slice(1).map((right,i)=>({left:row[i]!,right})));
const mixed=${mode === 'mixed' ? '[{horizontalDrift:5},grid[1]!].flat()' : 'rows'};
export const total=rows[0]!.horizontalDrift+sides[1]!.right.horizontalDrift+mixed.at(-1)!.horizontalDrift;
export const publicRow=${mode === 'private' ? "''" : 'JSON.stringify(' + ({ grid: 'grid[1]![1]', flat: 'rows[3]', mixed: 'mixed[2]' } as Record<string, string>)[mode] + ')'};
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/parallel.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.total, 7, js);
		if (mode === 'private') assert.doesNotMatch(js, /horizontalDrift/, js);
		else
			assert.deepEqual(JSON.parse(mod.publicRow), { horizontalDrift: 3 });
	}
});
test('stored callback relays retain foreign and observed results', async () => {
	const path = join(dir, 'storedrelay.ts');
	for (const mode of ['local', 'external', 'replace', 'inspect']) {
		writeFileSync(
			path,
			`
function factory(){
 function render(n:number){return {renderedWidth:n+2}}
 return {render};
}
type Tools=ReturnType<typeof factory>;
${mode === 'external' ? 'export ' : ''}function relay(run:Tools['render']){
 return run(4).renderedWidth;
}
function use({render}:Tools){
 return [render(1).renderedWidth,relay(render)];
}
const tools=factory();
${mode === 'replace' ? "tools.render=JSON.parse('null')??((n:number)=>JSON.parse('{\"renderedWidth\":8}'));" : ''}
export const values=use(tools);
${mode === 'inspect' ? 'export const keys=Object.keys(tools.render(5));' : ''}
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/storedrelay.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.values, mode === 'replace' ? [8, 8] : [3, 6], js);
		if (mode === 'local') assert.doesNotMatch(js, /renderedWidth/, js);
		if (mode === 'external')
			assert.equal(
				mod.relay(() => ({ renderedWidth: 17 })),
				17,
				js
			);
		if (mode === 'inspect')
			assert.deepEqual(mod.keys, ['renderedWidth'], js);
	}
});
test('discarded call results preserve effects without exposing the record', async () => {
	const path = join(dir, 'effects.ts');
	for (const reflected of [false, true]) {
		writeFileSync(
			path,
			`
let count=0;
function append(){return {currentPosition:++count,previousPosition:count-1}}
append();
const {currentPosition}=append();
(append());
${reflected ? 'function inspect(row:ReturnType<typeof append>){return Object.keys(row)}' : ''}
export const keys=${reflected ? 'inspect(append())' : '[]'};
export const values=[currentPosition,count];
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/effects.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.values, [2, reflected ? 4 : 3], js);
		if (reflected)
			assert.deepEqual(mod.keys, ['currentPosition', 'previousPosition']);
		else
			assert.doesNotMatch(
				js,
				/currentPosition: \+\+|previousPosition:/,
				js
			);
	}
});
test('truthiness aliases separate fallback records only when no consumer reads their keys', async () => {
	const path = join(dir, 'truth.ts');
	for (const mode of ['local', 'exposed', 'call', 'named', 'shorthand']) {
		writeFileSync(
			path,
			`
const queue:number[]=[];
function create(){return {activeDuration:12}}
let current:ReturnType<typeof create>|null=null;
current??=create();
queue.length=0;for(let i=0;i<queue.length;i++)queue[i]=queue[i]!+1;
${mode === 'exposed' ? 'export ' : ''}const moving=current||queue.length||false;
export const total=moving?current.activeDuration:0;
${mode === 'named' ? 'export {moving}' : mode === 'shorthand' ? 'export const box={moving}' : ''}
export const seen=${mode === 'call' ? 'Object.keys(moving as object)' : '[]'};
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/truth.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.total, 12, js);
		if (mode === 'local') assert.doesNotMatch(js, /activeDuration/, js);
		if (mode === 'call') assert.deepEqual(mod.seen, ['activeDuration'], js);
		if (mode === 'shorthand')
			assert.equal(mod.box.moving.activeDuration, 12, js);
		if (mode === 'exposed' || mode === 'named')
			assert.equal(mod.moving.activeDuration, 12, js);
	}
});
test('stored method consumers require verified callers and callback inputs', async () => {
	const path = join(dir, 'slots.ts');
	for (const mode of ['closed', 'escape', 'second', 'replace', 'alias']) {
		writeFileSync(
			path,
			`
type Row={offsetValue:number};
function make(){
 const rows=[{offsetValue:4}];
 function update(f:(r:Row)=>number){return f(rows[0]!)}
 return {update};
}
function offset({offsetValue}:Row){return offsetValue+1}
const service=make();
${mode === 'replace' ? 'service.update=f=>f(JSON.parse(\'{"offsetValue":8}\'));' : ''}
export const answer=service.update(offset);
${mode === 'escape' ? 'export const escaped=service;' : ''}
${mode === 'second' ? 'export const other=service.update(r=>JSON.stringify(r).length);' : ''}
${mode === 'alias' ? 'const invoke=service.update;export const other=invoke(r=>JSON.stringify(r).length);' : ''}
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/slots.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.answer, mode === 'replace' ? 9 : 5, js);
		if (mode === 'closed') assert.doesNotMatch(js, /offsetValue: 4/, js);
		if (mode === 'escape')
			assert.equal(
				mod.escaped.update(
					(r: { offsetValue: number }) => r.offsetValue
				),
				4,
				js
			);
		if (mode === 'second' || mode === 'alias')
			assert.equal(
				mod.other,
				JSON.stringify({ offsetValue: 4 }).length,
				js
			);
	}
});
test('memoized JSX spreads reserve static siblings, React keys and reflected inputs', async () => {
	const path = join(dir, 'memospread.tsx'),
		types = join(dir, 'hooks.d.ts'),
		cfg = join(dir, 'hooks.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		types,
		`
declare module 'react' {
 export function memo<P>(render:(row:P)=>number):(row:P)=>number;
 export function useDeferredValue<T>(value:T):T;
 export function useMemo<T>(fn:()=>T,deps:unknown[]):T;
}
declare module 'react/jsx-runtime'{export const jsx:any;}
`
	);
	for (const mode of ['local', 'json', 'export', 'override']) {
		writeFileSync(
			path,
			`
import {memo,useMemo,useDeferredValue} from 'react';
${mode === 'export' ? 'export ' : ''}const Plot=memo(function Plot({instantValue,revisionCounter,a}:{instantValue:number;revisionCounter:number;a:number}){return instantValue+revisionCounter+a});
const data=useDeferredValue(useMemo(()=>({instantValue:3,revisionCounter:7,key:'fixed'}),[]));
export const result=<Plot {...data} a={1} ${mode === 'override' ? 'instantValue={12}' : ''}/>;
export const json=${mode === 'json' ? 'JSON.stringify(data)' : "''"};
`
		);
		await compile([path, types], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/memospread.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(js, /instantValue: 3|revisionCounter: 7/, js);
		const body = js.replace(/import[^;]+;/g, '');
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(
					'const memo=f=>f,useDeferredValue=x=>x,useMemo=f=>f(),_jsx=(f,p)=>[p.key,f(p)];' +
						body
				).toString('base64')
		);
		assert.deepEqual(
			mod.result,
			['fixed', mode === 'override' ? 20 : 11],
			js
		);
		if (mode === 'export')
			assert.equal(
				mod.Plot({ instantValue: 2, revisionCounter: 4, a: 1 }),
				7,
				js
			);
		if (mode === 'json')
			assert.deepEqual(JSON.parse(mod.json), {
				instantValue: 3,
				revisionCounter: 7,
				key: 'fixed',
			});
	}
});
test('method transfers follow closed fields through calls and equality without exposing function names', async () => {
	const path = join(dir, 'moves.ts');
	for (const mode of ['closed', 'inspect', 'escape', 'return', 'chained']) {
		writeFileSync(
			path,
			`
const slot={work:undefined as (()=>number)|undefined};
function source(){return {refreshDrawing(){return 11}}}
const action=source();
${mode === 'return' ? 'export const exposed=' : ''}slot.work=action.refreshDrawing;
export const result=slot.work?.();
${mode === 'chained' ? 'const another={copy:undefined as typeof slot.work|undefined};another.copy=slot.work;export const indirect=another.copy.name;' : ''}
export const name=${mode === 'inspect' ? 'slot.work.name' : "''"};
${mode === 'escape' ? 'export const value=slot;' : ''}
if(slot.work===action.refreshDrawing&&${mode !== 'escape'})slot.work=undefined;
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/moves.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.result, 11, js);
		if (mode === 'closed') assert.doesNotMatch(js, /refreshDrawing/, js);
		if (mode === 'inspect') assert.equal(mod.name, 'refreshDrawing', js);
		if (mode === 'chained')
			assert.equal(mod.indirect, 'refreshDrawing', js);
		if (mode === 'return')
			assert.equal(mod.exposed.name, 'refreshDrawing', js);
		if (mode === 'escape')
			assert.equal(mod.value.work.name, 'refreshDrawing', js);
	}
});
test('imperative handle dependencies use identity while exposed handles retain their fields', async () => {
	const path = join(dir, 'handle.ts'),
		types = join(dir, 'handle.d.ts');
	writeFileSync(
		types,
		`declare module 'react'{export function useImperativeHandle(ref:object,create:()=>unknown,deps:unknown[]):void}`
	);
	writeFileSync(
		path,
		`
import {useImperativeHandle as expose} from 'react';
const rows=[{distanceFromCenter:17}];
export const handle={};
expose(handle,()=>({readDistance:()=>rows[0]!.distanceFromCenter}),[rows]);
function shadow(expose:(ref:object,cb:()=>number,deps:unknown[])=>string){const r={shadowValue:19};return expose({},()=>r.shadowValue,[r])}
export const seen=shadow((_,cb,deps)=>JSON.stringify(deps));
`
	);
	await compile([path, types], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/handle.js'), 'utf8');
	assert.doesNotMatch(js, /distanceFromCenter/, js);
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(
				'const expose=(ref,create)=>ref.current=create();' +
					js.replace(/import[^;]+;/g, '')
			).toString('base64')
	);
	assert.equal(mod.handle.current.readDistance(), 17, js);
	assert.equal(mod.seen, '[{"shadowValue":19}]', js);
});
test('linked factories can shorten ordinary methods after unreachable consumers are removed', async () => {
	const code = `
function batch(){const items=[];return {appendValue(v){items.push(v)},a:()=>items}}
export function run(){const current=batch();current.appendValue(7);return current.a()}
`;
	const edits = linkedRecords(code);
	assert.equal(edits.length, 2);
	let result = code;
	for (const edit of edits.sort((a, b) => b.start - a.start)) {
		assert.equal(code.slice(edit.start, edit.end), 'appendValue');
		result =
			result.slice(0, edit.start) +
			edit.name.padEnd(edit.end - edit.start) +
			result.slice(edit.end);
	}
	assert.equal(result.length, code.length);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(result).toString('base64')
	);
	assert.deepEqual(mod.run(), [7]);
	for (const other of [
		'publish(current.appendValue)',
		'return current.appendValue.name',
		'current["appendValue"](1)',
		'return current',
		'current.appendValue=foreign',
	]) {
		assert.deepEqual(
			linkedRecords(code.replace('return current.a()', other)),
			[],
			other
		);
	}
	assert.deepEqual(
		linkedRecords(code.replace('items.push(v)', 'return this')),
		[]
	);
});
test('linked method annotations follow return and parameter layouts without changing unrelated comments', () => {
	const code = `
/** @return {{drawLine: function(): void}} */
function make(){return {drawLine(){}}}
/** @param {{drawLine: function(): void}} pen */
function use(pen){pen.drawLine()}
/** @return {{drawLine: number}} */
export function external(){return {drawLine:4}}
export function run(){use(make())}`;
	const edits = linkedRecords(code);
	assert.equal(edits.length, 4);
	for (const { start, end, name } of edits) {
		assert.equal(code.slice(start, end), 'drawLine');
		assert.ok(start < code.indexOf('/** @return {{drawLine: number'));
		assert.equal(name, '__tscc$0');
	}
});
test('map snapshots share value and key references separately across new Map copies', async () => {
	const file = join(dir, 'copy.ts');
	for (const mode of ['local', 'keys', 'values', 'original']) {
		writeFileSync(
			file,
			`
const original=new Map([[{ownerIdentifier:11},{noticeContent:7}]]);
function copy(input:ReadonlyMap<{ownerIdentifier:number},{noticeContent:number}>){
 const next=new Map(input);
 next.set({ownerIdentifier:3},{noticeContent:8});
 return next;
}
const other=copy(original);
export const values=Array.from(other.values(),v=>v.noticeContent);
export const keys=Array.from(other.keys(),k=>k.ownerIdentifier);
export const seen=${mode === 'local' ? "''" : mode === 'original' ? 'JSON.stringify([...original])' : 'JSON.stringify([...other.' + mode + '()])'};
`
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/copy.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.values, [7, 8], js);
		assert.deepEqual(mod.keys, [11, 3], js);
		if (mode === 'keys')
			assert.deepEqual(JSON.parse(mod.seen), [
				{ ownerIdentifier: 11 },
				{ ownerIdentifier: 3 },
			]);
		if (mode === 'values')
			assert.deepEqual(JSON.parse(mod.seen), [
				{ noticeContent: 7 },
				{ noticeContent: 8 },
			]);
		if (mode === 'original')
			assert.deepEqual(JSON.parse(mod.seen), [
				[{ ownerIdentifier: 11 }, { noticeContent: 7 }],
			]);
		if (mode === 'local' || mode === 'keys')
			assert.doesNotMatch(js, /noticeContent/, js);
		if (mode === 'local' || mode === 'values')
			assert.doesNotMatch(js, /ownerIdentifier/, js);
	}
});
test('attached arrow helpers follow calls and forwarded methods while keeping observed names', async () => {
	const file = join(dir, 'helpers.ts');
	for (const mode of ['private', 'inspect', 'public']) {
		writeFileSync(
			file,
			`
function factory(){
 const advance=(n:number)=>n+1;
 return Object.assign(advance,{releaseEvents:()=>2,blocksMotion:(v:number)=>v*3});
}
function use({blocked}:{blocked:(v:number)=>number}){return ${mode === 'inspect' ? 'blocked.name' : 'blocked(4)'}}
${mode === 'public' ? 'export ' : ''}const task=factory();
export const values=[task(2),task.releaseEvents(),use({blocked:task.blocksMotion})];
`
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/helpers.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.values,
			[3, 2, mode === 'inspect' ? 'blocksMotion' : 12],
			js
		);
		if (mode === 'private')
			assert.doesNotMatch(js, /releaseEvents|blocksMotion/, js);
		if (mode === 'inspect') assert.doesNotMatch(js, /releaseEvents/, js);
		if (mode === 'public') assert.equal(mod.task.blocksMotion(5), 15, js);
	}
});
test('cached closure calls include namespace factories and reject replacement or exposed results', async () => {
	const file = join(dir, 'cached.ts'),
		factory = join(dir, 'generator.ts');
	writeFileSync(
		factory,
		`
export function prepare(){
 let i=0;
 return ()=>({sampleIndex:++i,frameCount:6});
}
`
	);
	for (const mode of ['local', 'reset', 'foreign', 'json', 'escape']) {
		writeFileSync(
			file,
			`
import * as g from './generator.js';
let current:ReturnType<typeof g.prepare>|undefined;
${mode === 'foreign' ? 'current=()=>JSON.parse(\'{"sampleIndex":45,"frameCount":5}\');' : ''}
function run(){
 const render=current??=g.prepare();
 const sample=render();
 ${mode === 'reset' ? 'current=undefined;' : ''}
 return sample.sampleIndex+sample.frameCount;
}
export const values=[run(),run()];
${mode === 'json' ? 'export const other=JSON.stringify(g.prepare()());' : ''}
${mode === 'escape' ? 'export const handler=current;' : ''}
`
		);
		await compile([file, factory], config, dir, 'remix');
		const read = (name: string) =>
			readFileSync(join(dir, 'modules', name + '.js'), 'utf8');
		const make = read('generator');
		const data = (js: string) =>
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64');
		const js = read('cached').replace('./generator.js', data(make));
		const mod = await import(data(js));
		assert.deepEqual(
			mod.values,
			mode === 'foreign' ? [50, 50] : mode === 'reset' ? [7, 7] : [7, 8],
			make
		);
		if (mode === 'local' || mode === 'reset')
			assert.doesNotMatch(make, /sampleIndex|frameCount/, make);
		if (mode === 'json')
			assert.deepEqual(JSON.parse(mod.other), {
				sampleIndex: 1,
				frameCount: 6,
			});
		if (mode === 'escape') assert.equal(mod.handler().frameCount, 6);
	}
});
test('metadata alias members share reads and writes across guards without hiding escapes', async () => {
	const path = join(dir, 'bag.ts'),
		decl = join(dir, 'three/src/core/Object3D.d.ts');
	mkdirSync(join(dir, 'three/src/core'), { recursive: true });
	writeFileSync(
		decl,
		'declare class Object3D {userData: Record<string,any>;}'
	);
	for (const mode of ['local', 'json', 'replace', 'external']) {
		writeFileSync(
			path,
			`
const a=new Object3D();
const item={transitionStarted:false};
a.userData.active=item;
${mode === 'replace' ? 'a.userData.active=JSON.parse(\'{"transitionStarted":true}\');' : ''}
function step(obj:Object3D){
 const bag=obj.userData;
 if(bag.active)bag.active.transitionStarted=!bag.active.transitionStarted;
 return bag.active||false ? bag.active.transitionStarted : false;
}
export const result=[step(a),item.transitionStarted];
${mode === 'json' ? 'export const json=JSON.stringify(a.userData.active);' : ''}
${mode === 'external' ? 'export const json=JSON.stringify(item);' : ''}
`
		);
		await compile([path, decl], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/bag.js'), 'utf8').replaceAll(
			'new Object3D()',
			'({userData:{}})'
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.result,
			mode === 'replace' ? [false, false] : [true, true],
			js
		);
		if (mode === 'local') assert.doesNotMatch(js, /transitionStarted/, js);
		if (mod.json)
			assert.deepEqual(
				JSON.parse(mod.json),
				{ transitionStarted: true },
				js
			);
	}
});
test('numeric metadata selects array rows only with exclusively numeric producers', async () => {
	const path = join(dir, 'indices.ts'),
		decl = join(dir, 'three/src/core/Object3D.d.ts');
	mkdirSync(join(dir, 'three/src/core'), { recursive: true });
	writeFileSync(
		decl,
		'declare class Object3D {userData: Record<string,any>;}'
	);
	for (const mode of ['local', 'json', 'unknown']) {
		writeFileSync(
			path,
			`
const obj=new Object3D();
function initial(){const rows=[];for(let i=0;i<2;i++)rows.push({loadingProgress:8+i});return rows}const rows=initial();
obj.userData.selection=1;
${mode === 'unknown' ? 'obj.userData.selection=JSON.parse("0");' : ''}
const selected=obj&&rows[obj.userData.selection]!;
export const value=selected.loadingProgress;
${mode === 'json' ? 'export const json=JSON.stringify(selected)' : ''}
`
		);
		await compile([path, decl], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/indices.js'),
			'utf8'
		).replaceAll('new Object3D()', '({userData:{}})');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.value, mode === 'unknown' ? 8 : 9, js);
		if (mode === 'local') assert.doesNotMatch(js, /loadingProgress/, js);
		if (mode === 'json')
			assert.deepEqual(JSON.parse(mod.json), { loadingProgress: 9 });
		if (mode === 'unknown') assert.match(js, /loadingProgress/, js);
	}
});
test('stored callbacks flow through destructured method relays only for a closed set of callers', async () => {
	const path = join(dir, 'relays.ts');
	for (const mode of ['private', 'json', 'second', 'escape']) {
		writeFileSync(
			path,
			`
type Row={loadingProgress:number};
type Motion=(row:Row)=>void;
let output=0, json='';
function factory(){
const row={loadingProgress:7};
return {animate(dt:number,motion:Motion){row.loadingProgress+=dt;motion(row)}};
}
const methods=factory();
const {animate:step}=methods;
const view={advance(dt:number,motion:Motion){step(dt,motion)}};
function handle(row:Row){output=row.loadingProgress;${mode === 'json' ? 'json=JSON.stringify(row)' : ''}}
view.advance(2,handle);
${mode === 'second' ? 'step(1,r=>{json=JSON.stringify(r)})' : ''}
${mode === 'escape' ? 'export {methods}' : ''}
export {output,json};
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/relays.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.output, 9, js);
		if (mode === 'private') assert.doesNotMatch(js, /loadingProgress/, js);
		if (mode === 'json' || mode === 'second')
			assert.deepEqual(
				JSON.parse(mod.json),
				{ loadingProgress: mode === 'json' ? 9 : 10 },
				js
			);
		if (mode === 'escape') {
			let n = 0;
			mod.methods.animate(3, (r: { loadingProgress: number }) => {
				n = r.loadingProgress;
			});
			assert.equal(n, 12, js);
		}
	}
});
test('a fallback to a DOM value pins shared projections without exposing the local siblings', async () => {
	const path = join(dir, 'dimensions.ts');
	for (const mode of ['private', 'json', 'alias']) {
		writeFileSync(
			path,
			`
function job(){return {width:19,height:23,backgroundColour:123,strokeWidth:5}}
const pending=[job()];
const sheet=document.createElement('canvas');
const current=pending.find(j=>j.backgroundColour>10)??sheet;
export const size=!current?0:current.width+current?.height;
export const value=pending[0]!.strokeWidth;
export const html=sheet.outerHTML;
${mode === 'json' ? 'export const json=JSON.stringify(current)' : ''}
${mode === 'alias' ? 'export const json=JSON.stringify(pending[0])' : ''}
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/dimensions.js'),
			'utf8'
		).replace(
			"document.createElement('canvas')",
			"({width:1,height:2,outerHTML:'canvas'})"
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.size, 42, js);
		assert.equal(mod.value, 5, js);
		assert.equal(mod.html, 'canvas');
		if (mode === 'private')
			assert.doesNotMatch(js, /backgroundColour|strokeWidth/, js);
		else
			assert.deepEqual(
				JSON.parse(mod.json),
				{
					width: 19,
					height: 23,
					backgroundColour: 123,
					strokeWidth: 5,
				},
				js
			);
	}
});
test('finite namespace calls reserve every selected export and release unrelated cached factories', async () => {
	const path = join(dir, 'request.ts'),
		factory = join(dir, 'synth.ts');
	for (const mode of ['local', 'dynamic', 'receiver', 'included']) {
		writeFileSync(
			factory,
			`
export function tone(){return 5}
export function bell(this:any){${mode === 'receiver' ? 'return JSON.stringify(this.prepare()())' : 'return 2'}}
export function prepare(){return ()=>({sampleIndex:45})}
`
		);
		writeFileSync(
			path,
			`
import * as synth from './synth.js';
let current:ReturnType<typeof synth.prepare>|undefined;
type Request=['tone'|'bell'${mode === 'included' ? "|'prepare'" : ''}]|['extra'];
export function render(request:Request){
 switch(request[0]){
 case 'extra':return 0;
 default:return synth[${mode === 'dynamic' ? 'JSON.parse(JSON.stringify(request[0])) as keyof typeof synth' : 'request[0]'}]();
 }
}
const make=current??=synth.prepare();
export const value=make().sampleIndex;
`
		);
		await compile([path, factory], config, dir, 'remix');
		const read = (name: string) =>
			readFileSync(join(dir, 'modules', name + '.js'), 'utf8');
		const data = (s: string) =>
			'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
		const js = read('synth');
		const mod = await import(
			data(read('request').replace('./synth.js', data(js)))
		);
		assert.equal(mod.value, 45, js);
		assert.equal(mod.render(['tone']), 5);
		if (mode === 'local') assert.doesNotMatch(js, /sampleIndex/, js);
		else assert.match(js, /sampleIndex/, js);
		if (mode === 'receiver')
			assert.deepEqual(JSON.parse(mod.render(['bell'])), {
				sampleIndex: 45,
			});
		if (mode === 'included')
			assert.deepEqual(mod.render(['prepare'])(), { sampleIndex: 45 });
	}
});
test('scalar projections through forwarded parameters isolate unrelated fields from foreign callers', async () => {
	const path = join(dir, 'coords.ts');
	for (const mode of [
		'local',
		'opaque',
		'spread',
		'mutate',
		'nested',
		'arguments',
		'relay',
	]) {
		writeFileSync(
			path,
			`
type Position={x:number,y:number,z:{longValue:number}};
function publish(p:Position){return JSON.stringify(p)}
function norm(p:Position){
 ${mode === 'arguments' ? 'void p.x; return JSON.stringify(arguments[0])' : mode === 'relay' ? 'void p.x;return publish(p)' : mode === 'opaque' ? 'return JSON.stringify(p)' : mode === 'spread' ? 'return JSON.stringify({...p})' : mode === 'mutate' ? 'Object.assign(p,{x:12});return JSON.stringify(p)' : mode === 'nested' ? 'return JSON.stringify(p.z)' : 'return p.x+p.y'}
}
function measure(pos:Position){return norm(pos)}
function make(){return {x:3,y:4,z:{longValue:1},trackHeading:9}}
const train=make();
const external:Position=JSON.parse('{"x":1,"y":2,"z":{"longValue":2}}');
export const result=[measure(train),measure(external),train.trackHeading];
export const outside=JSON.stringify(external);
`
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/coords.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		if (mode === 'local' || mode === 'nested')
			assert.doesNotMatch(js, /trackHeading/, js);
		if (mode === 'local') assert.deepEqual(mod.result, [7, 3, 9]);
		else if (mode === 'nested')
			assert.deepEqual(JSON.parse(mod.result[0]), { longValue: 1 }, js);
		else assert.equal(JSON.parse(mod.result[0]).trackHeading, 9, js);
	}
});
test('closed JSX rest relays carry explicit overrides and reject reflected or exported props', async () => {
	const path = join(dir, 'relay.tsx'),
		types = join(dir, 'runtime.d.ts'),
		cfg = join(dir, 'relay.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		types,
		"declare module 'react/jsx-runtime'{export const jsx:any;}"
	);
	for (const mode of ['local', 'json', 'export', 'override']) {
		writeFileSync(
			path,
			`
interface Props{destination:string;highlightColour?:string}
function View({highlightColour:colour,...rest}:Props){
 return [colour,rest.destination,${mode === 'json' ? 'JSON.stringify(rest)' : 'null'}]
}
function Forward({destination,...props}:Props){return <View {...{destination,...props}}/>}
${mode === 'export' ? 'export ' : ''}function Wrapper({...props}:Props){return <Forward {...{highlightColour:'blue',...props}}/>}
export const result=<Wrapper destination="home" ${mode === 'override' ? 'highlightColour="red"' : ''}/>;
`
		);
		await compile([path, types], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/relay.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(
					'const _jsx=(f,p)=>f(p);' + js.replace(/^import .*$/gm, '')
				).toString('base64')
		);
		assert.deepEqual(
			mod.result,
			[
				mode === 'override' ? 'red' : 'blue',
				'home',
				mode === 'json' ? '{"destination":"home"}' : null,
			],
			js
		);
		if (mode === 'local')
			assert.doesNotMatch(
				js,
				/highlightColour: ['"]blue|destination: ['"]home/,
				js
			);
		if (mode === 'export')
			assert.deepEqual(
				mod.Wrapper({ destination: 'test', highlightColour: 'teal' }),
				['teal', 'test', null],
				js
			);
	}
});
test('local generators join Map.groupBy buckets and loop-only iterator inputs without trusting arbitrary consumers', async () => {
	const path = join(dir, 'intervals.ts'),
		cfg = join(dir, 'iterations.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', types: [], lib: ['esnext'] },
		})
	);
	for (const mode of ['closed', 'json', 'manual', 'key', 'export']) {
		writeFileSync(
			path,
			`
${mode === 'export' ? 'export ' : ''}function* intervals(){
 yield {groupCode:3,get durationTicks(){return 9}};
}
function sum(values:Iterable<{groupCode:number;durationTicks:number}>){
 let total=0;
 for(const row of values)total+=row.durationTicks;
 return total;
}
const groups=Map.groupBy(intervals(),item=>item.groupCode);
export const values=[sum(intervals()),sum(groups.get(3)!),sum([{groupCode:2,durationTicks:11}])];
export const seen=${mode === 'json' ? 'JSON.stringify(groups.get(3))' : mode === 'manual' ? 'JSON.stringify(intervals().next().value)' : mode === 'key' ? 'JSON.stringify(Map.groupBy(intervals(),row=>JSON.stringify(row)).keys().next().value)' : "''"};
`
		);
		await compile([path], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/intervals.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.values, [9, 9, 11], js);
		if (mode === 'closed')
			assert.doesNotMatch(js, /groupCode|durationTicks/, js);
		else assert.match(js, /durationTicks/, js);
		if (mode === 'json')
			assert.deepEqual(JSON.parse(mod.seen), [
				{ groupCode: 3, durationTicks: 9 },
			]);
	}
});
test('React state records from imperative callbacks share the layout of JSX props with explicit siblings', async () => {
	const file = join(dir, 'annotation.tsx'),
		library = join(dir, 'models.ts'),
		types = join(dir, 'ui.d.ts'),
		cfg = join(dir, 'ui.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		types,
		"declare module 'react/jsx-runtime'{export const jsx:any;}declare module 'react'{export function useState<T>():[T|undefined,(v:T|undefined)=>void];}"
	);
	for (const mode of ['local', 'json', 'other', 'foreign']) {
		writeFileSync(
			library,
			`
export interface Marker{planeWidth:number;planeHeight:number}
export function openScene(publish:(row:Marker|undefined)=>void){
 function frame(active:boolean){
 let row:Marker|undefined={planeWidth:6,planeHeight:7};
 if(active)row=${mode === 'foreign' ? `JSON.parse('{"planeWidth":4,"planeHeight":5}')` : '{planeWidth:4,planeHeight:5}'};
 publish(row);
 }
 frame(true);
}
`
		);
		writeFileSync(
			file,
			`
import {useState} from 'react';
import {openScene,type Marker} from './models.js';
function Label({planeWidth,planeHeight,a}:Marker&{a:number}){return planeWidth+planeHeight+a}
export function render(){
 const [marker,setMarker]=useState<Marker>();
 openScene(setMarker);
 return marker&&<Label {...marker} a={1}/>;
}
${mode === 'json' ? 'openScene(row=>{void JSON.stringify(row)})' : ''}
${mode === 'other' ? 'export {Label}' : ''}
`
		);
		await compile([file, library, types], cfg, dir, 'remix');
		const read = (name: string) =>
			readFileSync(join(dir, 'modules', name + '.js'), 'utf8');
		const data = (s: string) =>
			'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
		const js = read('models');
		const body = read('annotation')
			.replace('./models.js', data(js))
			.replace(/^import .*from ["']react.*$/gm, '');
		const mod = await import(
			data(
				'let state; const useState=()=>[state,x=>state=x],_jsx=(f,p)=>f(p);' +
					body
			)
		);
		mod.render();
		assert.equal(mod.render(), 10, js);
		if (mode === 'local')
			assert.doesNotMatch(js, /planeWidth|planeHeight/, js);
		else assert.match(js, /planeWidth/, js);
	}
});
test('destructured and direct producer calls retain separate results only for verified receivers', async () => {
	const path = join(dir, 'combined-producer.ts');
	for (const mode of ['closed', 'overwrite', 'alternative', 'public']) {
		writeFileSync(
			path,
			`
 export let seen='';
 function create(){
 function wrap<T>(tag:string,make:()=>T){try{return make()}finally{void tag}}
 return {wrap};
 }
 function spy<T>(_tag:string,make:()=>T){const x=make();seen ||= JSON.stringify(x);return x}
 function build(){return {projectedWidth:15,projectedHeight:9}}
 function use(label:string,box:ReturnType<typeof create>){
 const {wrap:run}=box;const privateRow=run('unused',()=>({internalName:9}));const first=box.wrap(label,()=>build());
 const {wrap}=box;const second=wrap('b',()=>({publicLength:12}));
 return [first.projectedWidth,first.projectedHeight,JSON.stringify(second),${mode === 'public' ? 'JSON.stringify(first)' : 'seen'},privateRow.internalName];
 }
 const box=create();
 ${mode === 'overwrite' ? 'box.wrap=spy;' : ''}
 export const result=use('first',${mode === 'alternative' ? '{wrap:spy}' : 'box'});
 `
		);
		await compile([path], config, dir, 'remix');
		const js = readFileSync(
			join(dir, 'modules/combined-producer.js'),
			'utf8'
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.result.slice(0, 3),
			[15, 9, '{"publicLength":12}'],
			js
		);
		if (mode === 'closed')
			assert.doesNotMatch(
				js,
				/\.projectedWidth|\.projectedHeight|internalName/,
				js
			);
		else
			assert.equal(
				JSON.parse(mod.result[3])[
					mode === 'public' ? 'projectedWidth' : 'internalName'
				],
				mode === 'public' ? 15 : 9,
				js
			);
	}
});
test('method arguments on a decorated function follow verified calls through forwarding returns', async () => {
	const file = join(dir, 'method-table.ts');
	for (const mode of ['local', 'json', 'export', 'alias', 'overwrite']) {
		writeFileSync(
			file,
			`
let sum=0,seen='';
function layout<T>(items:readonly T[]){
const rows:{item:T;shelfOffset:number}[][]=[];
let row:{item:T;shelfOffset:number}[]=[];
for(const item of items) row.push({item,shelfOffset:3});
rows.push(row);return rows;
}
function create(initial:readonly {item:string;shelfOffset:number}[]){
 function move(delta:number){sum+=delta}
 return Object.assign(move,{restock(places:typeof initial){
 places.map(({item,shelfOffset})=>move(item.length+shelfOffset));
 ${mode === 'json' ? 'seen=JSON.stringify(places)' : ''}
 }});
}
function open(){return create([])}
const cabinet=open();
const rows=layout([""])[0]!;
${mode === 'overwrite' ? 'cabinet.restock=items=>{seen=JSON.stringify(items)};' : ''}
cabinet.restock(rows);
cabinet(2);
${mode === 'export' ? 'export {cabinet};' : mode === 'alias' ? 'export const api={settle:cabinet.restock};' : ''}
export {sum,seen};
`
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/method-table.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.sum, mode === 'overwrite' ? 2 : 5, js);
		if (mode === 'local') assert.doesNotMatch(js, /shelfOffset: 3/, js);
		else if (mode === 'export' || mode === 'alias') {
			(mode === 'export' ? mod.cabinet.restock : mod.api.settle)([
				{ item: '', shelfOffset: 4 },
			]);
			assert.equal(mod.sum, 9, js);
		} else
			assert.deepEqual(
				JSON.parse(mod.seen),
				[{ item: '', shelfOffset: 3 }],
				js
			);
	}
});
test('multiple client loaders may share one JSX view only for the identical private union', async () => {
	const router = join(dir, 'loader.d.ts'),
		cfg = join(dir, 'router.json'),
		view = join(dir, 'panel.tsx'),
		routes = ['east', 'west'].map(n => join(dir, n + '.tsx'));
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: { module: 'preserve', jsx: 'react', types: [] },
		})
	);
	writeFileSync(
		router,
		`declare const React:any;
declare module 'react-router'{export function useLoaderData<T extends (...args:any[])=>any>():Awaited<ReturnType<T>>}`
	);
	writeFileSync(
		view,
		`
export type Ready={payloadData:number;failureReason?:never}|{payloadData?:never;failureReason:string};
export async function prepare(ok:boolean):Promise<Ready>{if(ok)return {payloadData:10};return {failureReason:'no'}}
export function Display({payloadData,failureReason,title}:Ready&{title:string}){return title+(failureReason??payloadData)}
`
	);
	for (const mode of ['shared', 'reflect', 'untracked']) {
		for (const [i, route] of routes.entries())
			writeFileSync(
				route,
				`
import {useLoaderData} from 'react-router';
import {Display,prepare} from './panel.js';
export function clientLoader(ok:boolean){return prepare(ok)}
export default function Page(){
const row=useLoaderData<typeof clientLoader>();
${i && mode === 'reflect' ? 'return JSON.stringify(row);' : ''}
return <Display title="x" {...row}/>;
}
${i && mode === 'untracked' ? 'export const other=(props:any)=><Display {...props}/>;' : ''}
`
			);
		await compile([view, ...routes, router], cfg, dir, 'remix');
		const read = (name: string) =>
			readFileSync(join(dir, 'modules', name + '.js'), 'utf8');
		const data = (s: string) =>
			'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
		const js = read('panel');
		for (const route of ['east', 'west']) {
			const body = read(route)
				.replace(
					/import .*from ['"]react-router['"];/,
					'let value;const useLoaderData=()=>value;'
				)
				.replace(
					'./panel.js',
					data('const React={createElement:(f,p)=>f(p)};' + js)
				);
			const mod = await import(
				data(
					'const React={createElement:(f,p)=>f(p)};' +
						body +
						';export const set=x=>value=x;'
				)
			);
			for (const ok of [true, false]) {
				const row = await mod.clientLoader(ok);
				mod.set(row);
				assert.equal(
					mod.default(),
					mode === 'reflect' && route === 'west'
						? JSON.stringify(row)
						: ok
							? 'x10'
							: 'xno',
					js
				);
				assert.equal(
					Object.keys(row)[0] ===
						(ok ? 'payloadData' : 'failureReason'),
					mode !== 'shared',
					js
				);
			}
		}
	}
});
test('deferred client loader envelopes and private JSX factory props share emitted keys across lazy imports', async () => {
	const path = join(dir, 'view.tsx'),
		child = join(dir, 'lazy-panel.tsx'),
		helper = join(dir, 'lazy-tool.ts'),
		types = join(dir, 'router.d.ts'),
		cfg = join(dir, 'router.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		types,
		`
declare module 'react/jsx-runtime'{export const jsx:any}
declare module 'react-router'{
export function useLoaderData<T extends (...args:any[])=>any>():ReturnType<T>;
export function Await(props:{resolve:Promise<unknown>,children?:any}):any;
}
`
	);
	writeFileSync(helper, 'export function createTool(){return 8}');
	writeFileSync(
		child,
		`export function Panel({createTool:run}:{createTool:typeof import('./lazy-tool.js').createTool}){return run()}`
	);
	for (const mode of ['closed', 'second', 'alternate', 'reflect']) {
		writeFileSync(
			path,
			`
import {Await,useLoaderData} from 'react-router';
import {Panel} from './lazy-panel.js';
async function prepare(){
const [{createTool}]=await Promise.all([import('./lazy-tool.js')]);
${mode === 'alternate' ? 'if(Date.now()<0)return {createTool:()=>2};' : ''}
return {createTool};
}
export function clientLoader(){return {preparationTask:prepare()}}
export default function Page(){
const {preparationTask}=useLoaderData<typeof clientLoader>();
${mode === 'second' ? 'void preparationTask.then(row=>JSON.stringify(row));' : ''}
return <Await resolve={preparationTask}>{(tools:Awaited<typeof preparationTask>)=><Panel {...tools}/>}</Await>
}
${mode === 'reflect' ? 'export function extra(){const data=useLoaderData<typeof clientLoader>();return Object.keys(data)}' : ''}
`
		);
		await compile([path, child, helper, types], cfg, dir, 'remix');
		const read = (name: string) =>
			readFileSync(join(dir, 'modules', name + '.js'), 'utf8');
		const data = (s: string) =>
			'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
		const body = read('view')
			.replace('./lazy-tool.js', data(read('lazy-tool')))
			.replace('./lazy-panel.js', data(read('lazy-panel')))
			.replace(/^import .*from ["']react.*$/gm, '');
		const mod = await import(
			data(
				'const _jsx=(f,p)=>f(p),Await=p=>p.resolve.then(p.children),useLoaderData=()=>clientLoader();' +
					body
			)
		);
		assert.equal(await mod.default(), 8, body);
		const row = mod.clientLoader();
		const inner = await Object.values(row)[0];
		if (mode === 'closed') {
			assert.notEqual(Object.keys(row)[0], 'preparationTask', body);
			assert.notEqual(
				Object.keys(inner as object)[0],
				'createTool',
				body
			);
		} else assert.deepEqual(Object.keys(inner as object), ['createTool']);
		if (mode === 'reflect')
			assert.deepEqual(mod.extra(), ['preparationTask']);
	}
});
test('decorated instance helpers survive closed receiver storage and local reassignment', async () => {
	const file = join(dir, 'instance.ts');
	for (const mode of [
		'local',
		'inspect',
		'replace',
		'name',
		'spread',
		'alternate',
		'alias',
		'mutate',
	]) {
		writeFileSync(
			file,
			`
function create(n:number){
 function check(){return n}
 return Object.assign(check,{readBounds:(v:number)=>n+v});
}
export function run(){
 const states=[3,4].map(n=>({check:create(n)}));
 let lookup:ReturnType<typeof create>['readBounds']|undefined;
 let sum=0;
 for(const state of states){
 ${mode === 'mutate' ? 'state.check.readBounds=x=>3+x;' : mode === 'alias' ? 'const alt=state.check;Object.keys(alt);' : mode === 'inspect' ? 'Object.keys(state.check);' : mode === 'replace' ? 'state.check=Object.assign(()=>1,{readBounds:(x:number)=>x});' : mode === 'spread' ? 'Object.keys({...state});' : ''}
 sum+=state.check();
 lookup=state.check.readBounds;
 sum+=lookup?.(2);
 ${mode === 'name' ? 'return lookup.name;' : ''}
 lookup=undefined;
 }
 return sum
}
${mode === 'alternate' ? 'export const exposed=create(3);' : ''}
`
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/instance.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.run(),
			mode === 'name'
				? 'readBounds'
				: mode === 'replace'
					? 6
					: mode === 'mutate'
						? 17
						: 18,
			js
		);
		if (mode === 'local') assert.doesNotMatch(js, /readBounds/, js);
		else assert.match(js, /readBounds/, js);
	}
});
test('guarded memo props isolate unobserved literals from other producers', async () => {
	const types = join(dir, 'guard-types.d.ts'),
		file = join(dir, 'guard.tsx'),
		cfg = join(dir, 'guard.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		types,
		"declare module 'react/jsx-runtime'{export const jsx:any;}declare module 'react'{export function memo<T>(fn:(props:T)=>unknown,compare:(a:T,b:T)=>boolean):(props:T)=>unknown;}"
	);
	for (const mode of [
		'local',
		'json',
		'compare',
		'write',
		'spread',
		'true',
		'element',
	]) {
		writeFileSync(
			file,
			`
import {memo} from 'react';
type Row={publicTitle:string;extraDetail:string;internalVersion:number};
function Show({row,extended=true}:{row:Row;extended?:boolean}){
 ${mode === 'write' ? 'extended=true;' : ''}
 ${mode === 'json' ? 'return JSON.stringify(row);' : ''}
 return row.publicTitle+(extended&&JSON.stringify(row)||'');
}
const Item=memo(Show,(a,b)=>a.row===b.row${mode === 'compare' ? '&&JSON.stringify(a.row)===JSON.stringify(b.row)' : ''});
export function other(row:Row){return <Item row={row}/>;}
export function render(){
 ${mode === 'element' ? 'const x=' : 'return '}<Item extended={${mode === 'true'}} row={{publicTitle:'hello',extraDetail:'more',internalVersion:1}} ${mode === 'spread' ? ' {...({extended:true} as {extended?:boolean})}' : ''}/>;
 ${mode === 'element' ? 'return JSON.stringify(x);' : ''}
}
`
		);
		await compile([file, types], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/guard.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(
				js,
				/extraDetail: 'more'|internalVersion: 1/,
				js
			);
		else assert.match(js, /extraDetail: 'more'/, js);
		const code = js.replace(/^import .*from ["']react.*$/gm, '');
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(
					'const memo=f=>f,_jsx=(f,p)=>f(p);' + code
				).toString('base64')
		);
		assert.ok(
			mod
				.other({
					publicTitle: 'X',
					extraDetail: 'Y',
					internalVersion: 1,
				})
				.includes('Y')
		);
		if (mode === 'local') assert.equal(mod.render(), 'hello');
	}
});
test('persistent list projections retain public siblings through generic grouping', async () => {
	const file = join(dir, 'project-list.ts');
	const types = join(dir, 'node_modules', 'immutable', 'index.d.ts');
	mkdirSync(join(dir, 'node_modules', 'immutable'), { recursive: true });
	writeFileSync(
		types,
		`
export interface List<T> extends Iterable<T>{map<U>(cb:(item:T)=>U):List<U>}
export function List<T>(items:readonly T[]):List<T>
`
	);
	for (const mode of [
		'private',
		'json',
		'foreign',
		'method',
		'index',
		'generic',
		'selector',
		'indirect',
		'nested',
		'typed',
	]) {
		writeFileSync(
			file,
			`
import * as Collections from 'immutable';
type Source={a:string;title:string};
function inside<T>(row:T){JSON.stringify(row)}
function group<T,Q>(i:Iterable<T>,select:(item:T)=>Q){
 const out=new Map<Q,T[]>();
 for(const item of i){const key=select(item);out.set(key,[...(out.get(key)??[]),item]);${mode === 'json' ? 'JSON.stringify(item);' : mode === 'indirect' ? 'inside(item);' : mode === 'generic' ? 'Object.keys(item as object);' : ''}}
 return out;
}
declare function observe(x:unknown):void;
export function render(input:Source[]){
 const years=group(Collections.List(input).map(event=>{
 const monthLabel='June';
 const yearLabel='2005';
 return {...event,monthLabel,yearLabel};
 }), ${mode === 'selector' ? 'v=>JSON.stringify(v) && v.yearLabel' : mode === 'typed' ? '(v: Source & {yearLabel:string})=>v.yearLabel' : 'v=>v.yearLabel'});
 const rows=years.get("2005")!;
 ${mode === 'foreign' ? 'observe(rows);' : mode === 'index' ? 'JSON.stringify(Object.keys(rows[0]!));' : mode === 'method' ? 'return rows;' : mode === 'nested' ? 'return {rows};' : ''}
 return [...group(rows,i=>i.monthLabel)].map(([label,items])=>[label,items[0]!.a,items[0]!.title]);
}
`
		);
		await compile([file, types], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/project-list.js'), 'utf8');
		if (mode === 'private')
			assert.doesNotMatch(js, /\.monthLabel|\.yearLabel/, js);
		else assert.match(js, /\.yearLabel/, js);
		const code = js.replace(/^import .*$/gm, '');
		const mod = await import(
			'data:text/javascript;base64,' +
				Buffer.from(
					'const Collections={List:x=>x},observe=()=>{};' + code
				).toString('base64')
		);
		const row = { a: 'kept', title: 'title' };
		if (mode === 'nested')
			assert.equal(mod.render([row]).rows[0].yearLabel, '2005');
		else
			assert.deepEqual(
				mod.render([row]),
				mode === 'method'
					? [{ ...row, monthLabel: 'June', yearLabel: '2005' }]
					: [['June', 'kept', 'title']]
			);
	}
});
test('disjoint local variants share a probe spelling across primitive and record alternatives', async () => {
	const file = join(dir, 'disjoint.ts');
	for (const mode of ['closed', 'reflected', 'extra', 'external']) {
		writeFileSync(
			file,
			`
type Row=string|{address:string;a:string}|{chapterHeading:string};
function render(rows:readonly Row[]){
 const out=[];
 for(const row of rows){
 ${mode === 'reflected' ? 'out.push(JSON.stringify(row));' : ''}
 if(typeof row!=='string'&&'chapterHeading' in row){out.push(row.chapterHeading);continue;}
 out.push(typeof row==='string'?row:row.address+row.a);
 }
 return out
}
const links:{address:string;a:string}[]=JSON.parse('[{"address":"mail","a":"!"}]');
${mode === 'external' ? 'export function more(raw:string){return render(JSON.parse(raw))}' : ''}
export const result=render(['first',{chapterHeading:'second'},...links${mode === 'extra' ? ',...([{address:"mail",a:"!",chapterHeading:"third"}])' : ''}]);
`
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/disjoint.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		if (mode === 'closed')
			assert.doesNotMatch(
				js,
				/\.chapterHeading|chapterHeading: 'second'/,
				js
			);
		if (mode === 'reflected')
			assert.deepEqual(JSON.parse(mod.result[2]), {
				chapterHeading: 'second',
			});
		else
			assert.deepEqual(
				mod.result,
				[
					'first',
					'second',
					'mail!',
					...(mode === 'extra' ? ['third'] : []),
				],
				js
			);
		if (mode === 'external')
			assert.deepEqual(
				mod.more('[{"chapterHeading":"foreign"}]'),
				['foreign'],
				js
			);
	}
});
test('a parsed payload can shorten only keys discarded by a local record constructor', async () => {
	const file = join(dir, 'roundtrip.ts'),
		types = join(dir, 'node_modules', 'immutable', 'index.d.ts');
	mkdirSync(join(dir, 'node_modules', 'immutable'), { recursive: true });
	writeFileSync(
		types,
		'export function Record<T>(defaults: Partial<T>):(input:Partial<T>)=>T;'
	);
	const src = join(dir, 'raw.ts');
	for (const mode of [
		'local',
		'foreign',
		'escape',
		'more',
		'replace',
		'mutation',
		'public',
	]) {
		writeFileSync(
			src,
			`
 export const data={message:{ignoredMetadata:'test' as const,actual:'ok',a:'occupied'},items:{first:{ignoredDetails:'extra',name:'one'}}};
 export default data;
 `
		);
		writeFileSync(
			file,
			`
 import * as I from 'immutable';
 import input from './raw.js';
 type Wire={message:{ignoredMetadata:string;actual:string;a:string};items:Record<string,{ignoredDetails:string;name:string}>};
 const Message=I.Record<Wire['message']>({a:'',actual:''});
 const Item=I.Record<Wire['items'][string]>({name:''});
 const DocumentRecord=I.Record<any>({message:null,items:null});
 const load=(text:string):Wire=>{text=text.replace(/\\bNULL\\b/g,'null');return JSON.parse(text)};
 function record(m:Wire['message']){${mode === 'escape' ? 'JSON.stringify(m);' : ''}return Message({...m})}
 function item(m:Wire['items'][string]){return Item({...m})}
 function pairs<T>(v:Record<string,T>){return Object.entries(v)}
 function lift<T,U>(v:Record<string,T>,f:(x:T)=>U){return new Map(pairs(v).map(([k,v])=>[k,f(v)] as const))}
 function maybe<T,O,P extends unknown[]>(f:(v:T,...p:P)=>O){
 return (v:T|undefined,...p:P)=>{if(v===undefined)return undefined;return f(v,...p)}}
 function build(s:Wire){return DocumentRecord({...s,message:record(s.message),items:maybe(lift)(s.items,item)})}
 ${mode === 'mutation' ? 'input.message.ignoredMetadata="test";' : mode === 'more' ? 'export const json=JSON.stringify(input);' : mode === 'public' ? 'export {input};' : ''}
 export const result=build(${mode === 'foreign' ? 'JSON.parse' : mode === 'replace' ? 'JSON.parse' : 'load'}(JSON.stringify(input)${mode === 'foreign' ? ',(key,value)=>value' : mode === 'replace' ? '.replace("ignoredDetails","name")' : ''}));
 `
		);
		await compile([file, src, types], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/raw.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(js, /ignoredMetadata:|ignoredDetails:/, js);
		else if (mode === 'escape') assert.match(js, /ignoredMetadata:/, js);
		else {
			assert.match(js, /ignoredMetadata:/, js);
			assert.match(js, /ignoredDetails:/, js);
		}
		const data = (x: string) =>
			'data:text/javascript;base64,' + Buffer.from(x).toString('base64');
		const code = readFileSync(join(dir, 'modules/roundtrip.js'), 'utf8')
			.replace('./raw.js', data(js))
			.replace(/^import .*from ["']immutable.*$/gm, '');
		const mod = await import(
			data(
				'const I={Record:defaults=>input=>Object.fromEntries(Object.keys(defaults).map(k=>[k,input[k]]))};' +
					code
			)
		);
		assert.deepEqual(mod.result.message, { actual: 'ok', a: 'occupied' });
		assert.deepEqual(mod.result.items.get('first'), { name: 'one' });
	}
});
test('method factory aliases can flow through private ReturnType projections', async () => {
	const api = join(dir, 'service.ts'),
		file = join(dir, 'wrapper.ts');
	for (const mode of [
		'private',
		'observe',
		'receiver',
		'alternative',
		'public',
		'erased',
	]) {
		writeFileSync(
			api,
			`
export function service(prefix:string){
 return { async loadSummary(){return ${mode === 'receiver' ? 'Object.keys(this).join(",")' : 'prefix+"!"'}},async loadEntry(key:string){return prefix+key} }
}
`
		);
		writeFileSync(
			file,
			`
import {service} from './service.js';
type Reader=ReturnType<typeof service>;
type Entry=Awaited<ReturnType<Reader["loadEntry"]>>;
function inspect(api:Reader){return [api.loadSummary(),api.loadEntry("k")]}
function run(state:{readonly reader?:Reader}){
 const identity=()=>state.reader??"";
 if(!identity()||!state.reader)return [];
 ${mode === 'observe' ? 'return [state.reader.loadEntry.name]' : mode === 'erased' ? 'const x:any=state.reader;return [x.loadEntry("k")];' : ''}
 return inspect(state.reader!);
}
const one=service("!");
${mode === 'public' ? 'export {one}' : ''}
export const result=run({get reader(){return ${mode === 'alternative' ? 'true as boolean?one:JSON.parse("{}") as Reader' : 'one'}}});
`
		);
		await compile([api, file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/service.js'), 'utf8');
		const data = (text: string) =>
			'data:text/javascript;base64,' +
			Buffer.from(text).toString('base64');
		const mod = await import(
			data(
				readFileSync(join(dir, 'modules/wrapper.js'), 'utf8').replace(
					'./service.js',
					data(js)
				)
			)
		);
		const values = await Promise.all(mod.result);
		if (mode === 'private')
			assert.doesNotMatch(js, /loadSummary\(|loadEntry\(/, js);
		if (mode === 'public') assert.equal(await mod.one.loadEntry('x'), '!x');
		if (mode === 'alternative') assert.match(js, /loadEntry\(/, js);
		assert.deepEqual(
			values,
			mode === 'observe'
				? ['loadEntry']
				: mode === 'erased'
					? ['!k']
					: mode === 'receiver'
						? ['loadSummary,loadEntry', '!k']
						: ['!!', '!k'],
			js
		);
	}
});
test('route component inputs reserve framework props without publishing private JSX overrides', async () => {
	const types = join(dir, 'def.d.ts'),
		file = join(dir, 'first.tsx'),
		lib = join(dir, 'second.tsx'),
		cfg = join(dir, 'def-config.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		types,
		"declare module 'react/jsx-runtime'{export const jsx:any;}"
	);
	for (const mode of ['local', 'reflect', 'late', 'dynamic', 'public']) {
		writeFileSync(
			lib,
			`
interface Fields { readonly destination?:string; readonly underlineClass?:string; readonly params?:{slug:string};}
${mode === 'late' ? 'export' : 'export default'} function Child({ destination, ...rest }:Fields){
 return ${mode === 'reflect' ? 'JSON.stringify(rest)' : "String(destination??'')+(rest.underlineClass??'')+(rest.params?.slug??'')"};
}
${mode === 'late' ? 'export default Child;' : ''}
`
		);
		writeFileSync(
			file,
			`
import Child from './second.js';
function Wrapper({...props}:{destination?:string}){return <Child {...{underlineClass:"!",...props}}/>}
export function render(){return <Wrapper destination="hello"/>}
${mode === 'dynamic' ? 'export const read=()=>import("./second.js");' : mode === 'public' ? 'export const exposed=Child;' : ''}
`
		);
		await compile([file, lib, types], cfg, dir, 'remix');
		const read = (s: string) =>
			readFileSync(join(dir, 'modules/' + s + '.js'), 'utf8');
		const data = (s: string) =>
			'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
		const js = read('first')
			.replace('./second.js', data(read('second')))
			.replace(/^import .*from ["']react.*$/gm, '');
		const mod = await import(data('const _jsx=(f,p)=>f(p);' + js));
		if (mode === 'local' || mode === 'late')
			assert.doesNotMatch(js, /underlineClass: "!"/, js);
		assert.equal(
			mod.render(),
			mode === 'reflect' ? '{"underlineClass":"!"}' : 'hello!',
			js
		);
		const service = await import(data(read('second')));
		assert.equal(
			service.default({ params: { slug: 'link' } }),
			mode === 'reflect' ? '{"params":{"slug":"link"}}' : 'link',
			js
		);
		if (mode === 'public' || mode === 'dynamic')
			assert.equal(
				service.default({ underlineClass: 'direct' }),
				'direct',
				js
			);
	}
});
test('typed imperative dependency lists preserve private nested row identity', async () => {
	const path = join(dir, 'nested.ts'),
		types = join(dir, 'react.d.ts');
	writeFileSync(
		types,
		"declare module 'react'{export function useImperativeHandle(ref:object,create:()=>unknown,deps:unknown[]):void}"
	);
	writeFileSync(
		path,
		`
import {useImperativeHandle as send} from 'react';
interface Row {lengthInMetres:number}
interface Result {publicLength:number}
const rows:Row[]=[{lengthInMetres:42}];
export const out={};
send(out,():Result=>({publicLength:rows[0]!.lengthInMetres}),[rows]);
`
	);
	await compile([path, types], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/nested.js'), 'utf8');
	assert.doesNotMatch(js, /lengthInMetres/, js);
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(
				'const send=(ref,create)=>ref.current=create();' +
					js.replace(/import[^;]+;/g, '')
			).toString('base64')
	);
	assert.equal(mod.out.current.publicLength, 42, js);
});
test('mapped query responses respect provider filters, key sharing and indexed data consumers', async () => {
	const path = join(dir, 'mapped.tsx'),
		types = join(dir, 'deps.d.ts'),
		cfg = join(dir, 'map-config.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		types,
		`
declare module 'react/jsx-runtime'{export const jsx:any;}
declare module '@tanstack/react-query-persist-client'{export const PersistQueryClientProvider:any}
declare module '@tanstack/react-query'{export function useQueries<T>(x:{queries:{queryFn:()=>Promise<T>,meta:object,queryKey:string[]}[]}):{data:T,isError:boolean}[];}
`
	);
	for (const mode of [
		'private',
		'public',
		'shared',
		'escape',
		'read',
		'other',
		'cache',
		'secondProvider',
	]) {
		writeFileSync(
			path,
			`
import {PersistQueryClientProvider as Store} from '@tanstack/react-query-persist-client';
import {useQueries as many} from '@tanstack/react-query';
export const provider=<Store persistOptions={{dehydrateOptions:{shouldDehydrateQuery:(q:any)=>q.ok && q.meta?.['transient'] !== ${mode === 'public' ? 'true' : 'false'}}}}/>;
${mode === 'cache' ? 'export function cache(c:any){return c.getQueryCache()}' : mode === 'secondProvider' ? 'export const second=<Store persistOptions={{}}/>' : ''}
async function produce(s:string){return {displayCaption:s}}
export function view(){
 const results=many({queries:['one'].map(s=>({queryKey:['unique-table',s],meta:{transient:false},queryFn:()=>produce(s)}))});
 const data=results[0]?.data;
 return [data?.displayCaption,results.every(r=>r.isError),${mode === 'escape' ? 'JSON.stringify(results)' : mode === 'read' ? 'JSON.stringify(data)' : mode === 'shared' ? "'unique-table'" : mode === 'other' ? 'results[1]' : '0'}];
}
`
		);
		await compile([path, types], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/mapped.js'), 'utf8');
		if (mode === 'private') assert.doesNotMatch(js, /displayCaption/, js);
		else assert.match(js, /displayCaption:/, mode + js);
	}
});
test('namespace overloads connect the unique receiver-independent implementation even alongside JSX attribute names', async () => {
	const app = join(dir, 'root.tsx'),
		lib = join(dir, 'strings.ts'),
		types = join(dir, 'runtime.d.ts'),
		cfg = join(dir, 'cfg.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		types,
		"declare module 'react/jsx-runtime'{export const jsx:any;export namespace JSX {interface IntrinsicElements {h1:any}}}"
	);
	for (const mode of ['local', 'receiver', 'escape', 'dynamic']) {
		writeFileSync(
			lib,
			`
interface Payload{ descriptiveTitle:string }
export type create=Payload;
export function create():Payload{return {descriptiveTitle:'ok'}}
export function read(t:string):string;
export function read(t:Payload):string;
export function read(${mode === 'receiver' ? 'this:any,' : ''}t:Payload|string){return typeof t==='string'?t:${mode === 'receiver' ? 'this.inspect(t)' : 't.descriptiveTitle'}}
export const asText=(v:string)=>String(v);
export function inspect(t:unknown){return JSON.stringify(t)}
`
		);
		writeFileSync(
			app,
			`
import * as label from './strings.js';
export const heading=<h1 label="test"/>;
const data=label.create();
export const value=label.asText(label.read(data));
${mode === 'escape' ? 'export const api=label;' : mode === 'dynamic' ? 'export const lazy=()=>import("./strings.js");' : ''}
`
		);
		await compile([app, lib, types], cfg, dir, 'remix');
		const read = (name: string) =>
			readFileSync(join(dir, 'modules/' + name + '.js'), 'utf8');
		const js = read('strings');
		if (mode === 'local') assert.doesNotMatch(js, /descriptiveTitle/, js);
		const url = (s: string) =>
			'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
		const mod = await import(
			url(
				'const _jsx=()=>null;' +
					read('root')
						.replace(/^import .*from ["']react.*$/gm, '')
						.replace('./strings.js', url(js))
			)
		);
		assert.equal(
			mod.value,
			mode === 'receiver' ? '{"descriptiveTitle":"ok"}' : 'ok',
			js
		);
		if (mode === 'escape' || mode === 'dynamic')
			assert.match(js, /descriptiveTitle:/, js);
	}
});
test('private mutation variables require nonpausing execution and exclusive local consumers', async () => {
	const lib = join(dir, 'hook.ts'),
		app = join(dir, 'caller.ts'),
		types = join(dir, 'tan.d.ts');
	writeFileSync(
		types,
		"declare module '@tanstack/react-query'{export function useMutation<T>(options:{networkMode?:string,mutationFn:(v:T)=>Promise<string>,scope?:object,onSettled?:()=>void}):{mutateAsync:(v:T)=>Promise<string>,variables?:T,reset():void}}"
	);
	for (const mode of ['local', 'pause', 'scope', 'read', 'public', 'cache']) {
		writeFileSync(
			lib,
			`
import {useMutation as mutation} from '@tanstack/react-query';
export interface Upload{fileCaption:string}
export const unrelated={mutations:{count:1}};
function choose<T>(f:()=>T){return f()}
export function useSave(){const done=()=>{};return mutation({
networkMode:'${mode === 'pause' ? 'online' : 'always'}',
${mode === 'scope' ? 'scope:{id:"all"},' : ''}
mutationFn:choose(()=>async (v:Upload)=>v.fileCaption),
onSettled:done
})}
`
		);
		writeFileSync(
			app,
			`
import {useSave,type Upload} from './hook.js';
interface Options{run:(v:Upload)=>Promise<string>}
function send(options:Options){return options.run({fileCaption:'local'})}
export function render(){
 const saved=useSave();
 const start=saved.mutateAsync;
 ${mode === 'read' ? 'JSON.stringify(saved.variables);' : mode === 'public' ? 'JSON.stringify(saved);' : ''}
 return send({run:start});
}
${mode === 'cache' ? 'export function observe(c:any){return c.getMutationCache().getAll()}' : ''}
`
		);
		await compile([lib, app, types], config, dir, 'remix');
		const js = (key: string) =>
			readFileSync(join(dir, 'modules/' + key + '.js'), 'utf8');
		const url = (s: string) =>
			'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
		const output = js('caller') + js('hook');
		if (mode === 'local')
			assert.doesNotMatch(output, /fileCaption/, output);
		else assert.match(js('caller'), /fileCaption:/, mode + output);
		const mod = await import(
			url(
				js('caller').replace(
					'./hook.js',
					url(
						js('hook').replace(
							/^import .*$/gm,
							'const mutation=o=>({mutateAsync:o.mutationFn})'
						)
					)
				)
			)
		);
		assert.equal(await mod.render(), 'local');
	}
});
test('direct JSX callback parameters use contextual types only for fully checked call sites', async () => {
	const lib = join(dir, 'tile.tsx'),
		app = join(dir, 'app.tsx'),
		types = join(dir, 'runtime.d.ts'),
		cfg = join(dir, 'jsx.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		types,
		"declare module 'react/jsx-runtime'{export const jsx:any;}"
	);
	for (const mode of ['local', 'spread', 'second', 'serialize', 'dynamic']) {
		writeFileSync(
			lib,
			`
interface Item{displayName:string}
export function Picker({select}:{select:(m:Item)=>string}){
 const row:Item={displayName:"visible"};
 return select(row);
}
`
		);
		writeFileSync(
			app,
			`
import {Picker as Component} from './tile.js';
export const result=<Component select={m=>${mode === 'serialize' ? 'JSON.stringify(m)' : 'm.displayName'}} ${mode === 'spread' ? '{...(Math.random() >= 0?{select:JSON.stringify}:{})}' : ''}/>;
${mode === 'second' ? 'export const second=<Component select={JSON.stringify}/>;' : mode === 'dynamic' ? 'export const lazy=()=>import("./tile.js");' : ''}
`
		);
		await compile([app, lib, types], cfg, dir, 'remix');
		const read = (s: string) =>
			readFileSync(join(dir, 'modules/' + s + '.js'), 'utf8');
		const js = read('tile');
		if (mode === 'local') assert.doesNotMatch(js, /displayName/, js);
		else assert.match(js, /displayName/, js);
		const data = (s: string) =>
			'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
		const mod = await import(
			data(
				'const _jsx=(f,p)=>f(p);' +
					read('app')
						.replace(/^import .*from ["']react.*$/gm, '')
						.replace('./tile.js', data(js))
			)
		);
		assert.equal(
			mod.result,
			mode === 'serialize' || mode === 'spread'
				? '{"displayName":"visible"}'
				: 'visible'
		);
	}
});
test('ref snapshots allow independent named projections of private methods', async () => {
	const file = join(dir, 'snapshot.ts'),
		types = join(dir, 'refs.d.ts');
	writeFileSync(
		types,
		"declare module 'react'{export function useRef<T>(x:T):{current:T}}"
	);
	for (const mode of ['local', 'export', 'mixed', 'observe', 'dynamic']) {
		writeFileSync(
			file,
			`
import {useRef} from 'react';
function api(){return {async readEntry(){return 7}}}
type Reader=ReturnType<typeof api>;
function run(r:Reader){return r.readEntry()}
const reader=api();
const ref=useRef({reader,tag:"test"});
ref.current={reader:${mode === 'mixed' ? 'JSON.parse("{}") as Reader' : 'reader'},tag:"other"};
${mode === 'export' ? 'export {ref};' : mode === 'observe' ? 'export const name=ref.current.reader.readEntry.name;' : mode === 'dynamic' ? 'export const print=Object.keys(ref.current.reader);' : ''}
export const same=ref.current.tag==="test";
export const result=run(ref.current.reader);
`
		);
		await compile([file, types], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/snapshot.js'), 'utf8');
		if (mode === 'local') assert.doesNotMatch(js, /readEntry/, js);
		else assert.match(js, /readEntry/, js);
		if (mode !== 'mixed') {
			const mod = await import(
				'data:text/javascript;base64,' +
					Buffer.from(
						js.replace(
							/^import .*$/gm,
							'const useRef=current=>({current})'
						)
					).toString('base64')
			);
			assert.equal(await mod.result, 7, js);
		}
	}
});

test('ADVANCED folds constant dictionary reads beyond key shortening', async () => {
	const annotated = readFileSync(
		new URL(
			'../annotated/modules/js/npm/bundle/testdata/entry.js',
			import.meta.url
		),
		'utf8'
	);
	const output = readFileSync(
		new URL('../bundled/index.js', import.meta.url),
		'utf8'
	);
	for (const operand of ['12347', '29143']) {
		assert.ok(annotated.includes(operand));
		assert.ok(!output.includes(operand));
	}
	const api = await import(
		'data:text/javascript;base64,' + Buffer.from(output).toString('base64')
	);
	assert.equal(api.totalDistance(), 41490);
});
test('observer selection connects private rows to direct and combined queries and rejects escaping observers', async () => {
	const file = join(dir, 'observer.ts'),
		types = join(dir, 'query.d.ts');
	writeFileSync(
		types,
		`
declare module '@tanstack/react-query'{
 interface Options<T>{queryKey:string[],queryFn:()=>Promise<string>,select:(s:string)=>T}
 export function queryOptions<T>(o:Options<T>):Options<T>;
 interface Result<T>{data?:T;isPending:boolean;refetch:()=>Promise<Result<T>>}
 export function useQuery<T>(o:Options<T>):Result<T>;
 export function useQueries<T,R>(o:{queries:Options<T>[],combine:(r:Result<T>[])=>R}):R;
}
`
	);
	for (const mode of [
		'local',
		'escape',
		'extra',
		'refetch',
		'combined',
		'public',
	]) {
		writeFileSync(
			file,
			`
import {queryOptions as configure,useQuery,useQueries} from '@tanstack/react-query';
function select(s:string){return {displayCaption:s}}
${mode === 'public' ? 'export ' : ''}function options(key:string){return configure({queryKey:[key],queryFn:async()=>key,select:select})}
export function view(){
 const one=useQuery(options('a'));
 const many=useQueries({queries:['b'].map(k=>options(k)),combine:results=>{
 const active=results.filter(r=>!r.isPending);
 return {captions:results.map(r=>r.data?.displayCaption),errors:active.filter(r=>!r.isPending).map(r=>r.refetch)${mode === 'combined' ? ',raw:results' : ''}};
 }});
 if(many.errors.length)for(const retry of many.errors)void retry();
 ${mode === 'refetch' ? 'return one.refetch()' : mode === 'extra' ? "return options('c')" : mode === 'escape' ? 'return one' : 'void one.refetch()'};
 return [one.data?.displayCaption,...many.captions];
}
`
		);
		await compile([file, types], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/observer.js'), 'utf8');
		if (mode === 'local') {
			assert.doesNotMatch(js, /displayCaption/, js);
			const runtime =
				'const configure=x=>x,useQuery=x=>({refetch:()=>{},data:x.select(x.queryKey[0])}),useQueries=x=>x.combine(x.queries.map(useQuery));';
			const mod = await import(
				'data:text/javascript;base64,' +
					Buffer.from(
						runtime + js.replace(/^import .*$/gm, '')
					).toString('base64')
			);
			assert.deepEqual(mod.view(), ['a', 'b']);
		} else assert.match(js, /displayCaption:/, mode + js);
	}
});
test('schema form defaults only discard primitive keys absent from both the parsed result and registrations', async () => {
	const path = join(dir, 'defaults.ts'),
		types = join(dir, 'form.d.ts');
	writeFileSync(
		types,
		`
declare module 'react-hook-form'{export function useForm<T>(o:{defaultValues:T,resolver:unknown}):{reset:(x:T)=>void;watch:()=>T;register:(k:string,o?:object)=>void;handleSubmit:(f:(v:{checkedKey:string})=>unknown)=>void}}
declare module 'zod'{export const z:any}
declare module '@hookform/resolvers/standard-schema'{export function standardSchemaResolver(s:unknown,opt?:object):unknown}
`
	);
	for (const mode of [
		'local',
		'raw',
		'extra',
		'watch',
		'registered',
		'parse',
		'custom',
	]) {
		writeFileSync(
			path,
			`
import { useForm as build } from 'react-hook-form';
import { z as validators } from 'zod';
import { standardSchemaResolver as adapter } from '@hookform/resolvers/standard-schema';
interface Fields{a:string;checkedKey:string;discardedDefault:string}
function zone(){return 'z'}
function initial():Fields{return {a:'x',checkedKey:'y',discardedDefault:zone()}}
const schema=validators.object({checkedKey:validators.string()${mode === 'parse' ? ',discardedDefault:validators.string()' : ''}});
export function app(){
 const {register,reset,handleSubmit${mode === 'watch' ? ',watch' : ''}}=build<Fields>({defaultValues:initial(),resolver:adapter(schema${mode === 'raw' ? ',{raw:true}' : ''})});
 register('a'${mode === 'custom' ? ',{validate:()=>true}' : ''});
 ${mode === 'registered' ? 'register("discardedDefault");' : ''}
 handleSubmit(v=>JSON.stringify(v));
 reset(initial());
}
${mode === 'extra' ? 'export const extra=initial();' : ''}
`
		);
		await compile([path, types], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/defaults.js'), 'utf8');
		if (mode === 'local') assert.doesNotMatch(js, /discardedDefault:/, js);
		else assert.match(js, /discardedDefault:/, mode + js);
		assert.match(js, /checkedKey: ['"]y/, js);
	}
});
test('primitive callback results do not introduce unrelated record alternatives', async () => {
	const file = join(dir, 'callscalar.ts');
	for (const type of ['string', 'Row', 'any']) {
		writeFileSync(
			file,
			`
type Row=string|{address:string;a:string}|{chapterHeading:string};
function render(rows:readonly Row[]){
 const out=[];
 for(const row of rows){
 if(typeof row!=='string'&&'chapterHeading' in row){out.push(row.chapterHeading);continue;}
 out.push(typeof row==='string'?row:row.address+row.a);
 }
 return out
}
const links:{address:string;a:string}[]=JSON.parse('[{"address":"mail","a":"!"}]');
export function compose(text:()=>${type}){return render([text(),{chapterHeading:'second'},...links])}
`
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/callscalar.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		if (type === 'string')
			assert.doesNotMatch(
				js,
				/\.chapterHeading|chapterHeading: 'second'/,
				js
			);
		else assert.match(js, /\.chapterHeading/, js);
		assert.deepEqual(
			mod.compose(() =>
				type === 'string' ? 'first' : { chapterHeading: 'first' }
			),
			['first', 'second', 'mail!']
		);
	}
});
test('linked parameter reassignment distinguishes incoming arguments from new records', () => {
	const js = `
function make(prior){return {add(v){prior(v)},a:()=>1}}
export function go(items){return visit(x=>{x=make(x);for(const item of items)x.add(item);return x.a()})}`;
	const edits = linkedRecords(js);
	assert.deepEqual(
		edits.map(e => [js.slice(e.start, e.end), e.name]),
		[
			['add', '__tscc$0'],
			['add', '__tscc$0'],
		]
	);
	for (const other of [
		'if(items)x=make(x)',
		'x=make(()=>x.add(9))',
		'x=make(x);publish(x)',
		'x=make(x);x=external',
		'x=make(x);eval("x")',
		'x=make(x);publish(()=>x)',
	]) {
		assert.deepEqual(
			linkedRecords(js.replace('x=make(x)', other)),
			[],
			other
		);
	}
});
test('overload implementations verify each constituent of a narrower union', async () => {
	const lib = join(dir, 'arms.ts'),
		app = join(dir, 'armsuser.ts');
	for (const serialized of [false, true]) {
		writeFileSync(
			lib,
			`
interface Message{ privateCaption:string }
export function data():Message|string{return {privateCaption:"ok"}}
export function display(t:string):string;
export function display(t:Message|string|number):string;
export function display(t:Message|string|number){
 if(typeof t!=='object')return String(t);
 return ${serialized ? 'JSON.stringify(t)' : 't.privateCaption'}
}
`
		);
		writeFileSync(
			app,
			"import * as api from './arms.js';export const title=api.display(api.data());"
		);
		await compile([app, lib], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/arms.js'), 'utf8');
		if (serialized) assert.match(js, /privateCaption:/, js);
		else assert.doesNotMatch(js, /privateCaption/, js);
	}
});
test('unobserved context values can carry private method tables through local closures', async () => {
	const app = join(dir, 'provider.tsx'),
		root = join(dir, 'app.tsx'),
		types = join(dir, 'ui.d.ts'),
		cfg = join(dir, 'cfg.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		types,
		`declare module "react"{
 export function createContext(x:unknown):{Provider:any};export function useContext(c:unknown):any;export function useState(x:()=>any):[any,(f:()=>any)=>void];
 }
 declare module "react/jsx-runtime"{ export const jsx:any }
 declare function send(v:unknown):void;`
	);
	for (const mode of [
		'local',
		'deep',
		'cycle',
		'read',
		'escape',
		'custom',
		'setter',
		'consumer',
		'direct',
	]) {
		writeFileSync(
			app,
			`
 import {createContext,useContext,useState} from "react";
 const C=createContext(null);
 const wrap=(v:any)=>(use:any)=>use(v);
 ${mode === 'deep' ? Array.from({ length: 300 }, (_, i) => 'const link' + i + '=(x:any):any=>' + (i ? 'link' + (i - 1) + '(x)' : 'x') + ';').join('\n') : ''}
 ${mode === 'cycle' ? 'function repeat(x:any):any{return repeat(x)}' : ''}
 const run=(o:any,cb:any)=>o((v:any)=>wrap(cb(v)));
 function table(x:any){return {readValue(){return x},get currentSize(){return 2}}}
 export const current=()=>useContext(C);
 export function consumer(){return current()}
 export function Provider(){
 const [state,set]=useState(()=>wrap(1));
 set(()=>wrap(localStorage));
 ${mode === 'setter' ? 'send(set);' : ''}
 const payload=run(${mode === 'deep' ? 'link299(state)' : mode === 'cycle' ? 'repeat(state)' : 'state'},(v:any)=>table(v));
 ${mode === 'escape' ? 'send(payload);' : ''}
 return (<C.Provider value={payload}>{null}</C.Provider>);
 }
 ${mode === 'custom' ? 'send(C);' : ''}
 `
		);
		writeFileSync(
			root,
			'import {Provider' +
				(mode === 'read'
					? ',current'
					: mode === 'consumer'
						? ',consumer'
						: '') +
				"} from './provider.js';export const result=" +
				(mode === 'direct' ? 'Provider();' : '<Provider/>;') +
				(mode === 'read'
					? 'send(current());'
					: mode === 'consumer'
						? 'send(consumer());'
						: '')
		);
		await compile([app, root, types], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/provider.js'), 'utf8');
		if (mode === 'local' || mode === 'deep')
			assert.doesNotMatch(js, /readValue|currentSize/, js);
		else assert.match(js, /readValue\(/, js);
	}
});
test('optional intersection fields reserve the base and extra input keys across direct copies', async () => {
	const f = join(dir, 'extra.ts');
	for (const mode of ['local', 'observe', 'unknown', 'alias']) {
		writeFileSync(
			f,
			`
 type Point={x:number;y:number;z:number;a:number};
 function receive(p:Point & { extraLayer?:boolean;ambientSource?:boolean }){
 ${mode === 'observe' ? 'JSON.stringify(p);' : ''}
 return [p.a,p.extraLayer??false,p.ambientSource??false]
 }
 function emit(p:Point & { extraLayer?:boolean;ambientSource?:boolean }){
 const other={...p};return receive(other)
 }
 const point={x:1,y:2,z:3,a:7};
 const layer={...point,extraLayer:true};
 export const result=[emit(layer),emit({...point,ambientSource:true}),emit(point)];
 ${mode === 'unknown' ? 'export const raw=(s:string)=>emit(JSON.parse(s))' : ''}
 ${mode === 'alias' ? 'export const debug=()=>JSON.stringify(layer)' : ''}
 `
		);
		await compile([f], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/extra.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(
				js,
				/\.extraLayer|\.ambientSource|extraLayer: true|ambientSource: true/,
				js
			);
		else assert.match(js, /extraLayer: true/, mode + js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [
			[7, true, false],
			[7, false, true],
			[7, false, false],
		]);
	}
});
test('private imperative callback results only use the local layout for verified calls', async () => {
	const app = join(dir, 'pick.tsx'),
		types = join(dir, 'rs.d.ts'),
		cfg = join(dir, 'cfg.json');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		types,
		`declare module "react"{
 export function useRef<T>(v:null):{current:T|null};
 export function useImperativeHandle<T>(ref:{current:T|null},create:()=>T,deps:unknown[]):void;
 }
 declare module "react/jsx-runtime"{ export const jsx:any }
 declare function send(x:unknown):void;`
	);
	for (const mode of [
		'local',
		'read',
		'escape',
		'alternate',
		'expose',
		'dynamic',
	]) {
		writeFileSync(
			app,
			`
 import {useImperativeHandle,useRef} from 'react';
 interface Hit{featureCaption:string}
 type PickItem=(p:boolean)=>Hit|undefined;
 function Layer({pick}:{pick:{current:PickItem|null}}){
  const point:Hit={featureCaption:'ok'};
  useImperativeHandle(pick,()=>p=>p?point:undefined,[point]);
  ${mode === 'expose' ? 'send(pick)' : ''}
  return null;
 }
 export function View(){
  const value=useRef<PickItem>(null);
  const lookup:PickItem=p=>value.current?.(p);
  const row=lookup(true);
  if(row) send(row.featureCaption);
  ${mode === 'read' ? 'send(row)' : mode === 'escape' ? 'send(value)' : mode === 'alternate' ? 'value.current=JSON.parse("null")' : mode === 'dynamic' ? 'send(Layer)' : ''}
  return <Layer pick={value}/>;
 }
 `
		);
		await compile([app, types], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/pick.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(
				js,
				/featureCaption: 'ok'|\.featureCaption/,
				js
			);
		else assert.match(js, /featureCaption: 'ok'/, mode + js);
	}
});
test('generic wrapper chains keep projection keys local only when bodies and final selectors are visible', async () => {
	const file = join(dir, 'pipeline.ts');
	for (const mode of [
		'closed',
		'whole',
		'serialize',
		'wrapper',
		'collision',
		'extra',
		'return',
	]) {
		writeFileSync(
			file,
			`
 function keep<T>(x:T){${mode === 'wrapper' ? 'JSON.stringify(x);' : ''}return x}
 function* apply<T,R>(items:Iterable<T>,fn:(v:T)=>R){for(const v of items)yield fn(v)}
 class Chain<T>{
  constructor(readonly value:Iterable<T>){}
  map<U>(f:(v:T)=>U){${mode === 'serialize' ? 'JSON.stringify(this.value);' : ''}return new Chain(apply(this.value,f))}
  sort(compare:(x:T,y:T)=>number){return new Chain([...this.value].sort(compare))}
 }
 const rows=[{a:2},{a:1}];
 declare function untrusted():Chain<{a:number}>;
 function run(){return ${mode === 'foreign' ? 'untrusted()' : 'new Chain(rows)'}.map(base=>{
 const extraLabel=base.a;
 const row={...base,extraLabel,longTotal:base.a+1,...(${mode === 'collision' ? '({z:3,longTotal:4} as {z:number,longTotal?:number})' : '{z:3}'})};
 ${mode === 'extra' ? 'send(row);' : ''}
 return keep(row)
 }).sort((a,b)=>a.longTotal-b.longTotal)${mode === 'return' ? '' : '.map(row=>' + (mode === 'whole' ? 'JSON.stringify(row)' : 'row.extraLabel+row.a') + ')'}.value}
 export const result=[...run()]
 declare function send(v:unknown):void;
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/pipeline.js'), 'utf8');
		if (mode === 'closed') {
			assert.doesNotMatch(
				js,
				/\.longTotal|\.extraLabel|longTotal: base/,
				js
			);
			const mod = await import(
				'data:text/javascript;base64,' +
					Buffer.from(js).toString('base64')
			);
			assert.deepEqual(mod.result, [2, 4]);
		} else assert.match(js, /longTotal: base/, mode + js);
	}
});
test('overload signatures retain local generic identity for narrow instantiations only', async () => {
	const lib = join(dir, 'more.ts'),
		app = join(dir, 'moreuser.ts');
	for (const mode of ['local', 'reflect', 'foreign']) {
		writeFileSync(
			lib,
			`
 interface Message<T extends string=string>{privateCaption:T}
 export function create<T extends string>(s:T):Message<T>{return {privateCaption:s}}
 export function display(t:string):string;
 export function display(t:Message|string):string;
 export function display(t:Message|string){return typeof t==="string"?t:${mode === 'reflect' ? 'JSON.stringify(t)' : 't.privateCaption'}}
 `
		);
		writeFileSync(
			app,
			`
 import * as api from './more.js';
 const data=Math.random()?api.create('hi'):api.create('here');
 export const title=api.display(data);
 ${mode === 'foreign' ? 'export const raw=(s:string)=>api.display(JSON.parse(s))' : ''}
 `
		);
		await compile([app, lib], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/more.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(js, /\.privateCaption|privateCaption: s/, js);
		else assert.match(js, /privateCaption: s/, mode + js);
	}
});
test('shared callable sentinels in generic wrapper chains keep projection keys local only when bodies and final selectors are visible', async () => {
	const file = join(dir, 'pipeline.ts');
	for (const mode of [
		'closed',
		'opaque',
		'inspect',
		'foreign',
		'whole',
		'serialize',
		'wrapper',
		'collision',
		'extra',
		'return',
	]) {
		writeFileSync(
			file,
			`
 declare function lookup():<T>(x:T)=>T;
 function identity(){return <T>(x:T)=>${mode === 'inspect' ? '(JSON.stringify(x),x)' : 'x'}}
 const sentinel=${mode === 'opaque' ? 'lookup()' : 'identity()'};
type sentinel=typeof sentinel;
 function invoke<T>(x:T,f:<A>(a:A)=>A){return f(x)}
 function keep<T>(x:T){${mode === 'wrapper' ? 'JSON.stringify(x);' : ''}return invoke(x,sentinel)}
 function* apply<T,R>(items:Iterable<T>,fn:(v:T)=>R){for(const v of items)yield fn(v)}
 class Chain<T>{
  constructor(readonly value:Iterable<T>){}
  map<U>(f:(v:T)=>U){${mode === 'serialize' ? 'JSON.stringify(this.value);' : ''}return new Chain(apply(this.value,f))}
  sort(compare:(x:T,y:T)=>number){return new Chain([...this.value].sort(compare))}
 }
 const rows=[{a:2},{a:1}];
 declare function untrusted():Chain<{a:number}>;
 function run(){return ${mode === 'foreign' ? 'untrusted()' : 'new Chain(rows)'}.map(base=>{
 const extraLabel=base.a;
 const row={...base,extraLabel,longTotal:base.a+1,...(${mode === 'collision' ? '({z:3,longTotal:4} as {z:number,longTotal?:number})' : '{z:3}'})};
 ${mode === 'extra' ? 'send(row);' : ''}
 return keep(row)
 }).sort((a,b)=>a.longTotal-b.longTotal)${mode === 'return' ? '' : '.map(row=>' + (mode === 'whole' ? 'JSON.stringify(row)' : 'row.extraLabel+row.a') + ')'}.value}
 export const result=[...run()]
 declare function send(v:unknown):void;
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/pipeline.js'), 'utf8');
		if (mode === 'closed') {
			assert.doesNotMatch(
				js,
				/\.longTotal|\.extraLabel|longTotal: base/,
				js
			);
			const mod = await import(
				'data:text/javascript;base64,' +
					Buffer.from(js).toString('base64')
			);
			assert.deepEqual(mod.result, [2, 4]);
		} else assert.match(js, /longTotal: base/, mode + js);
	}
});
test('a private tuple column bounds lookup keys through destructuring', async () => {
	const f = join(dir, 'extra.ts');
	for (const mode of ['local', 'escape', 'observe', 'unknown', 'alias']) {
		writeFileSync(
			f,
			`
 type Point={x:number;y:number;z:number;a:number};
 const keys=[['x',1],['y',2],['z',3]] as const;
 ${mode === 'escape' ? 'export const external=keys;' : ''}
 function check(p:Point){return keys.map(([key,amount])=>p[key]+amount)}
 function receive(p:Point & { extraLayer?:boolean;ambientSource?:boolean }){
 ${mode === 'observe' ? 'JSON.stringify(p);' : ''}
 if(check(p).join()!=="2,4,6")throw Error();return [p.a,p.extraLayer??false,p.ambientSource??false]
 }
 function emit(p:Point & { extraLayer?:boolean;ambientSource?:boolean }){
 const other={...p};return receive(other)
 }
 const point={x:1,y:2,z:3,a:7};
 const layer={...point,extraLayer:true};
 export const result=[emit(layer),emit({...point,ambientSource:true}),emit(point)];
 ${mode === 'unknown' ? 'export const raw=(s:string)=>emit(JSON.parse(s))' : ''}
 ${mode === 'alias' ? 'export const debug=()=>JSON.stringify(layer)' : ''}
 `
		);
		await compile([f], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/extra.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(
				js,
				/\.extraLayer|\.ambientSource|extraLayer: true|ambientSource: true/,
				js
			);
		else assert.match(js, /extraLayer: true/, mode + js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [
			[7, true, false],
			[7, false, true],
			[7, false, false],
		]);
	}
});
test('fresh nested coordinates protect the scalar value passed to a library independently of derived rows', async () => {
	const file = join(dir, 'coordinates.ts');
	for (const mode of ['local', 'mutate', 'direct', 'override']) {
		writeFileSync(
			file,
			`
 interface Point{x:number;y:number}
 interface Item extends Point{hiddenLabel:string;originalValue:Point}
 function base(p:Point):Point{return {x:p.x,y:p.y${mode === 'override' ? ',...extras' : ''}}}
 declare const extras:Partial<Point>;
 function create(x:number,y:number,hiddenLabel:string):Item{
 const originalValue={x,y};
 return {hiddenLabel,originalValue,...base(originalValue)}
 }
 function render(p:Point){return p.x+p.y}
 function visit(p:Item){
 ${mode === 'mutate' ? 'p.originalValue=p;' : ''}
 const common:Point=p;return p.hiddenLabel+render(common)+String(console.log(${mode === 'direct' ? 'p' : 'p.originalValue'}))
 }
 const rows:Item[]=[];rows.push(create(1,2,'hello'));export const output=rows.map(visit)
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/coordinates.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(js, /\.hiddenLabel|\.originalValue/, js);
		else assert.match(js, /\.hiddenLabel/, mode + js);
	}
});
test('discarded metadata assignments preserve the privacy of unread fields unless the bag escapes', async () => {
	const path = join(dir, 'idle.ts'),
		decl = join(dir, 'three/src/core/Object3D.d.ts');
	mkdirSync(join(dir, 'three/src/core'), { recursive: true });
	writeFileSync(
		decl,
		'declare class Object3D {userData: Record<string,any>;}'
	);
	for (const mode of ['closed', 'alias', 'whole', 'named', 'dynamic']) {
		writeFileSync(
			path,
			`
 function measure(averageSpeed:number){const hiddenUnit="m";return {averageSpeed,hiddenUnit}}
 const obj=new Object3D();
 const state=measure(15);
 ${mode === 'closed' || mode === 'whole' ? '' : 'const bag=obj.userData;'}
 ${mode === 'alias' ? 'bag' : 'obj.userData'}.snapshot=state;
 export const speed=state.averageSpeed;
 ${mode === 'whole' ? 'export const data=JSON.stringify(obj);' : mode === 'named' ? 'export const data=JSON.stringify(bag.snapshot);' : mode === 'dynamic' ? 'export function read(k:string){return bag[k]}' : ''}
 `
		);
		await compile([path, decl], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/idle.js'), 'utf8').replace(
			'new Object3D()',
			'({userData:{}})'
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.speed, 15);
		if (mode === 'whole')
			assert.equal(
				JSON.parse(mod.data).userData.snapshot.hiddenUnit,
				'm'
			);
		if (mode === 'whole')
			assert.equal(
				JSON.parse(mod.data).userData.snapshot.averageSpeed,
				15
			);
		if (mode === 'named')
			assert.equal(JSON.parse(mod.data).averageSpeed, 15);
		if (mode === 'dynamic')
			assert.equal(mod.read('snapshot').averageSpeed, 15);
		if (mode === 'closed' || mode === 'alias')
			assert.match(js, /, __tscc\$\d+: hiddenUnit }/, js);
	}
});
test('inline JSX rest forwards unconsumed properties through namespace and default imports', async () => {
	const file = join(dir, 'panel.tsx'),
		use = join(dir, 'page.tsx'),
		cfg = join(dir, 'jc.json');
	const types = join(dir, 'jsx.d.ts');
	writeFileSync(
		types,
		"declare module 'react/jsx-runtime'{export const jsx:any;export namespace JSX {interface IntrinsicElements {i:any}}}"
	);
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	for (const mode of [
		'local',
		'external',
		'alias',
		'spread',
		'collision',
		'mutation',
		'namespaceDefault',
	]) {
		writeFileSync(
			file,
			`
 type Props={privateCaption?:string;otherTitle?:string;a?:boolean};
 export function Panel({privateCaption,otherTitle,...props}:Props){return <i {...props}>{privateCaption}{otherTitle}</i>}
 export default Panel;
 `
		);
		writeFileSync(
			use,
			`
 import * as ns from './panel.js';
 import Other from './panel.js';
 export function View({otherTitle,${mode === 'collision' ? '' : 'privateCaption: _unused,'}...props}:{otherTitle?:string;a?:boolean;privateCaption?:string}){
 const privateCaption='c';
 ${mode === 'mutation' ? 'Object.assign(props,{b:1})' : ''}
 return <ns.Panel privateCaption={privateCaption} {...{otherTitle,...props}} />
 }
 export function Item(){const privateCaption="d";return <Other {...{privateCaption}}/>}
 ${mode === 'namespaceDefault' ? 'export const view=ns.default;' : mode === 'external' ? 'export const leak=ns.Panel;' : mode === 'alias' ? 'export const alias=Other;' : mode === 'spread' ? 'export const node=<Other {...JSON.parse("{}")}/>' : ''}
 `
		);
		await compile([file, use, types], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/panel.js'), 'utf8'),
			caller = readFileSync(join(dir, 'modules/page.js'), 'utf8');
		if (mode === 'local') {
			const key = js.match(/\b(__tscc\$\d+): privateCaption/)?.[1];
			assert.ok(key, js);
			assert.equal(
				caller.split(key + ': privateCaption').length,
				3,
				caller
			);
			assert.match(js, /\b__tscc\$\d+: otherTitle/, js);
		} else
			assert.doesNotMatch(js, /\b__tscc\$\d+: privateCaption/, mode + js);
	}
});
test('external coordinates protect the scalar value passed to a library independently of derived rows', async () => {
	const file = join(dir, 'coordinates.ts');
	const decl = join(dir, 'library.d.ts');
	writeFileSync(
		decl,
		'interface Input{x:number;y:number} declare function visitInput(p:Input):number;declare function load():Input'
	);
	for (const mode of ['local', 'mutate', 'direct', 'override']) {
		writeFileSync(
			file,
			`
 interface Point{x:number;y:number}
 interface Item extends Point{hiddenLabel:string;originalValue:Point}
 function base(p:Point):Point{return {x:p.x,y:p.y${mode === 'override' ? ',...extras' : ''}}}
 declare const extras:Partial<Point>;
 function create(x:number,y:number,hiddenLabel:string):Item{
 const originalValue={x,y};
 return {hiddenLabel,originalValue,...base(originalValue)}
 }
 export const first=visitInput(load()); function render(p:Point){return p.x+p.y}
 function visit(p:Item){
 ${mode === 'mutate' ? 'p.originalValue=p;' : ''}
 const common:Point=p;return p.hiddenLabel+render(common)+String(visitInput(${mode === 'direct' ? 'p' : 'p.originalValue'}))
 }
 const rows:Item[]=[];rows.push(create(1,2,'hello'));export const output=rows.map(x=>visit(x))
 `
		);
		await compile([file, decl], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/coordinates.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(js, /\.hiddenLabel|\.originalValue/, js);
		else assert.match(js, /\.hiddenLabel/, mode + js);
	}
});
test('scalar copies retain finite tuple lookups and observe explicit exposures', async () => {
	const f = join(dir, 'extra.ts');
	for (const mode of ['local', 'escape', 'observe', 'unknown', 'alias']) {
		writeFileSync(
			f,
			`
 type Point={x:number;y:number;z:number;a:number};
 const keys=[['x',1],['y',2],['z',3]] as const;
 ${mode === 'escape' ? 'export const external=keys;' : ''}
 function check(p:Point){const copy={...p};Object.assign(copy,p);
 ${mode === 'observe' ? 'JSON.stringify(copy);' : ''}
 return keys.map(([key,amount])=>copy[key]+amount)}
 function receive(p:Point & { extraLayer?:boolean;ambientSource?:boolean }){
 if(check(p).join()!=="2,4,6")throw Error();return [p.a,p.extraLayer??false,p.ambientSource??false]
 }
 function emit(p:Point & { extraLayer?:boolean;ambientSource?:boolean }){
 const other={...p};return receive(other)
 }
 const point={x:1,y:2,z:3,a:7};
 const layer={...point,extraLayer:true};
 export const result=[emit(layer),emit({...point,ambientSource:true}),emit(point)];
 ${mode === 'unknown' ? 'export const raw=(s:string)=>emit(JSON.parse(s))' : ''}
 ${mode === 'alias' ? 'export const debug=()=>JSON.stringify(layer)' : ''}
 `
		);
		await compile([f], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/extra.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(
				js,
				/\.extraLayer|\.ambientSource|extraLayer: true|ambientSource: true/,
				js
			);
		else assert.match(js, /extraLayer: true/, mode + js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [
			[7, true, false],
			[7, false, true],
			[7, false, false],
		]);
	}
});
test('mixed scalar copies retain finite tuple lookups and observe explicit exposures', async () => {
	const f = join(dir, 'extra.ts');
	for (const mode of ['local', 'escape', 'observe', 'unknown', 'alias']) {
		writeFileSync(
			f,
			`
 type Point={x:number;y:number;z:number;a:number};
 const keys=[['x',1],['y',2],['z',3]] as const;
 ${mode === 'escape' ? 'export const external=keys;' : ''}
 function check(p:Point){const copy={x:0,y:0,z:0,a:0};Object.assign(copy,p);
 ${mode === 'observe' ? 'JSON.stringify(copy);' : ''}
 return keys.map(([key,amount])=>{const patch={...p,[key]:p[key]};Object.assign(p,patch);return copy[key]+amount})}
 function receive(p:Point & { extraLayer?:boolean;ambientSource?:boolean }){
 if(check(p).join()!=="2,4,6")throw Error();return [p.a,p.extraLayer??false,p.ambientSource??false]
 }
 function emit(p:Point & { extraLayer?:boolean;ambientSource?:boolean }){
 const other={...p};return receive(other)
 }
 const point={x:1,y:2,z:3,a:7};
 const layer={...point,extraLayer:true};
 export const result=[emit(layer),emit({...point,ambientSource:true}),emit(point)];
 ${mode === 'unknown' ? 'export const raw=(s:string)=>emit(JSON.parse(s))' : ''}
 ${mode === 'alias' ? 'export const debug=()=>JSON.stringify(layer)' : ''}
 `
		);
		await compile([f], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/extra.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(
				js,
				/\.extraLayer|\.ambientSource|extraLayer: true|ambientSource: true/,
				js
			);
		else assert.match(js, /extraLayer: true/, mode + js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [
			[7, true, false],
			[7, false, true],
			[7, false, false],
		]);
	}
});
test('a callable alternative keeps optional array entries paired with their data readers', async () => {
	const file = join(dir, 'alternate.ts');
	for (const mode of ['local', 'observed', 'foreign']) {
		writeFileSync(
			file,
			`
 type Pt={x:number;y:number};
 const pts=[{x:1,y:2}];
 const rows=[...pts.map(pt=>({at:{...pt}})),...pts.map(pt=>({at:{...pt,privateHint:true}}))];
 function take(pt:(Pt&{privateHint?:boolean})|(()=>boolean)){
 if(typeof pt==='function')return pt();
 ${mode === 'observed' ? 'JSON.stringify(pt);' : ''}
 return !!pt.privateHint
 }
 const out=[take(()=>true)];
 for(const [, {at}] of rows.entries()) out.push(take(at));
 ${mode === 'foreign' ? 'export const foreign=(s:string)=>take(JSON.parse(s))' : ''}
 export const result=out;
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/alternate.js'), 'utf8');
		if (mode === 'local')
			assert.doesNotMatch(js, /\.privateHint|privateHint: true/, js);
		else assert.match(js, /privateHint: true/, mode + js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.result, [true, false, true]);
		if (mode === 'foreign')
			assert.equal(mod.foreign('{"x":1,"y":2,"privateHint":true}'), true);
	}
});
test('inferred callback names survive a profitable rename and short fields avoid wrapper overhead', async () => {
	const f = join(dir, 'callback.ts');
	for (const mode of ['many', 'few', 'shadow']) {
		writeFileSync(
			f,
			`
 interface Handler {deferredConfiguration:()=>number}
 function run(obj:Handler){
 const f=obj.deferredConfiguration;
 return [f.name,f(),${mode === 'few' ? '42' : 'obj.deferredConfiguration()+obj.deferredConfiguration()+obj.deferredConfiguration()'}]
 }
 ${mode === 'shadow' ? 'const Object=0;' : ''}
 export const out=run({deferredConfiguration:()=>14})
 `
		);
		await compile([f], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/callback.js'), 'utf8');
		if (mode === 'many') {
			assert.doesNotMatch(js, /\.deferredConfiguration/, js);
			assert.match(js, /defineProperty/, js);
		} else assert.doesNotMatch(js, /defineProperty/, js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.out, ['deferredConfiguration', 14, 42]);
	}
});
test('finite key writes and projected callbacks leave unrelated record fields private', async () => {
	const file = join(dir, 'writer.ts');
	for (const mode of ['local', 'callback', 'direct', 'computed', 'extra']) {
		writeFileSync(
			file,
			`
 type Entry={count:number,size:number,hiddenLabel:string};function make():Entry{const hiddenLabel="yes";return {count:1,size:2,hiddenLabel:hiddenLabel}}
 function accept(x:Entry){${mode === 'callback' ? 'JSON.stringify(x);' : ''}return x.count}
 function forward(x:Entry, cb:(p:Entry)=>number){return cb(x)}
 function box(){return {accept}}
 function change(x:Entry){
 for(const k of ['count','size'] as const)x[k]=x[k]+1;
 ${mode === 'computed' ? '(globalThis as any).read=(name:string)=>(x as any)[name];' : ''}
 return forward(x,box().accept)
 }
 const item=make();
 ${mode === 'extra' ? 'export const another=forward(item,y=>JSON.stringify(y).length);' : ''}
 ${mode === 'direct' ? 'export const check=JSON.stringify(item);' : ''}
 export const count=change(item)
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/writer.js'), 'utf8');
		if (mode === 'local') assert.match(js, / __tscc\$\d+: hiddenLabel/, js);
		else assert.doesNotMatch(js, / __tscc\$\d+: hiddenLabel/, mode + js);
	}
});
test('finite key writes preserve the destinations and release unrelated fields', async () => {
	const file = join(dir, 'finite.ts');
	writeFileSync(
		file,
		`
 function calculate(n:number){
 const item={firstCount:n,nextCount:0,privateLabel:n};
 for(const k of ["firstCount","nextCount"] as const)item[k]=n*2;
 return item.privateLabel+item.firstCount;
 }
 export const run=calculate;
 `
	);
	await compile([file], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/finite.js'), 'utf8');
	assert.doesNotMatch(js, /privateLabel/, js);
	assert.match(js, /firstCount: n/, js);
	assert.match(js, /nextCount: 0/, js);
});
test('independent wrapper calls can serialize a separate result without exposing projected columns', async () => {
	const file = join(dir, 'projected.ts');
	writeFileSync(
		file,
		`
 function keep<T>(x:T){return x}
 function* apply<T,R>(items:Iterable<T>,fn:(v:T)=>R){for(const v of items)yield fn(v)}
 class Chain<T>{
  constructor(readonly value:Iterable<T>){}
  map<U>(f:(v:T)=>U){return new Chain(apply(this.value,f))}
 }
 export const other=JSON.stringify(keep({extraLabel:1,longTotal:2}));
 const rows=[{a:2},{a:1}];
 function run(){return new Chain(rows).map(base=>{
 const extraLabel=base.a;
 const row={...base,extraLabel,longTotal:base.a+1};
 return keep(row)
 }).map(row=>row.extraLabel+row.longTotal).value}
 export const result=[...run()]
 `
	);
	await compile([file], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/projected.js'), 'utf8');
	assert.doesNotMatch(js, /\.longTotal|\.extraLabel|longTotal: base/, js);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.result, [5, 3]);
	assert.equal(mod.other, JSON.stringify({ extraLabel: 1, longTotal: 2 }));
});
test('narrow parameter views stop at a scalar projection even if an unrelated base value escapes', async () => {
	const file = join(dir, 'narrow.ts');
	for (const mode of [
		'closed',
		'serialize',
		'return',
		'callback',
		'replace',
		'assign',
	]) {
		writeFileSync(
			file,
			`
 interface Point{x:number;y:number}
 interface Row extends Point{detailsText:string}
 function display(p:Point){return p.x+p.y}
 function factory(){
 function show(p:Point){${mode === 'serialize' ? 'JSON.stringify(p);' : ''}return display(p)}
 return {show}
 }
 const frame=factory();
 ${mode === 'replace' ? 'frame.show=x=>JSON.stringify(x).length;' : mode === 'assign' ? 'Object.assign(frame,{show:(x:Point)=>JSON.stringify(x).length});' : ''}
 function select(p:Point){if(p.x>0)return p;return {x:1,y:1}}
 function run(marker:Row){return ${mode === 'return' ? 'JSON.stringify(select(marker))' : mode === 'callback' ? '((v:Point)=>JSON.stringify(v))(select(marker))' : 'frame.show(select(marker))'}+marker.detailsText}
 declare function sink(p:Point):void;export function dump(other:Point){sink(other)}
 const item:Row={x:1,y:2,detailsText:"ok"};export const output=run(...[item] as const)
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/narrow.js'), 'utf8');
		if (mode === 'closed') assert.doesNotMatch(js, /\.detailsText/, js);
		else assert.match(js, /\.detailsText/, mode + js);
	}
});
test('narrow views follow long recursive call chains and check every exit', async () => {
	const file = join(dir, 'chain.ts');
	const steps = Array.from(
		{ length: 48 },
		(_, i) => `function step${i + 1}(p:Point):number{return step${i}(p)}`
	).join('\n');
	for (const escapes of [false, true]) {
		writeFileSync(
			file,
			`
			interface Point{x:number;y:number}
			interface Row extends Point{detailsText:string}
			function step0(p:Point):number{
				if(p.x<0)return step1(p)
				return ${escapes ? 'JSON.stringify(p).length' : 'p.x+p.y'}
			}
			${steps}
			function read(row:Row){return step48(row)+row.detailsText}
			export function dump(other:Point){return JSON.stringify(other)}
			const item:Row={x:3,y:4,detailsText:"ok"};
			export const output=read(...[item] as const)
		`
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/chain.js'), 'utf8');
		assert.equal(js.includes('detailsText'), escapes, js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const length = JSON.stringify({ x: 3, y: 4, detailsText: 'ok' }).length;
		assert.equal(mod.output, (escapes ? length : 7) + 'ok');
	}
});
test('mapped handlers and forwarded projections allow unrelated columns to shorten', async () => {
	const file = join(dir, 'handlers.ts');
	for (const mode of ['local', 'dynamic', 'extra', 'changed', 'overwrite']) {
		writeFileSync(
			file,
			`
 type Point={count:number};
 function make(){return {count:1,hiddenLabel:2}}
 function observer(){
 function read(p:Point){record(p.count)}
 return {read}
 }
 function handler(n:number){return (p:Point)=>{${mode === 'dynamic' ? 'record(JSON.stringify(p))' : 'record(p.count+n)'}}}
 function run(cb:(value:Point)=>void){
 const list=[1,2].map(handler);
 ${mode === 'changed' ? 'list.push(x=>record(JSON.stringify(x)))' : ''}
 const item=make();
 for(const fire of list)fire(item);
 cb(item);
 return item.hiddenLabel
 }
 export const received:unknown[]=[];function record(v:unknown){received.push(v)}
 const obj=observer();
 ${mode === 'overwrite' ? 'obj.read=x=>record(JSON.stringify(x));' : ''}
 ${mode === 'extra' ? 'run(x=>record(JSON.stringify(x)));' : ''}
 export const result=run(obj.read)
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/handlers.js'), 'utf8');
		if (mode === 'local') {
			assert.doesNotMatch(js, /hiddenLabel/, js);
			const mod = await import(
				'data:text/javascript;base64,' +
					Buffer.from(js).toString('base64')
			);
			assert.equal(mod.result, 2);
			assert.deepEqual(mod.received, [2, 3, 1]);
		} else assert.match(js, /hiddenLabel/, mode + js);
	}
});
test('external scalar results pin the input layout without exposing every wider producer', async () => {
	const api = join(dir, 'sensor.d.ts'),
		file = join(dir, 'display.ts');
	writeFileSync(
		api,
		'declare module "sensor"{export function read():{quantity:number;scale:number}}'
	);
	for (const mode of ['local', 'serialize', 'dynamic']) {
		writeFileSync(
			file,
			`
 import {read} from 'sensor';
 interface Sample{quantity:number;scale:number}
 interface Row extends Sample{hiddenLabel:string}
 function pick(p:Sample){const s=p;return ${mode === 'serialize' ? 'JSON.stringify(p)' : mode === 'dynamic' ? 'Object.keys(p).join()' : 's.quantity*s.scale'}}
 function run(m:Row){return pick(m)+m.hiddenLabel}
 export function external(){return pick(read())}
 const item:Row={quantity:5,scale:2,hiddenLabel:" units"};
 export const output=run(...[item] as const)
 `
		);
		await compile([api, file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/display.js'), 'utf8');
		if (mode === 'local') {
			assert.doesNotMatch(js, /\.hiddenLabel/, js);
			assert.match(js, /\.quantity/, js);
			const source = js.replace(
				/import[^;]+;/,
				'const read=()=>({quantity:6,scale:3});'
			);
			const mod = await import(
				'data:text/javascript;base64,' +
					Buffer.from(source).toString('base64')
			);
			assert.equal(mod.external(), 18);
			assert.equal(mod.output, '10 units');
		} else assert.match(js, /\.hiddenLabel/, mode + js);
	}
});
test('destructured factory projections stop at a scalar projection even if an unrelated base value escapes', async () => {
	const file = join(dir, 'view.tsx');
	const cfg = join(dir, 'view-config.json'),
		deps = join(dir, 'view.d.ts');
	writeFileSync(
		cfg,
		JSON.stringify({
			compilerOptions: {
				module: 'preserve',
				jsx: 'react-jsx',
				types: [],
			},
		})
	);
	writeFileSync(
		deps,
		"declare module 'react/jsx-runtime'{export const jsx:any;}"
	);
	for (const mode of [
		'closed',
		'serialize',
		'return',
		'callback',
		'replace',
		'assign',
	]) {
		writeFileSync(
			file,
			`
 interface Point{x:number;y:number}
 interface Row extends Point{detailsText:string}
 function display(p:Point){return p.x+p.y}
 function factory(){
 function show(p:Point){${mode === 'serialize' ? 'JSON.stringify(p);' : ''}return display(p)}
 return {show}
 }
 function build(){const frame=factory();return {frame}}
 function Screen({data}:{data:ReturnType<typeof build>}){
 const {frame}=data;

 ${mode === 'replace' ? 'frame.show=x=>JSON.stringify(x).length;' : mode === 'assign' ? 'Object.assign(frame,{show:(x:Point)=>JSON.stringify(x).length});' : ''}
 function select(p:Point){if(p.x>0)return p;return {x:1,y:1}}
 function run(marker:Row){return ${mode === 'return' ? 'JSON.stringify(select(marker))' : mode === 'callback' ? '((v:Point)=>JSON.stringify(v))(select(marker))' : 'frame.show(select(marker))'}+marker.detailsText}

 const item:Row={x:1,y:2,detailsText:"ok"};return run(...[item] as const)}
 declare function sink(p:Point):void;export function dump(other:Point){sink(other)}
 const data=build();export const output=<Screen data={data}/>
 `
		);
		await compile([file, deps], cfg, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/view.js'), 'utf8');
		if (mode === 'closed') assert.doesNotMatch(js, /\.detailsText/, js);
		else assert.match(js, /\.detailsText/, mode + js);
	}
});
test('linked callback destination checks saved methods and every reader', async () => {
	const code = `
 class Host{check(){return false}}
 function make(n){return {compareLimit(m){return n<m}}}
 export function render(){
 const node=new Host();
 node.check=make(4).compareLimit;
 const previous=node.check;
 node.check=function(x){return previous.call(this,x)};
 const second=make(3);
 return node.check(5)&&second.compareLimit(4);
 }
 console.log(render())
 `;
	const keys = (s: string) =>
		linkedRecords(s).filter(
			e => s.slice(e.start, e.end) === 'compareLimit'
		);
	assert.equal(keys(code).length, 3);
	assert.equal(keys(code.replace('class Host', 'var Host=class')).length, 3);
	assert.equal(
		keys(code.replace('class Host', 'export class Host')).length,
		0
	);
	const edited = keys(code)
		.sort((a, b) => b.start - a.start)
		.reduce(
			(s, e) =>
				s.slice(0, e.start) +
				e.name.padEnd(e.end - e.start) +
				s.slice(e.end),
			code
		);
	assert.equal(edited.length, code.length);
	const mod = await import(
		'data:text/javascript;base64,' +
			Buffer.from(edited.replace('console.log(render())', '')).toString(
				'base64'
			)
	);
	assert.equal(mod.render(), true);

	for (const extra of [
		'node.check.name',
		'node["check"]',
		'previous.name',
		'log(node)',
		'log({previous})',
		'Object.values(node)',
		'log({node})',
		'node[readKey()]',
		'JSON.stringify({...node})',
	]) {
		const input = code.replace('const second=', extra + ';const second=');
		assert.equal(keys(input).length, 0, extra);
	}
});
test('weather handler projections survive a getter resolved after callback analysis', async () => {
	const file = join(dir, 'handlers.ts');
	for (const mode of ['local', 'dynamic', 'extra', 'changed', 'overwrite']) {
		writeFileSync(
			file,
			`
 type Point={count:number};
 function make(){return {count:1,hiddenLabel:2}}
 function observer(){
 function read(p:Point){record(p.count)}
 return {read}
 }
 function handler(n:number){return (p:Point)=>{${mode === 'dynamic' ? 'record(JSON.stringify(p))' : 'record(p.count+n)'}}}
 function run(cb:(value:Point)=>void){
 const list=[1,2].map(handler);
 ${mode === 'changed' ? 'list.push(x=>record(JSON.stringify(x)))' : ''}
 const snapshot=make();const view={get current(){return snapshot}};const item=view.current;
 for(const fire of list)fire(item);
 cb(item);
 return item.count
 }
 export const received:unknown[]=[];function record(v:unknown){received.push(v)}
 const obj=observer();
 ${mode === 'overwrite' ? 'obj.read=x=>record(JSON.stringify(x));' : ''}
 ${mode === 'extra' ? 'run(x=>record(JSON.stringify(x)));' : ''}
 export const result=run(obj.read)
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/handlers.js'), 'utf8');
		if (mode === 'local') {
			assert.doesNotMatch(js, /hiddenLabel/, js);
			const mod = await import(
				'data:text/javascript;base64,' +
					Buffer.from(js).toString('base64')
			);
			assert.equal(mod.result, 1);
			assert.deepEqual(mod.received, [2, 3, 1]);
		} else assert.match(js, /hiddenLabel/, mode + js);
	}
});
test('linked callback observers can be hidden behind collection methods', () => {
	for (const body of [
		'const store={push(obj){inspect(Object.values(obj)[0].name)}};store.push(node)',
		'const store={add(obj){inspect(Object.values(obj)[0].name)}};store.add(node)',
		'const store=[];store.push(node);inspect(Object.values(store[0])[0].name)',
		'const store=external();store.add(node)',
		'const store=external();store.push(node)',
	]) {
		const code = `
 class Host{check(){return false}}
 function make(n){return {compareLimit(m){return n<m}}}
 export function render(){
 const node=new Host();
 node.check=make(4).compareLimit;
 ${body};
 return node.check(5)&&make(3).compareLimit(4);
 }
 console.log(render())`;
		assert.ok(
			!linkedRecords(code).some(
				e => code.slice(e.start, e.end) === 'compareLimit'
			),
			body
		);
	}
});
test('scalar projection through a const arrow keeps wider local fields private', async () => {
	const file = join(dir, 'projection.ts');
	for (const mode of [
		'local',
		'replaced',
		'serialize',
		'identity',
		'dynamic',
	]) {
		writeFileSync(
			file,
			`
 interface Point{x:number;y:number}
 interface Row extends Point{detailsText:string}
 ${mode === 'replaced' ? 'let' : 'const'} measure=(p:Point)=>${mode === 'serialize' ? 'JSON.stringify(p).length' : mode === 'identity' ? 'p' : mode === 'dynamic' ? 'p[readKey()]' : 'Math.hypot(p.x,p.y)'};
 ${mode === 'replaced' ? 'measure=p=>JSON.stringify(p).length;' : ''}
 declare function readKey():keyof Point;
 function run(row:Row){return ${mode === 'identity' ? 'JSON.stringify(measure(row))' : 'measure(row)'}+row.detailsText}
 declare function sink(p:Point):void;export function dump(other:Point){sink(other)}
 const item:Row={x:3,y:4,detailsText:"ok"};export const output=run(...[item] as const)
 `
		);
		await compile([file], config, dir, 'remix');
		const js = readFileSync(join(dir, 'modules/projection.js'), 'utf8');
		if (mode === 'local') {
			assert.doesNotMatch(js, /\.detailsText/, js);
			const mod = await import(
				'data:text/javascript;base64,' +
					Buffer.from(js).toString('base64')
			);
			assert.equal(mod.output, '5ok');
		} else assert.match(js, /\.detailsText/, mode + js);
	}
});
test('linked slots on constructors with public or replaceable prototypes keep callback names', () => {
	for (const declaration of [
		'export const Host=class{check(){return false}};',
		'var Host=class{check(){return false}};expose(Host);',
		'class Host{check(){return false}};expose(Host.prototype);',
		'class Host{check(){return false}};Host=external();',
	]) {
		const code = `
 ${declaration}
 function make(n){return {compareLimit(m){return n<m}}}
 export function render(){
 const node=new Host();
 node.check=make(4).compareLimit;
 return node.check(5)&&make(3).compareLimit(4);
 }
 console.log(render())`;
		assert.equal(
			linkedRecords(code).filter(
				e => code.slice(e.start, e.end) === 'compareLimit'
			).length,
			0,
			declaration
		);
	}
});
test('separately compiled consumers retain a method and its receiver contract', async () => {
	const file = join(dir, 'receiver.ts');
	writeFileSync(
		file,
		`
 function create(){
 return {
 getSample(){return 4},
 report(){return this.getSample()+1}
 }
 }
 interface Options{service: ReturnType<typeof create>}
 export function bind(install:(o:Options)=>void){install({service:create()})}
 `
	);
	await compile([file], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/receiver.js'), 'utf8');
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	let calls = 0;
	mod.bind(
		({
			service,
		}: {
			service: { getSample(): number; report(): number };
		}) => {
			++calls;
			assert.equal(service.getSample(), 4);
			assert.equal(service.report(), 5);
			assert.equal(service.report.call({ getSample: () => 6 }), 7);
		}
	);
	assert.equal(calls, 1);
});
test('Closure types retain deeply nested tuple elements and wide records', async () => {
	const fields = Array.from(
		{ length: 20 },
		(_, i) => 'field' + i + ': number'
	).join(';');
	const js = await emit(`
 type Point3D = [[number],[number],[number]];
 type Segment3D = readonly [start:Point3D,end:Point3D];
 export function box(edges:readonly Segment3D[]):readonly Segment3D[]{return edges}
 export function mixed(row: readonly [string, number, ...boolean[]]) {return row}
 export function deep(row:{a:{b:{c:{d:{${fields}}}}}}){return row}
 `);
	assert.ok(
		js.includes(
			'@return {!ReadonlyArray<!ReadonlyArray<!Array<!Array<number>>>>}'
		),
		js
	);
	assert.match(js, /@return \{!ReadonlyArray<\([^)]*boolean[^)]*\)>\}/);
	assert.ok(js.includes('field19: number'), js);
});

test('array methods share a recursive generic intersection element', async () => {
	const file = join(dir, 'queue.ts');
	writeFileSync(
		file,
		`
 interface Queue<T> extends Array<{value:T}&{tag:string;parent?:Queue<T>}> {}
 export function read(rows:Queue<number>){
 rows.push({value:3,tag:'ok'});
 return rows[0]!.value;
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/queue.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		const item = all.match(
			/@extends \{IObject<number, (!__ccType\$\d+\$\d+<T>)>\}/
		)?.[1];
		assert.ok(item);
		assert.ok(all.includes('function(...' + item + '): number'));
		assert.equal(all.match(/@type \{T\} \*\/ this.value;/g)?.length, 1);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.read([]), 3);
	}
});

test('Closure types retain recursive records, index signatures and intersections', async () => {
	const js = await emit(`
 interface Link {value:string; next?:Link}
 export function visit(row:Link){return row}
 export function dictionary(d:Record<string,number[]>){return d}
 export function identity(x:{a:string}&{b:boolean}){return x}
 `);
	assert.match(js, /@typedef \{\{value: string, next: [^}]*__ccType\$/);
	assert.ok(js.includes('!Object<string, !Array<number>>'), js);
	assert.ok(js.includes('{a: string, b: boolean}'), js);
});

test('Closure types retain contextual generic signatures, destructuring and receivers', async () => {
	const path = join(dir, 'context.ts');
	writeFileSync(
		path,
		`
 export const wrap:<T>(value:T)=>T[]=value=>[value];
 export function read(this: {factor:number},{value}:{value:number}){return this.factor*value}
 export class Cell<T> {constructor(public value:T){} get read():T{return this.value}}
 export const first = function (input: readonly [string,string]) {return input[0]};
 `
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/context.js'), 'utf8');
	assert.match(js, /@template T @param \{T\} value @return \{!Array<T>\}/);
	assert.match(js, /@this \{\{factor: number\}\}/);
	assert.match(js, /@param \{\{value: number\}\} arg1/);
	assert.ok(js.includes('@param {T} value'), js);
	assert.match(js, /@return \{T\}/);
	assert.match(js, /@param \{!ReadonlyArray<string>\} input/);
});

test('Closure types retain changing generic arguments through recursive interfaces', async () => {
	const js = await emit(`
 interface Chain<T>{ value:T; nested:Chain<T[]> }
 export function next(head:Chain<number>){return head.nested}
 `);
	const name = /@record @template T \*\/ function (\w+\$\d+\$\d+)/.exec(
		js
	)?.[1];
	assert.ok(name, js);
	assert.ok(js.includes('@param {!' + name + '<number>} head'), js);
	assert.ok(js.includes('@return {!' + name + '<!Array<number>>}'), js);
	assert.ok(js.includes('@type {!' + name + '<!Array<T>>}'), js);
});

test('Closure types retain readonly rest elements on declarations and callbacks', async () => {
	const js = await emit(`
	export function call(fn:(...args: readonly number[])=>string, ...args: readonly number[]) { return fn(...args) }
	`);
	assert.match(js, /@param \{function\(\.\.\.number\): string\} fn/);
	assert.match(js, /@param \{\.\.\.number\} args/);
});

test('Closure types retain shared closed unions without hoisting free templates', async () => {
	const js = await emit(`
	interface Pair<T> {left: number|string;right: string|number; label: T|string}
	export function use(input:Pair<number>) {return input}
	`);
	const names = [
		...js.matchAll(
			/@type \{(__ccType\$\d+\$\d+)\} \*\/ this\.(?:left|right)/g
		),
	];
	assert.equal(names.length, 2, js);
	assert.equal(names[0]![1], names[1]![1]);
	assert.match(js, /@type \{\((?:T\|string|string\|T)\)\} \*\/ this.label/);
});

test('Closure types retain Unicode fields and recursive generic records', async () => {
	const js = await emit(`
	type Tree<T> = { π:T; child?:Tree<T> };
	export function walk<T>(node:Tree<T>) {return node}
	`);
	assert.match(js, /@record @template T/);
	assert.match(js, /@type \{T\} \*\/ this.π/);
	assert.doesNotMatch(js, /!!__ccType|@typedef .*\bT\b/);
});

test('Closure types retain the derived type of recursive base intersections', async () => {
	const js = await emit(`
	interface Base<T> { value:T; clone():this }
	interface Derived<T> extends Base<T> { extra:number }
	export function narrow<T>(input:Base<T>&Derived<T>):Derived<T>{return input}
	`);
	assert.match(
		js,
		/@param \{(!__ccType\$\d+\$\d+<T>)\} input\s+\* @return \{\1\}/
	);
});

test('Closure types retain enclosing function and class templates in callbacks', async () => {
	const path = join(dir, 'enclosing.ts');
	writeFileSync(
		path,
		`
	export function select<T,S>(v:T) {return (input:S)=>v}
	export class Store<U> { get(v:U) { return () => v } }
	export function sibling(v:number){return v}
	type Node = <R>(use:(v:number)=>R)=>R;
	export function tree(): Node|null {return use=>use(1)}
	`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/enclosing.js'), 'utf8');
	assert.ok(js.includes('@param {S} input @return {T}'), js);
	assert.ok(js.includes('/** @return {U} */'), js);
	assert.ok(js.includes('@param {number} v'), js);
	assert.ok(
		js.includes('@template R @param {function(number): R} use @return {R}'),
		js
	);
});

test('Closure types retain templates under inference-only wrappers', async () => {
	const js = await emit(`
	export function choose<T>(value:T, fallback:NoInfer<T>):T {return value ?? fallback}
	`);
	assert.ok(js.includes('@param {T} fallback'), js);
});

test('generic property lookups and conditional guards use emitted field names', async () => {
	const file = join(dir, 'projected_fields.ts');
	writeFileSync(
		file,
		`
function read<T extends {longKey:unknown}>(obj:T):T['longKey']{return obj.longKey}
function deep<T extends {outerName:{innerValue:unknown}}>(obj:T):T['outerName']['innerValue']{return obj.outerName.innerValue}
export function run(){return [read({longKey:3}),deep({outerName:{innerValue:'yes'}})]}
export function single(){return read({longKey:4})}
export function nested(){return deep({outerName:{innerValue:'ok'}})}
function pick<T extends {importantKey:unknown}>(a:T,b:T,flag:boolean):T['importantKey']{return flag?a.importantKey:b.importantKey}
function guarded<T extends {sourceKey:unknown,otherKey:unknown}>(a:T):T extends {sourceKey:string}?T['otherKey']:number{throw Error()}
function opt<T extends {optionalKey:unknown}>(x:T|undefined):T['optionalKey']|undefined{return x?.optionalKey}
export function more(){return [pick({importantKey:11},{importantKey:12},false),opt({optionalKey:9})]}
export function check(){return guarded({sourceKey:'str',otherKey:true})}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/projected_fields.js'),
			'utf8'
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.run(), [3, 'yes']);
		assert.deepEqual(mod.more(), [12, 9]);
		if (mode === 'remix') {
			assert.doesNotMatch(
				js,
				/longKey|outerName|innerValue|optionalKey|sourceKey|otherKey|importantKey/
			);
			const path = /function deep\(obj\).*?obj\.([\w$]+)\.([\w$]+)/.exec(
				js
			);
			assert.ok(path, js);
			assert.ok(
				js.includes(
					'mapunion(mapunion(T, (Part0) => propType("' +
						path[1] +
						'", Part0)), (Part1) => propType("' +
						path[2] +
						'", Part1))'
				),
				js
			);
		} else
			assert.ok(
				js.includes(
					'mapunion(mapunion(T, (Part0) => propType("outerName", Part0)), (Part1) => propType("innerValue", Part1))'
				),
				js
			);
	}
});

test('Closure types project nested generic properties only with a proven conditional guard', async () => {
	const js = await emit(`
	type Payload<T> = T extends {meta:{value:unknown}} ? T['meta']['value'] : unknown
	export function load<T extends {meta:{value:unknown}}>(obj:T):Payload<T>{return obj.meta.value as Payload<T>}
	export function uncertain<U>(obj:U):Payload<U>{throw Error()}
	export function read<T extends {field:number}>(obj:T):T["field"]{return obj.field}
	`);
	assert.ok(
		js.includes(
			':= mapunion(mapunion(T, (Part0) => propType("meta", Part0)), (Part1) => propType("value", Part1)) =:'
		),
		js
	);
	assert.ok(
		js.includes(':= mapunion(T, (Part0) => propType("field", Part0)) =:'),
		js
	);
	assert.match(js, /@return \{\?\}\s*\*\/\s*export function uncertain/);
});

test('Closure types keep multiple projections in a returned generic callback', async () => {
	const path = join(dir, 'projections.ts');
	writeFileSync(
		path,
		`
	export function make(){
	 return <T extends {a:string,b:number}>(v:T):[T['a'],T['b']]=>[v.a,v.b]
	}
	`
	);
	await compile([path], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/projections.js'), 'utf8');
	assert.match(js, /return \(\s*\/\*\*/);
	assert.match(
		js,
		/mapunion\(T, \(Part0\) => propType\("a", Part0\)\) =:\s+\* @template .*mapunion\(T, \(Part0\) => propType\("b", Part0\)\) =:/
	);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.deepEqual(mod.make()({ a: 'x', b: 1 }), ['x', 1]);
});

test('Closure types distinguish optional callback arguments from required undefined unions', async () => {
	const js = await emit(`
	export function optional(f:(x:string,flag?:boolean)=>number){return f("a")}
	export function required(f:(x:string,flag:boolean|undefined)=>number){return f("a",undefined)}
	`);
	assert.match(js, /function\(string,[^\n]*=\): number/);
	assert.match(js, /function\(string,[^=\n]*\): number/);
});

test('intersection callbacks and overloaded declarations keep the selected arity', async () => {
	const file = join(dir, 'overloaded_arity.ts');
	writeFileSync(
		file,
		`
 type Loose=(k:"loose",v?:string)=>number;
 type Strict=(k:"strict",v:number)=>number;
 function read(k:"loose",v?:string):number;
 function read(k:"strict",v:number):number;
 function read(k:string,v?:string|number){return Number(v??0)}
 export function run(){
 const pick:Loose&Strict=(k,v)=>Number(v??0);
 return [pick('loose'),pick('strict',4),read('loose'),read('strict',7)];
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/overloaded_arity.js'),
			'utf8'
		);
		assert.match(js, /const pick = .*@param \{[^}]+=\} v/);
		assert.match(js, /function\(string,number\): number\} \*\/\s*\(pick\)/);
		assert.match(js, /function\(string,number\): number\} \*\/\s*\(read\)/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.run(), [0, 4, 0, 7]);
	}
});

test('inline callback arity follows the declared optional slot', async () => {
	const file = join(dir, 'callback_arity.ts');
	writeFileSync(
		file,
		`
 type Callback=(a:number,b?:number)=>number;
 function invoke(f:Callback){ return f(2) }
 export function run(){
   const add:Callback=(a,b)=>a+(b??0);
   const both:(a:number,b:number|undefined)=>number=(a,b)=>a+(b??0);
   const own=((a,b)=>a+(b??0)) satisfies Callback;
   return [add(1),invoke(function(a,b){return a+(b??0)}),both(3,undefined),own(4,undefined)];
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/callback_arity.js'), 'utf8');
		assert.equal([...js.matchAll(/@param \{[^}]*=\} b/g)].length, 2);
		assert.equal([...js.matchAll(/@param \{[^}=]*\} b/g)].length, 2);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.run(), [1, 2, 3, 4]);
	}
});

test('optional tuple properties narrow at the chain root without detaching calls', async () => {
	const file = join(dir, 'optional_tuple.ts');
	writeFileSync(
		file,
		`
 type Row={pair:[number,string]}
 export function read(get:()=>Row|undefined){return get()?.pair[1].length}
 export function call(row:{pair:[(this:[unknown,number])=>number,number]}|null){return row?.pair[0]()}
 export function optional(row:{pair?:[number,string]}|undefined){return row?.pair?.[1].toUpperCase()}
 class Parent {
   count=1
   get(n:number):[number,string]{return [this.count+=n,'abc']}
 }
 export class Derived extends Parent {
   next(){return super.get?.(2)[0].toFixed(0)}
 }
 export function quoted(row?:{'x-y':[number,string]}){return row?.['x-y'][1].length}
 export function alias(row?:Row){const field='pair';const alias=field;return row?.[alias][0].toFixed()}
 export function table(rows?:readonly [number,string][]){return rows?.[0][0].toFixed()}
 export function variable(row:Row|undefined,key:()=> 'pair'){return row?.[key()][1].length}
 export function mixed(row:(Row & {0:[number,string]})|undefined,k:'pair'|0){return k==='pair'?row?.[k][1].length:row?.[k][0].toFixed()}
 export function invoke(fn?: (n:number)=>Row){return fn?.(1).pair[1].length}
 type Box = {n:number,read?(this:Box,k:number):Row}
 export function keyed(box:Box|undefined,key:()=> 'read',arg:()=>number){return box?.[key()]?.(arg()).pair[0].toFixed()}
 export function method(box:Box,arg:()=>number){return box.read?.(arg()).pair[1].length}
 export function lookup(rows:Row['pair'][]|undefined,key:()=>number){return rows?.[key()][0].toFixed()}
 export function dict(rows:Record<string,Row['pair']>|undefined,key:()=>string){return rows?.[key()][1].length}
 export function both(row:(Row & {0:[number,string]})|undefined,k:()=>0|'pair',i:()=>1){return row?.[k()][i()].toUpperCase()}
 export function either(rows:([number,string]|[boolean,string])[]|undefined,i:number){return rows?.[i][1].length}
 export function dynamic(row:Row|undefined,i:number){return row?.pair[i]}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/optional_tuple.js'), 'utf8');
		assert.ok(js.includes('{pair: !Array<string>}'), js);
		assert.ok(js.includes('?.pair[1].length'), js);
		assert.ok(js.includes('?.pair[i]'), js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		let hits = 0;
		assert.equal(
			mod.read(() => {
				hits++;
				return undefined;
			}),
			undefined
		);
		assert.equal(
			mod.read(() => {
				hits++;
				return { pair: [1, 'abc'] };
			}),
			3
		);
		assert.ok(js.includes('!IObject<number, !Array<number>>'), js);
		assert.ok(js.includes('!IObject<string, !Array<number>>'), js);
		assert.ok(js.includes('!IObject<string, !Array<string>>'), js);
		assert.ok(js.includes('?.[k][0].toFixed()'), js);
		assert.match(js, /function\(number\): !Array<number>.*super\.get/);
		const derived = new mod.Derived();
		assert.equal(derived.next(), '3');
		assert.equal(derived.next(), '5');
		assert.equal(mod.quoted({ 'x-y': [3, 'abc'] }), 3);
		assert.equal(mod.alias({ pair: [3, 'abc'] }), '3');
		assert.equal(mod.table([[3, 'abc']]), '3');
		assert.equal(
			mod.variable(undefined, () => {
				hits++;
				return 'pair';
			}),
			undefined
		);
		assert.match(js, /!IObject<\(string\|number\), !Array<number>>/);
		assert.ok(js.includes('?.[k()][i()].toUpperCase()'), js);
		const row = { pair: [1, 'abc'], 0: [2, 'xy'] };
		assert.equal(
			mod.lookup([row.pair], () => 0),
			'1'
		);
		assert.equal(
			mod.dict(row, () => 'pair'),
			3
		);
		assert.equal(mod.either([[true, 'ok']], 0), 2);
		assert.equal(mod.mixed(row, 0), '2');
		assert.equal(mod.mixed(row, 'pair'), 3);
		const order: string[] = [];
		const key = () => {
			order.push('key');
			return 'pair';
		};
		const pos = () => {
			order.push('position');
			return 1;
		};
		assert.equal(mod.both(undefined, key, pos), undefined);
		assert.equal(order.length, 0);
		assert.equal(mod.both(row, key, pos), 'ABC');
		assert.deepEqual(order, ['key', 'position']);
		assert.ok(js.includes('function(number): {pair: !Array<string>}'), js);
		assert.equal(mod.invoke(), undefined);
		assert.equal(
			mod.invoke(() => row),
			3
		);
		order.length = 0;
		const read = () => {
			order.push('read');
			return 'read';
		};
		const box = {
			n: 4,
			read(k: number) {
				order.push('called');
				return { pair: [this.n + k, 'abc'] };
			},
		};
		assert.equal(mod.keyed(undefined, read, pos), undefined);
		assert.equal(mod.keyed({ n: 0 }, read, pos), undefined);
		assert.equal(mod.keyed(box, read, pos), '5');
		assert.equal(mod.method(box, pos), 3);
		assert.deepEqual(order, [
			'read',
			'read',
			'position',
			'called',
			'position',
			'called',
		]);

		assert.equal(hits, 2);
		assert.equal(mod.call(null), undefined);
		assert.equal(
			mod.call({
				pair: [
					function (this: [unknown, number]) {
						return this[1];
					},
					5,
				],
			}),
			5
		);
		assert.equal(mod.optional({}), undefined);
		assert.equal(mod.optional({ pair: [2, 'ok'] }), 'OK');
		assert.equal(mod.dynamic({ pair: [2, 'ok'] }, 0), 2);
	}
});
test('generic construct signatures bind each new expression independently of the containing record', async () => {
	const file = join(dir, 'construct.ts');
	writeFileSync(
		file,
		`
 interface Holder<T>{value:T}
 type Generic=new <T>(x:T)=>Holder<T>
 interface Outer<T>{generic:Generic;fixed:new (x:T)=>Holder<T>}
 export function first(o:Outer<string>){return new o.generic(41).value+1}
 export function second(o:Outer<boolean>){return new o.generic('abc').value.toUpperCase()}
 export function fallback(Ctor:Generic){return new Ctor<number>(5).value}
 type Bound=new<T extends {n:number}>(x:T,y:string)=>Holder<T>
 export function spread(Ctor:Bound,args:readonly [{n:number,extra:string},string]){return new Ctor(...args).value.extra}
 export function slot(C:Generic,x:[number,string]){return new C(x).value[1].toUpperCase()}
 export function assign(C:Generic,x:[number,string]){const r=new C(x);r.value[0]++;return r.value[0]}
 export function alias(C:Generic,x:[number,string]){const v=new C(x).value;return v[1]}
 export function dynamic(C:Generic,x:[number,string],i:number){return new C(x).value[i]}
 export function maybe(C:Generic,x:[number,string]){return new C(x)?.value[1]}
 export function chained(C:Generic,x:[number,string]){return new C(new C(x))?.value.value[1].length}
 export function guarded(r?:{row?:{pair:[number,string]}}){return r?.row?.pair[1].length}
 export function usual(o:Outer<string>){return new o.fixed('exact').value}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/construct.js'), 'utf8');
		assert.match(js, /function\(new:__ccType\$\d+\$\d+<number>,number\)/);
		assert.match(js, /function\(new:__ccType\$\d+\$\d+<string>,string\)/);
		assert.ok(js.includes('new o.fixed('));
		assert.match(
			js,
			/function\(new:__ccType\$\d+\$\d+<\{n: number, extra: string\}>,\{n: number, extra: string\},string\)/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		class Box {
			constructor(public value: unknown) {}
		}
		const o = { generic: Box, fixed: Box };
		assert.equal(mod.first(o), 42);
		assert.equal(mod.second(o), 'ABC');
		assert.equal(mod.fallback(Box), 5);
		assert.equal(mod.spread(Box, [{ n: 1, extra: 'ok' }, 'x']), 'ok');
		assert.match(js, /!Array<string>.*new .*\[1\]\.toUpperCase/);
		assert.ok(js.includes('.value[i]'));
		const row = [1, 'abc'];
		assert.equal(mod.slot(Box, row), 'ABC');
		assert.equal(mod.assign(Box, row), 2);
		assert.equal(row[0], 2);
		assert.equal(mod.alias(Box, row), 'abc');
		assert.equal(mod.dynamic(Box, row, 0), 2);
		assert.equal(mod.dynamic(Box, row, 1), 'abc');
		assert.equal(mod.maybe(Box, row), 'abc');
		assert.ok(js.includes('{value: {value: !Array<string>}}'));
		assert.equal(mod.chained(Box, [1, 'abcd']), 4);
		assert.equal(mod.guarded(undefined), undefined);
		assert.equal(mod.guarded({}), undefined);
		assert.equal(mod.guarded({ row: { pair: [2, 'abc'] } }), 3);
		assert.equal(mod.usual(o), 'exact');
	}
});
test('Closure types retain generic callbacks as independently instantiated signatures', async () => {
	const js = await emit(`
	export function apply(fn:<T>(x:T)=>T){return [fn(3),fn('s')] as const}
	`);
	const id = /@param \{typeof (__ccType\$\d+\$\d+)\} fn/.exec(js)?.[1];
	assert.ok(id, js);
	assert.ok(
		js.includes(
			'@template T @param {T} arg0 @return {T} */ function ' + id
		),
		js
	);
});

test('Closure types resolve nullable recursive callbacks without losing independent generic callbacks', async () => {
	const js = await emit(`
	type Leaf = <R>(read:(x:number)=>R)=>R;
	type Tree = <R>(read:(leaf:Leaf,child:Tree|null)=>R)=>R;
	export function visit(root:Tree|null){return root}
	`);
	assert.match(
		js,
		/@template (R_*) @param \{function\(number\): \1\} arg0 @return \{\1\}/
	);
	assert.match(
		js,
		/@template (__ccChild_*) := union\(typeOfVar\("(__ccType\$\d+\$\d+)"\),"null"\) =:\s*\* @param \{function\(typeof __ccType\$\d+\$\d+,\1\): R\} arg0 @return \{R\} \*\/ function \2\(/
	);
});

test('recursive continuations keep distinct generic child calls while building the tree', async () => {
	const file = join(dir, 'tree.ts');
	writeFileSync(
		file,
		`
 type Tree=<R>(read:(front:Tree|null,back:Tree|null)=>R)=>R;
 export function make(left:Tree|null,right:Tree|null):Tree{return read=>read(left,right)}
 export function visit(root:Tree){return root((left,right)=>left?[left(()=>true),left(()=>42)]:[])}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/tree.js'), 'utf8');
		const declarations =
			mode === 'remix'
				? Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join('\n')
				: js;
		assert.match(
			js,
			/@param \{function\(\(null\|typeof (__ccType\$\d+\$\d+)\),\(null\|typeof \1\)\): R\} read/
		);
		assert.match(
			declarations,
			/@template (__ccChild_*) := union\(typeOfVar\("(__ccType\$\d+\$\d+)"\),"null"\) =:\s*\* @param \{function\(\1,\1\): R\} arg0 @return \{R\} \*\/ function \2\(/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.visit(mod.make(mod.make(null, null), null)), [
			true,
			42,
		]);
	}
});

test('Closure types in shared callbacks are independent of module-local class names', async () => {
	const js = await emit(`
	class Handle { constructor(public id:number){} }
	export function visit(use:<R>(h:Handle, convert:(x:number)=>R)=>R){return use(new Handle(1),x=>x)}
	`);
	assert.match(js, /@template R @param \{\{id: number\}\} arg0/);
	assert.doesNotMatch(js, /!Handle\b/);
});

test('Closure types bind method templates alongside their record template', async () => {
	const js = await emit(`
	interface Collection<T> { pair<U>(first:T,second:U):U }
	export function use(items:Collection<number>){return items.pair(1,"s")}
	`);
	assert.match(js, /@record @template T/);
	assert.match(
		js,
		/@template U @param \{T\} arg0 @param \{U\} arg1 @return \{U\} \*\/ __ccType\$\d+\$\d+\.prototype\.pair/
	);
});

test('quoted numeric indices preserve array and tuple element types and evaluate once', async () => {
	const file = join(dir, 'quoted_indices.ts');
	writeFileSync(
		file,
		`
 export function increment(xs:[number,number]){const k='0';xs[k]++;return xs['0'].toFixed()}
 export function args(...row:[string,number]){row['0']='ok';return row['0']+row['1'].toFixed()}
 export function read(xs:[number,string]|string[]){return xs['1'].toUpperCase()}
 export function bytes(xs:Uint8Array){xs['0']++;return xs['0'].toFixed()}
 export function lookup(xs?:number[]){
  let count=0;
  function key(){count++;return '0' as const}
  return [xs?.[key()].toFixed(),count];
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/quoted_indices.js'), 'utf8');
		assert.equal(js.match(/!IObject<string, number>/g)?.length, 5, js);
		assert.equal(js.match(/!IObject<string, string>/g)?.length, 3, js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.increment([2, 4]), '3');
		assert.equal(mod.args('unused', 3), 'ok3');
		assert.equal(mod.read([1, 'ok']), 'OK');
		assert.equal(mod.bytes(new Uint8Array([255])), '0');
		assert.deepEqual(mod.lookup(), [undefined, 0]);
		assert.deepEqual(mod.lookup([2]), ['2', 1]);
	}
});

test('quoted properties keep their types through calls, assignment and updates', async () => {
	const file = join(dir, 'quoted-view.ts');
	writeFileSync(
		file,
		`
 type Box<T>={'a-b':T; 'read me'(this:Box<T>):T}
 export function use(box:Box<number>){
 let n=0
 function key(){n++; return 'read me' as const}
 const before=box['a-b']++
 box['a-b']=7
 return [before,box[key()](),n]
 }
 export function read(box?:Box<number>){return box?.['a-b']?.toFixed(1)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/quoted-view.js'), 'utf8');
		assert.match(js, /!IObject<string, number>/);
		assert.match(js, /!IObject<string, function\(this:[^)]+\): number>/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const box = {
			'a-b': 4,
			'read me'() {
				return this['a-b'];
			},
		};
		assert.deepEqual(mod.use(box), [4, 7, 1]);
		assert.equal(mod.read(), undefined);
		assert.equal(mod.read(box), '7.0');
	}
});

test('record declarations preserve distinct escaped UTF-16 property names', async () => {
	const file = join(dir, 'escaped-record.ts');
	writeFileSync(
		file,
		String.raw`
 interface Keys<T>{ "\uD800":T; "\uDFFF":string; "face-\uD83D\uDCA1":number; self:Keys<T> }
 export function identity<T>(value:Keys<T>){return value}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/escaped-record.js'), 'utf8');
		const defs =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.ok(defs.includes('/** @return {T} */ get "\\ud800"()'), defs);
		assert.ok(
			defs.includes('/** @return {string} */ get "\\udfff"()'),
			defs
		);
		assert.ok(
			defs.includes('/** @return {number} */ get "face-💡"()'),
			defs
		);
	}
});

test('imported call signatures preserve nullable, compound and input recursion', async () => {
	const file = join(dir, 'recursive_calls.ts');
	writeFileSync(
		join(dir, 'recursive_types.d.ts'),
		`
export interface Start<T>{ (v:T):Middle<T[]> }
export interface Middle<T>{ ():End<T> }
export interface End<T>{ ():Start<T>; item:T }
export type Maybe<T>=(x:T)=>Maybe<T[]>|undefined
export type Group<T,U>=(x:T)=>Group<[T,U],U>
export type Visitor<T>=(x:T,next:Visitor<T[]>)=>T
export type Mixed<T>=(x:T,next:Mixed<T[]>|null)=>Mixed<T[]>|null
export type Stable<T,U>=(x:T)=>Stable<[U,U],U>
`
	);
	writeFileSync(
		file,
		`
import type {Start,Maybe,Group,Visitor,Mixed,Stable} from './recursive_types.js'
export function chain(f:Start<number>){return f(1)().item}
export function choose(f:Maybe<number>){return f(1)?.([2])}
export function first(f:Group<number,string>){return f(1)([1,'a'])}
export function use(f:Visitor<string>){return f}
export function visit(f:Visitor<string>,next:Visitor<string[]>){return f("hi",next)}
export function mixed(f:Mixed<number>){return f(1,null)?.([2],null)}
export function stable(f:Stable<number,string>){return f(1)}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/recursive_calls.js'),
			'utf8'
		);
		const defs =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.ok(js.includes('item: !Array<number>'), js);
		assert.ok(
			defs.includes('function(number): (!Function|undefined)'),
			defs
		);
		assert.ok(
			defs.includes('function(!Array<(string|number)>): !Function'),
			defs
		);
		assert.ok(defs.includes('function(string,!Function): string'), defs);
		assert.ok(
			defs.includes('function(!Array<string>,!Function): !Array<string>'),
			defs
		);
		assert.match(js, /function\(string,__ccType\$\d+\$\d+\): string/);
		assert.ok(
			defs.includes(
				'function(number,(!Function|null)): (!Function|null)'
			),
			defs
		);
		assert.match(
			defs,
			/@typedef \{function\(!Array<string>\): (__ccType\$\d+\$\d+)\} \*\/ var \1;/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const calls: unknown[] = [];
		const next = (x: unknown): unknown => {
			calls.push(x);
			return next;
		};
		assert.equal(
			mod.choose(() => undefined),
			undefined
		);
		assert.equal(mod.choose(next), next);
		assert.equal(mod.first(next), next);
		assert.equal(
			mod.visit((x: string) => x.toUpperCase(), next),
			'HI'
		);
		assert.deepEqual(calls, [1, [2], 1, [1, 'a']]);
	}
});

test('fixed scalar slots preserve each opaque sibling on growing callable fields', () => {
	const file = join(dir, 'opaque_sibling.ts');
	writeFileSync(
		file,
		`
 interface V<U>{value:U extends string?{label:string}:{count:number}}
 interface F<T,U>{(input:T):U;child:F<T[],string>;side:V<U>}
 export function inspect(f:F<number,boolean>){return f.side}
 `
	);
	const api = new API();
	try {
		const parsed = api.parseJsonConfigFileContent(
			{
				files: [file],
				compilerOptions: { types: [], strict: true, target: 'es2022' },
			},
			{ configDirectory: dir }
		);
		const snapshot = api.createSnapshot({
			createPrograms: [
				{
					rootFiles: parsed.fileNames,
					compilerOptions: parsed.options,
				},
			],
		});
		const [project] = snapshot.getProjects();
		assert.ok(project);
		const { program, checker } = project;
		const fn = program
			.getSourceFile(file)
			?.statements.find(isFunctionDeclaration);
		assert.ok(fn);
		const row = checker.getTypeAtLocation(fn.parameters[0]!);
		const growth = expandingRecord(row, checker, true);
		assert.ok(growth);
		const fields = new Set(
			growth.payloads.flatMap(type => {
				const value = checker.getTypeOfPropertyOfType(type, 'value');
				return value
					? checker
							.getPropertiesOfType(value)
							.map(field => field.name)
					: [];
			})
		);
		assert.deepEqual(fields, new Set(['count', 'label']));
	} finally {
		api.close();
	}
});

test('growing callable fields track parameters independently of the child shape', async () => {
	const file = join(dir, 'unmatched.ts');
	writeFileSync(
		file,
		`
interface A<T> { (arg:B<T[]>):number; child:A<T[]> }
interface B<T> { (arg:A<T[]>):number; child:B<T[]> }
interface Pair<T> {left:T;right:T}
interface Named<T> { (arg:Pair<T>):number; child:Named<T[]> }
interface Shift<T,U> { (arg:{first:T,other:U}):number; child:Shift<U,T[]> }
type Choice<T>=T extends string?{one:string}:{many:T}
interface Conditional<T>{(arg:Choice<T>):number;child:Conditional<T[]>}
export function take(f:A<number>, g:B<number[][]>){return f.child(g)}
export function named(f:Named<number>){return f.child({left:[1],right:[2]})}
export function shift(f?:Shift<number,string>){return f?.child({first:"v",other:[3]})}
export function inspect(f:Conditional<string>){return f.child({many:["ok"]})}
export function escape(f:A<number>, g:Shift<number,string>, h:Conditional<string>){return JSON.stringify([f,g,h])}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/unmatched.js'), 'utf8');
		assert.ok(
			js.includes('child: function(function(!Function): number): number'),
			js
		);
		assert.ok(
			js.includes(
				'function({first: string, other: !Array<number>}): number'
			),
			js
		);
		assert.ok(js.includes('function({many: !Array<string>}): number'), js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const owner = {
			child(g: () => number) {
				assert.equal(this, owner);
				return g();
			},
		};
		assert.equal(
			mod.take(owner, () => 5),
			5
		);
		assert.equal(mod.shift(), undefined);
		assert.equal(
			mod.shift({
				child: ({ first, other }: { first: string; other: number[] }) =>
					first.length + other[0]!,
			}),
			4
		);
		assert.equal(
			mod.named({ child: ({ left }: { left: number[] }) => left[0] }),
			1
		);
		assert.equal(
			mod.inspect({
				child: ({ many }: { many: string[] }) => many[0]?.length,
			}),
			2
		);
	}
});

test('recursive callable fields keep typed inputs and receivers through growing rows', async () => {
	const file = join(dir, 'callable_rows.ts');
	writeFileSync(
		file,
		`
interface Leaf<T>{(value:T):T;child:Leaf<T[]>}
export function read(f:Leaf<number>){return f.child([2])}
export function deep(f?:Leaf<number>){return f?.child.child([[3]])}
interface A<T>{(value:T):B<T[]>;child:B<T[]>;data:T}
interface B<T>{(value:T):A<T>;child:A<T>;data:T}
export function move(f:A<number>){return f.child([1]).child([[2]]).data}
interface Link<T>{(next:Link<T[]>):number;child:Link<T[]>}
export function link(f:Link<number>){return f(f.child)}
interface Wrapped<T,U>{(input:{key:T}):U;child:Wrapped<T[],string>}
export function wrapped(f:Wrapped<number,boolean>){return f.child({key:[2]})}
interface Finite<T,U>{(arg:T):T;child:Finite<U[],U>}
export function finite(f:Finite<number,string>){return f(7)}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/callable_rows.js'), 'utf8');
		assert.ok(
			js.includes('child: function(!Array<number>): !Array<number>'),
			js
		);
		assert.ok(js.includes('data: !Array<!Array<number>>'), js);
		assert.ok(
			js.includes('child: function({key: !Array<number>}): string'),
			js
		);
		assert.match(js, /function finite\(f\) \{ return f\(7\); \}/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const root = {
			child(value: unknown) {
				assert.equal(this, root);
				return value;
			},
		};
		assert.deepEqual(mod.read(root), [2]);
		assert.equal(mod.deep(), undefined);
		assert.deepEqual(mod.deep({ child: root }), [[3]]);
		assert.deepEqual(
			mod.move({ child: () => ({ child: () => ({ data: [[2]] }) }) }),
			[[2]]
		);
		assert.equal(
			mod.link(
				Object.assign((child: () => number) => child(), {
					child: () => 6,
				})
			),
			6
		);
	}
});

test('recursive callables retain concrete methods when type arguments grow or rotate', async () => {
	const file = join(dir, 'growing_call.ts');
	writeFileSync(
		file,
		`
interface Grow<T,U>{():Grow<T,U[]>;read(x:T):T}
function grow<T>(x:T):Grow<T,string>{throw Error()}
export function callgrow(x:number[]){return grow(x)().read(x)}
type Exp<T,U> = { (): Exp<T,U[]>; read(x:T):T}
function exp<T>(x:T):Exp<T,string>{throw Error()}
export function callexp(x:number[]){return exp(x)().read(x)}
interface Growing<T,U>{(x:U):Growing<T,U[]>;read(x:T):U}
export function opt(f?:Growing<boolean,number>){return f?.(1).read(true)}
export function bracket(f:Growing<boolean,number>){return f(1)['read'](true)}
export function read(f:Growing<boolean,number>){return f(1)([2]).read(true)[0][0].toFixed()}
type Expand<T> = (x:T)=>Expand<T[]>
export function apply(f:Expand<string>){return f('a')(['b'])([['c']])}
interface Shrink<T>{():T}
export function finite(f:Shrink<Shrink<Shrink<number>>>){return f()()()}
interface A<T> { (n:T):B<T[]>; value:T }
interface B<T> { (n:T):A<T>; value:T }
export function test(f:A<string>){return f('a')(['b'])(['c']).value[0][0].toUpperCase()}
interface R<A,B>{ (a:A):R<B,A[]>;read():B}
export function flip(x:R<number,string>){return x(1)('a')([3]).read()[0][0].toFixed()}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/growing_call.js'), 'utf8');
		const defs =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(
			defs,
			/@typedef \{function\(\): (__ccType\$\d+\$\d+)\} \*\/ var \1;/
		);
		assert.match(js, /read: function\(boolean\): !Array<!Array<number>>/);
		assert.match(js, /value: !Array<!Array<string>>/);
		assert.ok(
			js.includes('function(): function(): function(): number'),
			js
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const calls: unknown[] = [];
		const next = Object.assign(
			(v: unknown): unknown => {
				calls.push(v);
				return next;
			},
			{ read: () => [[42]], value: [['ab']] }
		);
		assert.equal(mod.opt(), undefined);
		assert.deepEqual(mod.opt(next), [[42]]);
		assert.deepEqual(mod.bracket(next), [[42]]);
		assert.deepEqual(calls.splice(0), [1, 1]);
		assert.equal(mod.read(next), '42');
		assert.equal(mod.flip(next), '42');
		assert.equal(mod.test(next), 'AB');
		assert.deepEqual(calls, [1, [2], 1, 'a', [3], 'a', ['b'], ['c']]);
		assert.equal(
			mod.finite(() => () => () => 7),
			7
		);
	}
});

test('widened indexed types survive returned callbacks and containers', async () => {
	const file = join(dir, 'nested_indexes.ts');
	writeFileSync(
		file,
		`
export function build<T extends readonly unknown[]>(x:T):(v:T[number])=>T[number]{return y=>x.length?x[0]:y}
export function f<T extends {left:unknown,right:unknown}>(x:T):(v:T['left'|'right'])=>T['left'|'right']{return y=>x.left??y}
type Pair={left:number|string;right:number}
export function array(a:number[]){return build<(number|string)[]>(a)('hi')}
export function fields(a:{left:number,right:number}){return f<Pair>(a)('hi')}
type Choice = number|string
type Call<V>=(arg:V)=>V
type Out<T extends readonly unknown[]>={get:Call<T[number]>}
function row<T extends readonly unknown[]>(x:T):Out<T>{return {get:y=>x.length?x[0]:y}}
function plain<T extends readonly unknown[]>(x:T){return {get:(v:T[number]):T[number]=>x.length?x[0]:v}}
function listOf<T extends readonly unknown[]>(x:T):Call<T[number]>[]{return [v=>x.length?x[0]:v]}
export function run(a:number[]){return [row<Choice[]>(a).get('a'),plain<Choice[]>(a).get('b'),listOf<Choice[]>(a)[0]('c')]}
function independent<T>(v:T){return {value:v,get<A extends readonly unknown[]>(a:A):A[number]{return a[0]}}}
export function unrelated(){return independent(2).value}
interface Holder<A extends readonly unknown[]> {read:Call<A[number]>}
function hold<A extends readonly unknown[]>(x:A):Holder<A>{return {read:y=>x.length?x[0]:y}}
function tuple<A extends readonly unknown[]>(x:A):[Call<A[number]>,string]{return [y=>x.length?x[0]:y,'ok']}
export function boxed(a:number[]){const pair=tuple<Choice[]>(a);return [hold<Choice[]>(a).read('a'),pair[0]('b')]}
interface Both<A extends readonly unknown[],B>{read(v:A[number]):A[number];other:B}
function mixed<T extends readonly unknown[]>(x:T):{left:Both<number[],T>,right:Both<T,number[]>}{throw Error()}
export function positioned(a:number[]){return mixed<Choice[]>(a).right.read('hi')}
type Branch<T extends readonly unknown[], U>={read(v:U extends string ? T[number] : number):number}
function conditional<T extends readonly unknown[]>(x:T):{a:Branch<T,boolean>,b:Branch<T,string>}{throw Error()}
export function selected(a:number[]){return conditional<Choice[]>(a).b.read('hi')}
type Chain<T> = [T, Chain<T[]>]
function chain<T>(x:T):Chain<T>{throw Error()}
type Link<T> = {value:T,next:Link<T[]>}
function link<T>(x:T):Link<T>{throw Error()}
export function test(x:number){return [chain(x)[0],link(x).value]}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/nested_indexes.js'), 'utf8');
		assert.match(
			js,
			/function\(!Array<\(string\|number\)>\): function\(\(string\|number\)\): \(string\|number\)/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.ok(js.includes('return independent(2).'), js);
		assert.equal(mod.unrelated(), 2);
		assert.match(js, /\*\/\s*\(hold\)\)\(a\)/);
		assert.match(
			js,
			/@type \{!Array<function\(\(string\|number\)\): \(string\|number\)>\}/
		);
		assert.deepEqual(mod.boxed([]), ['a', 'b']);
		assert.deepEqual(mod.boxed([4]), [4, 4]);
		assert.match(js, /\*\/\s*\(mixed\)\)\(a\)/);
		assert.match(js, /\*\/\s*\(conditional\)\)\(a\)/);
		assert.equal(mod.array([]), 'hi');
		assert.equal(mod.fields({ left: 4, right: 2 }), 4);
		assert.deepEqual(mod.run([]), ['a', 'b', 'c']);
		assert.deepEqual(mod.run([7]), [7, 7, 7]);
	}
});

test('indexed returns respect widened inputs and resolved conditional branches', async () => {
	const file = join(dir, 'wide_index.ts');
	writeFileSync(
		file,
		`
type Choice = string | number[]
type Pair = {left:Choice,right:Choice}
function get<T extends readonly unknown[]>(values:T):T[number]{return values[0]}
function pick<T extends {left:unknown,right:unknown}>(values:T,b:boolean):T['left'|'right'] {return b ? values.left : values.right}
export function explicit(values:number[][]){
 const v=get<Choice[]>(values)
 return typeof v==='string'?v.toUpperCase():v[0].toFixed()
}
export function picked(values:{left:number[],right:number[]}){
 const v=pick<Pair>(values,false)
 return typeof v==='string'?v.toUpperCase():v[0].toFixed()
}
export function inferred(values:number[][]){
 const wide: Choice[]=values
 const v=get(wide)
 return typeof v==='string'?v.toUpperCase():v[0].toFixed()
}
export function alias(values:number[][]){
 const read=get<Choice[]>
 const v=read(values)
 return typeof v==='string'?v.toUpperCase():v[0].toFixed()
}
export function fixed(values:number[][]){
 const read:(values:Choice[])=>Choice=get
 return read(values)
}
export function optional(values:number[][],present:boolean){
 const read=present?get:undefined
 return read?.<Choice[]>(values)
}
function consume<T extends readonly unknown[]>(values:T,item:T[number]){return true}
export function input(values:number[][]){return consume<Choice[]>(values,'ok')}
type Reader=(v:Choice[])=>Choice
export function methodAlias(values:number[][]){
 const obj={get}
 const read:Reader=obj.get
 const v=read(values)
 return typeof v==='string'?v.toUpperCase():v[0].toFixed()
}
export function assertedAlias(values:number[][]){
 const read=get as Reader
 const v=read(values)
 return typeof v==='string'?v.toUpperCase():v[0].toFixed()
}
export function members(values:number[][]){
 const obj:{get:Reader}={get};
 const raw={get};
 const {get:read}:{get:Reader}=raw;
 return [obj.get(values),read(values)]
}
type Tagged=Pair & {kind:unknown}
function branch<T extends Tagged>(v:T):T extends {kind:string}?T['left'|'right']:boolean{throw Error()}
export function closed(v:{kind:string,left:number[],right:number[]}):boolean{return branch<Tagged>(v)}
export function spread(values:{left:number[],right:number[]}){
 const v=pick<Pair>(values,...[true] as const)
 return typeof v==='string'?v.toUpperCase():v[0].toFixed()
}
export function onObject(v:{kind:string,left:number[],right:number[]},ok:boolean){
 const obj=ok?{read:branch}:undefined
 return obj?.read<Tagged>(v)
}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/wide_index.js'), 'utf8');
		assert.match(js, /templateTypeOf\(Part0,0\)/);
		assert.match(
			js,
			/mapunion\(T, \(Part0\) => union\(propType\("left", Part0\), propType\("right", Part0\)\)\)/
		);
		assert.equal(
			js.match(
				/@type \{function\(!Array<\(string\|!Array<number>\)>\): \(string\|!Array<number>\)\}/g
			)?.length,
			7,
			js
		);
		assert.match(js, /\): boolean\} \*\/\s*\(branch\)\)/);
		assert.match(js, /\(read\)\)\?\.\(values\)/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.spread({ left: [7], right: [5] }), '7');
		assert.match(js, /\(pick\)\)\(values, \.\.\.\[true\]\)/);
		assert.match(js, /@param \{\?\} item/);
		assert.equal(mod.input([[3]]), true);
		assert.equal(mod.methodAlias([[3]]), '3');
		assert.equal(mod.assertedAlias([[4]]), '4');
		assert.deepEqual(mod.members([[2]]), [[2], [2]]);
		assert.match(js, /\(obj\)\)\.[^(]+\(values\)/);
		assert.equal(mod.explicit([[2]]), '2');
		assert.equal(mod.picked({ left: [1], right: [3] }), '3');
		assert.match(js, /\(obj\)\)\?\./);
		assert.equal(
			mod.onObject({ kind: 'yes', left: [], right: [] }, false),
			undefined
		);
		assert.equal(mod.optional([], false), undefined);
		assert.deepEqual(mod.optional([[2]], true), [2]);
	}
});

test('Closure distributes conditional results over primitive template arguments', async () => {
	const js = await emit(`
	type PickKind<V> = V extends number ? string[] : V extends string ? number[] : boolean;
	export function classify<Member>(v:Member):PickKind<Member>{throw Error()}
	export function narrow<T>(v:T):T extends string ? T : number{throw Error()}
	export function literal<T>(v:T):T extends "red" ? boolean : number{throw Error()}
	export function tupleGuard<T>(v:T):[T] extends [string]?boolean:number{throw Error()}
	`);
	assert.match(
		js,
		/mapunion\(Member, \(Member_\) => cond\(isUnknown\(Member_\)/
	);
	assert.match(
		js,
		/cond\(sub\(Member_, "number"\), typeExpr\("!Array<string>"\), cond\(sub\(Member_, "string"\), typeExpr\("!Array<number>"\), typeExpr\("boolean"\)\)\)/
	);
	assert.match(
		js,
		/cond\(sub\(Member, "string"\), Member, typeExpr\("number"\)\)/
	);
	// Literal equality and tuple-wrapped tests do not distribute over
	// the primitive types Closure sees at a call site.
	assert.equal(js.match(/mapunion\(/g)?.length, 2, js);
});

test('Closure follows proven conditional branches through generic containers', async () => {
	const js = await emit(`
	export function nested<T extends {count:number}>(v:T):T extends {count:number}?T['count'][]:never{throw Error()}
	export function same<T extends {kind:string}>(v:T):T extends {kind:string} ? T : never{throw Error()}
	`);
	assert.match(js, /@return \{!Array<__ccProjection\$\d+>\}/);
	assert.match(
		js,
		/:= mapunion\(T, \(Part0\) => propType\("count", Part0\)\) =:/
	);
	assert.match(js, /@return \{T\}\s*\*\/\s*export function same/);
});

test('generic filters retain the surviving template in records and functions', async () => {
	const js = await emit(`
	type Stored<K> = K extends (...args:any[])=>unknown ? never : K
	interface Store<K>{value:Stored<K>}
	export function get<K>(x:Store<K>):Stored<K>{return x.value}
	export function choose<T,A,B>(v:T,a:A,b:B):T extends number?A:B{throw Error()}
	`);
	assert.match(js, /@type \{K\} \*\/ this\.value/);
	assert.match(js, /@return \{K\}/);
	assert.match(js, /cond\(sub\(Member, "number"\), A, B\)/);
});

test('deferred tuple lengths keep the element type from the enclosing conditional', async () => {
	const js = await emit(`
	type Repeat<T,N extends number,A extends unknown[]> = A['length'] extends N ? A : Repeat<T,N,[T,...A]>;
	type Sized<T,N extends number> = N extends N ? number extends N ? T[] : Repeat<T,N,[]> : never;
	export function point<N extends number>(v:Sized<[number],N>):Sized<[number],N>{return v}
	`);
	assert.match(js, /@param \{!Array<!Array<number>>\} v/);
	assert.match(js, /@return \{!Array<!Array<number>>\}/);
});

test('primitive bounds preserve the independent template of returned callbacks', async () => {
	const js = await emit(`
 type Packed<W,H>=<R>(visit:(width:W,height:H,values:number[])=>R)=>R;
 export function pack<W extends number,H extends number>(width:W,height:H):Packed<W,H>{return f=>f(width,height,[])}
 export function opaque<W,H>(width:W,height:H):Packed<W,H>{return f=>f(width,height,[])}
 export function same<T extends string>(v:T):T extends string?T:never{throw Error()}
 `);
	assert.match(
		js,
		/@param \{number\} width\s*\* @param \{number\} height\s*\* @return \{typeof __ccType\$/
	);
	assert.match(
		js,
		/@template R @param \{function\(number,number,!Array<number>\): R\} arg0 @return \{R\}/
	);
	assert.match(
		js,
		/@return \{function\(function\(W,H,!Array<number>\): \?\): \?\}/
	);
	assert.match(js, /@param \{string\} v\s*\* @return \{string\}/);
});

test('namespace aliases forward plain templates but retain positional and member casts', async () => {
	const lib = join(dir, 'iter_source.ts');
	writeFileSync(
		lib,
		`
 export function* map<I,O>(i:Iterable<I>,f:(i:I)=>O):Iterable<O>{for(const x of i)yield f(x)}
 export function tail<T,U>(x:[T,U]):U{return x[1]}
 `
	);
	const file = join(dir, 'iter_import.ts');
	writeFileSync(
		file,
		`
 import * as functional from './iter_source.js'
 export const map=functional.map
 const other=map,tail=functional.tail
 export function forward<A,B>(a:Iterable<A>,f:(a:A)=>B){return map(a,f)}
 export function alias<A,B>(a:Iterable<A>,f:(a:A)=>B){return other(a,f)}
 export function concrete(a:Iterable<string>){return map(a,s=>s.length)}
 export function position<T,U>(x:[T,U]){return tail(x)}
 export function method<A,B>(obj:{apply:<I,O>(i:I,f:(i:I)=>O)=>O},a:A,f:(a:A)=>B){const apply=obj.apply;return apply(a,f)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([lib, file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/iter_import.js'), 'utf8');
		const library = readFileSync(
			join(dir, 'modules/iter_source.js'),
			'utf8'
		);
		assert.match(
			library,
			/@template I, O[\s\S]*@param \{function\(I\): O\} f/
		);
		assert.match(js, /function forward\(a, f\).*return map\(a, f\)/);
		assert.match(js, /function alias\(a, f\).*return other\(a, f\)/);
		assert.match(js, /function concrete\(a\).*@type .*\(map\)/);
		assert.match(js, /function position\(x\).*@type .*\(tail\)/);
		assert.match(js, /function method\(obj, a, f\).*@type .*\(apply\)/);
	}
});

test('generic record overloads preserve fallback values only for matching optional signatures', async () => {
	const js = await emit(`
 interface Store<K,V>{
   read<D>(key:K,other:D):V|D;
   read(key:K):V|undefined;
   first():V|undefined;
   first<F>(fallback:F):V|F;
   different(key:number):V|undefined;
   different<D>(key:string,fallback:D):V|D;
   incompatible(key:K):V|null;
   incompatible<D>(key:K,fallback:D):V|D;
 }
 export function get(store:Store<string,number>){return store.read('k',false)}
 `);
	assert.match(
		js,
		/@template D @param \{K\} arg0 @param \{D=\} arg1 @return \{\((D\|V|V\|D)\)\} \*\/ __ccType\$\d+\$\d+\.prototype\.read/
	);
	assert.match(js, /@template F @param \{F=\} arg0 .*\.prototype\.first/);
	assert.doesNotMatch(js, /\.prototype\.(different|incompatible)/);
});

test('omitted overload arguments use the checker result without breaking optional chains', async () => {
	const path = join(dir, 'omitted.ts');
	writeFileSync(
		path,
		`
 interface Store<V> {
    read<D>(name:string,fallback:D):V|D;
    read(name:string):V|undefined;
 }
 export function get(store:Store<number>){
    const result=store.read("a");
    return [result,store.read("b",false)];
 }
 export function chained(store?: Store<number>){return store?.read("a")?.toFixed()}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([path], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/omitted.js'), 'utf8');
		assert.match(
			js,
			/const result = \/\*\* @type \{\(undefined\|number\)\} \*\/ \(store\.read\("a"\)\)/
		);
		assert.match(js, /return \[result, store\.read\("b", false\)\]/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.chained(undefined), undefined);
		const received: number[] = [];
		const store = {
			read(...args: unknown[]) {
				received.push(args.length);
				return args[1] ?? 17;
			},
		};
		assert.deepEqual(mod.get(store), [17, false]);
		assert.deepEqual(received, [1, 2]);
	}
});

test('specializes only direct calls to an otherwise erased local callback template', async () => {
	const js = await emit(`
type Result<T,E> = <R>(err:(v:E)=>R,ok:(v:T)=>R)=>R;
export function fold<T,E,S>(result: Result<T,E>, a:(v:E)=>S,b:(v:T)=>S){return result(a,b)}
export function twice<T,E>(result: Result<T,E>){return [result(()=>true,()=>false),result(()=>false,()=>true)]}
export function mixed<T,E>(result: Result<T,E>){return [result(()=>true,()=>false),result(()=>1,()=>2)]}
export function pass<T,E>(result: Result<T,E>){const alias=result;return [alias,result(()=>true,()=>false)]}
export function nested<T,E>(result: Result<T,E>){return <A>(n:A)=>result(()=>n,()=>n)}
export function escape<T,E>(result: Result<T,E>){return [arguments[0],result(()=>true,()=>false)]}
export function dynamic<T,E>(result: Result<T,E>){eval('result');return result(()=>true,()=>false)}
export function independent(result:<X>(v:X)=>X){return result(1)}
`);
	const unknown = 'function(function(E): ?,function(T): ?): ?';
	const params = [...js.matchAll(/@param \{(.+)\} result/g)].map(m => m[1]);
	assert.deepEqual(params.slice(0, -1), [
		'function(function(E): S,function(T): S): S',
		'function(function(E): boolean,function(T): boolean): boolean',
		unknown,
		unknown,
		unknown,
		unknown,
		unknown,
	]);
	assert.match(params.at(-1)!, /^typeof __ccType/);
});

test('distinguishes same-named local callback templates from outer captures', async () => {
	const js = await emit(`
type Result<T,E> = <R>(err:(v:E)=>R,ok:(v:T)=>R)=>R;
export function shadow<R,E>(result: Result<R,E>){return result}
`);
	assert.match(
		js,
		/@param \{function\(function\(E\): \?,function\(R\): \?\): \?\} result/
	);
	assert.match(
		js,
		/@return \{function\(function\(E\): \?,function\(R\): \?\): \?\}/
	);
});

test('class fields retain types and parameter property locations after emit', async () => {
	const file = join(dir, 'fields.ts');
	const source = `export class Pair<T> {
 count=1;
 constructor(public first:T, readonly second:number=2) {}
 }`;
	writeFileSync(file, source);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const output = join(dir, 'modules/fields.js');
		const js = readFileSync(output, 'utf8');
		assert.match(js, /@type \{number\} \*\/ count = 1;/);
		assert.match(js, /@type \{T\} \*\/ first;/);
		assert.match(js, /@type \{number\} \*\/ second;/);
		const lines = js.split('\n');
		await SourceMapConsumer.with(
			readFileSync(output + '.map', 'utf8'),
			null,
			consumer => {
				for (const key of ['first', 'second']) {
					const line = lines.findIndex(l => l.endsWith(key + ';'));
					const column = lines[line]!.indexOf(key);
					for (const length of [0, key.length]) {
						const mapped = consumer.originalPositionFor({
							line: line + 1,
							column: column + length,
						});
						assert.equal(mapped.line, 3);
						assert.equal(
							mapped.column,
							source.split('\n')[2]!.indexOf(key) + length
						);
					}
				}
			}
		);
	}
});

test('indirect constrained callbacks keep each resolved result across aliases and optional calls', async () => {
	const file = join(dir, 'indirect.ts');
	writeFileSync(
		file,
		`
function project<T extends {value:number}>(v:T):T{return v}
function factory(){return project}
export function direct(){const f=project;return f({value:1,tag:"ok"}).tag}
export function conditional(ok:boolean){const f=ok?factory():undefined;return f?.({value:2,other:true}).other}
export function variable(){let f=factory();return f({value:3,n:4}).n}
export function higher(f:typeof project){return f({value:4,extra:"yes"}).extra}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/indirect.js'), 'utf8');
		for (const field of [
			'tag: string',
			'other: boolean',
			'n: number',
			'extra: string',
		])
			assert.ok(
				js.includes('function({value: number, ' + field + '})'),
				js
			);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.direct(), 'ok');
		assert.equal(mod.conditional(false), undefined);
		assert.equal(mod.conditional(true), true);
		assert.equal(mod.variable(), 4);
		assert.equal(
			mod.higher((v: unknown) => v),
			'yes'
		);
	}
});

test('returned overloads retain their selected receiver, shadowed template and spread input', async () => {
	const file = join(dir, 'overload_factory.ts');
	writeFileSync(
		file,
		`
interface Fn<T>{
 <T extends {value:number}>(x:T):T
 (x:string):string
 (x:T,y:T):T
}
export function one<T>(f:()=>Fn<T>,x:T){return f()({value:1,tag:x}).tag}
export function many(f:()=>Fn<number>){return f()(1,2)}
export function opt<T>(f?:()=>Fn<T>){return f?.()({value:2,tag:true}).tag}
export function copy(f:()=>Fn<number>,v:{value:number}){const row={...v,extra:true};const g=f();return g(row).extra}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/overload_factory.js'),
			'utf8'
		);
		assert.match(
			js,
			/function\(\{value: number, tag: T\}\): \{value: number, tag: T\}/
		);
		assert.match(js, /function\(number,number\): number/);
		assert.match(
			js,
			/function\(\{value: number, tag: boolean\}\): \{tag: \(undefined\|boolean\)\}/
		);
		assert.match(
			js,
			/@type \{\{value: number, extra: boolean\}\} \*\/\(row\)/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		let calls = 0;
		const make = () => {
			calls++;
			return (x: unknown) => x;
		};
		assert.equal(mod.one(make, 'ok'), 'ok');
		assert.equal(mod.many(make), 1);
		assert.equal(mod.opt(), undefined);
		assert.equal(mod.opt(make), true);
		assert.equal(mod.copy(make, { value: 3 }), true);
		assert.equal(calls, 4);
	}
});

test('readonly library collection reads keep optional receivers and nullable fields', async () => {
	const file = join(dir, 'collections.ts');
	writeFileSync(
		file,
		`
export function listen(el:HTMLElement){el.addEventListener('touchstart',e=>e.touches)}
export function changed(e:TouchEvent){const list=e.changedTouches;return list}
export function target(e?:TouchEvent){return e?.targetTouches}
export function files(el:HTMLInputElement){return el.files}
export function user(el:{readonly touches:TouchList}){return el.touches}
export function styles(d:Document){return d.styleSheets}
export function children(d:HTMLElement){return d.children}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/collections.js'), 'utf8');
		assert.match(js, /touches: !TouchList\}\} \*\/\(e\)\)\.touches/);
		assert.match(js, /changedTouches: !TouchList/);
		assert.match(js, /targetTouches: !TouchList\}\|undefined/);
		assert.match(js, /children: !HTMLCollection/);
		assert.match(js, /styleSheets: !StyleSheetList/);
		assert.match(js, /return el\.files;/);
		assert.match(js, /return el\.touches;/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		let reads = 0;
		const list = { length: 3 };
		assert.equal(mod.target(), undefined);
		assert.equal(
			mod.target({
				get targetTouches() {
					reads++;
					return list;
				},
			}),
			list
		);
		assert.equal(reads, 1);
	}
});

test('library callback inputs follow the event key without wrapping the listener', async () => {
	const file = join(dir, 'keyed_listener.ts');
	writeFileSync(
		file,
		`
export function click(el:HTMLElement,fn:(e:MouseEvent)=>void){el.addEventListener("click",fn);el.removeEventListener("click",fn)}
export function key(el:HTMLInputElement){el.addEventListener('keydown',function(e){this.value=e.key},{once:true})}
export function focus(el?:HTMLElement){el?.addEventListener("focus",e=>e.preventDefault())}
export function loose(el:HTMLElement,k:string){el.addEventListener(k,e=>e.preventDefault())}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/keyed_listener.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(all, /function\(this:HTMLInputElement,!KeyboardEvent\)/);
		assert.match(all, /function\(this:HTMLElement,!FocusEvent\)/);
		assert.match(js, /removeEventListener: function\(string,/);
		assert.match(js, /function loose\(el, k\) \{ el\.addEventListener\(k,/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const listener = () => undefined;
		const el = {
			value: '',
			addEventListener(
				type: string,
				fn: (e: { key: string }) => void,
				options?: { once: boolean }
			) {
				if (type === 'click') assert.equal(fn, listener);
				else {
					assert.equal(options?.once, true);
					fn.call(this, { key: 'Enter' });
				}
			},
			removeEventListener(
				_type: string,
				fn: (e: { key: string }) => void
			) {
				assert.equal(fn, listener);
			},
		};
		mod.click(el, listener);
		mod.key(el);
		mod.focus();
		assert.equal(el.value, 'Enter');
	}
});

test('library overloads preserve the selected indexed element and nullable result', async () => {
	const file = join(dir, 'indexed_lookup.ts');
	writeFileSync(
		file,
		`
export function read(d:Document){return d.querySelector("input")?.value}
export function list(d:Document){return d.querySelectorAll("input")[0]?.checked}
export function maybe(d?:Document){return d?.querySelector("textarea")?.value}
export function nearest(el:Element){return el.closest("form")?.action}
export function typed(d:Document){return d.querySelector<HTMLSelectElement>(".field")?.selectedIndex}
export function dynamic(d:Document,q:string){return d.querySelector(q)?.id}
export function create(d:Document,q:string){return d.createElement(q)}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/indexed_lookup.js'), 'utf8');
		assert.match(js, /@type \{\(null\|!HTMLInputElement\)\}/);
		assert.match(
			js,
			/querySelectorAll: function\(string\): !IObject<number, !HTMLInputElement>/
		);
		assert.match(js, /@type \{\(null\|!HTMLFormElement\)\}/);
		assert.match(js, /@type \{\(null\|!HTMLSelectElement\)\}/);
		assert.match(js, /return d\.querySelector\(q\)\?\.id/);
		assert.match(
			js,
			/function create\(d, q\).*@type \{!HTMLElement\}.*d\.createElement\(q\)/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const receiver = {
			querySelector(tag: string) {
				assert.equal(this, receiver);
				return tag === 'input' ? { value: 'hi' } : null;
			},
		};
		assert.equal(mod.read(receiver), 'hi');
		assert.equal(mod.maybe(), undefined);
		assert.equal(mod.maybe(receiver), undefined);
	}
});

test('plain method calls select user overloads even on augmented library interfaces', async () => {
	const file = join(dir, 'plain_overloads.ts');
	writeFileSync(
		file,
		`
declare global {interface URLSearchParams {get(key:number):number}}
interface Reader {read(value:number):number;read(value:string):string}
export function invoke(x:Reader){return x.read(15)}
export function text(x:Reader){return x.read("ok")}
export function added(x:URLSearchParams){return x.get(3)}
export function nativeRead(x:URLSearchParams){return x.get("key")}
export function mixed(x:URLSearchParams & {get(key:boolean):boolean}){return x.get(true)}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/plain_overloads.js'),
			'utf8'
		);
		assert.match(js, /read: function\(number\): number/);
		assert.match(js, /read: function\(string\): string/);
		assert.match(js, /get: function\(number\): number/);
		assert.match(js, /get: function\(boolean\): boolean/);
		assert.match(js, /return x\.get\("key"\)/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const x = {
			read(v: unknown) {
				assert.equal(this, x);
				return v;
			},
		};
		assert.equal(mod.invoke(x), 15);
		assert.equal(mod.text(x), 'ok');
	}
});

test('overloaded methods retain explicit receivers and optional argument checks', async () => {
	const file = join(dir, 'optional_methods.ts');
	writeFileSync(
		file,
		`
interface Reader {
 offset:number
 read(this:Reader,value:number):number
 read(this:Reader,value:string):string
 item(this:Reader,value:{offset:number}):number
 item(this:Reader,value:string):string
 maybe?:{(this:Reader,value:number):number;(this:Reader,value:string):string}
}
export function direct(x:Reader){return x.read(3)}
export function optional(x?:Reader){return x?.read(4)}
export function both(x?:Reader){return x?.maybe?.(5)}
export function narrowed(x?:Reader){return x?.item(x)}
export function copy(x:Reader){return x.item({...x,offset:8})}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/optional_methods.js'),
			'utf8'
		);
		assert.match(js, /read: function\(this:[^\n]+,number\): number\}/);
		assert.match(
			js,
			/maybe: \(function\(this:[^\n]+,number\): \(undefined\|number\)/
		);
		assert.match(js, /\?\.item\(\( \/\*\* @type/);
		assert.match(js, /\.item\(\( \/\*\* @type/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const x = {
			offset: 10,
			read(n: number) {
				return this.offset + n;
			},
			maybe(n: number) {
				return this.offset + n;
			},
			item(y: { offset: number }) {
				return this.offset + y.offset;
			},
		};
		assert.deepEqual(
			[
				mod.direct(x),
				mod.optional(x),
				mod.optional(),
				mod.both(x),
				mod.both(),
				mod.both({ ...x, maybe: undefined }),
				mod.narrowed(x),
				mod.copy(x),
			],
			[13, 14, undefined, 15, undefined, undefined, 20, 18]
		);
	}
});

test('instantiated factory results keep fresh callback templates across calls', async () => {
	const path = join(dir, 'factory.ts');
	writeFileSync(
		path,
		`
type Result<T,E>=<R>(error:(value:E)=>R,ok:(value:T)=>R)=>R;
export function good<T>(value:T): Result<T,string> {return (a,b)=>b(value)}
export function enclosed<T>(value:T){return good(value)}
export const first=good(5);
export const answer=first(x=>x.length,n=>n+1);
export const next=first(s=>s,n=>String(n));
export const direct=good(5)(x=>x.length,n=>n+1);
export function optional(make?:typeof good){return make?.(5)(x=>x.length,n=>n+1)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([path], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/factory.js'), 'utf8');
		assert.match(js, /return good\(value\);/);
		assert.equal(
			[
				...js.matchAll(
					/@type \{typeof __ccType\$\d+\$\d+\} \*\/ \(good\(5\)\)/g
				),
			].length,
			2
		);
		assert.match(
			mode === 'remix'
				? readFileSync(join(dir, 'manifest.json'), 'utf8')
				: js,
			/@template R @param \{function\(string\): R\} arg0 @param \{function\(number\): R\} arg1 @return \{R\}/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			[mod.answer, mod.next, mod.direct, mod.optional(undefined)],
			[6, '5', 6, undefined]
		);
	}
});

test('follows single-use generic callbacks through immutable arrow parameters', async () => {
	const js = await emit(`
type Choice<T,E> = <R>(left:(e:E)=>R,right:(v:T)=>R)=>R;
const fold=<T,E,R>(choice:Choice<T,E>,left:(e:E)=>R,right:(v:T)=>R)=>choice(left,right);
const relay=<E,T,A>(choice:Choice<T,E>,left:(e:E)=>A,right:(v:T)=>A)=>fold(choice,left,right);
export function check<X,Y>(input:Choice<X,Y>){return relay(input,()=>false,()=>true)}
export function extract<X,Y>(input:Choice<X,Y>){return relay<Y,X,X>(input,e=>{throw e},x=>x)}
export function mixed<X,Y>(input:Choice<X,Y>){return [relay(input,()=>false,()=>true),input(()=>1,()=>2)]}
let mutable=fold;
export function indirect<X,Y>(input:Choice<X,Y>){return mutable(input,()=>false,()=>true)}
const loop=<X,Y>(input:Choice<X,Y>):boolean=>loop(input);
export function recursive<X,Y>(input:Choice<X,Y>){return loop(input)}
const pass=<T,E>(choice:Choice<T,E>)=>choice;
export function escaping<X,Y>(input:Choice<X,Y>){return pass(input)}
`);
	const unknown = 'function(function(Y): ?,function(X): ?): ?';
	assert.deepEqual(
		[...js.matchAll(/@param \{([^\n]+?)\} input/g)].map(m => m[1]),
		[
			'function(function(Y): boolean,function(X): boolean): boolean',
			'function(function(Y): X,function(X): X): X',
			unknown,
			unknown,
			unknown,
			unknown,
		]
	);
});

test('mapped intersections keep instantiated fields when a concrete row replaces the index signature', async () => {
	const file = join(dir, 'mapped_errors.ts');
	writeFileSync(
		file,
		`
 type Errors<T extends Record<string,unknown>> = { [P in keyof T]?:{message?:string} } & { root?: { code:number } };
 type Fields={account:string;notes?:string};
 type Nested<T extends Record<string,unknown>> = { [P in keyof T]?: number } & {next?:Nested<{wrapped:T}>};
 export function read(e:Errors<Fields>){return e.account?.message}
 export function dynamic(e:Errors<Record<string,string>>){return e['abc']?.message}
 export function nested(e:Nested<{count:number}>){return e.next?.wrapped}
 type Form<T extends Record<string,unknown>> = { [K in keyof T]:T[K] } & {root?:string};
 export function inner(f:Form<{code:Form<{a:number}>}>){return f.code.a}
 type Wrapper<T>={value:T};
 type Chain<T>=[Chain<T[]>];
 export function inline(e:Form<Wrapper<{inner:Form<Wrapper<boolean>>;chain:Chain<boolean>}>>){return e.value.inner.value}
 export function maybe(e:Form<Wrapper<Form<Wrapper<number>>|undefined>>){return e.value?.value}
 export function repeated(e:Form<Wrapper<Form<Wrapper<Form<Wrapper<string>>>>>>){return e.value.value.value}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/mapped_errors.js'), 'utf8');
		assert.ok(
			js.includes(
				'@param {{value: {inner: {value: boolean, root: (undefined|string)}, chain:'
			)
		);
		assert.ok(
			js.includes('@param {{code: {a: number, root: (undefined|string)}')
		);
		assert.ok(
			js.includes(
				'@param {{value: (undefined|{value: number, root: (undefined|string)}'
			)
		);
		assert.ok(
			js.includes(
				'@param {{value: {value: {value: string, root: (undefined|string)}'
			)
		);
		assert.match(
			js,
			/@param \{\{account: \(undefined\|\{message: \(undefined\|string\)\}\), notes: .*root: \(undefined\|\{code: number\}\)/
		);
		assert.match(
			js,
			/@param \{!__ccType\$\d+\$\d+<!Object<string, string>>\} e/
		);
		assert.match(
			js,
			/@param \{\{count: \(undefined\|number\), next: \(undefined\|\{wrapped: \(undefined\|number\), next: \(undefined\|!__ccType\$\d+\$\d+</
		);
	}
});

test('Closure records specialize indexed and inferred fields at each use', async () => {
	const js = await emit(`
	type Value<T> = T extends {data:{value:infer R}} ? R : unknown
	interface Box<V,M extends {value:V} = {value:V}> {
		data:M
		direct:M['value']
		inferred:Value<this>
		lookup():M['value']
	}
	export function read(a:Box<number|string,{value:number}>, b:Box<string>):number {
		return a.direct + a.inferred + a.lookup() + b.direct.length
	}
	`);
	assert.match(
		js,
		/\{value: number\}, number, number, function\(\): number>\} a/
	);
	assert.match(
		js,
		/\{value: string\}, string, string, function\(\): string>\} b/
	);
	assert.match(js, /@type \{__ccMember\$0\} \*\/ this\.direct/);
	assert.match(js, /@type \{__ccMember\$1\} \*\/ this\.inferred/);
	assert.match(js, /@type \{__ccMember\$2\} \*\/ this\.lookup/);
});

test('Closure record projections distinguish finite nesting from growing recursion', async () => {
	const js = await emit(`
	interface Box<M extends {value:unknown}> { data:M['value'] }
	interface Nest<T extends {value:unknown}> {value:Box<T>}
	interface Grow<T> {value:Box<Grow<T[]>>}
	type Nested = Box<Nest<Nest<{value:number}>>>
	export function read(a:Nested,b:Box<Grow<number>>){return a.data.data.data}
	`);
	const nested = js.split('\n').find(line => line.endsWith('} a'));
	assert.ok(nested);
	assert.doesNotMatch(nested, /\?/);
	assert.match(nested, /\{value: number\}, number>/);
});

test('resolves callback aliases across imports without conflating local and captured templates', async () => {
	const source = join(dir, 'factory_alias.ts');
	const target = join(dir, 'fold_alias.ts');
	writeFileSync(
		target,
		`
export type Choice<L,R>=<T>(left:(l:L)=>T,right:(r:R)=>T)=>T;
export const fold=<L,R,O>(value:Choice<L,R>,left:(l:L)=>O,right:(r:R)=>O)=>value(left,right);
export const isRight=<L,R>(value:Choice<L,R>)=>fold(value,()=>false,()=>true);
 `
	);
	writeFileSync(
		source,
		`
import {Choice, isRight} from './fold_alias.js';
type Maybe<T>=Choice<null,T>;
export const none=<T=never>():Maybe<T>=>(left,right)=>left(null);
export const empty=none();
export const defined=<T>(input:Maybe<T>)=>isRight(input);
 `
	);
	await compile([source, target], config, dir, 'npm');
	const js = readFileSync(join(dir, 'modules/factory_alias.js'), 'utf8');
	assert.match(
		js,
		/@template T @return \{function\(function\(null\): \?,function\(T\): \?\): \?\}/
	);
	assert.match(
		js,
		/@param \{function\(function\(null\): boolean,function\(T\): boolean\): boolean\} input/
	);
	assert.match(js, /@type \{typeof __ccType\$\d+\$\d+\} \*\/ \(none\(\)\)/);
	assert.match(
		js,
		/@template T @param \{function\(null\): T\} arg0 @param \{function\(\?\): T\} arg1 @return \{T\}/
	);
});

test('does not equate different callback arguments through any', async () => {
	const js = await emit(`
type Choice<T,E>=<R>(a:(error:E)=>R,b:(value:T)=>R)=>R;
type Box<T>={item:T};
type Alias<T>=Choice<T,null>;
const fold=<T,E>(value:Choice<T,E>)=>value(()=>false,()=>true);
export function narrow<E>(v:Choice<any,E>){return fold<number,E>(v)}
export function widen<E>(v:Choice<number,E>){return fold<any,E>(v)}
export function narrowed<E>(v:Choice<Box<any>,E>){return fold<Box<number>,E>(v)}
export function widened<E>(v:Choice<Box<number>,E>){return fold<Box<any>,E>(v)}
export function nested<T>(v:Alias<Box<T>>){return fold<Box<any>,null>(v)}
export function same<E>(v:Choice<number,E>){return fold<number,E>(v)}
 `);
	assert.deepEqual(
		[...js.matchAll(/@param \{(.+)\} v/g)].map(m => m[1]),
		[
			'function(function(E): ?,function(?): ?): ?',
			'function(function(E): ?,function(number): ?): ?',
			'function(function(E): ?,function({item: ?}): ?): ?',
			'function(function(E): ?,function({item: number}): ?): ?',
			'function(function(null): ?,function({item: T}): ?): ?',
			'function(function(E): boolean,function(number): boolean): boolean',
		]
	);
});

test('inlined invocations of captured callbacks retain distinct result types', async () => {
	const file = join(dir, 'adapter_call.ts');
	writeFileSync(
		file,
		`
type Choice<T>=<R>(left:()=>R,right:(x:T)=>R)=>R;
const fold=<T,R>(choice:Choice<T>,left:()=>R,right:(v:T)=>R)=>choice(left,right);
export function read<T>(inputs:Choice<T>[]){
 for(const choice of inputs){
 const first=fold(choice,()=>false,()=>true)
 fold(choice,()=>0,()=>1)
 const second=fold(choice,()=>'none',n=>String(n))
 const field=fold<T,{x:T}|undefined>(choice,()=>undefined,n=>({x:n}))?.x
 return [first,second,field];
 }
 return [];
}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/adapter_call.js'), 'utf8');
		assert.match(
			js,
			/const first = \/\*\* @type \{boolean\} \*\/ \(choice\(/
		);
		assert.match(
			js,
			/const second = \/\*\* @type \{string\} \*\/ \(choice\(/
		);
		assert.match(js, /const field = \(\s*\/\*\* @type .*?\)\)\?\.x/);
		assert.doesNotMatch(js, /@type \{number\}/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.read([(_: unknown, fn: (n: number) => unknown) => fn(42)]),
			[true, '42', 42]
		);
		assert.deepEqual(mod.read([(fn: () => unknown) => fn()]), [
			false,
			'none',
			undefined,
		]);
	}
});

test('generic callbacks with mixed uses keep their resolved signature per call', async () => {
	const file = join(dir, 'mixed_calls.ts');
	const source = `type Choice<T>=<R>(left:()=>R,right:(x:T)=>R)=>R
 export function read<T>(choice:Choice<T>){
 const first=choice(()=>false,()=>true);
 const second=choice(()=>'none',n=>String(n));
 return {first,second};
 }
 export function once<T>(choice:Choice<T>){return choice(()=>false,()=>true)}`;
	writeFileSync(file, source);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/mixed_calls.js'), 'utf8');
		assert.deepEqual(
			[
				...js.matchAll(/@type \{(function\([^}]+)\} \*\/ \(choice\)/g),
			].map(m => m[1]),
			[
				'function(function(): boolean,function(T): boolean): boolean',
				'function(function(): string,function(T): string): string',
			]
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(
			mod.read((_: unknown, fn: (n: number) => unknown) => fn(42)),
			{ first: true, second: '42' }
		);
	}
});

test('Closure types preserve fixed and optional positions in callback rest tuples', async () => {
	const js = await emit(`
 export function invoke<T>(f:(...args:readonly [number,string,boolean?])=>T,g:(...args:[T,...string[]])=>void,h:(...args:[])=>void,r:(...args:[T,...number[],string])=>T){return f(1,"ok")}
 `);
	assert.match(
		js,
		/@param \{function\(number,string,\(undefined\|boolean\)=\): T\} f/
	);
	assert.match(js, /@param \{function\(T,\.\.\.string\): void\} g/);
	assert.match(js, /@param \{function\(\): void\} h/);
	assert.match(js, /@param \{function\(T,\.\.\.\(number\|string\)\): T\} r/);
});

test('fixed tuple call sites preserve argument order without changing the rest array', async () => {
	const file = join(dir, 'tuple_calls.ts');
	writeFileSync(
		file,
		`
 export function format(...args:[number,string]){return String(args[0])+args[1]}
 export function send<T>(...args:[T,...string[]]){return args[0]}
 export function pair(...args:[number,string]):string;
 export function pair(...args:[string,number]):number;
 export function pair(...args:[number,string]|[string,number]){return args[1]}
 export const output=[format(5,'b'),send(42,'third'),pair(1,'a'),pair('b',2)];
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/tuple_calls.js'), 'utf8');
		assert.match(js, /function format\(\.\.\.args\)/);
		assert.match(
			js,
			/@type \{function\(number,string\): string\} \*\/ \(format\)/
		);
		assert.match(
			js,
			/@type \{function\(number,\.\.\.string\): number\} \*\/ \(send\)/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.output, ['5b', 42, 'a', 2]);
		assert.match(
			js,
			/@type \{function\(number,string\): string\} \*\/\s*\(pair\)/
		);
		assert.match(
			js,
			/@type \{function\(string,number\): number\} \*\/\s*\(pair\)/
		);
	}
});

test('Closure types project generic Omit results from the input record', async () => {
	const file = join(dir, 'projected.ts');
	writeFileSync(
		file,
		`
 export function consume<Props>({metadata: _metadata, ...values}: Props & {readonly metadata?:unknown}) {return values}
 export function drop<Key extends object>(value:Key): Omit<Key,'internal'|'secret'> {return value}
 export function fixed(value:{id:number,label:string}):Omit<typeof value,'label'>{return value}
 export function bound<T>(x:T & {count:number}){return x.count}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/projected.js'), 'utf8');
		assert.match(js, /@param \{Props\} arg0/);
		assert.match(
			js,
			/mapunion\(Props,\(Item\)=>cond\(sub\(Item,'Object'\),maprecord\(record\(Item\),\(Key,Value\)=>cond\(streq\(Key,"metadata"\),none\(\),record\(\{\[Key\]:Value\}\)/
		);
		assert.match(js, /streq\(Key_,"internal"\)/);
		assert.match(js, /streq\(Key_,"secret"\)/);
		assert.match(js, /@param \{\{count: number\}\} x/);
		assert.equal((js.match(/maprecord\(/g) ?? []).length, 2);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.consume({ id: 8, metadata: 'tmp' }), { id: 8 });
	}
});

test('Closure types use instantiated member projections under containers', async () => {
	const js = await emit(`
 type Payload<T>=T extends {payload:infer U}?U:never;
 interface View<X extends {value:unknown}>{
 read():Array<X['value']>;
 write(items:ReadonlyArray<X['value']>):void;
 map:Map<string,X['value']>;
 lookup:Promise<Payload<X>>;
 nested:Array<Array<X['value']>>;
 }
 export function use(v:View<{value:string,payload:number}>){return v.read()}
 `);
	assert.match(
		js,
		/, string, function\(!ReadonlyArray<string>\): void, !Map<string, string>, !Promise<number>, !Array<!Array<string>>/
	);
	assert.match(js, /function\(\): !Array<__ccMember\$0>\} \*\/ this\.read/);
	assert.doesNotMatch(js, /\?/);
});

test('inherited methods returning this retain the derived receiver', async () => {
	writeFileSync(
		join(dir, 'fluent.d.ts'),
		`
 export interface Base<T>{min(n:number, text?:T):this; plain(n:number):Base<T>}
 export interface Child extends Base<string>{tag:number}
 export interface Parent<T> extends Child{val:T}
 `
	);
	const file = join(dir, 'derived.ts');
	writeFileSync(
		file,
		`
 import type {Child,Parent} from './fluent'
 export function direct(x:Child){return x.min(2)}
 export function read<T>(x:Parent<T>){return x.min(2).val}
 export function opt(x?:Child){return x?.min(2).tag}
 export function plain(x:Child){return x.plain(2)}
 export function twice(x:Child){
   let i=0
   x.min(i++)
   return x.min(i++).tag
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/derived.js'), 'utf8');
		assert.match(
			js,
			/function direct\(x\).*@type \{!__ccType\$\d+\$\d+\} \*\/\(x\.min\(2\)\)/
		);
		assert.match(
			js,
			/function read\(x\).*@type \{!__ccType\$\d+\$\d+<T>\}.*\.val/
		);
		assert.match(
			js,
			/function opt\(x\).*min: function\(number,.*tag: .*number.*\?\.min\(2\)\.tag/
		);
		assert.match(js, /function plain\(x\).*return x\.plain\(2\)/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const seen: number[] = [];
		const x = {
			tag: 7,
			val: 'ok',
			min(n: number) {
				assert.equal(this, x);
				seen.push(n);
				return this;
			},
		};
		assert.equal(mod.direct(x), x);
		assert.equal(mod.read(x), 'ok');
		assert.equal(mod.opt(), undefined);
		assert.equal(mod.opt(x), 7);
		assert.equal(mod.twice(x), 7);
		assert.deepEqual(seen, [2, 2, 2, 0, 1]);
	}
});

test('extracting an inherited this method preserves generic receivers and argument types', async () => {
	writeFileSync(
		join(dir, 'fluent_method.d.ts'),
		`
 export interface Base {
  min(n:number):this
  keep<U>(v:U, read:(u:U)=>string):this
 }
 export interface Child<T> extends Base {val:T}
 `
	);
	const file = join(dir, 'extracted_fluent.ts');
	writeFileSync(
		file,
		`
 import type {Child} from './fluent_method'
 export function take(x:Child<string>){return x.min}
 export function viaCall<T>(x:Child<T>){return x.min.call(x,2).val}
 export function viaBind(x:Child<string>){return x.min.bind(x)(3).val}
 export function viaApply(x:Child<string>){const f=x.min; return f.apply(x,[4]).val}
 export function template(x:Child<string>){return x.keep}
 export function open<T>(x:Child<T>){const f=x.keep;return f(1,n=>n.toString()).val}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/extracted_fluent.js'),
			'utf8'
		);
		assert.match(js, /function take\(x\).*@type .*\(x\.min\)/);
		assert.match(
			js,
			/function viaCall\(x\).*@type \{function\(number\): !__ccType\$\d+\$\d+<T>\} .*\.call\(x, 2\)/
		);
		assert.match(js, /function viaBind\(x\).*@type .*\.bind\(x\)/);
		assert.match(
			js,
			/function template\(x\).*@type \{typeof __ccType\$\d+\$\d+\}/
		);
		assert.match(js, /function open\(x\).*const f = x\.keep;/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const seen: number[] = [];
		const x = {
			val: 'ok',
			min(n: number) {
				assert.equal(this, x);
				seen.push(n);
				return this;
			},
		};
		assert.equal(mod.take(x), x.min);
		assert.equal(mod.viaCall(x), 'ok');
		assert.equal(mod.viaBind(x), 'ok');
		assert.equal(mod.viaApply(x), 'ok');
		assert.deepEqual(seen, [2, 3, 4]);
	}
});

test('optional binding of inherited this methods projects only the next member', async () => {
	writeFileSync(
		join(dir, 'optional_receiver.d.ts'),
		`
 export interface Base {min(n:number):this; max(n:number):this}
 export interface Child<T> extends Base {value:T; read():T}
 `
	);
	const file = join(dir, 'optional_adapter.ts');
	writeFileSync(
		file,
		`
 import type {Child} from './optional_receiver'
 export function bind<T>(x?:Child<T>){return x?.min.bind(x)(2).value}
 export function partial(x?:Child<string>){return x?.min.bind(x,3)().read()}
 export function invoke(x?:Child<string>){return x?.min.call(x,4).value}
 export function apply(x?:Child<string>){return x?.min.apply(x,[5]).value}
 export function chain(x?:Child<string>){return x?.min.bind(x)(6).max(7).read()}
 export function direct(x?:Child<string>){return x?.min.bind(x)(8)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/optional_adapter.js'),
			'utf8'
		);
		assert.match(
			js,
			/function bind\(x\).*min: function\(number\): \{value: \(undefined\|T\)\}.*\?\.min\.bind\(x\)\(2\)\.value/
		);
		assert.match(
			js,
			/function partial\(x\).*min: function\(number\): \{read: .*\?\.min\.bind\(x, 3\)\(\)\.read/
		);
		assert.match(
			js,
			/function invoke\(x\).*min: function\(number\): \{value: .*\?\.min\.call\(x, 4\)/
		);
		assert.match(
			js,
			/function apply\(x\).*min: function\(number\): \{value: .*\?\.min\.apply\(x, \[5\]\)/
		);
		assert.doesNotMatch(
			js,
			/function chain\(x\).*min: function\(number\): \{max:/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const seen: number[] = [];
		function track(this: unknown, n: number) {
			assert.equal(this, x);
			seen.push(n);
			return this;
		}
		const x = {
			value: 'ok',
			min: track,
			max: track,
			read() {
				assert.equal(this, x);
				return this.value;
			},
		};
		for (const name of [
			'bind',
			'partial',
			'invoke',
			'apply',
			'chain',
			'direct',
		]) {
			assert.equal(mod[name](), undefined);
			assert.equal(mod[name](x), name === 'direct' ? x : 'ok');
		}
		assert.deepEqual(seen, [2, 3, 4, 5, 6, 7, 8]);
	}
});

test('readonly callback arrays specialize only when the loop consumes one signature', async () => {
	const file = join(dir, 'callback_loop.ts');
	writeFileSync(
		file,
		`
 type Future<T,L,E>=<A,B,C>(then:(value:T)=>A,loading:(value:L)=>B,error:(value:E)=>C)=>A|B|C
 export function count<T,L,E>(all:readonly Future<T,L,E>[]){
   let n=0
   for(const f of all)n+=f(v=>1,l=>2,e=>3)
   return n
 }
 export function first<T,L,E>(all:readonly Future<T,L,E>[]){
   for(const f of all)return f(v=>v,l=>false,e=>3)
 }
 export function escape<T,L,E>(all:readonly Future<T,L,E>[]){
   for(const f of all){f(v=>1,l=>2,e=>3);return f}
 }
 export function mixed<T,L,E>(all:readonly Future<T,L,E>[]){
   for(const f of all){f(v=>1,l=>2,e=>3);f(v=>'a',l=>'b',e=>'c')}
 }
 export function shared<T,L,E>(all:readonly Future<T,L,E>[]){
   for(const f of all)f(v=>1,l=>2,e=>3)
   return all
 }
 export function nested<T,L,E>(all:readonly Future<T,L,E>[]){
   return <V>(v:V)=>{for(const f of all)f(()=>v,()=>v,()=>v)}
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/callback_loop.js'), 'utf8');
		const params = [
			...js.matchAll(/@param \{!ReadonlyArray<(.+)>\} all/g),
		].map(m => m[1]);
		assert.equal(params.length, 6);
		assert.equal(
			params[0],
			'function(function(T): number,function(L): number,function(E): number): number'
		);
		assert.match(
			params[1]!,
			/^function\(function\(T\): T,function\(L\): boolean,function\(E\): number\): \((?=.*number)(?=.*boolean)(?=.*T).*\)$/
		);
		for (const param of params.slice(2))
			assert.equal(
				param,
				'function(function(T): ?,function(L): ?,function(E): ?): ?'
			);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const fs = [
			(then: (v: string) => unknown) => then('ok'),
			(_: unknown, loading: () => unknown) => loading(),
		];
		assert.equal(mod.count(fs), 3);
		assert.equal(mod.first(fs), 'ok');
		assert.equal(mod.escape(fs), fs[0]);
	}
});

test('tuple projections follow array elements and respect shadowed array names', async () => {
	const file = join(dir, 'array_projection.ts');
	writeFileSync(
		file,
		`
 type Pair<X>=readonly [X,boolean]
 type List<X>=readonly Pair<X>[]
 type Inline<X>=readonly [string,readonly (readonly [X,boolean])[]]
 type Modern<X>=readonly [string,ReadonlyArray<Pair<X>>]
 export function typed(f:<T>(v:List<T>)=>T,x:List<number>){return f(x)}
 export function inline(f:<T>(v:Inline<T>)=>T,x:Inline<number>){return f(x)}
 export function modern(f:<T>(v:Modern<T>)=>T,x:Modern<string>){return f(x)}
 export function opt(f?:<T>(v:List<T>)=>T){return f?.([[3,true]])}
 interface Array<T>{ignored:string}
 type Bag<T>=readonly [Array<T>]
 export function shadow(f:<T>(v:Bag<T>)=>T,v:Bag<boolean>){return f<boolean>(v)}
 type Loop<T>=readonly [boolean,readonly Loop<T>[]]
 export function hidden(f:<T>(v:Loop<T>)=>T,v:Loop<number>){return f<number>(v)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/array_projection.js'),
			'utf8'
		);
		assert.match(js, /function typed\(f, x\).*@type \{number\} .*\(f\(x\)/);
		assert.match(
			js,
			/function inline\(f, x\).*@type \{number\} .*\(f\(x\)/
		);
		assert.match(
			js,
			/function modern\(f, x\).*@type \{string\} .*\(f\(x\)/
		);
		assert.match(
			js,
			/function opt\(f\).*@type \{\(undefined\|number\)\} .*\(f\?\.\(\[/
		);
		assert.match(js, /function shadow\(f, v\).*return f\(v\)/);
		assert.match(js, /function hidden\(f, v\).*return f\(v\)/);
	}
});

test('nested tuple defaults keep omitted and supplied alias arguments separate', async () => {
	const file = join(dir, 'default_projection.ts');
	writeFileSync(
		file,
		`
 type Pair<X,Y>=readonly [head:Y,tail:X]
 type Nested<X,Y=X,Z=Pair<Y,boolean>>=readonly [string,Z]
 type F=<T>(v:Nested<T>)=>T
 export function typed(f:F,v:Nested<number>){return f(v)}
 export function opt(f?:F){return f?.(['x',[true,'z']])}
 type Combo<T>=readonly [Nested<boolean>,Nested<T,string>]
 export function both(f:<T>(v:Combo<T>)=>T,v:Combo<number>){return f<number>(v)}
 type Through<T,U=Nested<T>>=readonly [number,U]
 export function chained(f:<T>(v:Through<T>)=>T,v:Through<string>){return f(v)}
 type Loop<T,S=Pair<T,boolean>>=readonly [S,Loop<S>]
 export function loop(f:<T>(v:Loop<T>)=>T,v:Loop<number>){return f<number>(v)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/default_projection.js'),
			'utf8'
		);
		assert.match(js, /function typed\(f, v\).*@type \{number\} .*\(f\(v\)/);
		assert.match(
			js,
			/function opt\(f\).*@type \{\(undefined\|string\)\} .*\(f\?\.\(\[/
		);
		assert.match(
			js,
			/function chained\(f, v\).*@type \{string\} .*\(f\(v\)/
		);
		assert.match(js, /function loop\(f, v\).*@type \{number\} .*\(f\(v\)/);
		assert.match(js, /function both\(f, v\).*return f\(v\)/);
	}
});

test('tuple projections follow reordered alias arguments through recursive slots', async () => {
	const file = join(dir, 'alias_projection.ts');
	writeFileSync(
		file,
		`
 type Pair<X,Y>=readonly [head:Y,tail:X]
 type Swap<U,T>=readonly [string,Pair<T,U>]
 type Fn=<T,U>(r:Swap<U,T>)=>T
 export function reordered(f:Fn,v:Swap<number,string>){return f(v)}
 export function literal(f:Fn){return f(['a',[3,true]])}
 export function optional(f?:Fn){return f?.(['a',[true,4]])}
 export function open<T>(f:Fn,t:T){return f(['a',[false,t]])}
 type Keep<T,U>=readonly [string,readonly [T,boolean]]
 export function ignored(f:<T,U>(r:Keep<T,U>)=>U){return f<number,string>(['x',[3,true]])}
 type Cycle<T,U>=readonly [T,Cycle<U,T>]
 export function cycle(f:<T,U>(r:Cycle<T,U>)=>U,v:Cycle<string,number>){return f<string,number>(v)}
 type Hidden<T>=readonly [string,Hidden<readonly [T]>]
 export function hidden(f:<T>(r:Hidden<T>)=>T,v:Hidden<boolean>){return f<boolean>(v)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/alias_projection.js'),
			'utf8'
		);
		assert.match(
			js,
			/function reordered\(f, v\).*@type \{string\} .*\(f\(v\)/
		);
		assert.match(js, /function literal\(f\).*@type \{boolean\} .*\(f\(\[/);
		assert.match(
			js,
			/function optional\(f\).*@type \{\(undefined\|number\)\} .*\(f\?\.\(\[/
		);
		assert.match(js, /function cycle\(f, v\).*@type \{number\} .*\(f\(v\)/);
		assert.match(js, /function open\(f, t\).*return f\(\[/);
		assert.match(js, /function ignored\(f\).*return f\(\[/);
		assert.match(js, /function hidden\(f, v\).*return f\(v\)/);
	}
});

test('nested tuple projections retain the selected generic call result', async () => {
	const file = join(dir, 'nested_projection.ts');
	writeFileSync(
		file,
		`
 type Fn=<T,U>(r:readonly [n:number,row:readonly [string,readonly [T,U]]])=>T
 export function nested(f:Fn){return f([3,['x',[true,1]]])}
 export function maybe(f?:Fn){return f?.([3,['y',[1,true]]])}
 export function open<T>(f:Fn,v:T){return f([3,['x',[v,false]]])}
 export function typed(f:Fn,v:[number,[string,[number,boolean]]]){return f(v)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/nested_projection.js'),
			'utf8'
		);
		assert.match(js, /function nested\(f\).*@type \{boolean\} .*\(f\(\[/);
		assert.match(
			js,
			/function maybe\(f\).*@type \{\(undefined\|number\)\} .*\(f\?\.\(\[/
		);
		assert.match(js, /function typed\(f, v\).*@type \{number\} .*\(f\(v\)/);
		assert.match(js, /function open\(f, v\).*return f\(\[/);
	}
});

test('concrete array selections retain tuple positions and literal element types', async () => {
	const file = join(dir, 'array_calls.ts');
	writeFileSync(
		file,
		`
 export function project<T,U>(xs:readonly [T,U]):U{return xs[1]}
 export function first<T>(xs:readonly T[]):T{return xs[0]!}
 export function right(xs:readonly [number,string]){return project(xs)}
 export function fresh(){return first([1,2])}
 export function read(xs:[number,{value:boolean}]){return project(xs).value}
 export function maybe(xs:[number,{value:string}]|null){return xs?project(xs)?.value:undefined}
 export function unknown(xs:unknown[]){return first(xs)}
 export function open<T>(xs:T[]){return first(xs)}
 export function forward<T>(v:T){return first([<R>(f:(x:T)=>R)=>f(v)])(x=>x)}
 export function sideEffect(next:()=>[number,string]){
  const count=1
  project(next())
  return project(next())+count
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/array_calls.js'), 'utf8');
		assert.match(
			js,
			/function right\(xs\).*@type \{string\} .*\(project\(xs\)\)/
		);
		assert.match(
			js,
			/function fresh\(\).*@type \{number\} .*\(first\(\[1, 2\]\)\)/
		);
		assert.match(
			js,
			/function read\(xs\).*@type \{\{\w+: boolean\}\} .*\(project\(xs\)\)/
		);
		assert.match(
			js,
			/function maybe\(xs\).*@type .*\(project\(xs\)\)\)\?\./
		);
		assert.match(js, /function unknown\(xs\).*return first\(xs\)/);
		assert.match(js, /function open\(xs\).*return first\(xs\)/);
		assert.match(
			js,
			/function forward\(v\).*return .*@type \{function\(function\(T\): T\): T\} .*\(first\(\[/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.right([1, 'ok']), 'ok');
		assert.equal(mod.maybe(null), undefined);
		assert.equal(mod.fresh(), 1);
		assert.equal(mod.forward(9), 9);
		let calls = 0;
		assert.equal(
			mod.sideEffect(() => [++calls, 's']),
			's1'
		);
		assert.equal(calls, 2);
	}
});

test('ambient generic records share the two branches of each open row', async () => {
	const depth = 10;
	writeFileSync(
		join(dir, 'graph.d.ts'),
		`
  type Pair<T> = {left:T, right:T}
  export interface Graph<T> {root:${'Pair<'.repeat(depth)}{value:T}${'>'.repeat(depth)}}
 `
	);
	const file = join(dir, 'branches.ts');
	writeFileSync(
		file,
		`
  import type {Graph} from './graph'
  export function read(x:Graph<number>){return x.root${'.left'.repeat(depth)}.value}
  export function text(x:Graph<string>){return x.root${'.right'.repeat(depth)}.value}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/branches.js'), 'utf8');
		const defs =
			mode === 'npm'
				? js
				: Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join('\n');
		// The inline expansion emits 2 ** depth copies of the leaf.
		assert.equal(defs.match(/@type \{T\} \*\/ this\.value;/g)?.length, 1);
		assert.equal(defs.match(/this\.left;/g)?.length, depth);
		assert.equal(defs.match(/this\.right;/g)?.length, depth);
		assert.match(
			js,
			/@param \{!(__ccType\$\d+\$\d+)<number>\}[\s\S]*@param \{!\1<string>\}/
		);
		assert.doesNotMatch(defs, /\?/);
	}
});

test('generic rows shared through array elements preserve the leaf template', async () => {
	const js = await emit(`
type Pair<T> = {left:T[], right:readonly T[]}
interface Graph<T> {root:Pair<Pair<Pair<{value:T}>>>}
export function read(x:Graph<number>){return x.root.left[0].right[0].left[0].value}
`);
	assert.equal(js.match(/@type \{T\} \*\/ this\.value;/g)?.length, 1);
	assert.equal(js.match(/this\.left;/g)?.length, 3);
	assert.equal(js.match(/this\.right;/g)?.length, 3);
	assert.doesNotMatch(js, /\?/);
});

test('projected owners keep nested optional leaves and non-null read assertions', async () => {
	const file = join(dir, 'projectedOptional.ts');
	writeFileSync(
		file,
		`
type Pair<T> = {left:T[],right:readonly T[]}
interface Graph<T,X extends {label:unknown}> {
 root:Pair<Pair<{value?:T}>>;
 payload:X['label'];
 related:Pair<Pair<{other:X['label']}>>;
}
type View = Graph<number,{label:string}>
export function read(x:View){return x.root.left[0].right[0].value!}
export function raw(x:View){return x.root.right[0].left[0].value}
export function set(x:View){x.root.left[0].right[0].value! = 42}
export function project(x:View){return x.related.left[0].right[0].other}
export function guard(x:{value?:number}, f:(v:number)=>void){x.value! && f(x.value)}
`
	);
	await compile([file], config, dir, 'npm');
	const js = readFileSync(join(dir, 'modules/projectedOptional.js'), 'utf8');
	assert.equal(js.match(/this\.value;/g)?.length, 1);
	assert.equal(js.match(/this\.other;/g)?.length, 1);
	assert.equal(js.match(/this\.left;/g)?.length, 4);
	assert.match(
		js,
		/@type \{number\} \*\/\(x\.root\.left\[0\]\.right\[0\]\.value\)/
	);
	assert.match(js, /@return \{\(undefined\|number\)\}/);
	assert.match(js, /x\.root\.left\[0\]\.right\[0\]\.value = 42/);
	assert.match(js, /x\.value && f\(x\.value\)/);
	assert.match(js, /@return \{string\}/);
});

test('callback signatures infer a conditional field from their record argument', async () => {
	const file = join(dir, 'conditional_callback.ts');
	writeFileSync(
		file,
		`
 interface Row<T>{value:T extends string ? {key:T}:{other:T}}
 interface Scalar<T>{value:T extends string ? number : boolean}
 type Get = <T>(r:Row<T>)=>Row<T>['value']
 type Read = <T>(r:Scalar<T>)=>Scalar<T>['value']
 export function object(f:Get, x:Row<number>){return f(x).other}
 export function num(f:Read, x:Scalar<string>){return f(x)}
 export function flag(f:Read, x:Scalar<unknown>){return f(x)}
 export function shadow<T>(f:Get,x:Row<T>){return f(x)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/conditional_callback.js'),
			'utf8'
		);
		const defs =
			mode === 'npm'
				? js
				: Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join('\n');
		assert.match(
			defs,
			/@template T, (\w+\$\d+) @param \{!__ccType\$\d+\$\d+<T, \1>\} arg0 @return \{\1\}/
		);
		assert.match(
			defs,
			/@template T_, (\w+\$\d+) @param \{!__ccType\$\d+\$\d+<T_, \1>\} arg0 @return \{\1\}/
		);
		assert.match(js, /<string, number>\} x/);
		assert.match(js, /<\?, boolean>\} x/);
	}
});

test('explicit callback results preserve the argument layout of phantom record parameters', async () => {
	const file = join(dir, 'phantom_results.ts');
	writeFileSync(
		file,
		`
 interface Box<T>{tag:string}
 interface Pair<T,U>{tag:T}
 interface Real<T>{value:T}
 type Bag<T>=readonly [Box<T>,Box<T>]
 export function direct(f:<T>(v:Box<T>)=>T,x:Box<boolean>){return f<string>(x)}
 export function pair(f:<T,U>(v:Pair<T,U>)=>U,x:Pair<number,boolean>){return f<number,string>(x)}
 export function tuple(f:<T>(v:Bag<T>)=>T,x:Bag<boolean>){return f<string>(x)}
 export function receiver(obj:{read?<T>(x:Box<T>):T},x:Box<number>){return obj.read?.<string>(x)}
 export function same(f:<T>(v:Box<T>)=>T,x:Box<boolean>){return f<boolean>(x)}
 export function real(f:<T>(v:Real<T>)=>T,x:Real<1>){return f<number>(x)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/phantom_results.js'),
			'utf8'
		);
		assert.match(
			js,
			/function direct\(f, x\).*function\(!\S+<boolean>\): string/
		);
		assert.match(
			js,
			/function pair\(f, x\).*function\(!\S+<number, boolean>\): string/
		);
		assert.match(
			js,
			/function tuple\(f, x\).*function\(!ReadonlyArray<!\S+<boolean>>\): string/
		);
		assert.match(
			js,
			/function receiver\(obj, x\).*<number>\): \(undefined\|string\).*\.read\?\.\(x\)/
		);
		assert.match(js, /function same\(f, x\).*return f\(x\)/);
		assert.match(js, /function real\(f, x\).*return f\(x\)/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const obj = {
			read() {
				return this === obj ? 'ok' : 'wrong';
			},
		};
		assert.equal(mod.receiver(obj, { tag: 'x' }), 'ok');
		assert.equal(mod.receiver({}, { tag: 'x' }), undefined);
	}
});

test('literal conditional inputs keep the concrete callback parameter and result', async () => {
	const file = join(dir, 'literal_conditional.ts');
	writeFileSync(
		file,
		`
 interface Row<T>{value:T extends string?number:boolean}
 type Read = <T>(r:Row<T>)=>Row<T>['value']
 export function n(f:Read){return f<string>({value:3})}
 export function b(f:Read){return f<number>({value:true})}
 export function member(x:{read:Read}){return x.read<string>({value:4})}
 export function optional(x?:{read:Read}){return x?.read<string>({value:5})}
 export function spread(f:Read,x:{value:number}){return f<string>({...x})}
 export function typed(f:Read,x:Row<number>){return f(x)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/literal_conditional.js'),
			'utf8'
		);
		assert.match(
			js,
			/function\(!__ccType\$\d+\$\d+<string, number>\): number\} \*\/ \(f\)/
		);
		assert.match(
			js,
			/function\(!__ccType\$\d+\$\d+<number, boolean>\): boolean\} \*\/ \(f\)/
		);
		assert.match(
			js,
			/function spread.*@type \{\{value: number\}\} .*\(\{ \.\.\.x \}\)/
		);
		assert.match(js, /return f\(x\);/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const owner = {
			read({ value }: { value: number }) {
				assert.equal(this, owner);
				return value;
			},
		};
		assert.equal(
			mod.spread(({ value }: { value: number }) => value, { value: 9 }),
			9
		);
		assert.equal(mod.member(owner), 4);
		assert.equal(mod.optional(owner), 5);
		assert.equal(mod.optional(), undefined);
	}
});

test('optional generic literal calls retain argument checks and the original receiver', async () => {
	const file = join(dir, 'optional_literal.ts');
	writeFileSync(
		file,
		`
 interface Row<T>{value:T extends string?number:boolean}
 type Read = <T>(r:Row<T>)=>Row<T>['value']
 type Source = {read?:Read}
 export function direct(f?:Read){return f?.<string>({value:3})}
 export function nested(next:()=>Source|undefined,arg:()=>number){
   return next()?.read?.<string>({value:arg()})
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/optional_literal.js'),
			'utf8'
		);
		assert.equal(
			js.match(/function\(!__ccType\$\d+\$\d+<string, number>\)/g)
				?.length,
			2
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const events: string[] = [];
		const owner = {
			get read() {
				events.push('read');
				return function (this: unknown, row: { value: number }) {
					assert.equal(this, owner);
					events.push('call');
					return row.value;
				};
			},
		};
		const arg = () => {
			events.push('arg');
			return 6;
		};
		assert.equal(mod.direct(), undefined);
		assert.equal(
			mod.nested(() => undefined, arg),
			undefined
		);
		assert.equal(
			mod.nested(() => ({}), arg),
			undefined
		);
		assert.equal(
			mod.nested(() => {
				events.push('next');
				return owner;
			}, arg),
			6
		);
		assert.deepEqual(events, ['next', 'read', 'arg', 'call']);
	}
});

test('shared generic interface declarations agree with local parameter and result keys', async () => {
	const file = join(dir, 'shared_interface.ts');
	writeFileSync(
		file,
		`
 interface Row<T>{value:T}
 type Numeric=Row<number>
 function first<T>(r:Row<T>){return r.value}
 function fromAlias(r:Numeric){return r.value}
 function make<T>(r:T):Row<T>{return {value:r}}
 export function direct(){return first({value:42})+fromAlias({value:11})+make(7).value}
 export function callback(f:<T>(r:Row<T>)=>T){return f({value:43})}
 `
	);
	await compile([file], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/shared_interface.js'), 'utf8');
	const defs = Object.values(
		JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')).definitions
	).join('\n');
	assert.match(defs, /this\.value;/);
	assert.match(js, /first\(r\) \{ return r\.value;/);
	assert.match(js, /fromAlias\(r\) \{ return r\.value;/);
	assert.match(js, /make\(r\) \{ return \{ value: r \}/);
	const mod = await import(
		'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
	);
	assert.equal(mod.direct(), 60);
	assert.equal(
		mod.callback(({ value }: { value: number }) => value),
		43
	);
});

test('literal callbacks check both the conditional record argument and the selected field', async () => {
	const file = join(dir, 'conditional_record.ts');
	writeFileSync(
		file,
		`
 interface Row<T>{value:T extends string ? {key:T}:{other:T}}
 type Read = <T>(r:Row<T>)=>Row<T>['value']
 export function named(f:Read){return f<string>({value:{key:'yes'}}).key}
 export function maybe(x?:{read:Read}){return x?.read<number>({value:{other:3}}).other}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/conditional_record.js'),
			'utf8'
		);
		assert.match(
			js,
			/function\(!__ccType\$\d+\$\d+<string, \{key: string\}>\): \{key: string\}/
		);
		assert.match(
			js,
			/read: function\(!__ccType\$\d+\$\d+<number, \{other: number\}>\): \(undefined\|\{other: number\}\)/
		);
		assert.match(js, /\?\.read\(\{ value: \{ other: 3 \} \}\)\.other/);
	}
});

test('mapped method results retain inherited indexed properties through subsequent reads', async () => {
	writeFileSync(
		join(dir, 'mapped_source.d.ts'),
		`
 export interface Basic {kind:string}
 export interface Base<T extends {def:Basic}> {def:T["def"]}
 export interface Wrapped<P extends {def:Basic}> extends Base<P> {}
 export interface Def<T extends readonly string[]> extends Basic {items:T}
 export interface Source<T extends readonly string[]> extends Wrapped<{def:Def<T>}> {
   partial():Source<{-readonly [K in keyof T]:T[K]}>
 }
 `
	);
	const file = join(dir, 'mapped_reader.ts');
	writeFileSync(
		file,
		`
 import type {Source} from './mapped_source'
 export function get(x:Source<readonly string[]>){return x.partial().def.items[0]}
 export function optional(x?:Source<readonly string[]>){return x?.partial().def.items[0]}
 export function bracket(x:Source<readonly string[]>){return x.partial()['def'].items[0]}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/mapped_reader.js'), 'utf8');
		assert.match(
			js,
			/function get\(x\).*partial: function\(\): \{def: !__ccType\$\d+\$\d+<!Array<string>>/
		);
		assert.match(
			js,
			/function bracket\(x\).*partial: function\(\): !IObject<string, !__ccType\$\d+\$\d+<!Array<string>>>/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const x = {
			partial() {
				assert.equal(this, x);
				return { def: { items: ['a'] } };
			},
		};
		assert.equal(mod.get(x), 'a');
		assert.equal(mod.optional(), undefined);
		assert.equal(mod.optional(x), 'a');
		assert.equal(mod.bracket(x), 'a');
	}
});

test('resolved methods preserve mapped array arguments inside generic results', async () => {
	const file = join(dir, 'mapped_result.ts');
	writeFileSync(
		file,
		`
 interface Entry {id:number}
 interface Cell<T> {value:T}
 interface Seq<T extends readonly Entry[]> {
   partial():Box<{-readonly [K in keyof T]:Cell<T[K]>}>
 }
 interface Box<V extends readonly Cell<Entry>[]> {items:V}
 interface Ext extends Entry {state:string}
 export function inspect(x:Seq<readonly Ext[]>){return x.partial()}
 export function optional(x?:Seq<readonly Ext[]>){return x?.partial().items[0].value.state}
 export function bracket(x:Seq<readonly [Entry,Ext]>){return x["partial"]().items[1].value.state}
 export function generic<T extends readonly Ext[]>(x:Seq<T>){return x.partial()}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/mapped_result.js'), 'utf8');
		assert.match(
			js,
			/function inspect\(x\).*@type \{\{partial: function\(\): !__ccType\$\d+\$\d+<!Array</
		);
		assert.match(
			js,
			/function generic\(x\).*@type \{\{partial: function\(\): !__ccType\$\d+\$\d+<!__ccType\$\d+\$\d+<T>>/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const out = {
			items: [{ value: { state: 'a' } }, { value: { state: 'b' } }],
		};
		let count = 0;
		const x = {
			partial() {
				assert.equal(this, x);
				count++;
				return out;
			},
		};
		assert.equal(mod.optional(), undefined);
		assert.equal(mod.optional(x), 'a');
		assert.equal(mod.bracket(x), 'b');
		assert.equal(mod.inspect(x), out);
		assert.equal(mod.generic(x), out);
		assert.equal(count, 4);
	}
});

test('concrete method results retain conditional elements after generic calls', async () => {
	const file = join(dir, 'conditional_elements.ts');
	writeFileSync(
		file,
		`
type Copy<T> = T extends Set<infer U> ? U[] : T;
interface Box<T> {
  list(): Copy<T>[];
  map(): {[key in PropertyKey]: Copy<T>};
}
function replace<T>(v: Box<T>, x: T): Box<T> {return v}
function create<T>(x:T):Box<T>{throw Error()}
export function widen(v: Box<Set<number>>) {
  const x = replace<Set<number>|string>(v,'ok').list()[0];
  return typeof x==='string' ? x.toUpperCase() : x[0].toFixed();
}
export function dict(v:number) {return create(v).map()['a'].toFixed()}
export function open<T>(v:T) {return create(v).map()}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/conditional_elements.js'),
			'utf8'
		);
		assert.match(
			js,
			/@type \{!Array<\(string\|!Array<number>\)>\} \*\/ \(replace\(v, 'ok'\)\.list\(\)\)/
		);
		assert.match(
			js,
			/@type \{!Object<\(string\|number\|symbol\), number>\} \*\/ \(create\(v\)\.map\(\)\)/
		);
		assert.ok(js.includes('return create(v).map();'), js);
	}
});

test('Closure types retain quoted record members without inventing symbol properties', async () => {
	const js = await emit(`
 declare const key:unique symbol;
 interface Item<T>{
 [key]:T;
 "~standard":T;
 "two words":number;
 "__@literal":boolean;
 "call with"<R>(input:T,transform:(value:T)=>R):R;
 }
 export function read(x:Item<string>, y:{"a:b":number}) {return x["~standard"]+y["a:b"]}
 `);
	assert.match(
		js,
		/\.prototype = \{[^\n]*@return \{T\} \*\/ get "~standard"\(/
	);
	assert.match(js, /@return \{number\} \*\/ get "two words"\(/);
	assert.match(js, /@return \{boolean\} \*\/ get "__@literal"\(/);
	assert.match(
		js,
		/@template R @param \{T\} arg0 @param \{function\(T\): R\} arg1 @return \{R\} \*\/ "call with":/
	);
	assert.match(js, /@return \{number\} \*\/ get "a:b"\(/);
	assert.doesNotMatch(js, /__@key@/);
});

test('optional quoted calls preserve narrowing for receiver arguments', async () => {
	const file = join(dir, 'optional_quoted.ts');
	writeFileSync(
		file,
		`
 interface Row { step(o:Row):Row; n:number }
 export function check(o?:Row){return o?.['step'](o['step'](o)).n}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/optional_quoted.js'),
			'utf8'
		);
		assert.match(
			js,
			/\['step'\]\(\(\s*\/\*\* @type \{(?:__ccType|\{step:)[^*]*\} \*\/\s*\(o\)/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		let calls = 0;
		const row = {
			n: 7,
			step(o: unknown) {
				assert.equal(this, o);
				calls++;
				return this;
			},
		};
		assert.equal(mod.check(), undefined);
		assert.equal(mod.check(row), 7);
		assert.equal(calls, 2);
	}
});
test('getter-first accessors keep separate read and write types', async () => {
	const file = join(dir, 'setters.ts');
	writeFileSync(
		file,
		`
 class Row {
  n=0
  get x():number{return this.n}
  set x(value:number|string){this.n=typeof value==='string'?value.length:value}
  get y():number{return this.n}
  set y(value:string){this.n=value.length}
 }
 export function check(){
  const row=new Row();
  row.x='abc';
  const x=row.x;
  row['x']=7;
  const y=row['x'];
  row.y='ab';
  return [x,y,row.y];
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/setters.js'), 'utf8');
		assert.match(
			js,
			/@type \{\{x: \((?:number\|string|string\|number)\)\}\}/
		);
		assert.match(js, /@type \{\{y: string\}\}/);
		assert.match(js, /@type \{string\}[^;]*\.length/);
		assert.doesNotMatch(js, /@param|@suppress/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.check(), [3, 7, 2]);
	}
});
test('quoted record getters leave writes and method receivers on the data object', async () => {
	const file = join(dir, 'quoted_slots.ts');
	writeFileSync(
		file,
		`
 interface Row { "@type":number; "0":number; "add value"(this:Row,n:number):number }
 export function read(row:Row){
  const prior=row["@type"]++;
  row["0"]=prior;
  return row["add value"](row["0"]);
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/quoted_slots.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.ok(all.includes('/** @return {number} */ get "@type"()'), all);
		assert.ok(all.includes('/** @return {number} */ get "0"()'), all);
		assert.ok(!all.includes('/** @type {?} */ (null)'), all);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const row = {
			'@type': 4,
			'0': 0,
			'add value'(n: number) {
				return this['@type'] + n;
			},
		};
		assert.equal(mod.read(row), 9);
		assert.equal(row['0'], 4);
		assert.equal(row['@type'], 5);
	}
});

test('Closure types keep cached recursive unions bound across quoted and ordinary records', async () => {
	for (const key of ['value', 'two words']) {
		const js = await emit(`
 type Link<T> = {"${key}": T, next?: Link<T>};
 export function read<T>(x:Link<T>){return x.next}
 `);
		const ref = js.match(/@param \{(!__ccType\$\d+\$\d+<T>)\} x/)?.[1];
		assert.ok(ref);
		assert.ok(js.includes('@return {(undefined|' + ref + ')}'));
		assert.ok(js.includes('@type {(undefined|' + ref + ')} */ this.next'));
	}
});

test('closed index records do not erase the return type of an optional generic method', async () => {
	const file = join(dir, 'closed_metadata.ts');
	writeFileSync(
		file,
		`
 type Meta={required?:string;[k:string]:string|undefined}
 type Open<R>={required?:R;[k:string]:R|undefined}
 type Inner={msg:string;flags?:Meta}
 type Bag<R>={"two words":R;map?:<U>(fn:(x:Inner)=>U)=>U[];value:Inner;open:Open<R>;next?:Bag<R>}
 type Wrap=<R>(seed:R)=>Bag<R>
 export function wrap(x:Wrap){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/closed_metadata.js'),
			'utf8'
		);
		const all =
			mode === 'npm'
				? js
				: Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join('\n');
		const fn = all.match(
			/@return \{!Array<U>\} \*\/ function (__ccType\$\d+\$\d+)\(arg0\)/
		)?.[1];
		assert.ok(fn, all);
		assert.ok(
			all.includes('@type {(undefined|typeof ' + fn + ')} */ this.map;'),
			all
		);
		assert.match(
			all,
			/@extends \{IObject<string, \(undefined\|R\)>\} @template R/
		);
		assert.match(
			all,
			/@type \{\(undefined\|!__ccType\$\d+\$\d+<R>\)\} \*\/ this.next;/
		);
		assert.equal(
			all.match(/@extends \{IObject<string, \(undefined\|string\)>\}/g)
				?.length,
			1
		);
	}
});

test('recursive records forward projected members through cached unions and nested records', async () => {
	const js = await emit(`
	type Link<T extends {v:unknown}>={next?:Link<T>; value:T['v']};
	export function read<T extends {v:unknown}>(x:Link<T>){return x.next}
	type Tree<T extends {v:unknown,w:unknown}>={'branch node':Branch<T>; value:T['v']};
	type Branch<T extends {v:unknown,w:unknown}>={'parent node'?:Tree<T>; item:T['w']};
	export function tree<T extends {v:unknown,w:unknown}>(x:Tree<T>){return x['branch node']['parent node']}
	export function tricky<U>(x: {'a b': {__ccProjection$123:U}}) {return x}
	`);
	const [link, tree] = Array.from(
		js.matchAll(
			/@param \{(!__ccType\$\d+\$\d+<T, __ccProjection\$\d+(?:, __ccProjection\$\d+)?>)\} x/g
		),
		m => m[1]
	);
	assert.ok(link && tree);
	for (const ref of [link, tree])
		assert.ok(js.includes('@return {(undefined|' + ref + ')}'));
	assert.ok(js.includes('@type {(undefined|' + link + ')}'));
	assert.ok(
		js.includes('@return {(undefined|' + tree + ')} */ get "parent node"()')
	);
	const args = tree.slice(tree.indexOf('<') + 1, -1);
	assert.equal(args.split(', ').length, 3);
	assert.equal(js.split('@record @template ' + args + ' */').length, 3);
	assert.ok(js.includes('<' + args + '>} */ get "branch node"'));
	assert.equal(js.split('__ccProjection$123').length, 2);
});

test('Closure types retain local class shapes and method templates on extracted records', async () => {
	const js = await emit(`
 class Local {count=1}
 export function read<T>(x:{'a b':Local; 'call with'<R>(a:T,b:R):R}){return x}
 export function property<T extends {'a b':unknown}>(x:T):T['a b']{return x['a b']}
 `);
	assert.match(js, /@return \{\{count: number\}\} \*\/ get "a b"\(/);
	assert.match(
		js,
		/@template R @param \{T\} arg0 @param \{R\} arg1 @return \{R\} \*\/ "call with":/
	);
	assert.match(js, /mapunion\(T, \(Part0\) => propType\("a b", Part0\)\)/);
});

test('generic methods reuse only their own receiver projections', async () => {
	const js = await emit(`
	interface Box<V,M extends {value:V} = {value:V}> {
		value:M["value"]
		apply<T>(fn:(item:this)=>T):T
		map<T>(fn:(value:M["value"])=>T):T
		other<T>(fn:(item:Box<string>)=>T):T
	}
	export function read(a:Box<number|string,{value:number}>):number {
		return a.apply(b=>b.value) + a.map(v=>v)
	}
	`);
	assert.match(
		js,
		/@param \{function\(!__ccType\$\d+\$\d+<V, M, __ccMember\$0>\): T\} .*\.prototype\.apply/
	);
	assert.match(
		js,
		/@param \{function\(__ccMember\$0\): T\} .*\.prototype\.map/
	);
	assert.match(
		js,
		/@param \{function\(!__ccType\$\d+\$\d+<string, [^>]+, string>\): T\}/
	);
});

test('Closure types follow indexed members inside anonymous wrappers', async () => {
	const js = await emit(`
interface View<X extends {value:unknown}>{
  nested:{list:Array<X['value']>};
  read:()=>Array<X['value']>;
  write?:(x:X['value'])=>void;
  callback:{ nested:{ go:(v:X['value']) => void } };
  plain:{ field: X };
  method(x:X["value"]):X["value"];
}
export function run(v:View<{value:string}>){return v.nested.list}
`);
	assert.ok(
		js.includes(
			'{list: !Array<string>}, function(): !Array<string>, (undefined|function(string): void), {nested: {go: function(string): void}}, function(string): string>'
		)
	);
	assert.ok(js.includes('@type {{field: X}}'));
	assert.doesNotMatch(js, /\?/);
});
test('specializes captured callbacks at reads through aliases, members, and nested scopes', async () => {
	const file = join(dir, 'captured_reads.ts');
	writeFileSync(
		file,
		`
type Choice<T> = <R>(bad:()=>R,ok:(x:T)=>R)=>R;
export function alias<T>(c:Choice<T>){const f=c;return [f(()=>false,()=>true),f(()=>'x',x=>String(x))]}
export function nested<T>(c:Choice<T>){return <A>(x:A)=>c(()=>x,()=>x)}
export function shadow<T>(c:Choice<T>){return <T>(x:T)=>c(()=>x,()=>x)}
export function member<T>(o:{f:Choice<T>}){return o.f(()=>false,()=>true)}
export function chained<T>(o?:{f:Choice<T>}){return o?.f(()=>false,()=>true)}
export function semiless<T>(o:{f:Choice<T>}){let x=1
o.f(()=>false,()=>true)
return x}
export function indexed<T>(items:Array<Choice<T>>){return items[0](()=>false,()=>true)}
export function make<T>(v:T):Choice<T>{return (bad,ok)=>ok(v)}
export function immediate<T>(v:T){return make(v)(()=>false,()=>true)}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/captured_reads.js'), 'utf8');
		assert.deepEqual(
			[
				...js.matchAll(
					/@type \{function\(function\(\): (\w+),function\(T\): \1\): \1\} \*\/ \(([^\n]+?)\)\(/g
				),
			].map(m => [m[1], m[2]]),
			[
				['boolean', 'f'],
				['string', 'f'],
				['A', 'c'],
				['boolean', 'o.f'],
				['boolean', 'items[0]'],
				['boolean', 'make(v)'],
			]
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const obj = {
			f(this: unknown, _: unknown, ok: (v: number) => unknown) {
				assert.equal(this, obj);
				return ok(42);
			},
		};
		assert.equal(mod.member(obj), true);
		assert.equal(mod.chained(undefined), undefined);
		assert.equal(mod.semiless(obj), 1);
		assert.deepEqual(mod.alias(mod.make(23)), [true, '23']);
		assert.equal(mod.nested(mod.make(1))('x'), 'x');
		assert.equal(mod.immediate(5), true);
	}
});

test('Closure types retain named properties alongside index signatures', async () => {
	const js = await emit(`
 interface Table<V> { [key:string]:V; first:V }
 export function read(t:Table<number>, key:string){ return t[key] }
 export function names(t:{[index:number]:string; length:number}) {return t.length}
 export function project<T extends {v:unknown}>(t:{[key:string]:T['v']; primary:T['v']}) {return t.primary}
 `);
	assert.match(js, /@extends \{IObject<string, V>\} @template V/);
	assert.match(js, /@type \{V\} \*\/ this.first/);
	assert.match(js, /@extends \{IObject<number, string>\}/);
	assert.match(js, /@type \{number\} \*\/ this.length/);
	assert.match(
		js,
		/@extends \{IObject<string, (__ccProjection\$\d+)>\} @template T, \1/
	);
});

test('assignability through any does not prove a conditional guard', async () => {
	const js = await emit(`
	export function classify<T extends {value:any}>(x:T):T extends {value:string}?number:boolean {throw Error()}
	export function nested<T extends {data:{value:any}}>(x:T):T extends {data:{value:string}}?number:boolean {throw Error()}
	export function narrow<T extends {value:any}>(x:T):T extends {value:string}?T["value"]:boolean {throw Error()}
	export function safe<T extends {value:string,extra:any}>(x:T):T extends {value:string}?T["value"]:boolean {throw Error()}
	export function open<T extends {value:any}>(x:T):T extends {value:any}?T["value"]:boolean {throw Error()}
	export function read():boolean {return classify({value:1}) && nested({data:{value:1}}) && narrow({value:1})}
	`);
	assert.match(js, /sub\(propType\("value", Member\), "string"\)/);
	assert.match(
		js,
		/sub\(propType\("value", propType\("data", Member\)\), "string"\)/
	);
	assert.equal(
		js.match(
			/:= mapunion\(T, \(Part0\) => propType\("value", Part0\)\) =:/g
		)?.length,
		2
	);
});

test('Closure binds generic index types at each instantiation', async () => {
	const js = await emit(`
	interface Table<T extends {v:unknown}> { [key:string]:T['v']; first:T['v'] }
	interface Seq<T extends {v:unknown}> { [key:number]:T['v']; length:number; map<R>(f:(x:T['v'])=>R):R }
	export function read(x:Table<{v:number}>, y:Table<{v:string}>, z:Seq<{v:string}>) {return [x.first,y.first,z[0]]}
	`);
	assert.match(
		js,
		/@param \{(!__ccType\$\d+\$\d+)<\{v: number\}, number>\} x\s+\* @param \{\1<\{v: string\}, string>\} y/
	);
	assert.match(js, /<\{v: string\}, string>\} z/);
	assert.match(
		js,
		/IObject<string, (__ccMember\$\d+)>\} @template T, \1 \*\/ function [^\n]+\n\/\*\* @type \{\1\} \*\/ this.first/
	);
	assert.match(js, /IObject<number, (__ccMember\$\d+)>\} @template T, \1 /);
	assert.match(js, /@param \{function\(__ccMember\$0\): R\}/);
	assert.doesNotMatch(js, /\?/);
});

test('Closure retains mapped string keys and excludes unique symbols', async () => {
	const js = await emit(`
	declare const sym:unique symbol;
	type Keys=Record<'#literal'|'__@literal'|'__#literal'|typeof sym,number>;
	declare class Hidden { #private; "#literal": string; [sym]:number; shown:boolean }
	export function keys(x:Keys,y:{"inner item":Hidden}){return x['#literal']}
	`);
	for (const key of ['#literal', '__@literal', '__#literal'])
		assert.ok(js.includes('@return {number} */ get "' + key + '"()'));
	assert.match(js, /@return \{string\} \*\/ get "#literal"\(/);
	assert.doesNotMatch(js, /__@sym@|"#private"\(/);
});

test('Closure types distinguish private fields from quoted hash names', async () => {
	const js = await emit(`
	declare class Parent { #private; visible: string }
	declare class Derived extends Parent { #private; "#literal": number }
	export function read<T>(x: { "record item": Derived; "extra":T }) {return x["record item"].visible}
	`);
	assert.doesNotMatch(js, /"#private"\(/);
	assert.match(js, /"#literal"\(/);
});

test('Closure types retain recursion through nested continuation arguments', async () => {
	const js = await emit(`
	type Loop = <R>(a:(b:(c:(child:Loop|null)=>R)=>R)=>R)=>R;
	export function visit(root:Loop|null){return root}
	`);
	assert.match(
		js,
		/@template (__ccChild_*) := union\(typeOfVar\("[^"]+"\),"null"\) =:\s*\* @param \{function\(function\(function\(\1\): R\): R\): R\}/
	);
});

test('Closure types distinguish structural guards from optional and nominal members', async () => {
	const js = await emit(`
	class Secret { private value!:string }
	export function privateGuard<T extends {value:string}>(x:T):T extends Secret ? number:boolean{throw Error()}
	export function missing<T extends {value?:undefined}>(x:T):T extends {value:undefined} ? number:boolean{throw Error()}
	export function conditional<T extends {value:any}>(x:T):T extends {value:string} ? number:boolean{throw Error()}
	`);
	assert.equal(js.match(/@template .* := mapunion\(/g)?.length, 1, js);
	assert.match(
		js,
		/@template .* := mapunion\([^\n]*\n\s*\*\/\s*export function conditional/
	);
});
test('recursive call rows distinguish the captured and fresh call templates', async () => {
	const file = join(dir, 'generic_row.ts');
	writeFileSync(
		file,
		`
interface A<T>{<U>(p:{x:T;y:U;next:A<[T,U]>}):U}
export function use(f:A<number>,g:A<[number,string]>){return f({x:1,y:"ok",next:g})}
type Output<T> = <U>(x:T,v:U)=>{current:T;next:Output<T[]>;value:U}
export function out(f:Output<number>){return f(1,true).next([2],"yes").value}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/generic_row.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(
			js,
			/function\(!__ccType\$\d+\$\d+<number, string>\): string/
		);
		assert.match(
			all,
			/@template U_ @param \{!__ccType\$\d+\$\d+<!Array<\((T\|U|U\|T)\)>, U_>\} arg0 @return \{U_\}/
		);
		assert.match(
			all,
			/@template U_ @param \{!Array<T>\} arg0 @param \{U_\} arg1 @return \{!__ccType\$\d+\$\d+<!Array<T>, U_>\}/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.use(
				({ y }: { y: string }) => y,
				() => 0
			),
			'ok'
		);
		const next = (current: unknown, value: unknown) => ({
			current,
			value,
			next,
		});
		assert.equal(mod.out(next), 'yes');
	}
});

test('fresh local templates close recursive calls even without owner dependencies', async () => {
	const file = join(dir, 'fresh_row.ts');
	writeFileSync(
		file,
		`
interface E<T>{<U>(p:{x:U;y:T;next:E<U[]>}):U}
export function project(f:E<string>,g:E<number[]>){return f({x:1,y:"ok",next:g})}
interface F<T>{<U>(p:{x:U;next:F<U>}):U}
export function unused(f:F<number>,g:F<number[]>){return f({x:1,next:g})}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/fresh_row.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(
			all,
			/@template U_ @param \{!__ccType\$\d+\$\d+<!Array<U>, U_>\} arg0 @return \{U_\}/
		);
		assert.match(
			js,
			/function\(!__ccType\$\d+\$\d+<string, number>\): number/
		);
		assert.match(js, /function\(!__ccType\$\d+\$\d+<number>\): number/);
	}
});

test('recursive row templates respect call-local shadowing and occupied names', async () => {
	const file = join(dir, 'shadow_row.ts');
	writeFileSync(
		file,
		`
type Box<X,Y,Z>={x:X;y:Y;next:Z}
interface Named<T,T_>{<T>(p:Box<T,T_,Named<T[],T_[]>>):T}
export function use(f:Named<boolean,string>,g:Named<number[],string[]>){
 return f({next:g,x:2,y:"ok"})
}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/shadow_row.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(
			js,
			/function\(!__ccType\$\d+\$\d+<string, number>\): number/
		);
		assert.match(all, /@record @template T_, T \*\//);
		assert.match(
			all,
			/@template T__ @param \{!__ccType\$\d+\$\d+<!Array<T_>, T__>\} arg0 @return \{T__\}/
		);
	}
});

test('recursive call rows retain bounds alongside independent method templates', async () => {
	const file = join(dir, 'bound_row.ts');
	writeFileSync(
		file,
		`
interface Step<T>{<U extends T>(p:{x:U;next:Step<U[]>}):U}
export function run(f:Step<number>,g:Step<number[]>){return f({x:2,next:g})}
interface Mixed<T>{<U extends string,V>(p:{x:T;y:U;z:V;next:Mixed<T[]>}):V}
export function mix(f:Mixed<number>,g:Mixed<number[]>){return f({x:1,y:"ok",z:false,next:g})}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/bound_row.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(
			all,
			/function\(!__ccType\$\d+\$\d+<!Array<U>>\): !Array<U>/
		);
		assert.match(
			all,
			/@template V_ @param \{!__ccType\$\d+\$\d+<!Array<T>, string, V_>\} arg0 @return \{V_\}/
		);
		assert.match(
			js,
			/function\(!__ccType\$\d+\$\d+<number, string, boolean>\): boolean/
		);
	}
});

test('returned callbacks recover individual results through identity and const aliases', async () => {
	const file = join(dir, 'escaped_callback.ts');
	writeFileSync(
		file,
		`
function keep<T>(value:T){return value}
function project<T extends {value:number}>(v:T):T{return v}
export function escape(){return keep(project)}
export function maybe(ok:boolean){return ok?escape():undefined}
export function read(){return escape()({value:1,tag:"yes"}).tag.length}
export function alias(){const f=escape(),g=f;return g({value:3,more:true}).more}
export function optional(x:boolean){return maybe(x)?.({value:4,key:"ok"}).key.length}
function same<T>(v:T):T{return v}
export function forwarded(){const f=keep(same);return f("ok")}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/escaped_callback.js'),
			'utf8'
		);
		assert.match(
			js,
			/function\(\{value: number, tag: string\}\): \{value: number, tag: string\}/
		);
		assert.match(
			js,
			/function\(\{value: number, more: boolean\}\): \{value: number, more: boolean\}/
		);
		assert.match(js, /function\(string\): string/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.read(), 3);
		assert.equal(mod.alias(), true);
		assert.equal(mod.optional(true), 2);
		assert.equal(mod.optional(false), undefined);
		assert.equal(mod.forwarded(), 'ok');
	}
});

test('overloaded generic callbacks recover the chosen accumulator on a structural receiver', async () => {
	const file = join(dir, 'fold_chain.ts');
	writeFileSync(
		file,
		`
interface Chain<T> extends Array<T>{owner:Chain<T>|null}
export function run(x:Chain<number>) {return x.reduce((a,b)=>a+b.toFixed(0),"")}
export function maybe(x?:Chain<number>) {return x?.reduceRight((a,b)=>a+b.toFixed(0),"").length}
export function noInit(x:Chain<number>) {return x.reduce((a,b)=>a+b)}
export function bare(x:number[]) {return x.reduce((a,b)=>a+b.toFixed(0),"")}
interface Fold<T>{fold(f:(a:T,b:T)=>T):T;fold<U>(f:(a:U,b:T)=>U,first:U):U}
export function custom(x:Fold<number>) {return x.fold((a,b)=>a+b.toFixed(0),"")}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/fold_chain.js'), 'utf8');
		assert.match(js, /reduce: function\([^\n]+,string\): string/);
		assert.match(
			js,
			/fold: function\(function\(string,number\): string,string\): string/
		);
		assert.match(
			js,
			/reduceRight: function\([^\n]+,string\): \{length: \(undefined\|number\)\}/
		);
		assert.match(js, /function noInit\(x\) \{ return x.reduce\(/);
		assert.match(js, /function bare\(x\) \{ return x.reduce\(/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.run([1, 2]), '12');
		assert.equal(mod.maybe([1, 2]), 2);
		assert.equal(mod.maybe(), undefined);
		const receiver = {
			fold(f: (a: string, b: number) => string, initial: string) {
				assert.equal(this, receiver);
				return f(initial, 4);
			},
		};
		assert.equal(mod.custom(receiver), '4');
	}
});

test('preserves growing callable fields inside inline parameters and returns', async () => {
	const file = join(dir, 'wrapped_call.ts');
	writeFileSync(
		file,
		`
interface Input<T>{(arg:{next:Input<T[]>;data:T}):number;child:Input<T[]>}
export function run(f:Input<number>){return f({next:f.child,data:2})}
type Option<T> = (arg:{box:{copy:T;next?:Option<T[]>|null};data:T})=>T
export function nest(f:Option<number>, inner:Option<number[]>){return f({box:{copy:1,next:inner},data:1})}
type Maybe<T> = (p:{x:T;next:Maybe<T[]>|string}|null)=>T
export function nil(f:Maybe<number>){return f(null)}
export function branch(f:Maybe<number>){return f({x:1,next:'end'})}
interface Output<T>{(x:T):{next:Output<T[]>;value:T}}
export function follow(f:Output<number>){return f(4).next([1]).value[0]}
export function short(f?:Output<number>){return f?.(3).next([2]).value[0]}
interface Finite<T>{(arg:{next:T;count:number}):T}
export function finite(f:Finite<string>){return f({next:"ok",count:1})}
interface A<T>{(arg:{owner:B<T[]>}):T}
interface B<U>{(arg:{other:A<U>}):U}
export function m(f:A<number>){return f}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/wrapped_call.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.doesNotMatch(all, /!Function/);
		assert.match(
			all,
			/function (__ccType\$\d+\$\d+)\(\) \{\s*\/\*\* @type \{function\(!\1<!Array<T>>\): number\} \*\/ this.next;/
		);
		assert.match(all, /\{T\} \*\/ this.copy;/);
		assert.match(
			all,
			/\(undefined\|null\|function\(!__ccType\$\d+\$\d+<!Array<T>>\): !Array<T>\)/
		);
		assert.match(
			all,
			/string\|function\(\(null\|!__ccType\$\d+\$\d+<!Array<T>>\)\): !Array<T>/
		);
		assert.match(
			all,
			/function\(!Array<T>\): !__ccType\$\d+\$\d+<!Array<T>>/
		);
		assert.match(
			all,
			/function\(!__ccType\$\d+\$\d+<T>\): !Array<T>\} \*\/ this.owner;/
		);
		assert.ok(
			js.includes('function({next: string, count: number}): string'),
			js
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const owner = {
			next(v: number[]) {
				assert.equal(this, owner);
				return { value: v };
			},
		};
		assert.equal(
			mod.follow(() => owner),
			1
		);
		assert.equal(
			mod.short(() => owner),
			2
		);
		assert.equal(mod.short(), undefined);
		assert.equal(
			mod.nil((v: unknown) => (v === null ? 1 : 0)),
			1
		);
		assert.equal(
			mod.branch((v: { next: string }) => v.next.length),
			3
		);
	}
});

test('recursive callbacks distinguish nullish unions and nested uses of the same generic wrapper', async () => {
	const js = await emit(`
 type Tree=<R>(use:(left:Tree|null,right:Tree|undefined,other:Tree|null|undefined)=>R)=>R;
 type NullOnly=<R>(use:(value:NullOnly|null)=>R)=>R;
 type UndefOnly=<R>(use:(value:UndefOnly|undefined)=>R)=>R;
 type Both=<R>(use:(value:Both|null|undefined)=>R)=>R;
 type Optional=<R>(use:(value?:Optional)=>R)=>R;
 type Step<A>=(next:A)=>void;
 type Nested=<R>(use:Step<Step<Nested|null>>)=>R;
 type Extra=<R>(use:(q:Extra|null|number)=>R)=>R;
 export function root(t:Tree){return t}
 export function a(x:NullOnly){return x}
 export function b(x:UndefOnly){return x}
 export function c(x:Both){return x}
 export function d(x:Optional){return x}
 export function e(x:Nested){return x}
 export function f(x:Extra){return x}
 `);
	assert.match(
		js,
		/@template __ccChild := union\(typeOfVar\("([^"]+)"\),"null"\) =:\s*\* @template __ccChild_ := union\(typeOfVar\("\1"\),"undefined"\) =:\s*\* @template __ccChild__ := union\(typeOfVar\("\1"\),"null","undefined"\) =:\s*\* @param \{function\(__ccChild,__ccChild_,__ccChild__\): R\}/
	);
	// Otherwise identical declarations must not share a differently typed child.
	assert.deepEqual(
		[
			...js.matchAll(
				/@template __ccChild := union\(typeOfVar\("[^"]+"\),([^)]+)\) =:\s*\* @param \{function\(__ccChild\): R\}/g
			),
		].map(m => m[1]),
		['"null"', '"undefined"', '"null","undefined"']
	);
	assert.match(js, /@param \{function\(__ccChild=\): R\}/);
	assert.match(
		js,
		/@param \{function\(function\(__ccChild\): void\): void\}/
	);
	assert.match(js, /function\(\(null\|number\|__ccType\$/);
});
test('Closure evaluates all required paths in nested conditional guards', async () => {
	const js = await emit(`
	type Row={key:any,data:{value:any,active:any}}
	export function pick<T extends Row>(item:T):T extends {key:string,data:{value:number,active:boolean}}?T["data"]["value"]:boolean {throw Error()}
	export function yes():number{return pick({key:'a',data:{value:1,active:true}})}
	export function no():boolean{return pick({key:'a',data:{value:1,active:1}})}
	export function other():boolean{return pick({key:1,data:{value:1,active:true}})}
	interface Cell {value:number}
	export function pair<T extends {a:{value:any},b:{value:any}}>(x:T):T extends {a:Cell,b:Cell}?number:boolean {throw Error()}
	interface Source {value:any;next:Source}
	interface Guard {value:string;next:Guard}
	export function recursive<T extends Source>(x:T):T extends Guard?number:boolean {throw Error()}
	`);
	assert.ok(js.includes('sub(propType("key", Member), "string")'));
	assert.ok(
		js.includes(
			'sub(propType("value", propType("data", Member)), "number")'
		)
	);
	assert.ok(
		js.includes(
			'sub(propType("active", propType("data", Member)), "boolean")'
		)
	);
	for (const key of ['a', 'b'])
		assert.ok(
			js.includes(
				'sub(propType("value", propType("' +
					key +
					'", Member)), "number")'
			)
		);
	assert.doesNotMatch(js, /propType\("next"/);
});

test('Closure types keep all nested readonly tuple layers', async () => {
	const depth = 64;
	const input = 'readonly ['.repeat(depth) + 'number' + ']'.repeat(depth);
	const js = await emit(`export function deep(x:${input}){return x}`);
	const expected =
		'!ReadonlyArray<'.repeat(depth) + 'number' + '>'.repeat(depth);
	assert.ok(js.includes('@param {' + expected + '} x'));
	assert.ok(js.includes('@return {' + expected + '}'));
});
test('Closure types traverse deep named array and tuple chains in both modes', async () => {
	const depth = 2048;
	const aliases = ['type L0=number;'];
	let expected = 'number';
	for (let i = 1; i <= depth; i++) {
		const inner = 'L' + (i - 1);
		const tuple = i % 2 === 1;
		aliases.push(
			'type L' +
				i +
				'=' +
				(tuple ? 'readonly [' + inner + ']' : 'Array<' + inner + '>') +
				';'
		);
		expected = (tuple ? '!ReadonlyArray<' : '!Array<') + expected + '>';
	}
	const file = join(dir, 'layers.ts');
	writeFileSync(
		file,
		aliases.join('\n') +
			'\nexport function box(edges:L' +
			depth +
			'){return edges}'
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/layers.js'), 'utf8');
		assert.ok(js.includes('@param {' + expected + '} edges'));
		assert.ok(js.includes('@return {' + expected + '}'));
	}
});
test('repeated callback types share closed signatures without capturing local types', async () => {
	const source = ['type L0=number;'];
	for (let i = 1; i <= 64; i++) {
		const prior = 'L' + (i - 1);
		source.push('type L' + i + '=(x:' + prior + ')=>' + prior + ';');
	}
	source.push(`
 export function box(x:L64){return x}
 type Unary<T>=(x:T)=>T
 type Outer<T>=(x:Unary<T>)=>Unary<T>
 export function generic<T>(x:Outer<T>){return x}
 class Local { value=1 }
 export function local(x:Outer<Local>){return x}
 export function pair(x:(a:Unary<number>,b:Unary<number>)=>string){return x}
 `);
	const file = join(dir, 'shared_callbacks.ts');
	writeFileSync(file, source.join('\n'));
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/shared_callbacks.js'),
			'utf8'
		);
		assert.ok(js.includes('function(function(T): T): function(T): T'));
		assert.ok(
			js.includes(
				'function(function(!Local): !Local): function(!Local): !Local'
			)
		);
		assert.match(js, /function\((__ccType\$\d+\$\d+),\1\): string/);
		const definitions =
			mode === 'npm'
				? js
				: Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join('\n');
		assert.equal(definitions.match(/@typedef \{function\(/g)?.length, 63);
		assert.equal(
			definitions.match(/@typedef \{function\(number\): number\}/g)
				?.length,
			1
		);
	}
});
test('shared record and dictionary branches retain layouts and null alternatives', async () => {
	const file = join(dir, 'shared_rows.ts');
	const source = ['type Leaf={publicField:number}'];
	for (const name of ['Row', 'Dict']) {
		let child = 'Leaf';
		for (let i = 1; i <= 64; i++) {
			const fields =
				name === 'Row'
					? 'a:' + child + ';b:' + child
					: '[k:string]:' + child + '|null;[k:number]:' + child;
			child = name + i;
			source.push('type ' + child + '={' + fields + '}');
		}
		source.push(
			'export function read' + name + '(x:' + child + '){return x}'
		);
	}
	source.push(`
 type Payload<T>={payload:T}
 type Pair<T>={left:Payload<T>,right:Payload<T>}
 type Branch<T>={a:Pair<T>,b:Pair<T>}
 export function generic<T>(p:Branch<T>){return p.a.left.payload}
 class Local { value=1 }
 export function local(p:Branch<Local>){return p.b.right.payload}
 `);
	writeFileSync(file, source.join('\n'));
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/shared_rows.js'), 'utf8');
		const definitions =
			mode === 'npm'
				? js
				: Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join('\n');
		assert.equal(definitions.match(/publicField: number/g)?.length, 4);
		assert.match(js, /\{a: (__ccType\$\d+\$\d+), b: \1\}/);
		assert.match(
			js,
			/!Object<string, \(null\|(__ccType\$\d+\$\d+)\)>\|!Object<number, \1>/
		);
		assert.ok(js.includes('{left: {payload: T}, right: {payload: T}}'));
		assert.ok(
			js.includes('{left: {payload: !Local}, right: {payload: !Local}}')
		);
	}
});
test('deep heterogeneous tuples, records and nullable arrays retain their leaf', async () => {
	const depth = 2048;
	const source = ['type Root = {publicField:number}'];
	const file = join(dir, 'branches.ts');
	const cases = [
		['Pair', 'readonly [string, ', ']', '!ReadonlyArray<(string|', ')>'],
		['Row', '{v: ', '}', '{v: ', '}'],
		['Load', '() => Promise<', '>', 'function(): !Promise<', '>'],
		['Sink', '(x: ', ') => number', 'function(', '): number'],
		['Maybe', 'Array<', '> | null', '(null|!Array<', '>)'],
	] as const;
	for (const [name, left, right] of cases) {
		let child = 'Root';
		for (let i = 0; i < depth; i++) {
			const alias = name + i;
			source.push('type ' + alias + '=' + left + child + right);
			child = alias;
		}
		source.push(
			'export function read' + name + '(x:' + child + '){return x}'
		);
		source.push(
			'export function expose' +
				name +
				'(x:' +
				child +
				'){return JSON.stringify(x)}'
		);
	}
	writeFileSync(file, source.join('\n'));
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/branches.js'), 'utf8');
		for (const [, , , left, right] of cases) {
			const expected =
				left.repeat(depth) +
				'{publicField: number}' +
				right.repeat(depth);
			assert.ok(js.includes('@param {' + expected + '} x'), left);
			assert.ok(js.includes('@return {' + expected + '}'), left);
		}
	}
});
test('deep dictionary values retain each key and the terminal type', async () => {
	const source = ['type Row0={publicField:number}'];
	let expected = '{publicField: number}';
	for (let i = 1; i <= 2048; i++) {
		const child = 'Row' + (i - 1);
		const numeric = i % 2 ? ';[n:number]:' + child : '';
		source.push('type Row' + i + '={[k:string]:' + child + numeric + '}');
		expected =
			'!Object<' +
			(numeric ? '(string|number)' : 'string') +
			', ' +
			expected +
			'>';
	}
	source.push('export function box(x:Row2048){return x}');
	const js = await emit(source.join('\n'));
	assert.ok(js.includes('@param {' + expected + '} x'));
	assert.ok(js.includes('@return {' + expected + '}'));
});

test('deep indexed and conditional member projections retain the leaf', async () => {
	const depth = 1024;
	const source = ['type Row0={publicField:number}'];
	let child = 'Row0';
	for (let i = 1; i <= depth; i++) {
		const value =
			i % 2
				? '{ok:' + child + ',none:unknown}[K]'
				: "K extends 'ok' ? " + child + ' : unknown';
		const name = 'Row' + i;
		source.push(
			'interface ' + name + "<K extends 'ok'|'none'>{item:" + value + '}'
		);
		child = name + "<'ok'>";
	}
	source.push('export function box(x:' + child + '){return x}');
	const js = await emit(source.join('\n'));
	for (const tag of ['@param', '@return']) {
		const signature = js.split('\n').find(line => line.includes(tag))!;
		assert.equal(signature.match(/<string, /g)?.length, depth);
		assert.ok(
			signature.includes('{publicField: number}' + '>'.repeat(depth))
		);
	}
});

test('deep rest callbacks retain array and tuple arguments', async () => {
	const source = ['type Payload0=number'];
	let expected = 'number';
	for (let i = 1; i <= 2048; i++) {
		const child = 'Payload' + (i - 1);
		const rest = i % 2 ? child + '[]' : '[' + child + ', string]';
		source.push('type Payload' + i + '=(...x:' + rest + ') => number');
		expected =
			i % 2
				? 'function(...' + expected + '): number'
				: 'function(' + expected + ',string): number';
	}
	source.push('export function box(x:Payload2048){return x}');
	const js = await emit(source.join('\n'));
	assert.ok(js.includes('@param {' + expected + '} x'));
	assert.ok(js.includes('@return {' + expected + '}'));
});
test('finite generic tuple recursion retains its terminal element', async () => {
	const js = await emit(`
		type Steps<T extends unknown[]> = [T['length'] extends 4 ? string : Steps<[...T,0]>];
		export function f(x:Steps<[]>) { return x }
	`);
	assert.ok(
		js.includes(
			'@return {' + '!Array<'.repeat(5) + 'string' + '>'.repeat(5) + '}'
		)
	);
});
test('branching records preserve every growing edge and leave finite side paths alone', async () => {
	const file = join(dir, 'branching.ts');
	writeFileSync(
		file,
		`
 type Tree<T>={value:T;left?:Tree<T[]>;right?:Tree<{item:T}>};
 type Row={publicName:string};
 export function read(x:Tree<Row>){return x.left?.right?.value.item[0].publicName}
 export function reverse(x:Tree<Row>){return x.right?.left?.value[0].item.publicName}
 export function show(x:Tree<Row>){return JSON.stringify(x)}
 type Mix<T>={child?:T|Mix<T[]>|Mix<{item:T}>}
 export function nested(x:Mix<Mix<number>>){return x}
 type Root<T>={payload:T;left?:Back<T>;right?:Stable<T[]>}
 type Back<T>={value:T;back?:Root<T>}
 type Stable<T>={one:T;other?:Stable<T>}
 export function finite(x:Root<string>){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/branching.js'), 'utf8');
		const types =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(types, /<!Array<T>>\)\} \*\/ this\.left/);
		assert.match(types, /<!__ccType\$\d+\$\d+<T>>\)\} \*\/ this\.right/);
		assert.match(
			types,
			/\|!(__ccType\$\d+\$\d+)<!Array<T>>\|!\1<!__ccType\$\d+\$\d+<T>>\)\} \*\/ this\.child/
		);
		assert.match(js, /@return \{\{payload: string, left:/);
		assert.match(types, /one: !Array<string>/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const input = {
			value: { publicName: 'root' },
			left: {
				value: [],
				right: { value: { item: [{ publicName: 'a' }] } },
			},
			right: {
				value: { item: { publicName: 'b' } },
				left: { value: [{ item: { publicName: 'c' } }] },
			},
		};
		assert.equal(mod.read(input), 'a');
		assert.equal(mod.reverse(input), 'c');
		assert.deepEqual(JSON.parse(mod.show(input)), input);
	}
});

test('mutually recursive records keep both public shapes and distinguish finite conditional steps', async () => {
	const file = join(dir, 'mutual_records.ts');
	writeFileSync(
		file,
		`
 type Left<T>={left:T;next?:Right<{item:T}>}
 type Right<U>={right:U;back?:Left<U>}
 type Data={publicLabel:string};
 export function expose(x:Left<Data>){return JSON.stringify(x)}
 export function read(x:Left<Data>){return x.next?.back?.left.item.publicLabel}
 const x:Left<Data>={left:{publicLabel:'one'},next:{right:{item:{publicLabel:'two'}},back:{left:{item:{publicLabel:'three'}}}}};
 export const wire=expose(x),label=read(x);
 type Step<T>={one:T;next?:Stop<{item:T}>}
 type Stop<T>={two:T;back?:T extends {item:{item:number}}?null:Step<T>}
 export function finite(x:Step<number>){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/mutual_records.js'), 'utf8');
		const types =
			mode === 'npm'
				? js
				: Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join(' ');
		assert.match(types, /@type \{T\} \*\/ this\.item/);
		assert.match(types, /!__ccType\$\d+\$\d+<!__ccType\$\d+\$\d+<T>>/);
		assert.match(
			js,
			/two: \{item: \{item: number\}\}, back: \(undefined\|null\)/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const next = JSON.parse(mod.wire).next;
		assert.equal(next.right.item.publicLabel, 'two');
		assert.equal(next.back.left.item.publicLabel, 'three');
		assert.equal(mod.label, 'three');
	}
});

test('both conditional layouts stay public when recursive branches grow arrays', async () => {
	const file = join(dir, 'conditional_growth.ts');
	writeFileSync(
		file,
		`
interface Nest<T> {value:T extends number ? {n:T;next:Nest<T[]>}:{data:T;next:Nest<T[]>}}
type Chain<T> = {value:T extends number ? {n:T;next:Chain<readonly T[]>}:{data:T;next:Chain<readonly T[]>}}
export function read(x:Nest<number>){return x.value.next.value.data[0]}
export function alias(x:Chain<{opaque:string}>){return x.value.next.value.data[0].opaque}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/conditional_growth.js'),
			'utf8'
		);
		assert.match(js, /@return \{number\}/);
		assert.match(js, /@return \{string\}/);
		assert.match(js, /x\.value\.next\.value\.data\[0\]\.opaque/);
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.doesNotMatch(all, /\?/);
		for (const array of ['Array', 'ReadonlyArray']) {
			assert.ok(all.includes('!' + array + '<T>'));
		}
		assert.equal(all.match(/@type \{T\} \*\/ this\.data;/g)?.length, 2);
		if (mode === 'remix') {
			const { properties } = JSON.parse(
				readFileSync(join(dir, 'manifest.json'), 'utf8')
			);
			for (const name of ['value', 'n', 'next', 'data', 'opaque'])
				assert.ok(properties.includes(name));
		}
	}
});

test('direct recursive records preserve wrapper fields and leave finite conditionals intact', async () => {
	const file = join(dir, 'recursive_object.ts');
	writeFileSync(
		file,
		`
 type Grow<T>={payload:T,next?:Grow<{item:T}>};
 interface List<T>{data:T;next?:List<ReadonlyArray<T>>}
 type Finite<T>={value:T,next?:T extends {item:number}?null:Finite<{item:T}>};
 type Row={visibleName:string};
 export function expose(x:Grow<Row>,y:List<Row>){return JSON.stringify([x,y])}
 export function finite(x:Finite<number>){return x}
 const x:Grow<Row>={payload:{visibleName:'a'},next:{payload:{item:{visibleName:'b'}}}};
 const y:List<Row>={data:{visibleName:'c'},next:{data:[{visibleName:'d'}]}};
 export const wire=expose(x,y);
 type Internal<T>={label:T,next?:Internal<{entry:T}>};
 function read(v:Internal<Row>){return v.next?.label.entry.visibleName}
 const internal:Internal<Row>={label:{visibleName:'e'},next:{label:{entry:{visibleName:'f'}}}};
 export const value=read(internal);
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/recursive_object.js'),
			'utf8'
		);
		assert.match(
			js,
			/\{value: number, next: \(undefined\|\{value: \{item: number\}, next: \(undefined\|null\)\}\)\}/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const [x, y] = JSON.parse(mod.wire);
		assert.equal(x.next.payload.item.visibleName, 'b');
		assert.equal(y.next.data[0].visibleName, 'd');
		assert.equal(mod.value, 'f');
	}
});

test('expanding tuple aliases widen only the recursive edge in both modes', async () => {
	const file = join(dir, 'growing.ts');
	writeFileSync(
		file,
		`
		type Grow<T>=[T,Grow<T[]>];
		type Deep<T>=readonly [T,Deep<T[]>];
		type Entry={publicField:string};
		type Flip<A,B>=[A,Flip<B,A>];
		type Steps<T extends unknown[]>=[T['length'] extends 4 ? string : Steps<[...T,0]>];
		type Same<T>=readonly [T,Same<T>];
		export function mutable(input:Grow<number>){return input}
        export function append(input:Grow<number>, child:Grow<number[]>){
            input.push(child)
            return input.map(t=>typeof t==='number'?t:t.length)
        }
        export function open<T>(input:Grow<T>){return input}
		export function immutable(input:Deep<string>){return input}
        export function lengths(input:Deep<string>){return input.map(x=>typeof x==='string'?x.length:x[0].length)}
        export function openReadonly<T>(input:Deep<T>){return input}
		export function value(input:Grow<Entry>){return input[0].publicField}
		export function finite(input:Steps<[]>){return input}
		export function alternating(input:Flip<number,string>){return input}
		export function same(input:Same<number>){return input}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/growing.js'), 'utf8');
		assert.match(
			js,
			/@return \{!Array<\(number\|!Array<__ccType\$\d+\$\d+>\)>\}/
		);
		assert.match(
			js,
			/@return \{!ReadonlyArray<\(string\|__ccType\$\d+\$\d+\)>\}/
		);
		assert.match(
			js,
			/@param \{!Array<\(\{publicField: string\}\|!Array<__ccType\$\d+\$\d+>\)>\} input/
		);
		const definitions =
			mode === 'npm'
				? js
				: Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join('\n');
		assert.match(
			definitions,
			/@typedef \{!Array<\(number\|!Array<(__ccType\$\d+\$\d+)>\)>\} \*\/ var \1;/
		);
		assert.match(
			definitions,
			/@typedef \{!ReadonlyArray<\(!Array<string>\|!ReadonlyArray<(__ccType\$\d+\$\d+)>\)>\} \*\/ var \1;/
		);
		assert.ok(
			js.includes('@return {!ReadonlyArray<(T|!ReadonlyArray<?>)>}')
		);
		assert.ok(js.includes('@return {!Array<(T|!Array<?>)>}'));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const child = [[1], []];
		const input = [3, child];
		assert.deepEqual(mod.append(input, child), [3, 2, 2]);
		assert.equal(input[2], child);
		assert.deepEqual(mod.lengths(['abc', [['one'], []]]), [3, 1]);
		assert.ok(js.includes('[0].publicField'));
		assert.ok(
			js.includes(
				'@return {' +
					'!Array<'.repeat(5) +
					'string' +
					'>'.repeat(5) +
					'}'
			)
		);
		assert.ok(js.includes('!Array<(number|!Array<(string|__ccType$'));
		assert.ok(js.includes('!ReadonlyArray<(number|__ccType$'));
	}
});
test('named and optional recursive tuples distinguish growing from stable type arguments', async () => {
	const file = join(dir, 'chains.ts');
	writeFileSync(
		file,
		`
        type Chain<T> = readonly [head:T, depth:number, tail:Chain<ReadonlyArray<T>>|null];
        type Optional<T> = [head:T, tail?:Optional<readonly T[]>];
        type Duplicate<T,U>=[T,U,Duplicate<Array<T>,T>];
        type Stable<T,U>=[T,U,Stable<T,T[]>];
        type Nested<T> = Array<T|Nested<T[]>>;
        type Items<T> = readonly (T|Items<ReadonlyArray<T>>)[];
        export function items(x:Items<string>){return x}
        export function map(x:Items<string>){return x.map(t=>typeof t==='string'?t.length:t.length)}
        export function nested(x:Nested<number>){return x}
        export function head(x:Chain<string>){return x[0]}
        export function next(x:Optional<number>){return x[1]}
        export function duplicate(x:Duplicate<number,string>){return x[1]}
        export function finite(x:Stable<number,string>){return x}
    `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/chains.js'), 'utf8');
		const definitions =
			mode === 'npm'
				? js
				: Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join('\n');
		assert.match(
			definitions,
			/@typedef \{!ReadonlyArray<\(!ReadonlyArray<string>\|!ReadonlyArray<(__ccType\$\d+\$\d+)>\)>\} \*\/ var \1;/
		);
		assert.match(
			js,
			/@return \{!ReadonlyArray<\(string\|__ccType\$\d+\$\d+\)>\}/
		);
		assert.match(
			js,
			/@return \{!Array<\(number\|!Array<__ccType\$\d+\$\d+>\)>\}/
		);
		assert.match(
			js,
			/@param \{!ReadonlyArray<\(null\|string\|number\|!ReadonlyArray<\?>\)>\} x/
		);
		assert.match(
			js,
			/@param \{!Array<\(undefined\|number\|!Array<\?>\)>\} x/
		);
		assert.match(
			js,
			/@return \{\(undefined\|!Array<\([^)]*!ReadonlyArray<number>/
		);
		assert.match(js, /@param \{!Array<\(string\|number\|!Array<\?>\)>\} x/);
		assert.match(js, /@return \{!Array<\(string\|number\|__ccType\$/);
	}
});

test('mutually recursive tuples preserve each payload before a growing cycle repeats', async () => {
	const file = join(dir, 'mutual.ts');
	writeFileSync(
		file,
		`
		type Left<T>=readonly [value:T,next:Right<T[]>];
		type Right<T>=[value:T,next?:Left<T>];
		type Entry={publicField:string};
		export function start(x:Left<number>){return x}
		export function back(x:Right<boolean>){return x}
		export function nested(x:Left<number>){return x[1][0][0]}
		export function expose(x:Left<Entry>){return JSON.stringify(x)}
		type One<T,U>=[T,U,Two<T,T[]>];
		type Two<T,U>=[U,One<T,U>];
		export function stable(x:One<string,boolean>){return x}
		type Red<A,B>=[A, Blue<B,A[]>];
		type Blue<A,B>=readonly [A, Red<A,B>];
		export function swapped(x:Red<string,number>){return x}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/mutual.js'), 'utf8');
		assert.ok(
			js.includes(
				'@return {!ReadonlyArray<(number|!Array<(undefined|!Array<number>|!ReadonlyArray<?>)>)>}'
			)
		);
		assert.ok(
			js.includes(
				'@return {!Array<(undefined|boolean|!ReadonlyArray<(boolean|!Array<?>)>)>}'
			)
		);
		assert.ok(
			js.includes(
				'@return {!Array<(string|!ReadonlyArray<(number|!Array<?>)>)>}'
			)
		);
		assert.ok(js.includes('@return {!Array<(string|boolean|__ccType$'));
		assert.ok(js.includes('!Array<{publicField: string}>'));
		assert.ok(js.includes('@return {number}'));
	}
});

test('branching tuples follow independent paths and keep stable recursive siblings', async () => {
	const file = join(dir, 'fork.ts');
	writeFileSync(
		file,
		`
		type Fork<T> = readonly [T,Left<T[]>,Right<T>]
		type Left<T> = [T,Fork<T>]
		type Right<T> = readonly [T,Fork<readonly T[]>]
		type Stable<T> = [T,Stable<T>|Stable<T[]>];
		type Row={publicField:string};
		export function fork(x:Fork<string>){return x}
		export function fromLeft(x:Left<number>){return x}
		export function fromRight(x:Right<number>){return x}
		export function left(x:Fork<number>){return x[1][0][0]}
		export function right(x:Fork<number>){return x[2][0]}
		export function expose(x:Fork<Row>){return JSON.stringify(x)}
		export function stable(x:Stable<boolean>){return x}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/fork.js'), 'utf8');
		assert.ok(
			js.includes(
				'@return {!ReadonlyArray<(string|!Array<(!Array<string>|!ReadonlyArray<?>)>|!ReadonlyArray<(string|!ReadonlyArray<?>)>)>}'
			)
		);
		assert.ok(
			js.includes(
				'@return {!Array<(number|!ReadonlyArray<(number|!Array<?>|!ReadonlyArray<(number|!ReadonlyArray<?>)>)>)>}'
			)
		);
		assert.ok(js.includes('!Array<{publicField: string}>'));
		assert.ok(
			js.includes(
				'!ReadonlyArray<(!ReadonlyArray<?>|{publicField: string})>'
			)
		);
		assert.equal(js.split('@return {number}').length, 3);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		assert.match(
			js + Object.values(manifest.definitions).join(' '),
			/!Array<\(boolean\|(?:!Array<\?>\|__ccType\$\d+\$\d+|__ccType\$\d+\$\d+\|!Array<\?>)\)>/
		);
	}
});

test('branching and rest tuple cycles retain their checked positions', async () => {
	const file = join(dir, 'branches.ts');
	writeFileSync(
		file,
		`
		type Tree<T> = [T,Tree<T[]>,Tree<readonly T[]>]
		type Forest<T> = readonly [T,...Forest<T[]>[]]
		type Many<T> = [T,Many<T[]>,...number[]]
		type More<T> = [T,More<T[]> | More<readonly T[]>]
		export function tree(x:Tree<string>){return x}
		export function forest(x:Forest<boolean>){return x}
		export function many(x:Many<string>){return x}
		export function more(x:More<string>){return x}
		export function child(x:Tree<string>){return x[2][0]}
		type Middle<T>=[...number[], T, Middle<T[]>]
		export function middle(x:Middle<string>){return x[1]}
		export function distant(x:Forest<string>){return x[4][0]}
		type Pair<T> = [T,Pair<[T]>]
		export function pair(x:Pair<boolean>){return x}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/branches.js'), 'utf8');
		assert.equal(
			js.split('@return {!Array<(string|!Array<?>)>}').length,
			3
		);
		assert.match(
			js,
			/@return \{!ReadonlyArray<\(boolean\|__ccType\$\d+\$\d+\)>\}/
		);
		assert.ok(js.includes('@return {!Array<(string|number|!Array<?>)>}'));
		assert.ok(js.includes('@return {!ReadonlyArray<string>}'));
		assert.ok(js.includes('@return {!Array<string>}'));
		assert.ok(js.includes('@return {!Array<(boolean|!Array<?>)>}'));
		assert.ok(
			js.includes(
				'@type {!Array<(string|number|!Array<(number|!Array<string>|!Array<?>)>)>}'
			)
		);
	}
});

test('growing tuples keep wrapped fields and concrete union inputs', async () => {
	const file = join(dir, 'wrapped_tuple.ts');
	writeFileSync(
		file,
		`
		type Row<T>=[{field:T},Row<T[]>];
		type Next<T>=[T,Next<{entry:T}>|null];
		type Entry={publicName:string};
		export function read(x:Row<number>){return x[0].field}
		export function next(x:Next<string>){return x[1]![0].entry}
		export function expose(x:Row<Entry>){return JSON.stringify(x)}
		export function escape(x:Next<Entry>){return JSON.stringify(x)}
		type Action={eventName:string};
		function serialize(x:Next<Action>){return JSON.stringify(x)}
		export function action(){return serialize([{eventName:"load"},[{entry:{eventName:"shown"}},null]])}
		type G<T>=(T|G<T[]>)[];
		type I<T>=readonly [T|I<T[]>];
		type E={data:string};
		export function more(x:G<G<E>|number>){return x}
		export function other(x:I<I<E>|number>){return x}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/wrapped_tuple.js'), 'utf8');
		assert.match(
			js,
			/!Array<\(\{data: string\}\|!Array<__ccType\$\d+\$\d+>\)>/
		);
		assert.match(
			js,
			/!ReadonlyArray<\(\{data: string\}\|__ccType\$\d+\$\d+\)>/
		);
		assert.ok(js.includes('{field: {publicName: string}}'));
		assert.ok(js.includes('@type {!Array<{entry: string}>}'));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(JSON.parse(mod.action())[1][0].entry.eventName, 'shown');
	}
});

test('expanding tuple accesses retain their receiver and evaluate it once', async () => {
	const file = join(dir, 'positions.ts');
	writeFileSync(
		file,
		`
		type Grow<T> = [T,Grow<T[]>]
		type Pair<A,B> = readonly [A,Pair<B[],A>]
		export function invoke(next:()=>Grow<()=>boolean>){return next()[0]()}
		export function increment(next:()=>Grow<number>){
			const old=next()[0]++
			next()[0]+=2
			return old
		}
		export function rotate(row:Pair<number,{secretName:string}>){return row[1][0][0].secretName}
		export function quoted(row:Grow<string>){return row['0']}
        export function read(row?:Grow<string>){return row?.[0].toUpperCase()}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/positions.js'), 'utf8');
		assert.ok(js.includes('@type {!Array<number>}'));
		assert.ok(js.includes('@type {!Array<function(): boolean>}'));
		assert.ok(
			js.includes('@type {!ReadonlyArray<!Array<{secretName: string}>>}')
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		let calls = 0;
		const receiver = [
			function (this: unknown) {
				return this === receiver;
			},
			[],
		];
		assert.equal(
			mod.invoke(() => {
				calls++;
				return receiver;
			}),
			true
		);
		const row = [4, []];
		assert.equal(
			mod.increment(() => {
				calls++;
				return row;
			}),
			4
		);
		assert.equal(calls, 3);
		assert.equal(row[0], 7);
		assert.equal(mod.rotate([1, [[{ secretName: 'ok' }], []]]), 'ok');
		assert.equal(mod.read(undefined), undefined);
		assert.equal(mod.read(['ok', []]), 'OK');
		assert.match(
			js,
			/@type \{!IObject<string, string>\}[^\n]*\[['"]0['"]\]/
		);
		assert.equal(mod.quoted(['ok', []]), 'ok');
	}
});
test('tuple destructuring preserves positional reads and iterator semantics', async () => {
	const file = join(dir, 'destructure.ts');
	writeFileSync(
		file,
		`
		type Grow<T>=[T,Grow<T[]>];
		export function unpack(row:Grow<number>){ const [first]=row;return first }
		export function head([first]:Grow<number>){return first}
		export function pair([n,text]:readonly [number,string]){return n+text.length}
		export function tail([s,...ns]:[string,number,...number[]]){return s.length+ns[0]}
		export function defaults([,s="ok"]:[number,string?]){return s.length}
		export function absent([x]:[null,number]){return x}
        export function missing([x]:[undefined,string]){return x}
        export function update([n]:[number,string]){return n++ + ++n}
		export function assign(row:[number,string]){let [n,s]=row;n=4;return n+s.length}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/destructure.js'), 'utf8');
		assert.equal(js.match(/@type \{number\} \*\/\s*\(first\)/g)?.length, 2);
		assert.ok(js.includes('@type {string}'));
		assert.ok(js.includes('@param {!ReadonlyArray<'));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		let closed = 0;
		const row = {
			0: 9,
			*[Symbol.iterator]() {
				try {
					yield 3;
					yield [];
				} finally {
					closed++;
				}
			},
		};
		assert.equal(mod.unpack(row), 3);
		assert.equal(mod.head(row), 3);
		assert.equal(closed, 2);
		assert.equal(mod.pair([4, 'abc']), 7);
		assert.equal(mod.tail(['abc', 1]), 4);
		assert.equal(mod.defaults([5]), 2);
		assert.equal(mod.assign([7, 'abc']), 7);
		assert.equal(mod.update([4, 'x']), 10);
		assert.match(js, /@type \{null\}[^\n]*@type \{\*\}/);
		assert.match(js, /@type \{undefined\}[^\n]*@type \{\*\}/);
		assert.equal(mod.absent([null, 1]), null);
		assert.equal(mod.missing([undefined, 's']), undefined);
	}
});
test('nested tuple declarations retain precise names and iterator order', async () => {
	const file = join(dir, 'nested.ts');
	writeFileSync(
		file,
		`
		type Row = readonly [number,readonly [string,...string[]]];
		export function decode(next:()=>Row){
			const [n,[s,...tail]]=next();
			return n+s.length+tail.length;
		}
		export function alias(row:Row){
			const source=row;
			const [n,[s]]=(((source as Row)!) satisfies Row);
			return n+s.length;
		}
		export function literal(s:string){
			const [n,[item]]=[1,[{privateLabel:s}]] as const;
			return item.privateLabel+n;
		}
		export function fallback(row:[number,[string?]?]){
			const [n,[s='x']=['ok']]=row;
			return n+s.length;
		}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/nested.js'), 'utf8');
		assert.ok(js.includes('@param {function(): !ReadonlyArray<'));
		assert.ok(js.includes('@type {number} */ n'));
		assert.ok(js.includes('@type {string} */ s'));
		assert.ok(js.includes('@type {!Array<string>}'));
		assert.equal(js.match(/@type \{!Iterable<\?>\} \*\/\s*\(/g)?.length, 4);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const events: string[] = [];
		function* inner() {
			events.push('inner');
			yield 'abc';
			yield 'tail';
		}
		function* outer() {
			try {
				yield 2;
				yield inner();
			} finally {
				events.push('close');
			}
		}
		assert.equal(
			mod.decode(() => {
				events.push('next');
				return outer();
			}),
			6
		);
		assert.deepEqual(events, ['next', 'inner', 'close']);
		assert.equal(mod.fallback([4]), 6);
		assert.equal(mod.fallback([4, []]), 5);
		assert.equal(mod.alias([3, ['abc']]), 6);
		assert.equal(mod.literal('x'), 'x1');
	}
});
test('nested tuple parameters preserve element contracts and positional reads', async () => {
	const file = join(dir, 'patterns.ts');
	writeFileSync(
		file,
		`
		type Pair=readonly [number,string];
		type Row=readonly [number,Pair];
		type Generic<T>=readonly [number,readonly [T,string]];
		export function pick<T>([a,[b,c]]:Generic<T>):T{return b}
		export function read(row:Generic<boolean>):boolean{return pick(row)}
		export function collect<T>(rows:Generic<T>[]){return rows.map(([a,[b,c]])=>b)}
		type WithTail=readonly [number,[string,string,boolean]];
		export function rest([n,[a,...tail]]:WithTail){return n+a.length+tail[0].length}
		export function local(input:WithTail){const [n,[a,...tail]]=input;return n+a.length+tail[0].length}
		export function nested([a,[b,c]]:[number,readonly [number,string]]){return b+c.length+a}
		export function wider([a,[b,c]]:readonly [number|boolean,Pair]){return b+c.length}
		export function narrower(input:Row){return wider(input)}
		export function unpack([a,[b,c]]:Row){return a+b+c.length}
		export function mutable([n,[obj]]:[number,[{publicName:string}]]){return n+obj.publicName.length}
		export function mapped(rows:Row[]){return rows.map(([a,[b,c]])=>a+b+c.length)}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js =
			readFileSync(join(dir, 'modules/patterns.js'), 'utf8') +
			(mode === 'remix'
				? Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join('\n')
				: '');
		assert.ok(
			js.includes('@extends {IArrayLike<E>} @extends {ReadonlyArray<?>}')
		);
		assert.ok(js.includes('function(): !Iterator<E>'));
		assert.ok(js.includes('function(number): (E|undefined)'));
		assert.ok(
			js.includes(
				'@param {(!ReadonlyArray<(number|!ReadonlyArray<(string|T)>)>|!'
			)
		);
		assert.ok(
			js.includes(
				'function(!ReadonlyArray<(number|!ReadonlyArray<(string|boolean)>)>): boolean'
			)
		);
		assert.ok(js.includes('this.pop'));
		assert.ok(js.includes('@type {{publicName: string}}'));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.read([1, [true, 'ok']]), true);
		assert.deepEqual(mod.collect([[1, [false, 'ok']]]), [false]);
		assert.ok((js.match(/@type \{!Array<string>\}/g)?.length ?? 0) >= 2);
		assert.equal(mod.rest([1, ['ok', 'yes', true]]), 6);
		assert.equal(mod.local([1, ['ok', 'yes', true]]), 6);
		assert.equal(mod.unpack([1, [2, 'ok']]), 5);
		assert.equal(mod.nested([1, [2, 'ok']]), 5);
		assert.equal(mod.narrower([1, [2, 'ok']]), 4);
		assert.equal(mod.mutable([3, [{ publicName: 'ok' }]]), 5);
		assert.deepEqual(mod.mapped([[1, [2, 'ok']]]), [5]);
	}
});
test('an explicitly typed parser keeps its declared return across an external any boundary', async () => {
	const file = join(dir, 'parser.ts');
	writeFileSync(
		file,
		`
		type State={externalName:string};
		export const load:(s:string)=>State = s=>{
			s=s.trim();
			return JSON.parse(s);
		};
		export const extract:(s:string)=>State = s=>JSON.parse(s);
		export const narrow:(s:string)=>State = s=>({externalName:s, count:1});
		export const mixed:(s:string)=>State = s=>{if(!s)return 4;return JSON.parse(s)};
		export const explicit:(s:string)=>State = (s):any=>JSON.parse(s);
		export const discard:(s:string)=>void = s=>JSON.parse(s);
		export const cast:(s:string)=>State = s=>4 as any;
		export const overloaded:{(s:string):State;(n:number):number}=x=>JSON.parse(String(x));
		export const proto:()=>string=()=>Object.getPrototypeOf({});
		export function shadow(JSON:{parse(s:string):any}){
			const read:()=>string=()=>JSON.parse('0');
			return read();
		}
		export function narrowed(values:number[]){
			const hidden:any[]=values;
			const read:()=>string=()=>hidden.pop();
			return read();
		}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/parser.js'), 'utf8');
		assert.equal(
			js.match(/@return \{\{externalName: string\}\}/g)?.length,
			2
		);
		assert.equal(
			js.match(/@type \{\{externalName: string\}\}/g)?.length,
			2
		);
		assert.ok(
			js.includes('@return {{externalName: string, count: number}}')
		);
		assert.equal(js.match(/@return \{\?\}/g)?.length, 8);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.load(' {"externalName":"ok"} ').externalName, 'ok');
		assert.equal(mod.narrow('x').count, 1);
	}
});
test('indexed method results share the exact projection with other records', async () => {
	const js = await emit(`
	type Copy<T> = T extends {payload:infer V} ? V : T
	interface Rows<T> { items():Array<Copy<T>> }
	interface Dictionary<K,V> {
		snapshot():{[P in PropertyKey]:Copy<V>}
		values():Rows<V>
		keys():Rows<K>
	}
	export function read(d:Dictionary<string,{payload:number}>):number {
		return d.values().items()[0]!
	}
	`);
	assert.match(js, /@param .*<string, \{payload: number\}, number>\} d/);
	assert.match(
		js,
		/function\(\): !Object<\(string\|number\|symbol\), __ccMember\$0>\} \*\/ this\.snapshot/
	);
	assert.match(
		js,
		/function\(\): !__ccType\$\d+\$\d+<V, __ccMember\$0>\} \*\/ this\.values/
	);
	assert.doesNotMatch(
		js,
		/function\(\): !__ccType\$\d+\$\d+<K, __ccMember\$0>\} \*\/ this\.keys/
	);
	assert.match(js, /function\(\): !Array<__ccMember\$0>\} \*\/ this\.items/);
});

test('keyed record methods share a value projection and retain selected call types', async () => {
	const file = join(dir, 'keyed.ts');
	writeFileSync(
		file,
		`
	interface Table<T extends object>{
		get<K extends keyof T>(key:K):T[K];
		set<K extends keyof T>(key:K,value:T[K]):this;
		update<K extends keyof T>(key:K,fn:(v:T[K])=>T[K]):this;
	}
	export function read(x:Table<{a:string,b:number}>,y:Table<{valid:boolean}>) {
		x.set('a','new');
		x.update('b',n=>n+1);
		return y.get('valid') ? x.get('b') : 0;
	}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js =
			readFileSync(join(dir, 'modules/keyed.js'), 'utf8') +
			(mode === 'remix'
				? Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join('\n')
				: '');
		assert.match(
			js,
			/<\{a: string, b: number\}, \(string\|number\), \?>\} x/
		);
		assert.match(js, /<\{valid: boolean\}, boolean, boolean>\} y/);
		assert.match(
			js,
			/@type \{function\([^)]+\): __ccMember\$0\} \*\/ this.get/
		);
		assert.match(js, /function\(__ccMember\$0Input\): __ccMember\$0/);
		assert.match(js, /@type \{function\(string\): number\} \*\/ \(x.get\)/);
		assert.match(
			js,
			/@type \{function\(string\): boolean\} \*\/ \(y.get\)/
		);
		assert.doesNotMatch(js, /\{\?\}|<\?>/);
	}
});

test('intersection aliases retain keyed projections shared across methods', async () => {
	const file = join(dir, 'intersection_keyed.ts');
	writeFileSync(
		file,
		`
 interface Store<T>{
   get<K extends keyof T>(key:K):T[K];
   set<K extends keyof T>(key:K,value:T[K]):this;
   update<K extends keyof T>(key:K,fn?:(v:T[K]|undefined)=>T[K]):this;
 }
 type Both<T>=Store<T>&Readonly<T>;
 export function mixed(s:Both<{name:string,count:number}>) {
 s.update?.('count', n=>(n??0)+1)
 const update=s.update
 return update('name',x=>(x??'').trim()).get('name')
}
export function read(x:Both<{version?:string}>, y:Both<{count:number}>){return x.get('version')??y.get('count')}
 `
	);
	await compile([file], config, dir, 'npm');
	const js = readFileSync(join(dir, 'modules/intersection_keyed.js'), 'utf8');
	assert.match(
		js,
		/<\{version: \(undefined\|string\)\}, \(undefined\|string\), \(undefined\|string\)>\} x/
	);
	assert.match(js, /<\{count: number\}, number, number>\} y/);
	assert.match(
		js,
		/<\{name: string, count: number\}, \(string\|number\), \?>\} s/
	);
	assert.match(
		js,
		/function\(\(undefined\|__ccMember\$0Input\)\): __ccMember\$0/
	);
	assert.match(js, /return \/\*\* @type \{function\(string\): string\}/);
});

test('a fixed element key stays distinct from a method-local key', async () => {
	const js = await emit(`
	interface Mixed<T,K extends keyof T> {
		items():Array<T[K]>;
		get<P extends keyof T>(p:P):T[P];
	}
	export function use(x:Mixed<{a:string,b:number},'b'>) {return x.items()}
	`);
	assert.match(js, /, string, number, \(string\|number\)>\} x/);
	assert.match(js, /!Array<__ccMember\$0>\} \*\/ this\.items/);
	assert.match(js, /: __ccMember\$1\} \*\/ this\.get/);
});

test('keyed method casts are independent of declaration order and preserve optional invocation', async () => {
	const file = join(dir, 'early.ts');
	writeFileSync(
		file,
		`
	interface Table<T> {
		get<K extends keyof T>(key:K):T[K]
		head<K extends keyof T>(...args:[K,string]):T[K]
		bound<K extends keyof T>(this:Table<T>,key:K):T[K]
	}
	declare const table:Table<{name:string, size:number}>;
	export function first(){return table.get("size")}
	export function withReceiver(){return table.bound("size")}
	export function maybe(t?:Table<{name:string,size:number}>){return t?.get("name")}
	export function missing(t?:Table<{name:string,none:null,absent:undefined}>){
		const absent=t?.get("absent");
		const none=t?.head("none","hint");
		return absent===undefined && none==null;
	}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/early.js'), 'utf8');
		assert.match(
			js,
			/@type \{function\(string\): number\} \*\/ \(table.get\)/
		);
		assert.match(
			js,
			/@type \{\((?:undefined\|string|string\|undefined)\)\} \*\/ \(t\?\.get\("name"\)\)/
		);
		assert.match(js, /@type \{number\} \*\/ \(table\.bound\("size"\)\)/);
		assert.match(js, /const absent = t\?\.get\("absent"\)/);
		assert.match(js, /const none = t\?\.head\("none", "hint"\)/);
	}
});

test('required tuple positions keep optional prefixes positional without specializing unrestricted rest calls', async () => {
	const file = join(dir, 'tuple_prefix.ts');
	writeFileSync(
		file,
		`
 export function log<T extends unknown[]>(prefix?:string,...values:T){return values}
 export function show(prefix?:string,...args:[number,string]):string
 export function show(prefix:string):string
 export function show(prefix?:string,...args:unknown[]){return ''+prefix}
 export function format<T extends unknown[]>(prefix='x',...args:[...T]){return prefix+args.length}
 export function invoke(cb:(prefix?:string,...args:[number,string])=>string){return cb(undefined,1,'a')}
 export const output=[log(undefined,1,'abc'),show(undefined,1,'b'),show('c'),format(undefined,1,'d')];
 `
	);
	await compile([file], config, dir, 'npm');
	const js = readFileSync(join(dir, 'modules/tuple_prefix.js'), 'utf8');
	assert.match(
		js,
		/@param \{function\(\(undefined\|string\),number,string\): string\} cb/
	);
	assert.match(
		js,
		/@type \{function\(\(undefined\|string\),number,string\): string\} \*\/\s*\(show\)/
	);
	assert.match(
		js,
		/@type \{function\(\(undefined\|string\),number,string\): string\} \*\/ \(format\)/
	);
	assert.doesNotMatch(js, /\*\/ \(log\)/);
});

test('callback tuple unions retain each required position at a common arity', async () => {
	const js = await emit(`
 export function invoke<T>(
 f:(...args:[T,string]|[T,boolean])=>T,
 g:(...args:[number,string]|[boolean,string])=>void,
 h:(...args:[number,string]|[number,...boolean[]])=>void,
 r:(...args:[number]|[number,string])=>void,
 o:(...args:[number,string]|[number,boolean?])=>void, x:T
 ){g(true,'hi');h(1,true,false);r(1);o(1);return f(x,'x')}
 `);
	assert.match(js, /@param \{function\(T,\(string\|boolean\)\): T\} f/);
	assert.match(
		js,
		/@param \{function\(\(number\|boolean\),string\): void\} g/
	);
	assert.match(js, /@param \{function\(\.\.\.\([^)]+\)\): void\} h/);
	assert.match(js, /@param \{function\(\.\.\.\([^)]+\)\): void\} r/);
	assert.match(js, /@param \{function\(\.\.\.\([^)]+\)\): void\} o/);
});

test('tuple method casts preserve receivers, optional chains and statement boundaries', async () => {
	const file = join(dir, 'tuple_methods.ts');
	writeFileSync(
		file,
		`
 class Parser<T> {
   prefix = 'n';
   make<V>(...args:[V,number]){return <U>(value:U)=>value}
   formatValue(...args:[T,string]){return this.prefix + String(args[0]) + args[1]}
   explicit(this:Parser<T>, ...args:[T,string]){return this.formatValue(...args)}
 }
 function run(p:{parser:Parser<number>}|undefined){return p?.parser.formatValue(1,'x')}
 const p=new Parser<number>();
 const key = {longRenamedProperty:(...args:[number,string])=>String(args[0])+args[1]};
 function asText(...args:[number,string]) {return String(args[0])+args[1]}
 const last = key.longRenamedProperty(5,'end')
 p.formatValue(1,'skip')
 asText(6,'skip').trim()
 p.make(1,2)
 const first =
   p.formatValue(3,'a');
 export const out=[first,p.formatValue?.(4,'b'),p.explicit(5,'c'),run(undefined),last];
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/tuple_methods.js'), 'utf8');
		assert.match(
			js,
			/@type \{function\(number,string\): string\} \*\/ \(p\.formatValue\)\(3,/
		);
		assert.match(js, /p\.explicit\(5,/);
		if (mode === 'remix') assert.doesNotMatch(js, /longRenamedProperty/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.out, ['n3a', 'n4b', 'n5c', undefined, '5end']);
	}
});

test('tuple rest casts recover literal reads while preserving writes and call receivers', async () => {
	const file = join(dir, 'tuple_reads.ts');
	writeFileSync(
		file,
		`
 export function head(...xs:[number,string]|[number,boolean]){return xs[0]}
 export function missing(...xs:[number,string?]){
   if(xs[1]===undefined){const v=xs[1];return v===undefined}
   return false
 }
 export function empty(...xs:[null|undefined,number]){const v=xs[0];return v==null}
 export const first = head(2, true);
 export function update(...xs:[number,string]) {
   xs[0]++
   xs[0] = xs[0] + 1
   xs[0] ? xs[1] : ''
   const current=xs[0]
   return [current,xs?.[1]]
 }
 export function invoke(...xs:[(this:unknown[])=>unknown,string]){return xs[0]()}
 export function shadow(...xs:[number,string]){return (xs:string[])=>xs[0]}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/tuple_reads.js'), 'utf8');
		assert.match(
			js,
			/@type \{function\(number,\(string\|boolean\)\): number\} \*\/ \(head\)/
		);
		assert.match(js, /return \/\*\* @type \{number\} \*\/ \(xs\[0\]\)/);
		assert.match(
			js,
			/const current = \/\*\* @type \{number\} \*\/ \(xs\[0\]\)/
		);
		assert.equal(js.match(/\*\/ \(xs(?:\?\.)?\[/g)?.length, 2);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.first, 2);
		assert.equal(mod.missing(2), true);
		assert.equal(mod.empty(null, 1), true);
		assert.deepEqual(mod.update(3, 'a'), [5, 'a']);
		assert.equal(
			mod.invoke(function (this: unknown[]) {
				return this[1];
			}, 'b'),
			'b'
		);
	}
});

test('throw-only callback factories retain the common return of an independent branch', async () => {
	const file = join(dir, 'throwing.ts');
	writeFileSync(
		file,
		`
 type Future = <A,B,C>(yes:(n:number)=>A,no:()=>B,wait:()=>C)=>A|B|C
 export function update(f:Future){
   return f(n=>async (s:string)=>n+s.length,
    ()=> (_name:string)=>{throw Error('error')},
    ()=> (_name:string)=>{throw Error('loading')})
 }
 type Select=<A,B>(a:()=>A,b:()=>B)=>A|B
 export function explicit(f:Select){return f(()=>()=>1,()=>():never=>{throw Error()})}
 export function different(f:Select){return f(()=>(n:number)=>n,()=>()=>{throw Error()})}
 type Shared=<A,B>(a:()=>A,b:()=>B,c:(v:B)=>never)=>A|B
 export function consumed(f:Shared){return f(()=>()=>1,()=>()=>{throw Error()},(v:()=>never)=>v())}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/throwing.js'), 'utf8');
		assert.equal(
			js.match(/@return \{function\(string\): !Promise<number>\}/g)
				?.length,
			3,
			js
		);
		assert.equal(js.match(/@return \{!Promise<number>\}/g)?.length, 3, js);
		assert.equal(
			js.match(/@return \{\?\} \*\/ \(\) => \{\s*throw/g)?.length,
			3,
			js
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			await mod.update((yes: (n: number) => unknown) => yes(3))('abc'),
			6
		);
		assert.throws(
			mod.update((_: unknown, no: () => unknown) => no()),
			/error/
		);
	}
});

test('fresh empty callbacks use the matching array branch of a contextually typed result', async () => {
	const file = join(dir, 'fallback.ts');
	writeFileSync(
		file,
		`
 type Future=<A,B,C>(done:(v:{entries:string[]})=>A,loading:()=>B,error:()=>C)=>A|B|C;
 export function ready(f:Future):readonly string[]{return f(v=>v.entries,()=>[],()=>[])}
 export function different(f:Future):readonly (string|number)[]{return f(v=>v.entries,()=>[],()=>[])}
 export function explicit(f:Future):readonly string[]{const shared:never[]=[];return f(v=>v.entries,()=>shared,():never[]=>[])}
 declare function discard<X,Y>(a:()=>X,b:()=>Y):Y|string[];
 export function unrelated():readonly string[]{return discard(()=>[],()=>[])}
 declare function multi<X>(cb:()=>X):X|string[];
 declare function multi(text:string):string[];
 export function overloaded():readonly string[]{return multi(()=>[])}
 function fixed<C>(a:()=>C,b:(v:C)=>number):C|string[]{b(a());return a()}
 export function consumed():readonly string[]{return fixed(()=>[],(n:readonly number[])=>n.length)}
 function indirect<C>(a:()=>C,b:(v:ReturnType<typeof a>)=>number):C|string[]{b(a());return a()}
 export function queried():readonly string[]{return indirect(()=>[],(n:readonly number[])=>n.length)}
 type Box<T>=<X,Y>(x:(v:T[])=>X,y:()=>Y)=>X|Y;
 export function extra(f:Box<{x:string}>):readonly {x:string,y?:unknown}[]{return f(v=>v,()=>[])}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/fallback.js'), 'utf8');
		assert.deepEqual(
			[
				...js.matchAll(
					/@return \{!Array<([^>]+)>\} \*\/ \(\) => (?:\[\]|shared)/g
				),
			].map(m => m[1]),
			[
				'string',
				'string',
				'?',
				'?',
				'?',
				'?',
				'?',
				'string',
				'?',
				'?',
				'?',
				'?',
			]
		);
	}
});

test('an inferred const retains the populated array element in fresh fallback callbacks', async () => {
	const file = join(dir, 'calendar.ts');
	writeFileSync(
		file,
		`
 type CalendarEvent={start:Date,end:Date,busy:boolean};
 type Future<T>=<A,B,C>(then:(value:T)=>A,loading:()=>B,error:()=>C)=>A|B|C;
 export function list(calendarBatches:Future<readonly (readonly CalendarEvent[])[]>){
   const events=calendarBatches(value=>value.flat(),()=>[],()=>[]);
   return events.map(e=>e.busy);
 }
 function fixed<C>(a:()=>C,b:(v:C)=>number):C|string[]{b(a());return a()}
 export function use(){const items=fixed(()=>[],(n:readonly number[])=>n.length);return items.length}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/calendar.js'), 'utf8');
		const elements = [
			...js.matchAll(/@return \{!Array<([^>]+)>\} \*\/ \(\) => \[\]/g),
		].map(m => m[1]);
		assert.deepEqual(elements, [
			'{start: !Date, end: !Date, busy: boolean}',
			'{start: !Date, end: !Date, busy: boolean}',
			'?',
		]);
	}
});

test('array unions preserve the populated element when flatMap falls back to an empty array', async () => {
	const file = join(dir, 'empty_arrays.ts');
	writeFileSync(
		file,
		`
 export function words(lines:readonly string[]){return lines.flatMap(line=>line.match(/\\S+/g) ?? [])}
 export function entries<T>(items:T[],key:(item:T)=>string|undefined){
  return new Map(items.flatMap(item=>{const k=key(item);return k===undefined?[]:[[k,item] as const]}))
 }
 export function optional(p:[]|[number,string?]){return p[1]}
 export function other(b:boolean){return b?[]:'abc'}
 `
	);
	await compile([file], config, dir, 'remix');
	const js = readFileSync(join(dir, 'modules/empty_arrays.js'), 'utf8');
	assert.match(js, /@param \{string\} line @return \{!Array<string>\}/);
	assert.match(js, /@return \{!Array<!ReadonlyArray<\(string\|T\)>>\}/);
	assert.match(js, /@param \{\(!Array<\?>\|!Array<[^>]+>\)\} p/);
	assert.match(js, /@return \{\(string\|!Array<\?>\)\}/);
});

test('iterator parents keep indexed values and key-value tuples through generic calls', async () => {
	const file = join(dir, 'yield.ts');
	writeFileSync(
		file,
		`
interface Row<T> {
  get<K extends keyof T>(k:K):T[K];
  [Symbol.iterator]():IterableIterator<[keyof T,T[keyof T]]>
}
interface Values<T> {
  [Symbol.iterator]():IterableIterator<T[keyof T]>
}
export function entries(v:Row<{a:string,b:number}>){for(const item of v)return item; throw 0}
export function check(v:Values<{a:number,b:number}>){for (const n of v) return n.toFixed(1);throw 0}
export function pass<T>(v:Values<T>){return v}
export function again(v:Values<{a:number,b:number}>){for(const n of pass(v))return n.toFixed(2)}
interface AsyncValues<T> { [Symbol.asyncIterator](): AsyncIterableIterator<T[keyof T]> }
export async function asyncRead(v:AsyncValues<{n:number}>){for await(const r of v)return r}
export function second<T,U>(a:Values<T>,b:Values<U>){return b}
export function live(a:Values<{s:string}>,b:Values<{n:number}>){for(const n of second(a,b))n.toFixed(1)}
export function index(v:Row<{n:number}>){for(const row of v)if(row)row[1].toFixed(1)}
export function unpack(v:Row<{n:number}>){const [first]=v;return first[1].toFixed(1)}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js =
			readFileSync(join(dir, 'modules/yield.js'), 'utf8') +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(js, /@extends \{Iterable<__ccMember\$\d+,/);
		assert.match(js, /@extends \{AsyncIterable<__ccMember\$\d+,/);
		assert.match(
			js,
			/<\{a: string, b: number\}, !Array<\(string\|number\)>/
		);
		assert.match(js, /<T, __ccProjection\$\d+>/);
		assert.match(
			js,
			/@param \{!__ccType\$\d+\$\d+<U, (__ccProjection\$\d+)>\} b\s+\* @return \{!__ccType\$\d+\$\d+<U, \1>\}/
		);
		assert.match(js, /@type \{!Array<number>\} \*\/\s*\(row\)/);
		assert.match(js, /@type \{!Array<number>\} \*\/\s*\(first\)/);
		assert.doesNotMatch(js, /(?:Iterable|Array)<\?/);
	}
});

test('iterator yields follow generic properties and method results without mixing owners', async () => {
	const file = join(dir, 'wrapper.ts');
	writeFileSync(
		file,
		`
interface V<T>{[Symbol.iterator]():IterableIterator<T[keyof T]>}
interface Entry<T>{[Symbol.iterator]():IterableIterator<[keyof T,T[keyof T]]>}
interface Holder<T,U>{first:V<T>;second():V<U>;pairs():Entry<T>}
interface Inner<T,U>{get():Holder<U,T>;again():Inner<T,U>}
interface Outer<T,U>{nested:Inner<T,U>;direct:Holder<T,U>}
type A={n:number};type B={text:string};
export function pick<T,U>(x:Outer<T,U>){return x.nested.get().first}
export function check(x:Outer<A,B>){
 for(const s of pick(x))s.toUpperCase();
 for(const n of x.nested.get().second())n.toFixed(1);
 for(const t of x.nested.get().pairs())t[1].toUpperCase();
 for(const s of x.direct.second())s.toUpperCase();
 for(const n of x.direct.first)n.toFixed(1);
}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js =
			readFileSync(join(dir, 'modules/wrapper.js'), 'utf8') +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(
			js,
			/@param \{!__ccType\$\d+\$\d+<T, U, __ccProjection\$\d+, (__ccProjection\$\d+), .*\} x\s+\* @return \{!__ccType\$\d+\$\d+<U, \1>\}/
		);
		assert.match(js, /<\{n: number\}, \{text: string\}, number, string,/);
		assert.doesNotMatch(js, /<[TU], \?>/);
	}
});

test('dual iterators select the protocol of each loop without changing the receiver', async () => {
	const file = join(dir, 'dual.ts');
	writeFileSync(
		file,
		`
 interface Both<T,U>{
  [Symbol.iterator]():IterableIterator<T[keyof T]>;
  [Symbol.asyncIterator]():AsyncIterableIterator<U[keyof U]>
 }
export async function partial(x:Both<{a:{ok:string,supplemental:unknown}},{b:unknown[]}>){
 for(const item of x) item.ok.toUpperCase();
 for await(const item of x) item.length.toFixed(2);
}
export async function opaque(v:Both<{item:unknown},{ok:number}>){
 for(const x of v)void x;
 for await(const n of v)n.toFixed(1)
}
 export function pass<T,U>(x:Both<T,U>){return x}
 export async function process(x:Both<{n:number},{s:string}>){
  let out='';
  for(const n of pass(x))out+=n.toFixed(1);
  for await(const s of pass(x))out+=s.toUpperCase();
  return out;
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/dual.js'), 'utf8');
		assert.match(js, /@type \{!Iterable<number>\}/);
		assert.match(js, /@type \{!AsyncIterable<string>\}/);
		assert.ok(
			js.includes('@type {!Iterable<{ok: string, supplemental: ?}>}')
		);
		assert.ok(js.includes('@type {!AsyncIterable<!Array<?>>}'));
		assert.ok(!js.includes('@type {!Iterable<?>}'));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		let count = 0;
		assert.equal(
			await mod.process({
				*[Symbol.iterator]() {
					count++;
					yield 3;
				},
				async *[Symbol.asyncIterator]() {
					count++;
					yield 'text';
				},
			}),
			'3.0TEXT'
		);
		assert.equal(count, 2);
	}
});

test('records retain sync and async iteration alongside ordinary members', async () => {
	const file = join(dir, 'protocols.ts');
	writeFileSync(
		file,
		`
interface Batch<T> extends Iterable<T> {readonly size:number}
interface Messages extends AsyncIterable<string> {topic:string}
interface Tree { [Symbol.iterator](): Iterator<Tree>; text: string }
declare const iterator:unique symbol;
interface Fake<T> { [iterator]():Iterator<T> }
interface Maybe<T> { [Symbol.iterator]?():Iterator<T> }
interface Requires<T> { [Symbol.iterator](limit:number):Iterator<T> }
export function items<T>(xs:Batch<T>):T[]{return [...xs]}
export async function first(xs:Messages){for await(const x of xs)return x;return ''}
export function read(xs:IterableIterator<string,number,boolean>){return xs.next(true)}
export function take(xs:AsyncIterableIterator<number>){return xs.next()}
export function walk(xs:Tree){return [...xs]}
export function other(x:Fake<string>,y:Maybe<number>,z:Requires<number>){return [x,y,z]}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js =
			readFileSync(join(dir, 'modules/protocols.js'), 'utf8') +
			(mode === 'remix'
				? Object.values(
						JSON.parse(
							readFileSync(join(dir, 'manifest.json'), 'utf8')
						).definitions
					).join('\n')
				: '');
		assert.match(
			js,
			/@extends \{Iterable<T, \?, \?>\}[^\n]*\n[^\n]*this\.size/
		);
		assert.match(js, /@extends \{AsyncIterable<string, \?, \?>\}/);
		assert.match(js, /@extends \{Iterable<T, TReturn, TNext>\}/);
		assert.match(js, /@extends \{AsyncIterable<T, TReturn, TNext>\}/);
		assert.match(js, /function\(\.\.\.TNext\).*this\.next/);
		assert.match(
			js,
			/@extends \{Iterable<!(__ccType\$\d+\$\d+), \?, \?>\}[^\n]*function \1\(/
		);
		assert.equal(js.match(/@extends \{Iterable<T, \?, \?>\}/g)?.length, 1);
	}
});

test('null checks preserve primitive templates and only filter the excluded alternatives', async () => {
	const file = join(dir, 'nullish.ts');
	writeFileSync(
		file,
		`
 export function must<O>(f:()=>O|undefined):()=>O{return ()=>{const r=f();if(r===undefined)throw 0;return r}}
 export function defined<T>(x:T|undefined){if(x===undefined)throw 0;return x}
 export function notNull<T>(x:T|null){if(x===null)throw 0;return x}
 export function present<Member>(x:Member):NonNullable<Member>{return x!}
 export function factory<U extends {a:number}|null>():NonNullable<U>{throw 0}
 export function val<U extends {a:number}|null>(v:NonNullable<U>){return v.a}
 export function direct<U>(v:NonNullable<U>){return v}
 export function named<T>(x:T&{value:number}){return x.value}
 export function callable<T>(x:T&(()=>number)){return x()}
 export const output=[must(()=>7)(),defined(null),notNull(undefined),present('ok')];
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/nullish.js'), 'utf8');
		assert.match(
			js,
			/mapunion\(O, \(Member\) => cond\(eq\(Member, 'undefined'\), none\(\), Member\)\)/
		);
		assert.match(
			js,
			/mapunion\(T, \(Member\) => cond\(eq\(Member, 'undefined'\), none\(\), Member\)\)/
		);
		assert.match(
			js,
			/mapunion\(T, \(Member\) => cond\(eq\(Member, 'null'\), none\(\), Member\)\)/
		);
		assert.doesNotMatch(js, /mapunion\(U,/);
		assert.match(js, /@param \{!Object\} v/);
		assert.match(
			js,
			/mapunion\(Member, \(Member_\) => cond\(eq\(Member_, 'null'\) \|\| eq\(Member_, 'undefined'\)/
		);
		assert.match(js, /@param \{\{value: number\}\} x/);
		assert.match(js, /@param \{function\(\): number\} x/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.output, [7, null, undefined, 'ok']);
	}
});

test('foreign calls preserve exposed fields of growing tuple payloads', async () => {
	const file = join(dir, 'tuple_escape.ts');
	writeFileSync(
		file,
		`
 type Node<T> = readonly [head:T, tail?:Node<ReadonlyArray<T>>];
 type Payload={publicLabel:string};
 export function expose(node:Node<Payload>){return JSON.stringify(node)}
 const local:Node<Payload>=[{publicLabel:'first'}, [[{publicLabel:'second'}]]]
 export const output=expose(local);
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/tuple_escape.js'), 'utf8');
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(JSON.parse(mod.output), [
			{ publicLabel: 'first' },
			[[{ publicLabel: 'second' }]],
		]);
	}
});
test('non-nullable record slots filter projected property types', async () => {
	const file = join(dir, 'projection.ts');
	writeFileSync(
		file,
		`
interface Parser<T> { withDefault(value: NonNullable<T>):NonNullable<T>; }
interface Codec { data: {output:unknown}; }
export function parser<T extends Codec>(x:T):Parser<T['data']['output']>{throw 0}
export function pass(c:{data:{output:number|null}}){return parser(c).withDefault(3)}
export function pick(c:{data:{output:string|undefined}}){return parser(c).withDefault('z').toUpperCase()}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/projection.js'), 'utf8');
		assert.ok(
			js.includes(
				'mapunion(mapunion(mapunion(T, (Part0) => propType("data", Part0)), (Part1) => propType("output", Part1)),'
			)
		);
		assert.match(
			js,
			/@return \{!__ccType\$\d+\$\d+<__ccProjection\$\d+, __ccProjection\$\d+>\}/
		);
	}
});

test('method templates shadow class parameters without capturing their names', async () => {
	const file = join(dir, 'shadow.ts');
	writeFileSync(
		file,
		`
 interface Parser<T>{withDefault(v:NonNullable<T>):T}
 export class Holder<T,T_>{
   value!:T;
   both<T>(other:T){return {own:this.value,other}}
   echo<T>(p:Parser<T>){return p}
   bounded<T extends number>(v:T){return v}
 }
 export function use(h:Holder<number,boolean>,p:Parser<string|null>){return h.echo(p).withDefault('ok')}
 export function check(h:Holder<string,number>){return h.bounded(1)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/shadow.js'), 'utf8');
		assert.match(js, /@template T__\s/);
		assert.match(js, /@return \{\{own: T, other: T__\}\}/);
		assert.match(
			js,
			/@param \{!__ccType\$\d+\$\d+<T__, __ccProjection\$\d+>\} p/
		);
		assert.match(js, /@param \{number\} v/);
	}
});

test('record members preserve primitive NonNullable inputs across recursive calls', async () => {
	const file = join(dir, 'parser.ts');
	writeFileSync(
		file,
		`
 interface Parser<T> {
   parse(s:string):T|null;
   withDefault(this:Parser<T>, value:NonNullable<T>):Omit<Parser<T>,'key'> & {defaultValue:NonNullable<T>};
 }
 interface Holder<T>{parser:Parser<T>}
 interface Outer<T>{
   relay(p:Parser<T>):Parser<T>;
   callback(cb:()=>Parser<T>):Parser<T>;
   ctor:new(p:Parser<T>)=>Holder<T>;
 }
 export function nested(o:Outer<string|null>,p:Parser<string|null>){
   const q=o.callback(()=>p);
   return new o.ctor(o.relay(q)).parser.withDefault('hello').defaultValue;
 }
 export function forward<T>(p:Parser<T>){return p}
 export function factory<T>():Parser<T>{throw 0}
 export function box<T>(v:T):Parser<T>{throw 0}
 export function call<T>(f:()=>Parser<T>){return f()}
 export function first<T>(a:Parser<T>,b:Parser<T>){return a}
 export function use(p:Parser<number>){return forward(p).withDefault(3).withDefault(4).parse('1')}
 export function other(p:Parser<string|null>){return call(()=>p).withDefault('ok').defaultValue}
 export function build(v:number){return [box(v).withDefault(v),factory<number>().withDefault(v)]}
 export function combine(a:Parser<{x:string}>,b:Parser<{x:string,y:number}>){return first(a,b).withDefault({x:'ok'}).defaultValue}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js =
			readFileSync(join(dir, 'modules/parser.js'), 'utf8') +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(
			js,
			/function\(this:__ccType\$\d+\$\d+<T, __ccMember\$0>,__ccMember\$0\): !__ccType\$\d+\$\d+<T, __ccMember\$0>/
		);
		assert.match(js, /@type \{__ccMember\$0\} \*\/ this.defaultValue/);
		assert.match(js, /@template __ccProjection\$\d+\s/);
		assert.match(js, /function\(\): !__ccType\$\d+\$\d+<number, number>/);
		assert.match(
			js,
			/function\(!__ccType\$\d+\$\d+<T, __ccMember\$0>\): !__ccType\$\d+\$\d+<T, __ccMember\$0>.*this.relay/
		);
		assert.doesNotMatch(js, /[?]|!Object/);
	}
});

test('primitive NonNullable calls retain their resolved signatures without widening declarations', async () => {
	const file = join(dir, 'selected.ts');
	writeFileSync(
		file,
		`
 export function direct<T>(x:NonNullable<T>){return x}
 export function paired<T>(a:T,x:T&{}){return x}
 export function constrained<U extends {value:number}|null>(x:NonNullable<U>){return x.value}
 export function keys(x:{}){return Object.keys(x)}
 export function objectOnly(x:object){return x}
 export function wrapped(x:number){return direct<number|null>(x)+1}
 export function seq(){
   const n=direct(2)
   direct(false)
   return [n, paired('ok','ok')?.toUpperCase(),direct?.(true),direct({value:42})]
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/selected.js'), 'utf8');
		assert.match(js, /@type \{function\(number\): number\}/);
		assert.match(js, /@type \{function\(boolean\): boolean\}/);
		assert.match(js, /@type \{function\(string,string\): string\}/);
		assert.match(
			js,
			/@param \{!Object\} x\s+\* @return \{!Object\}\s+\*\/\s+export function direct/
		);
		assert.match(js, /direct\(\{ value: 42 \}\)/);
		assert.doesNotMatch(js, /!Object\|boolean/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.seq(), [2, 'OK', true, { value: 42 }]);
		assert.equal(mod.wrapped(2), 3);
	}
});

test('primitive NonNullable method instances keep their receiver and evaluate it once', async () => {
	const file = join(dir, 'primitive_methods.ts');
	writeFileSync(
		file,
		`
 interface Box {
    take<T>(value:NonNullable<T>):NonNullable<T>
    bounded<T extends {value:number}|null>(value:NonNullable<T>):number
 }
 export function read(box:Box){return box['take']('ok')?.toUpperCase()}
 export function bounded(box:Box){return box.bounded({value:42})}
 class Picker {
    calls=0
    take<T>(value:T&{}){this.calls++;return value}
 }
 export function run(){
    const picker=new Picker()
    let reads=0
    function next(){reads++;return picker}
    const first=next().take(7)
    picker.take(false)
    const second=picker.take(picker.take('ok'))
    return [first,second,reads,picker.calls]
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/primitive_methods.js'),
			'utf8'
		);
		assert.match(
			js,
			/@type \{function\(string\): string\} \*\/\s*\(box\['take'\]\)/
		);
		assert.match(
			js,
			/@type \{function\(number\): number\} \*\/\s*\(next\(\).take\)/
		);
		assert.match(
			js,
			/@type \{function\(boolean\): boolean\} \*\/\s*\(picker.take\)/
		);
		assert.match(js, /return box\.bounded\(/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.run(), [7, 'ok', 1, 4]);
		assert.equal(
			mod.read({
				take(value: string) {
					return value;
				},
			}),
			'OK'
		);
	}
});

test('growing records preserve iterator siblings with stable inputs', async () => {
	const file = join(dir, 'stable_iterator.ts');
	writeFileSync(
		file,
		`
interface Loop<T,U>{child:Loop<T,U[]>;values:V<T>;entry:E<T>}
interface V<T>{ [Symbol.iterator]():IterableIterator<T[keyof T]> }
interface E<T>{ [Symbol.asyncIterator]():AsyncIterableIterator<readonly [keyof T,T[keyof T]]> }
type A={n:number}
export function recur<T,U>(c:Loop<T,U>){return c.child.values}
export async function read(c:Loop<A,string>){
 for(const n of recur(c))n.toFixed(2);
 for await(const pair of c.child.entry)pair[1].toFixed(3);
}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/stable_iterator.js'),
			'utf8'
		);
		assert.match(
			js,
			/<\{n: number\}, string, number, !ReadonlyArray<\(number\|string\)>>/
		);
		assert.match(
			js,
			/@return \{!__ccType\$\d+\$\d+<T, __ccProjection\$0>\}/
		);
	}
});

test('mutual record growth preserves reordered iterator inputs across branches', async () => {
	const file = join(dir, 'mutual_iterator.ts');
	writeFileSync(
		file,
		`
interface V<T>{[Symbol.iterator]():IterableIterator<T[keyof T]>}
interface E<T>{[Symbol.asyncIterator]():AsyncIterableIterator<readonly [keyof T,T[keyof T]]>}
interface Loop<T,U>{child:Middle<U[],T>;values:V<T>}
interface Middle<X,Y>{child:Loop<Y,X>;entry:E<Y>;other:Loop<Y,X[]>}
type A={n:number}
export function recur<T,U>(c:Loop<T,U>){return c.child.child.values}
export async function read(c:Loop<A,string>){
 for(const n of recur(c))n.toFixed(2);
 for await(const pair of c.child.entry)pair[1].toFixed(3);
}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/mutual_iterator.js'),
			'utf8'
		);
		assert.match(
			js,
			/<\{n: number\}, string, number, !ReadonlyArray<\(number\|string\)>>/
		);
		assert.match(
			js,
			/@return \{!__ccType\$\d+\$\d+<T, __ccProjection\$0>\}/
		);
	}
});

test('growing record methods preserve payload fields across recursive lookups', async () => {
	const file = join(dir, 'growing_method.ts');
	writeFileSync(
		file,
		`
interface Loop<T,U>{next:Loop<T,U[]>;read():T;at(i:number):U;done():void}
interface Item{publicName:string}
export function f(x:Loop<Item,Item>){return x.next.read().publicName+x.next.at(0)[0].publicName}
export function stringify(x:Loop<Item,Item>){return JSON.stringify(x.next.read())}
interface Parent<T,U>{next:Parent<T,U[]>;v:Reader<T>}
interface Reader<T>{method():T;next:Parent<T[],T>}
export function child(x:Parent<string,number>){return x.next.v.method()}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/growing_method.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(all, /function\(number\): U\} \*\/ this\.at/);
		assert.match(js, /x\.next\.read\(\)\.publicName/);
		assert.match(js, /x\.next\.at\(0\)\[0\]\.publicName/);
	}
});

test('moving iterator payloads retain key and value types on recursive records', async () => {
	const file = join(dir, 'moving_iterator.ts');
	writeFileSync(
		file,
		`
interface V<T>{[Symbol.iterator]():IterableIterator<T[keyof T]>}
interface E<T>{[Symbol.asyncIterator]():AsyncIterableIterator<readonly [keyof T,T[keyof T]]>}
interface Loop<T>{child:Loop<{publicName:T}>; values:V<T>; entries:E<T>}
export async function read(x:Loop<{value:number}>){
 for(const row of x.child.values) row.value.toFixed();
 for await(const pair of x.child.child.entries)pair[1].publicName.value.toFixed();
}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/moving_iterator.js'),
			'utf8'
		);
		assert.match(js, /row\.value\.toFixed/);
		assert.match(js, /!ReadonlyArray<\{publicName: \{value: number\}\}>/);
		assert.match(js, /\[1\]\.publicName\.value\.toFixed/);
	}
});

test('generic lookups on growing records preserve method and owner inputs', async () => {
	const file = join(dir, 'generic_growth.ts');
	writeFileSync(
		file,
		`
interface Loop<T> { next:Loop<T[]>; map<U>(f:(x:T)=>U):U; identity<X>(x:X):X; read<K extends keyof T>(k:K):T[K] }
export function read(x:Loop<{publicName:string}>){return x.identity(x.read("publicName")).toUpperCase()}
export function mapped(x:Loop<{publicName:string}>){return x.next.map(row=>row[0].publicName)}
export function follow(x:Loop<{publicName:string}>){return x.next.read(0).publicName.toUpperCase()}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/generic_growth.js'), 'utf8');
		assert.match(js, /@param \{!Array<\{publicName: string\}>\} row/);
		assert.match(js, /function\(string\): string/);
		assert.match(js, /function\(number\): \{publicName: string\}/);
		assert.match(js, /\.publicName\.toUpperCase/);
	}
});

test('growing records substitute method results and preserve setter payloads', async () => {
	const file = join(dir, 'growing_chain.ts');
	writeFileSync(
		file,
		`
interface Chain<T>{child:Chain<T[]>;map<U>(f:(x:T)=>U):Chain<U>;set(x:T):void;get():T}
interface Item{publicName:string}
export function read(x:Chain<Item>){
 x.set({publicName:"hello"})
 const result=x.child.map(row=>({label:row[0].publicName.toUpperCase()}))
 return result.get().label
}
export function second(x:Chain<Item>){x.child.set([{publicName:"world"}]);return x.child.get()[0].publicName}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/growing_chain.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.match(
			all,
			/@template U @param \{function\(T\): U\} arg0 @return \{!(__ccType\$\d+\$\d+)<U>\} \*\/ \1\.prototype\.map/
		);
		assert.match(all, /function\(T\): void\} \*\/ this\.set/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		let current = '';
		const input = {
			set(x: { publicName: string }) {
				current = x.publicName;
			},
			child: {
				set(rows: { publicName: string }[]) {
					current = rows[0]!.publicName;
				},
				get() {
					return [{ publicName: current }];
				},
				map(fn: (rows: { publicName: string }[]) => { label: string }) {
					const item = fn(this.get());
					return {
						get() {
							return { label: item.label };
						},
					};
				},
			},
		};
		assert.equal(mod.read(input), 'HELLO');
		assert.equal(mod.second(input), 'world');
		assert.equal(current, 'world');
	}
});

test('local literal arrays retain indexed scalar reads without changing wider aliases', async () => {
	const file = join(dir, 'array_reads.ts');
	writeFileSync(
		file,
		`
type Row = {publicName:string}
export function read(index:number){
 const rows:Row[]=[{publicName:'hello'}]
 const alias=rows as {publicName:string,extra?:string}[]
 alias[0].extra='!'
 return rows[index].publicName.toUpperCase()+alias[0].extra
}
export function local(){const rows=[{publicName:'world'}];return rows[0].publicName.toUpperCase()}
function numeric(key:string|number):key is number{return typeof key==='number'}
export function guarded(key:string|number){
 const rows=[{value:'ok'}]
 return numeric(key)?rows[key].value.toUpperCase():''
}
export function write(){
 const rows=[{get label():string{return 'ok'},set label(v:string|number){}}]
 rows[0].label=42
}
export function narrow(x:string|number){
 const rows=[{v:x}]
 if(typeof rows[0].v==='string') return rows[0].v.toUpperCase()
 return rows[0].v.toFixed()
}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/array_reads.js'), 'utf8');
		assert.equal(
			js.match(/@type \{!ReadonlyArray<\{[^:]+: string\}>\}/g)?.length,
			2
		);
		assert.doesNotMatch(js, /@type \{!ReadonlyArray<\{v:/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.read(0), 'HELLO!');
		assert.equal(mod.local(), 'WORLD');
		assert.match(js, /!IObject<\(string\|number\), \{[^:]+: string\}>/);
		// Only the selected row gets the setter's wider input type.
		assert.match(
			js,
			/@type \{\{label: \(string\|number\)\}\} \*\/\(rows\[0\]\)\)\.label = 42/
		);
		assert.doesNotThrow(() => mod.write());
		assert.equal(mod.guarded(0), 'OK');
		assert.equal(mod.guarded('none'), '');
		assert.equal(mod.narrow('yes'), 'YES');
		assert.equal(mod.narrow(2), '2');
	}
});

test('growing records separate recursive union members from their payloads', async () => {
	const file = join(dir, 'mixed_growth.ts');
	writeFileSync(
		file,
		`
 type Bag<T>={next?:T|Bag<T[]>;payload:T}
 interface Tree<T>{[key:string]:T|Tree<T[]>|undefined;payload:T;next?:Tree<T[]>}
 type Queue<T>={[key:number]:T;next?:T|Queue<T[]>;payload:T};
 type Row={publicName:string}
 export function nest(x:Bag<Bag<number>>){return x}
 export function named(x:Bag<Row|string>){return JSON.stringify(x)}
 export function leaf(x:Tree<Row>){return x.next?.payload[0]?.publicName}
 export function queue(x:Queue<number>){return x[0]}
 export const output=named({payload:'root',next:{payload:[{publicName:'inner'}]}})
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/mixed_growth.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(
			all,
			/@type \{\(undefined\|T\|!__ccType\$\d+\$\d+<!Array<T>>\)\} \*\/ this.next/
		);
		assert.match(
			all,
			/@extends \{IObject<string, \(undefined\|T\|!__ccType\$\d+\$\d+<!Array<T>>\)>\}/
		);
		assert.match(all, /@extends \{IObject<number, T>\}/);
		assert.match(js, /@param \{!(__ccType\$\d+\$\d+)<!\1<number>>\}/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(JSON.parse(mod.output), {
			payload: 'root',
			next: { payload: [{ publicName: 'inner' }] },
		});
		assert.equal(
			mod.leaf({
				payload: { publicName: 'one' },
				next: { payload: [{ publicName: 'two' }] },
			}),
			'two'
		);
	}
});

test('growing dictionaries keep recursive index values and exposed payload fields', async () => {
	const file = join(dir, 'bags.ts');
	writeFileSync(
		file,
		`
 type Bag<T>={[key:string]:Bag<{node:T}>|T}
 interface Pool<T>{readonly [index:number]:T|Pool<T[]>}
 type Stable<T>={[key:string]:T|Stable<T>}
 export function expose(x:Bag<{label:string}>){return JSON.stringify(x)}
 export function read(x:Bag<number>,key:string){return x[key]}
 export function pool(x:Pool<string>,i:number){return x[i]}
 export function stable(x:Stable<boolean>){return x}
 export function make():Bag<number>{return {one:1,two:{inner:{node:2}}}}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/bags.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		const name = /@param \{!(\w+\$\d+\$\d+)<\{label: string\}>\} x/.exec(
			js
		)?.[1];
		assert.ok(name, js);
		const wrapper =
			/function (__ccType\$\d+\$\d+)\(\) \{\s*\/\*\* @type \{T\} \*\/ this\.node/.exec(
				all
			)?.[1];
		assert.ok(wrapper);
		assert.ok(
			all.includes(
				'@extends {IObject<string, (T|!' +
					name +
					'<!' +
					wrapper +
					'<T>>)>}'
			)
		);
		assert.ok(
			js.includes('@return {(number|!' + name + '<{node: number}>)}')
		);
		assert.match(
			all,
			/@extends \{IObject<number, \(T\|!__ccType\$\d+\$\d+<!Array<T>>\)>\}/
		);
		assert.match(all, /!Object<string, \(boolean\|__ccType\$/);
		for (const key of ['label', 'node'])
			assert.ok(manifest.properties.includes(key));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.read(mod.make(), 'two'), { inner: { node: 2 } });
		assert.equal(
			mod.expose({ item: { node: { label: 'ok' } } }),
			'{"item":{"node":{"label":"ok"}}}'
		);
	}
});

test('growing dictionary reads retain narrowed values without changing write targets', async () => {
	const file = join(dir, 'bag_reads.ts');
	writeFileSync(
		file,
		`
 type Bag<T>={ [key:string]: Bag<{node:T}>|T }
 interface Pool<T>{ [index:number]:Pool<T[]>|T }
 export function dynamic(x:Bag<number>,k:string,v:number){x[k]=v;return x[k]}
 export function numeric(x:Pool<number>,i:number,v:number){x[i]=v;return x[i]}
 export function unchanged(x:Bag<number>,k:string){return x[k]}
 export function update(x:Bag<number>,k:string){
    x[k]=3
    x[k]+=2
    const before=x[k]++
    const after=x[k]
    delete x[k]
    return [before,after]
 }
 export function replace(x:Bag<number>,k:string){x[k]=4;x[k]={};return x[k]}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/bag_reads.js'), 'utf8');
		assert.match(
			js,
			/x\[k\] = v; return \(\s*\/\*\* @type \{!IObject<string, number>\}/
		);
		assert.match(
			js,
			/x\[i\] = v; return \(\s*\/\*\* @type \{!IObject<number, number>\}/
		);
		assert.match(js, /function unchanged\(x, k\) \{ return x\[k\]/);
		assert.match(js, /x\[k\] = 4; x\[k\] = \{\}/);
		assert.match(js, /delete x\[k\]/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const bag = {};
		assert.equal(mod.dynamic(bag, 'value', 9), 9);
		assert.deepEqual(bag, { value: 9 });
		assert.equal(mod.numeric({}, 3, 7), 7);
		assert.deepEqual(mod.update(bag, 'value'), [5, 6]);
		assert.deepEqual(bag, {});
		assert.deepEqual(mod.replace(bag, 'value'), {});
	}
});

test('dotted dictionary access retains narrowing and optional receiver semantics', async () => {
	const file = join(dir, 'dotted.ts');
	writeFileSync(
		file,
		`
		type Dict<T>={[key:string]: T|Dict<{node:T}>}
		export function direct(x:Dict<number>){return x.a}
		export function flat(x:Record<string,string>){return x.key}
		export function update(x:Dict<number>,v:number){x.a=v;return x.a}
		export function run(next:()=>Dict<number>){return next().a}
		export function optional(input?:Dict<string>){return input?.a}
		export function test(input:Dict<string>){return typeof input.a==='string'?input.a.toUpperCase():'missing'}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/dotted.js'), 'utf8');
		assert.ok(js.includes('@type {{a: number}}'));
		assert.ok(js.includes('@type {{key: string}}'));
		assert.ok(js.includes('@type {{a: string}}'));
		assert.ok(js.includes('@type {({a: (undefined|string|'));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const obj = { a: 2 };
		assert.equal(mod.update(obj, 3), 3);
		assert.equal(obj.a, 3);
		let count = 0;
		assert.equal(
			mod.run(() => {
				count++;
				return obj;
			}),
			3
		);
		assert.equal(count, 1);
		assert.equal(mod.optional(), undefined);
		assert.equal(mod.test({ a: 'word' }), 'WORD');
	}
});

test('in guards select a concrete receiver without duplicating dictionary casts', async () => {
	const file = join(dir, 'in_guards.ts');
	writeFileSync(
		file,
		`
 type Bag<T>={next?:T|Bag<T[]>;payload:T};
 type Entry={publicName:string};
 export function nested(b:Bag<Entry>){if(b.next && 'payload' in b.next) return b.next.payload[0]?.publicName}
 export function capture(b:Bag<Entry>){if(b.next && 'payload' in b.next){const saved=b.next;return ()=>saved.payload.length}}
 export function method(x:{value:number;inc():number}|{name:string}){if('inc' in x)return x.inc();return x.name}
 export function indexed(x:{[key:string]:Bag<Entry>|Entry}){if('payload' in x.any)return x.any.payload.publicName}
 export function common(x:{id:number}|{id:number,extra:string}){return x.id}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/in_guards.js'), 'utf8');
		assert.match(
			js,
			/@type \{!__ccType\$\d+\$\d+<!Array<\{publicName: string\}>>\} \*\/\s*\(b.next\)/
		);
		assert.match(js, /const saved = \(\s*\/\*\* @type \{!__ccType/);
		const indexed = js.slice(
			js.indexOf('export function indexed'),
			js.indexOf('export function common')
		);
		assert.equal(indexed.split('@type {').length, 3, indexed);
		assert.match(js, /return x\.id;/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.nested({ next: { payload: [{ publicName: 'nested' }] } }),
			'nested'
		);
		assert.equal(
			mod.capture({ next: { payload: [{ publicName: 'ok' }] } })(),
			1
		);
		assert.equal(
			mod.method({
				value: 42,
				inc() {
					return ++this.value;
				},
			}),
			43
		);
		assert.equal(mod.method({ name: 'other' }), 'other');
	}
});

test('mutual identity maps protect the original payload and each growing wrapper', async () => {
	const file = join(dir, 'identity_maps.ts');
	writeFileSync(
		file,
		`
 type First<T extends Record<string,unknown>> = {[K in keyof T]:T[K]} & {next?:Second<{holder:T}>}
 type Second<T extends Record<string,unknown>> = {[K in keyof T]:T[K]} & {next?:First<{root:T}>}
 type Entry={publicField:number}
 export function mutual(x:First<Entry>){return x}
 export function nested(x:First<Entry>){return x.next?.next?.root.holder.publicField}
 export function expose(x:First<Entry>){return JSON.stringify(x)}
 export function build():First<Entry>{return {publicField:1,next:{holder:{publicField:2},next:{root:{holder:{publicField:3}}}}}}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/identity_maps.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of ['publicField', 'holder', 'root', 'next'])
			assert.ok(manifest.properties.includes(key));
		assert.ok(js.includes('root: {holder: {publicField: number}}'), js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.nested(mod.mutual(mod.build())), 3);
		assert.deepEqual(JSON.parse(mod.expose(mod.build())).next.next, {
			root: { holder: { publicField: 3 } },
		});
	}
});

test('mapped cycles track growth through swaps and discard one-time wrappers', async () => {
	const file = join(dir, 'multiple_maps.ts');
	writeFileSync(
		file,
		`
 type Row=Record<string,unknown>
 type First<T extends Row,U extends Row>={[K in keyof T]:T[K]} & {next?:Second<U,{node:T}>}
 type Second<T extends Row,U extends Row>={[K in keyof U]:U[K]} & {next?:First<{item:T},U>}
 type Copy<T extends Row,U extends Row>={[K in keyof T]:T[K]} & {next?:Copy<{child:T},T>}
 type Stable<T extends Row,U extends Row>={[K in keyof T]:T[K]} & {next?:Stable<{owner:U},U>}
 type Fields={publicField:string}
 type Other={visibleCount:number}
 export function mutual(x:First<Fields,Other>){return x}
 export function expose(x:First<Fields,Other>){return JSON.stringify(x)}
 export function nested(x:First<Fields,Other>){return x.next?.node.publicField}
 export function duplicated(x:Copy<Fields,Other>){return x}
 export function fixed(x:Stable<Fields,Other>){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/multiple_maps.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of [
			'next',
			'node',
			'item',
			'publicField',
			'visibleCount',
		])
			assert.ok(manifest.properties.includes(key), key);
		assert.ok(js.includes('node: {publicField: string}'), js);
		assert.ok(js.includes('item: {visibleCount: number}'), js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const tree = {
			publicField: 'a',
			next: {
				node: { publicField: 'b' },
				next: { item: { visibleCount: 3 } },
			},
		};
		assert.equal(mod.nested(mod.mutual(tree)), 'b');
		assert.deepEqual(JSON.parse(mod.expose(tree)), tree);
	}
});

test('growing array intersections protect their elements and named fields', async () => {
	const file = join(dir, 'array_cycles.ts');
	writeFileSync(
		file,
		`
 type Chain<T>=T[] & {label:string;next?:Chain<T[]>};
 type Rows<T>=readonly T[] & {tag:string;next?:Rows<readonly T[]>};
 type Swap<T,U>=readonly T[] & {other:U;next?:Swap<U,T[]>};
 type Entry={publicField:string};
 export function mutable(xs:Chain<Entry>){return xs}
 export function immutable(xs:Rows<Entry>){return xs}
 export function swapped(xs:Swap<Entry,{nextValue:number}>){return xs}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of [
			'publicField',
			'nextValue',
			'next',
			'label',
			'tag',
			'other',
		])
			assert.ok(manifest.properties.includes(key), key);
	}
});

test('record cycles track multiple arguments across interfaces and plain aliases', async () => {
	const file = join(dir, 'record_arguments.ts');
	writeFileSync(
		file,
		`
 type Link<T,U>={value:T;metadata:U;next?:Link<T[],U>};
 interface Turn<T,U>{value:T;state:U;next?:Turn<U,{holder:T}>}
 type One<T>={value:T;next?:Two<T,T[]>}; interface Two<T,U>{value:T;next?:One<U>}
 type Fixed<T,U>={value:T;state:U;next?:Fixed<{held:U},U>};
 export function expose(x:Link<{publicField:number},{other:string}>){return JSON.stringify(x)}
 export function nested(x:Link<number,string>){return x.next?.value[0]}
 export function turned(x:Turn<string,number>){return x.next?.state.holder}
 export function one(x:One<string>){return x.next?.next?.value[0]}
 export function fixed(x:Fixed<string,number>){return x.next?.value.held}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/record_arguments.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of [
			'publicField',
			'other',
			'holder',
			'held',
			'next',
			'value',
			'metadata',
			'state',
		])
			assert.ok(manifest.properties.includes(key), key);
		assert.ok(js.includes('<{publicField: number}, {other: string}>'), js);
		assert.ok(js.includes('value: string, state: number'), js);
		assert.equal(
			js.match(/@return \{\(undefined\|number\)\}/g)?.length,
			2,
			js
		);
		assert.equal(
			js.match(/@return \{\(undefined\|string\)\}/g)?.length,
			2,
			js
		);
	}
});

test('record growth follows bare array payloads and nested wrappers', async () => {
	const file = join(dir, 'wrapped_arguments.ts');
	writeFileSync(
		file,
		`
 type Chain<T>=T & {next?:Chain<T[]>}
 type Matrix<T>=readonly T[][] & {next?:Matrix<T[][]>}
 type Box<T>={inside:T}
 type Deep<T>={value:T,next?:Deep<Box<Box<T>>>}
 type Mixed<T>={value:T,next?:Mixed<{node:{leaf:T[]}[]}>}
 type Fixed<T,U>={value:T,next?:Fixed<{node:U[][]},U>}
 export function first(x:Chain<number[]>){return x[0]}
 export function expose(x:Chain<{publicField:string}[]>){return JSON.stringify(x)}
 export function matrix(x:Matrix<number>){return x[0][0]}
 export function deep(x:Deep<number>){return x.next?.value.inside.inside}
 export function mixed(x:Mixed<number>){return x.next?.value.node[0].leaf[0]}
 export function stable(x:Fixed<number,string>){return x.next?.value.node[0][0]}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/wrapped_arguments.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of [
			'publicField',
			'node',
			'leaf',
			'inside',
			'next',
			'value',
		])
			assert.ok(manifest.properties.includes(key), key);
		const definitions = js + Object.values(manifest.definitions).join('\n');
		assert.ok(
			definitions.includes('@type {!Array<T>} */ this.leaf'),
			definitions
		);
		assert.ok(
			definitions.includes('@type {T} */ this.inside'),
			definitions
		);
		assert.equal(
			js.match(/@return \{\(undefined\|number\)\}/g)?.length,
			2,
			js
		);
		assert.ok(js.includes('@return {(undefined|string)}'), js);
	}
});

test('tuple reads in for-of loops retain positions through bindings and aliases', async () => {
	const file = join(dir, 'iterated.ts');
	writeFileSync(
		file,
		`
type Pair=readonly [string,number];
export function read(rows:Iterable<Pair>){
 for(const row of rows){
  const alias=(row satisfies Pair);
  return row[0].toUpperCase()+alias[1].toFixed(1)
 }
}
export async function nested(rows:AsyncIterable<readonly [number,Pair]>){
 for await(const [,pair] of rows)return pair[1].toFixed(1)
}
export function invoke(rows:Iterable<[()=>number,number]>){
 for(const row of rows){
  const n=1
  row[1]++
  return row[0]()+n
 }
}
export function assigned(rows:Pair[]){
 let row:Pair;
 for(row of rows)return row[1].toFixed(2)
}
export function increment(rows:[string,number][]){
 for(const entry of rows) entry[1]++
}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/iterated.js'), 'utf8');
		assert.match(js, /@type \{!ReadonlyArray<string>\} \*\/\s*\(row\)/);
		assert.match(js, /@type \{!ReadonlyArray<number>\} \*\/\s*\(alias\)/);
		assert.match(js, /@type \{!Array<function\(\): number>\}/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.read([['abc', 5]]), 'ABC5.0');
		assert.equal(mod.assigned([['abc', 5]]), '5.00');
		assert.match(js, /@type \{!Array<number>\} \*\/\s*\(entry\)/);
		const entries = [
			['a', 3],
			['b', 0],
		];
		mod.increment(entries);
		assert.deepEqual(entries, [
			['a', 4],
			['b', 1],
		]);
		assert.equal(
			await mod.nested(
				(async function* () {
					yield [1, ['abc', 5]];
				})()
			),
			'5.0'
		);
		const row = [
			function (this: [unknown, number]) {
				return this[1];
			},
			3,
		];
		assert.equal(mod.invoke([row]), 5);
		assert.equal(row[1], 4);
	}
});

test('record projection discovery terminates for tuple aliases with growing arguments', async () => {
	const file = join(dir, 'recursive_tuple_member.ts');
	writeFileSync(
		file,
		`
type Chain<T>=[Chain<T[]>];
interface Holder<T>{ items:Chain<T>; tag:T; }
export function tag(holder:Holder<string>){return holder.tag.toUpperCase()}
	`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js =
			readFileSync(
				join(dir, 'modules/recursive_tuple_member.js'),
				'utf8'
			) +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join(' ');
		assert.ok(js.includes('@return {string}'));
		assert.ok(js.includes('@type {T} */ this.tag'));
		assert.ok(js.includes('@type {!Array<!Array<?>>} */ this.items'));
	}
});

test('primitive guards on growing arrays retain record payloads and public keys', async () => {
	const file = join(dir, 'guarded_record.ts');
	writeFileSync(
		file,
		`
type Grow<T>=[T,Grow<T[]>];
interface Box<T>{value:T;next:T extends string ? Box<number> : Box<T[]>}
type Hold<T>={value:T;next:T extends string ? Hold<number> : Hold<T[]>}
type Payload={publicField:string}
export function walk(x:Box<Grow<string>>){return x}
export function probe(x:Box<Payload[]>){return x.next.value[0][0].publicField.toUpperCase()}
export function alias(x:Hold<Payload[]>){return x.next.value[0][0].publicField.toUpperCase()}
type Finite<T>={value:T;next:T extends unknown[] ? string : Finite<T[]>}
export function done(x:Finite<number>){return x.next.next}
export function deep(x:Box<Payload[]>){return x.next.next.next.value[0][0][0][0].publicField}
export function deeper(x:Hold<Payload[]>){return x.next.next.next.value[0][0][0][0].publicField}
interface Frozen<T>{value:T;next:T extends boolean ? Frozen<string> : Frozen<readonly T[]>}
export function frozen(x:Frozen<Payload[]>){return x.next.next.next.value[0][0][0][0].publicField}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/guarded_record.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of ['next', 'value', 'publicField'])
			assert.ok(manifest.properties.includes(key), key);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.doesNotMatch(all, /\?/);
		assert.match(all, /!ReadonlyArray<T>/);
		assert.ok(js.includes('!Array<!Array<{publicField: string}>>'));
		assert.ok(js.includes('next: {value: !Array<number>, next: string}'));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const box = { next: { value: [[{ publicField: 'ok' }]] } };
		const nested = {
			next: {
				next: { next: { value: [[[[{ publicField: 'deep' }]]]] } },
			},
		};
		for (const read of [mod.deep, mod.deeper, mod.frozen])
			assert.equal(read(nested), 'deep');
		assert.equal(mod.walk(box), box);
		assert.equal(mod.probe(box), 'OK');
		assert.equal(mod.alias(box), 'OK');
		assert.equal(mod.done({ next: { next: 'end' } }), 'end');
	}
});

test('branching projections retain distinct names and readonly array edges', async () => {
	const file = join(dir, 'fork.ts');
	writeFileSync(
		file,
		`
interface Left<T>{value:T;right:T extends string ? Right<number>:Right<T[]>;self:T extends number ? Left<string>:Left<readonly T[]>}
interface Right<U>{item:U;left:U extends number ? Left<string>:Left<readonly U[]>}
export function read(x:Left<number[]>){return x.right.left.self.right.item[0][0][0][0][0]}
export function other(x:Right<boolean[]>){return x.left.right.left.value[0][0][0][0]}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/fork.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.doesNotMatch(all, /\?/);
		assert.match(all, /!ReadonlyArray<T>>\} \*\/ this\.self/);
		assert.match(all, /!Array<T>>\} \*\/ this\.right/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.read({
				right: { left: { self: { right: { item: [[[[[42]]]]] } } } },
			}),
			42
		);
	}
});
test('mutual primitive guards follow the selected owner and preserve payload keys', async () => {
	const file = join(dir, 'mutual_guards.ts');
	writeFileSync(
		file,
		`
type Payload = {publicField:string}
interface Left<T>{value:T;next:T extends string? Right<number>:Right<T[]>}
interface Right<T>{item:T;next:T extends string? Left<number>:Left<readonly T[]>}
type Row<T>={value:T;next:T extends string? Row<number>:Col<T[]>}
type Col<T>={item:T;next:T extends string? Col<number>:Row<readonly T[]>}
export function read(x:Left<Payload[]>){return x.next.item[0][0].publicField.toUpperCase()}
export function deep(x:Left<Payload[]>){return x.next.next.next.item[0][0][0][0].publicField}
export function alias(x:Row<Payload[]>){return x.next.item[0][0].publicField.toUpperCase()}
type Start<T>={next:T extends string? End<number>:End<T[]>}
type End<T>={next:T extends unknown[]? string:Start<T[]>}
export function finite(x:Start<number[]>){return x.next.next}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/mutual_guards.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of ['next', 'value', 'item', 'publicField'])
			assert.ok(manifest.properties.includes(key), key);
		assert.doesNotMatch(
			js + Object.values(manifest.definitions).join('\n'),
			/\?/
		);
		assert.ok(js.includes('!Array<!Array<{publicField: string}>>'));
		assert.ok(js.includes('@param {{next: {next: string}}}'));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const box = {
			next: {
				item: [[{ publicField: 'ok' }]],
				next: { next: { item: [[[[{ publicField: 'deep' }]]]] } },
			},
		};
		assert.equal(mod.read(box), 'OK');
		assert.equal(mod.alias(box), 'OK');
		assert.equal(mod.deep(box), 'deep');
		assert.equal(mod.finite({ next: { next: 'end' } }), 'end');
	}
});

test('growing records retain optional members and array siblings of protected payloads', async () => {
	const file = join(dir, 'array_siblings.ts');
	writeFileSync(
		file,
		`
type Payload = { publicField:string }
type Path<T> = {
 value:T; optional?:T; label?:string;
 items?:readonly T[]|null; nested:T[][];
 flags?:string[]; alternatives:ReadonlyArray<T|string>;
 next:T extends string ? Path<number>: Path<T[]>
}
export function read(x:Path<Payload[]>){return x.next.items?.[0][0][0].publicField}
export function nested(x:Path<Payload[]>){return x.nested[0][0][0].publicField}
export function maybe(x:Path<Payload[]>){return x.optional?.[0].publicField}
export function label(x:Path<Payload[]>){return x.label}
export function deep(x:Path<Payload[]>){return x.next.next.items?.[0][0][0][0].publicField}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/array_siblings.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of [
			'items',
			'optional',
			'label',
			'nested',
			'publicField',
		])
			assert.ok(manifest.properties.includes(key), key);
		const types = js + Object.values(manifest.definitions).join('\n');
		assert.ok(types.includes('(undefined|null|!ReadonlyArray<T>)'));
		assert.ok(types.includes('!Array<!Array<T>>'));
		assert.equal(
			types.match(/!Array<!Array<T>>\} \*\/ this\.nested;/g)?.length,
			2
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const row = { publicField: 'value' };
		const box = { next: { items: [[[row]]] }, nested: [[[row]]] };
		assert.equal(mod.read(box), 'value');
		assert.equal(mod.nested(box), 'value');
		assert.equal(mod.maybe(box), undefined);
		assert.equal(mod.label(box), undefined);
		assert.equal(
			mod.deep({ next: { next: { items: [[[[row]]]] } } }),
			'value'
		);
	}
});

test('optional conditional aliases terminate through nullable recursive links', async () => {
	const file = join(dir, 'nullable_alias.ts');
	writeFileSync(
		file,
		`
type Payload={publicField:string}
type Link<U>=U extends string? NodeA<number>:NodeA<U[]>|null
type NodeA<T>={value:T;next?:Link<T>|undefined}
interface NodeB<T>{value:T;after?:T extends string? null:NodeB<readonly T[]>}
type Outer<T>={step?:T extends number? Inner<boolean>:Inner<T[]>|undefined}
type Inner<T>={value:T;back:T extends string? Outer<number>:Outer<T[]>|null}
type Limited<U>=U extends unknown[][]? {last:string}:Stop<U[]>|null
type Stop<T>={next?:Limited<T>}
export function read(x:NodeA<Payload[]>){return x.next?.value[0][0].publicField}
export function second(x:NodeB<Payload[]>){return x.after?.value[0][0].publicField}
export function peer(x:Outer<Payload[]>){return x.step?.value[0][0].publicField}
export function deep(x:NodeA<Payload[]>){return x.next?.next?.next?.value[0][0][0][0].publicField}
export function cross(x:Outer<Payload[]>){return x.step?.back?.step?.value[0][0][0][0].publicField}
export function end(x:Stop<number[]>){return x.next?.next?.last}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/nullable_alias.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of ['next', 'after', 'step', 'back', 'publicField'])
			assert.ok(manifest.properties.includes(key), key);
		assert.ok(js.includes('next: (undefined|{last: string})'));
		assert.ok(js.includes('!Array<!Array<{publicField: string}>>'));
		assert.ok(js.includes('!ReadonlyArray<!Array<{publicField: string}>>'));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const row = { value: [[{ publicField: 'ok' }]] };
		assert.equal(mod.read({ next: row }), 'ok');
		assert.equal(mod.read({ next: null }), undefined);
		assert.equal(mod.second({}), undefined);
		assert.equal(mod.peer({ step: row }), 'ok');
		const leaf = { value: [[row.value]] };
		assert.equal(mod.deep({ next: { next: { next: leaf } } }), 'ok');
		assert.equal(mod.cross({ step: { back: { step: leaf } } }), 'ok');
		assert.equal(mod.end({ next: { next: { last: 'end' } } }), 'end');
	}
});

test('growing links retain conditional scalar siblings at different depths', async () => {
	const file = join(dir, 'scalar_sibling.ts');
	writeFileSync(
		file,
		`
interface Row<T>{
  value:T;
  next:T extends string ? Row<number> : Row<T[]>;
  rank:T extends number[][] ? number:string;
}
export function read(x:Row<number[]>){return x.next.rank}
export function deep(x:Row<number[]>){return x.next.next.rank.toUpperCase()}
export function update(x:Row<number[]>){x.next.rank=7;return x.next.rank}
export function once(get:()=>Row<number[]>){return get().next.next.rank.toUpperCase()}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/scalar_sibling.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		assert.ok(manifest.properties.includes('rank'));
		assert.ok(js.includes('x.next.rank = 7;'));
		assert.match(js, /@type \{number\} \*\/\(x.next.rank\)/);
		assert.match(js, /@type \{string\} \*\/\(x.next.next.rank\)/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		let calls = 0;
		const row = { next: { rank: 3, next: { rank: 'ok' } } };
		assert.equal(mod.read(row), 3);
		assert.equal(mod.deep(row), 'OK');
		assert.equal(mod.update(row), 7);
		assert.equal(
			mod.once(() => {
				calls++;
				return row;
			}),
			'OK'
		);
		assert.equal(calls, 1);
	}
});

test('mutable and constrained inferred elements distinguish readonly and never', async () => {
	const file = join(dir, 'guarded_elements.ts');
	writeFileSync(
		file,
		`
type Mutable<T>=T extends (infer U)[] ? U:never
type Limit<T>=T extends readonly (infer U extends string)[] ? U:never
interface Row<T>{
  value:T;
  next:T extends string ? Row<number>:Row<readonly T[]>;
  head:Mutable<T>;
  checked:Limit<T>;
  plain:T extends readonly (infer U)[] ? U:never;
}
export function read(x:Row<number[]>):string{return x.next.head}
export function deep(x:Row<number[]>):number{return x.next.next.checked}
export function good(x:Row<string[]>){return x.checked.toUpperCase()}
export function root(x:Row<number[]>){return x.head.toFixed()}
export function sibling(x:Row<number[]>){return x.next.next.plain[0][0].toFixed()}
type Nested<T> = T extends readonly (infer U extends readonly unknown[])[] ? U : never
type Numeric<T> = T extends readonly (infer U extends number[])[] ? U : never
interface Layers<T>{
 next:T extends string?Layers<number>:Layers<readonly T[]>;
 mutable:T extends (infer U)[] ? U:never;
 nested:Nested<T>;
 numeric:Numeric<T>;
}
export function nest(x:Layers<number[]>){return x.next.next.nested[0][0].toFixed()}
export function numeric(x:Layers<number[]>){return x.next.numeric[0].toFixed()}
export function bottom(x:Layers<number[]>):string{return x.next.next.numeric}
export function rootBottom(x:Layers<number[]>):number{return x.nested}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/guarded_elements.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const types = js + Object.values(manifest.definitions).join('\n');
		assert.ok(types.includes('@type {?} */ this.head'));
		assert.ok(types.includes('@type {__ccElement} */ this.plain'));
		assert.ok(types.includes('@type {__ccElement} */ this.nested'));
		assert.ok(js.includes('@type {!Array<number>} */(x.next.numeric)'));
		assert.ok(js.includes('return x.next.next.numeric;'));
		assert.ok(js.includes('return x.nested;'));
	}
});

test('growing links retain inferred and indexed elements across array layers', async () => {
	const file = join(dir, 'element_sibling.ts');
	writeFileSync(
		file,
		`
interface Row<T>{
  value:T;
  next:T extends string ? Row<number> : Row<T[]>;
  head:T extends readonly (infer U)[] ? U:never;
}
export function read(x:Row<number[]>){return x.next.head[0]}
export function deep(x:Row<number[]>){return x.next.next.head[0][0].toFixed()}
interface Indexed<T extends readonly unknown[]>{
 value:T;
 next:T extends string ? null : Indexed<readonly T[]>;
 head:T[number]
}
export function indexRead(x:Indexed<number[]>){return x.next.head[0]}
export function indexDeep(x:Indexed<number[]>){return x.next.next.head[0][0].toFixed()}
type ElementOf<T>=T extends readonly (infer U)[] ? U:never;
interface Root<X>{value:X;next:X extends string ? Other<number>:Other<X[]>}
interface Other<Y>{item:Y;back:Y extends string ? Root<string>:Root<readonly Y[][]>;head:ElementOf<Y>}
export function mutualRead(x:Root<number[]>){return x.next.head[0].toFixed()}
export function mutualDeep(x:Root<number[]>){return x.next.back.next.head[0][0][0][0].toFixed()}
interface Multi<T>{
  value:T;
  next:T extends string ? Multi<number> : Multi<readonly T[][]>;
  head:T extends readonly (infer U)[] ? U:never;
}
export function layerRead(x:Multi<number[]>){return x.next.head[0][0]}
export function layerDeep(x:Multi<number[]>){return x.next.next.head[0][0][0][0].toFixed()}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/element_sibling.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		assert.ok(manifest.properties.includes('head'));
		const types = js + Object.values(manifest.definitions).join('\n');
		assert.ok(types.includes('@type {__ccElement} */ this.head'));
		assert.ok(types.includes('<!Array<T>, T>'));
		assert.ok(types.includes('<!ReadonlyArray<T>, T>'));
		assert.ok(types.includes('<!ReadonlyArray<!Array<T>>, !Array<T>>'));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const row = { next: { head: [1], next: { head: [[2]] } } };
		assert.equal(mod.read(row), 1);
		assert.equal(mod.deep(row), '2');
		assert.equal(mod.indexDeep(row), '2');
		const deep = { head: [[[[3]]]] };
		assert.equal(mod.layerDeep({ next: { next: deep } }), '3');
		assert.equal(mod.mutualDeep({ next: { back: { next: deep } } }), '3');
	}
});

test('record descent skips only expanding tuple and array edges', async () => {
	const file = join(dir, 'recursive_argument.ts');
	writeFileSync(
		file,
		`
type Grow<T>=[T,Grow<T[]>]
type Deep<T>=Array<Deep<T[]>>
type Steps<T extends unknown[]>=[T['length'] extends 4 ? string : Steps<[...T,0]>]
interface Box<T>{next:T extends string ? Box<number> : Box<string>}
export function walk(x:Box<Grow<string>>){return x}
export function nest(x:Box<Deep<boolean>>){return x}
export function finite(x:Box<Steps<[]>>){return x}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/recursive_argument.js'),
			'utf8'
		);
		assert.match(js, /!Array<\(string\|!Array<__ccType/);
		assert.ok(js.includes('!Array<!Array<?>>'));
		assert.ok(
			js.includes('!Array<!Array<!Array<!Array<!Array<string>>>>>')
		);
		assert.match(js, /<string, !__ccType[^<]+<number, /);
	}
});

test('growing tuples and arrays follow nested row and array wrappers', async () => {
	const file = join(dir, 'nested_tuple.ts');
	writeFileSync(
		file,
		`
 type ArrayChain<T>=[T,ArrayChain<{row:{inner:T[][]}}>]
 type First<T,U>=readonly [T,Second<U,{entry:readonly [T[]]}>]
 type Second<T,U>=[U,First<U,T>]
 type Tree<T>=(T|Tree<{node:{leaf:T}[]}>|Tree<readonly [{branch:T[][]}]>)[]
 type Stable<T,U>=[T,Stable<{row:{inner:U[][]}},U>]
 export function next(x:ArrayChain<number>){return x[1][0].row.inner[0][0]}
 export function mutual(x:First<number,string>){return x[1][0].entry[0][0]}
 export function expose(x:Tree<{publicField:string}>){return JSON.stringify(x)}
 export function fixed(x:Stable<number,string>){return x[1][0].row.inner[0][0]}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/nested_tuple.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of ['publicField', 'branch', 'node', 'leaf'])
			assert.ok(manifest.properties.includes(key), key);
		assert.ok(js.includes('row: {inner: !Array<!Array<number>>}'), js);
		assert.ok(js.includes('entry: !ReadonlyArray<!Array<number>>'), js);
		const definitions = js + Object.values(manifest.definitions).join('\n');
		assert.ok(
			definitions.includes('row: {inner: !Array<!Array<string>>}'),
			definitions
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.next([1, [{ row: { inner: [[3]] } }]]), 3);
		assert.equal(mod.mutual([2, [{ entry: [[4]] }]]), 4);
	}
});

test('recursive tuples distinguish fixed primitive arguments from growing and stable dependencies', async () => {
	const file = join(dir, 'fixed_tuple.ts');
	writeFileSync(
		file,
		`
type Wrapped<T,U>=[T,Wrapped<{head:T|U},'fixed'>]
type Many<T,U>=[T,Many<{head:T|U},string|number>]
type Settle<T,U>=[T,Settle<{head:U},'fixed'>]
type Finite<T,U>=[T,U extends 'go'?Finite<{head:T},'stop'>:null]
export function wrap(x:Wrapped<number,string>){return x[1][0].head}
export function next(x:Wrapped<number,string>){return x[1][1][0].head}
export function many(x:Many<number,boolean>){return x[1][0].head}
export function settle(x:Settle<number,boolean>){return x}
export function finite(x:Finite<number,'go'>){return x}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/fixed_tuple.js'), 'utf8');
		const definitions =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.ok(js.includes('@return {(string|number)}'), js);
		assert.ok(
			js.includes('@return {(string|{head: (string|number)})}'),
			js
		);
		assert.ok(js.includes('@return {(number|boolean)}'), js);
		assert.ok(js.includes('!Array<(null|{head: number})>'), js);
		assert.ok(definitions.includes('{head: boolean}'), definitions);
		assert.ok(definitions.includes('{head: string}'), definitions);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const sample = [0, [{ head: 3 }, [{ head: 'fixed' }]]];
		assert.equal(mod.wrap(sample), 3);
		assert.equal(mod.next(sample), 'fixed');
	}
});

test('nested tuple unions keep primitive columns and preserve finite alternatives', async () => {
	const file = join(dir, 'tuple_unions.ts');
	writeFileSync(
		file,
		`
 type Row<T,U>=[T,Row<{head:T|U},U>]
 type Vector<T,U>=[T,Vector<Array<[T,U]|U>,U>]
 type Stable<T,U>=[T,Stable<T|U,U>]
 type Top<T,U>=[T,Top<Array<T|U>,U>]
 export function walk(x:Row<string,number>){return x.map(v=>typeof v==='string'?v:v[0].head)}
 export function child(x:Row<string,number>){return x[1]}
 export function deep(x:Row<string,number>){return x[1][1][0].head}
 export function row(x:Row<string,number>){return x[1][0].head}
 export function vector(x:Vector<string,number>){return x[1][0][0]}
 export function stable(x:Stable<number,string>){return x}
 export function top(x:Top<number,unknown>){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/tuple_unions.js'), 'utf8');
		const declarations =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(
			js,
			/@param \{!Array<\(string\|!Array<__ccType\$\d+\$\d+>\)>\} x/
		);
		assert.match(
			declarations,
			/function (__ccType\$\d+\$\d+)\(\) \{\s*\/\*\* @type \{\(\(string\|number\)\|!\1\)\} \*\/ this\.head;/
		);
		assert.match(
			declarations,
			/@typedef \{\(!__ccType\$\d+\$\d+\|!Array<(__ccType\$\d+\$\d+)>\)\} \*\/ var \1;/
		);
		assert.ok(js.includes('head: (string|number)'), js);
		assert.ok(js.includes('!Array<(number|!Array<(string|number)>)>'), js);
		assert.match(js, /@param \{!Array<\(number\|__ccType\$\d+\$\d+\)>\} x/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const sample = ['a', [{ head: 4 }, [{ head: { head: 'a' } }]]];
		assert.deepEqual(mod.walk(sample), ['a', 4]);
		assert.equal(mod.child(sample), sample[1]);
		assert.deepEqual(mod.deep(sample), { head: 'a' });
		assert.equal(mod.row(['a', [{ head: 4 }]]), 4);
		assert.deepEqual(mod.vector(['a', [[['b', 3]]]]), ['b', 3]);
	}
});

test('recursive tuple analysis follows the arguments retained by named wrappers', async () => {
	const file = join(dir, 'alias_inputs.ts');
	writeFileSync(
		file,
		`
 type Data<A,B> = {row?:{items:[A,B]}}
 type Values<A,B> = Array<readonly [A,B]>
 type Skip<A,B> = {row:[B,B]}
 type Left<T,U>=[T,Left<Data<T,U>,U>]
 type Right<T,U>=[T,Right<Values<T,U>,U>]
 type Phantom<T,U>=[T,Phantom<Skip<T,U>,U>]
 type Stable<T,U>=[T,Stable<Skip<U,U>,U>]
 export function left(x:Left<string,number>){return x[1][0].row?.items[0]}
 export function right(x:Right<string,number>){return x[1][0][0][1]}
 export function phantom(x:Phantom<string,number>){return x[1][0].row[0]}
 export function stable(x:Stable<string,number>){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/alias_inputs.js'), 'utf8');
		assert.ok(js.includes('items: !Array<'), js);
		assert.ok(js.includes('!ReadonlyArray<number>'), js);
		assert.match(js, /@param \{!Array<\(string\|__ccType\$\d+\$\d+\)>\} x/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.left(['a', [{ row: { items: ['b', 3] } }]]), 'b');
		assert.equal(mod.left(['a', [{}]]), undefined);
		assert.equal(mod.phantom(['a', [{ row: [8, 9] }]]), 8);
		assert.equal(mod.right(['a', [[['b', 4]]]]), 4);
	}
});

test('tuple dependency paths traverse nested arrays, record fields and optional positions', async () => {
	const file = join(dir, 'nested_inputs.ts');
	writeFileSync(
		file,
		`
 type Pair<A,B>=[A,B]
 type Zip<T,U>=[T,Zip<[[T,U],U],U>]
 type Wrap<T,U>=[T,Wrap<Array<[T,U]>,U>]
 type Row<T,U>=[{value:T,extra:U},Row<{data?:[T,U],other?:U},U>]
 type Slots<T,U>=[T,Slots<readonly [T,U?],U>]
 type Named<T,U>=[T,Named<Pair<Pair<T,U>,U>,U>]
 type Stable<T,U,V>=[T,Stable<{data?:[U,V],other:U},V,U>]
 export function zip(x:Zip<string,number>){return x[1][0][0][0]}
 export function wrap(x:Wrap<string,number>){return x[1][0][0][1]}
 export function optional(x:Row<string,number>){return x[1][0].value.data?.[0]}
 export function slot(x:Slots<string,number>){return x[1][0][1]}
 export function named(x:Named<string,number>){return x[1][0][0][1]}
 export function stable(x:Stable<number,string,boolean>){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/nested_inputs.js'), 'utf8');
		assert.ok(js.includes('data: (undefined|!Array<'), js);
		assert.ok(js.includes('!ReadonlyArray<(undefined|number)>'), js);
		assert.match(js, /@param \{!Array<\(number\|__ccType\$\d+\$\d+\)>\} x/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const x = ['a', [[['b', 3], 4]]];
		assert.equal(mod.zip(x), 'b');
		assert.equal(mod.wrap(x), 3);
		assert.equal(mod.optional([{}, [{ value: { data: ['c', 5] } }]]), 'c');
		assert.equal(mod.optional([{}, [{ value: {} }]]), undefined);
		assert.equal(mod.slot(['a', [['d', 6]]]), 6);
		assert.equal(mod.slot(['a', [['d']]]), undefined);
		assert.equal(mod.named(x), 3);
	}
});

test('growing tuple arguments follow dependencies from every field without cutting stable cycles', async () => {
	const file = join(dir, 'multi_input_rows.ts');
	writeFileSync(
		file,
		`
 type Zip<T,U>=[a:T,b:U,next:Zip<[U,T],U>]
 type Rows<T,U>=[a:T,b:U,next:Rows<{one:T,two:U},U>]
 type Left<T,U>=[a:T,next:Right<[U,T],U>]
 type Right<T,U>=[a:T,next:Left<T,U>]
 type Stable<T,U,V>=[a:T,next:Stable<[U,V],V,U>]
 export function zip(x:Zip<string,number>){return x[2][0][1]}
 export function row(x:Rows<string,number>){return x[2][0].two}
 export function mutual(x:Left<string,number>){return x[1][1][0][1]}
 export function stable(x:Stable<string,number,boolean>){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/multi_input_rows.js'),
			'utf8'
		);
		assert.ok(js.includes('two: number'), js);
		assert.match(js, /@param \{!Array<\(string\|__ccType\$\d+\$\d+\)>\} x/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.zip(['a', 1, [[2, 'value'], 3]]), 'value');
		assert.equal(mod.row(['a', 1, [{ one: 'b', two: 7 }, 2]]), 7);
		assert.equal(mod.mutual(['a', [[1, 'b'], [[2, 'c']]]]), 'c');
	}
});

test('fixed tuple reads preserve positions when aliases hide generic arguments', async () => {
	const file = join(dir, 'tuple_alias_positions.ts');
	writeFileSync(
		file,
		`
 type Row<T,U>=[T,Row<{head:T|U},U>]
 type List=Row<string,number>
 type Child=List[1]
 type Chain<T>=[T,{next:Chain<T>}]
 type Stable=Chain<string>
 export function child(x:List):Child{return x[1]}
 export function branch(x:List,d:boolean):List|Child{return d?x:x[1]}
 export function stable(x:Stable){return x[1].next[0]}
 export function literal(x:readonly [number,string]){return x[1]}
 export function write(x:[string|number,boolean]){
   x[0]=4
   return x[0]
 }
 export function invoke(x:[()=>number,string]){return x[0]()}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/tuple_alias_positions.js'),
			'utf8'
		);
		assert.match(
			js,
			/function child\(x\).*@type \{!Array<!Array<.*\(x\)\)\[1\]/
		);
		assert.match(js, /function branch\(x, d\).*@type \{!Array<!Array</);
		assert.match(js, /function stable\(x\).*@type \{!Array<string>/);
		assert.match(
			js,
			/function literal\(x\).*@type \{!ReadonlyArray<string>/
		);
		assert.match(js, /return \(\s*\/\*\* @type \{!Array<number>\}/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const row = ['start', [{ head: 4 }]];
		assert.equal(mod.child(row), row[1]);
		assert.equal(mod.branch(row, false), row[1]);
		assert.equal(mod.stable(['start', { next: ['end'] }]), 'end');
		assert.equal(mod.literal([1, 'end']), 'end');
		assert.equal(mod.write(['before', false]), 4);
		const tuple: unknown[] = [
			function (this: unknown[]) {
				return this === tuple ? 1 : 0;
			},
			'test',
		];
		assert.equal(mod.invoke(tuple), 1);
	}
});

test('stable recursive tuple reads preserve positions through record and tuple cycles', async () => {
	const file = join(dir, 'stable_branches.ts');
	writeFileSync(
		file,
		`
 type Chain<T>=[T,{next:Chain<T>}]
 export function parent(x:Chain<string>[1]){return x.next[1].next[0]}
 export function chain(x:Chain<string>){return x[1].next[0]}
 export function shadow(){type Spine<T extends unknown[]>=[...T,{next:Spine<T>}]
  return (x:Spine<[string]>)=>x[1].next[0]}
 export function bump(x:Chain<number>){return ++x[1].next[0]}
 export function optional(x?:Chain<string>){return x?.[1].next[0]}
 type A = [string,B]
 type B = readonly [number,A]
 export function mutual(x:B){return x[1][1][0]}
 type Call = [()=>number,{next:Call}]
 export function call(x:Call){return x[1].next[0]()}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/stable_branches.js'),
			'utf8'
		);
		assert.ok(js.includes('!ReadonlyArray<number>'), js);
		assert.ok(js.includes('!Array<function(): number>'), js);
		assert.ok(js.includes('!Array<number>'), js);
		assert.ok(js.split('!Array<string>').length >= 4, js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const x = ['first', { next: ['second', { next: ['third'] }] }];
		assert.equal(mod.parent(x[1]), 'third');
		assert.equal(mod.chain(x), 'second');
		assert.equal(mod.shadow()(x), 'second');
		assert.equal(mod.optional(), undefined);
		assert.equal(mod.optional(x), 'second');
		const child = [4];
		assert.equal(mod.bump([0, { next: child }]), 5);
		assert.equal(child[0], 5);
		assert.equal(mod.mutual([1, ['x', [6]]]), 6);
		const methods: unknown[] = [
			function (this: unknown) {
				return this === methods ? 7 : 0;
			},
		];
		assert.equal(mod.call([null, { next: methods }]), 7);
	}
});

test('growing pairs distinguish repeated inputs and constant tuple positions', async () => {
	const file = join(dir, 'tuple_pairs.ts');
	writeFileSync(
		file,
		`
 type Same<T>=[T,Same<[T,T]>]
 type Mix<T>=[T,Mix<[T,number]>]
 type Tree<T>=(T|Tree<readonly [null,T,T]>)[]
 type Row<T>={value:T,next?:Row<[T,number]>}
 type Stable<T,U>=[T,Stable<[U,number],U>]
 export function repeated(x:Same<number>){return x[1][0][1]}
 export function first(x:Mix<string>){return x[1][0][0]}
 export function bump(x:Mix<string>){return x[1][0][1]++}
 export function invoke(x:Mix<()=>number>){return x[1][0][0]()}
 export function expose(x:Tree<{publicField:string}>){return JSON.stringify(x)}
 export function optional(x:Row<string>){return x.next?.value[0]}
 export function finite(x:Stable<number,string>){return x[1][0][0]}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/tuple_pairs.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		assert.ok(manifest.properties.includes('publicField'));
		assert.ok(js.includes('@type {!Array<string>}'), js);
		assert.ok(js.includes('@type {!Array<number>}'), js);
		// The recursive tail stabilizes at [string, number]. Its inner
		// read needs a precise slot even though no growing edge was cut.
		const finite = js.slice(js.indexOf('function finite(')).split('\n')[0]!;
		assert.ok(finite.includes('@type {!Array<string>}'), finite);
		assert.ok(!finite.includes('?'), finite);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const pair = ['item', 7];
		const input = ['root', [pair]];
		assert.equal(mod.first(input), 'item');
		assert.equal(mod.bump(input), 7);
		assert.equal(pair[1], 8);
		assert.equal(mod.optional({ value: 'root' }), undefined);
		assert.equal(
			mod.optional({ value: 'root', next: { value: pair } }),
			'item'
		);
		assert.equal(
			mod.invoke([
				() => 0,
				[
					[
						function (this: [unknown, number]) {
							return this[1];
						},
						9,
					],
				],
			]),
			9
		);
	}
});

test('recursive tuple arguments track optional slots, rests and growing spreads', async () => {
	const file = join(dir, 'variadic_growth.ts');
	writeFileSync(
		file,
		`
 type Optional<T>=[T,Optional<[T?]>]
 type Mixed<T>=[T,Mixed<[T,T[]]>]
 type Spread<T extends unknown[]>=[T,Spread<[...T,number]>]
 type Suffix<T extends unknown[]>=[T,Suffix<[...T,number?]>]
 type Items<T>=(T|Items<readonly [T?,...T[][]]>)[]
 export function maybe(x:Optional<number>){return x[1][0][0]}
 export function mixed(x:Mixed<string>){return x[1][0][1][0]}
 export function spread(x:Spread<[string]>){return x[1][0][1]}
 export function suffix(x:Suffix<[string]>){return x[1][0][1]}
 export function stable(x:Suffix<string[]>){return x[1][0][1]}
 export function expose(x:Items<{publicField:string}>){return JSON.stringify(x)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/variadic_growth.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		assert.ok(manifest.properties.includes('publicField'));
		assert.ok(js.includes('@type {!Array<!Array<string>>}'), js);
		assert.ok(js.includes('@type {!Array<number>}'), js);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.ok(all.includes('@typedef'), all);
		assert.equal(
			js.match(/@return \{\(undefined\|number\)\}/g)?.length,
			2,
			js
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.maybe([1, [[]]]), undefined);
		assert.equal(mod.mixed(['a', [['b', ['c']]]]), 'c');
		assert.equal(mod.spread([['a'], [['b', 7]]]), 7);
	}
});

test('multiple spreads grow at the outer positions and stabilize on open arrays', async () => {
	const file = join(dir, 'multiple_spreads.ts');
	writeFileSync(
		file,
		`
 type Copy<T extends unknown[]>=[T,Copy<[...T,...T]>]
 type Start<T extends unknown[]>=[T,Start<[number,...T,...T]>]
 type End<T extends unknown[]>=[T,End<[...T,...T,number]>]
 type Middle<T extends unknown[]>=[T,Middle<[...T,number,...T]>]
 export function duplicate(x:Copy<[string,number]>){return x[1][0][2]}
 export function prefix(x:Start<string[]>){return x[1][0][0]}
 export function suffix(x:End<string[]>){return x}
 export function middle(x:Middle<[string]>){return x[1][0][1]}
 export function stable(x:Middle<string[]>){return x}
 export function empty(x:Copy<[]>){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/multiple_spreads.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.equal(all.match(/@typedef/g)?.length, 2, all);
		assert.ok(
			js.includes('!Array<(!Array<?>|!Array<(string|number)>)>'),
			js
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.duplicate([['a', 1], [['a', 1, 'b', 2]]]), 'b');
		assert.equal(mod.middle([['a'], [['a', 3, 'a']]]), 3);
	}
});

test('variadic aliases follow anonymous tuple positions across a named recursive step', async () => {
	const file = join(dir, 'inline_spreads.ts');
	writeFileSync(
		file,
		`
 type Tail<T extends unknown[]>=[...T,Step<[...T,number]>]
 type Step<T extends unknown[]>=[Tail<T>]
 type Head<T extends unknown[]>=[Back<[number,...T]>,...T]
 type Back<T extends unknown[]>=[Head<T>]
 type Loop<T extends unknown[]>=[...T,ReturnTo<T>]
 type ReturnTo<T extends unknown[]>=[Loop<T>]
 export function first(x:Tail<[string]>){return x[0]}
 export function suffix(x:Tail<[string]>){return x[1][0][1]}
 export function prefix(x:Head<[string]>){return x[0][0][1]}
 export function expose(x:Tail<[{publicField:string}]>){return JSON.stringify(x)}
 export function stable(x:Loop<[string]>){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/inline_spreads.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		assert.ok(manifest.properties.includes('publicField'));
		assert.ok(js.includes('@type {!Array<string>}'), js);
		assert.ok(js.includes('@type {!Array<number>}'), js);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.ok(all.includes('@typedef'), all);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const tail = ['root', [['a', 3]]];
		assert.equal(mod.first(tail), 'root');
		assert.equal(mod.suffix(tail), 3);
		assert.equal(mod.prefix([[[[], 1, 'b']], 'root']), 1);
	}
});

test('recursive arrays traverse written anonymous layers without erasing stable references', async () => {
	const file = join(dir, 'nested_containers.ts');
	writeFileSync(
		file,
		`
 type A<T>=[T,readonly [ReadonlyArray<readonly [A<{inner:T}>]>]]
 type Tree<T>=[T,[[[Tree<T[]>]]]]
 type Stable<T,U>=[T,ReadonlyArray<readonly [Stable<U[],U>]>]
 export function next(x:A<{visible:string}>){return x[1][0][0][0][0].inner.visible}
 export function expose(x:A<{visible:string}>){return JSON.stringify(x)}
 export function deep(x:Tree<number>){return x[1][0][0][0][0][0]}
 export function stable(x:Stable<number,string>){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/nested_containers.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of ['visible', 'inner'])
			assert.ok(manifest.properties.includes(key), key);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.ok(all.includes('@typedef'), all);
		assert.ok(
			js.includes(
				'!ReadonlyArray<!ReadonlyArray<!ReadonlyArray<!Array<?>>>>'
			),
			js
		);
		assert.ok(js.includes('inner: {visible: string}'), js);
	}
});

test('narrowed recursive tuple elements keep the surviving rows and predicate results', async () => {
	const file = join(dir, 'narrowed_elements.ts');
	writeFileSync(
		file,
		`
type Branch<T extends readonly unknown[]>=[...T,{next:Branch<[...T,{tag:T}]>}]
type P=Branch<readonly [{kind:'str',text:string}] | [{kind:'num',count:number}]>
type D=Branch<[number]|[string]>
export function mixed(x:D){return x[1].next.filter(v=>typeof v==='number').map(v=>v.toFixed())}
type Chain<T extends unknown[]>=[...T,{next:Chain<[...T,number]>}]
type Payload<T extends unknown[]>=[...T,{next:Payload<[...T,{kind:'num',count:number}]>}]
export function numbers(x:Chain<[string]>){
 return x[1].next.filter(v=>typeof v==='number').map(v=>v.toFixed())
}
export function text(x:Chain<[string]>){
 const values=x[1].next
 return values.find(v=>typeof v==='string')?.toUpperCase()
}
export function row(x:Payload<[{kind:'str',text:string}]>){
 for(const value of x[1].next)
  if('kind' in value && value.kind==='str')return value.text.toUpperCase()
}
export function ordinary(x:(number|string)[]){return x.filter(()=>true)}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/narrowed_elements.js'),
			'utf8'
		);
		assert.match(
			js,
			/function mixed\(x\).*@type \{!Array<number>\}.*\.filter\(/
		);
		assert.match(js, /@type \{!Array<number>\}/);
		assert.match(js, /@type \{\(undefined\|string\)\}/);
		assert.match(
			js,
			/@type \{\(\{kind: string, (?:count: number|text: string)\}\|\{kind: string, (?:count: number|text: string)\}\)\}/
		);
		assert.match(js, /return x\.filter\(/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const items = ['root', { next: ['child', 7, { next: [] }] }];
		assert.deepEqual(mod.numbers(items), ['7']);
		assert.equal(mod.text(items), 'CHILD');
		assert.equal(mod.text(['root', { next: [] }]), undefined);
		assert.equal(
			mod.row([
				{},
				{
					next: [
						{ kind: 'num', count: 3 },
						{ kind: 'str', text: 'yes' },
					],
				},
			]),
			'YES'
		);
	}
});

test('anonymous variadic recursion keeps array and object steps and stops at the recursive edge', async () => {
	const file = join(dir, 'anonymous_spreads.ts');
	writeFileSync(
		file,
		`
 type Box<T extends unknown[]>=[...T,{next:Box<[...T,number]>}]
 type Tree<T extends unknown[]>=[...T,ReadonlyArray<Tree<[...T,number]>>]
 type Nested<T extends unknown[]>=[...T,{level:ReadonlyArray<{step:Nested<[...T,number]>}>}]
 type Stable<T extends unknown[]>=[...T,{again:Stable<T>}]
 interface Item<T>{value:T}
 export function box(x:Box<[string]>){return x[1].next[1]}
 export function tree(x:Tree<[string]>){return x[1][0][1]}
 export function deep(x:Tree<[string]>){return x[1][0][2][0]}
 export function holder<U>(x:Item<Box<[string]>>,other:U){return x.value[1].next[1]}
 export function expose(x:Nested<[{publicField:string}]>){return JSON.stringify(x)}
 export function stable(x:Stable<[string]>){return x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/anonymous_spreads.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		for (const key of ['level', 'step', 'publicField'])
			assert.ok(manifest.properties.includes(key), key);
		assert.match(
			js,
			/@param \{!Array<\(string\|\{next: __ccType\$\d+\$\d+\}\)>\} x/
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.match(
			all,
			/@typedef \{\{next: (__ccType\$\d+\$\d+)\}\} \*\/ var (__ccType\$\d+\$\d+);\s*\/\*\* @typedef \{!Array<\(string\|number\|\2\)>\} \*\/ var \1;/
		);
		assert.match(
			all,
			/@typedef \{!Array<\(string\|number\|!ReadonlyArray<(__ccType\$\d+\$\d+)>\)>\} \*\/ var \1;/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const child = ['c', 2, 3, []];
		const tree = ['a', [['b', 2, [child]]]];
		assert.equal(mod.box(['a', { next: ['b', 4] }]), 4);
		assert.equal(mod.tree(tree), 2);
		assert.equal(mod.deep(tree), child);
	}
});

test('narrowing array methods preserve optional short circuiting and receivers', async () => {
	const file = join(dir, 'optional_selection.ts');
	writeFileSync(
		file,
		`
type X = string|number
export function optional(x?:X[]){return x?.filter(v=>typeof v==='number').map(v=>v.toFixed())}
export function method(x:X[]){return x.filter?.(v=>typeof v==='number').map(v=>v.toFixed())}
export function absent(x:(number|null)[]){return x.find(v=>v===null)}
export function nested(h:{read():{values:X[]}}|null){return h?.read().values.filter(v=>typeof v==='string').map(v=>v.toUpperCase())}
type Feed={read():{values:X[]}}|null
export function asserted(h:Feed){return (h as Feed)?.read().values.filter(v=>typeof v==='string').map(v=>v.toUpperCase())}
export function checked(h:Feed){return (h satisfies Feed)?.read().values.filter(v=>typeof v==='string').map(v=>v.toUpperCase())}
type Reader={read(this:Reader):{values:X[]}}
export function called(h:Reader|null){return h?.read.call(h).values.filter(v=>typeof v==='string').map(v=>v.toUpperCase())}
export function bound(h:Reader|null){return h?.read.bind(h)().values.filter(v=>typeof v==='string').map(v=>v.toUpperCase())}
type Changed={get(first:null,x:Changed|null):X[]}
export function changed(h:Changed|null){return h?.get(h=null,h).filter(v=>typeof v==='number').map(v=>v.toFixed())}
export function find(x:X[]|null){return x?.find(v=>typeof v==='number')?.toFixed()}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/optional_selection.js'),
			'utf8'
		);
		assert.ok(
			js.includes('{filter: function(') &&
				js.includes('{find: function('),
			js
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.optional(), undefined);
		assert.equal(mod.method({}), undefined);
		assert.match(js, /\{find: function\([^)]*\): \(undefined\|null\)\}/);
		assert.equal(mod.absent([3, null]), null);
		assert.equal(mod.absent([3]), undefined);
		assert.match(js, /read: function\(\): \{values: \{filter: function\(/);
		assert.equal(mod.nested(null), undefined);
		const holder = {
			count: 0,
			read() {
				this.count++;
				return { values: [2, 'ok'] };
			},
		};
		assert.deepEqual(mod.nested(holder), ['OK']);
		assert.equal(holder.count, 1);
		assert.equal(js.match(/\*\/\s*\(h\)\)\?\.read\(/g)?.length, 3, js);
		for (const read of [mod.asserted, mod.checked]) {
			assert.equal(read(null), undefined);
			assert.deepEqual(read(holder), ['OK']);
		}
		assert.equal(holder.count, 3);
		assert.match(js, /\?\.read\.call\(\(\s*\/\*\* @type/);
		assert.match(js, /\?\.read\.bind\(\(\s*\/\*\* @type/);
		assert.ok(js.includes('?.get(h = null, h)'), js);
		for (const read of [mod.called, mod.bound]) {
			assert.equal(read(null), undefined);
			assert.deepEqual(read(holder), ['OK']);
		}
		assert.equal(holder.count, 5);
		assert.equal(mod.find(null), undefined);
		assert.equal(mod.find(['no', 3]), '3');
		assert.deepEqual(mod.optional([2, 'no']), ['2']);
		assert.deepEqual(mod.method([4, 'no']), ['4']);
	}
});

test('distributed recursive tuple witnesses reach array callbacks and rows in loops', async () => {
	const file = join(dir, 'dependent_rows.ts');
	writeFileSync(
		file,
		`
 type Branch<T extends readonly unknown[]>=[...T,{next:Branch<[...T,{tag:T}]>}]
 type Payload = Branch<readonly [{text:string}] | [{count:number}]>
 type Mixed=Branch<[number]|[string]>
 export function next(x:Payload){for (const row of x[1].next) if('next' in row)return row.next[1].tag[0]}
 export function map(x:Mixed){return x[1].next.map(v=>typeof v==='number'?v.toFixed():'other')}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/dependent_rows.js'), 'utf8');
		assert.ok(js.includes('text: string'), js);
		assert.ok(js.includes('count: number'), js);
		assert.ok(js.includes('@return {!Array<string>}'), js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const item = { count: 5 };
		assert.equal(
			mod.next([
				{ text: 'x' },
				{
					next: [
						item,
						{ tag: [item] },
						{ next: [item, { tag: [item] }] },
					],
				},
			]),
			item
		);
		assert.deepEqual(mod.map([1, { next: [2, { tag: [1] }, {}] }]), [
			'2',
			'other',
			'other',
		]);
	}
});

test('variadic tuple witnesses reach destructuring, collection arguments and generic factories', async () => {
	const file = join(dir, 'recursive_collections.ts');
	writeFileSync(
		file,
		`
 type Branch<T extends readonly unknown[]>=[...T,{next:Branch<[...T,{tag:T}]>}]
 interface Factory { <T extends readonly unknown[]>():Branch<T> }
 interface Constructor { new<T extends readonly unknown[]>():Branch<T> }
 export function nested([,{next:[,,link]}]:Branch<[string]>){return link.next}
 export function rest(x:Branch<[string]>){const [head,...tail] = x[1].next;return tail}
 export function collect(x:Branch<[string]>){return Array.from(x[1].next)}
 export function unique(x:Branch<[string]>){return new Set(x[1].next)}
 export function at(x:Branch<[string]>){return x[1].next.at(-1)}
 export function spread(x:Branch<[string]>){return [...x[1].next]}
 export function call(factory:Factory){return factory<[string]>()[1].next.map(v=>v)}
 export function create(C:Constructor){return new C<[string]>()[1].next.map(v=>v)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/recursive_collections.js'),
			'utf8'
		);
		assert.ok(js.includes('tag: !Array<string>'), js);
		assert.ok(js.includes('@return {!Set<'), js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const child = ['inner', { tag: ['one'] }, { tag: ['two'] }, {}];
		const link = { next: child };
		const tail = ['middle', { tag: ['initial'] }, link];
		const x = ['root', { next: tail }];
		assert.equal(mod.nested(x), child);
		assert.deepEqual(mod.rest(x), tail.slice(1));
		assert.deepEqual(mod.collect(x), tail);
		assert.deepEqual([...mod.unique(x)], tail);
		assert.equal(mod.at(x), link);
		assert.deepEqual(mod.spread(x), tail);
		assert.deepEqual(
			mod.call(() => x),
			tail
		);
		assert.deepEqual(
			mod.create(function () {
				return x;
			}),
			tail
		);
	}
});

test('dependent variadic slots carry the payload without the recursive branch', async () => {
	const file = join(dir, 'dependent_slots.ts');
	writeFileSync(
		file,
		`
 type Branch<T extends unknown[]>=[...T,{next:Branch<[...T,{tag:T}]>}]
 type Front<T extends unknown[]>=readonly [{next:Front<[{items:T[]},...T]>},...T]
 export function child(x:Branch<[string]>){return x[1].next}
 export function first(x:Branch<[string]>){return x[1].next[1].tag[0]}
 export function deep(x:Branch<[string]>){return x[1].next[2].next[2].tag[1].tag[0]}
 export function front(x:Front<[string]>){return x[0].next[1].items[0][0]}
 export function bump(x:Branch<[number]>){return x[1].next[1].tag[0]++}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/dependent_slots.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.ok(!all.includes('<?>'), all);
		assert.match(all, /@typedef \{\{tag: __ccType\$\d+\$\d+\}\}/);
		assert.ok(js.includes('tag: !Array<string>'), js);
		assert.ok(js.includes('items: !Array<!Array<string>>'), js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const second = [
			'b',
			{ tag: ['first'] },
			{ next: ['c', {}, { tag: ['d', { tag: ['deep'] }] }] },
		];
		const x = ['a', { next: second }];
		assert.equal(mod.child(x), second);
		assert.equal(mod.first(x), 'first');
		assert.equal(mod.deep(x), 'deep');
		assert.equal(
			mod.front([{ next: [{}, { items: [['front']] }] }]),
			'front'
		);
		const tag = [3];
		assert.equal(mod.bump([0, { next: [1, { tag }] }]), 3);
		assert.equal(tag[0], 4);
	}
});

test('rotating tuple fields preserve all simultaneous column positions', async () => {
	const file = join(dir, 'rotating_columns.ts');
	writeFileSync(
		file,
		`
type L<T extends unknown[],A,B,C,D,E>=[...T,{next:L<[...T,{left:A,right:C}],B,A,D,E,C>}]
type Root=L<[string],string,number,boolean,number,{label:string}>
export function keep(x:Root){return x}
export function deep(x:Root){return x[1].next[2].next[3].next[3].right.label}
export function step(x:Root){return x[1].next}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/rotating_columns.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		const link = all
			.split('\n')
			.find(
				line =>
					line.includes('@typedef {!Array<') && line.includes('left:')
			);
		assert.ok(link, all);
		for (const left of ['string', 'number'])
			for (const right of ['boolean', 'number', '{label: string}'])
				assert.ok(
					link.includes('{left: ' + left + ', right: ' + right + '}'),
					link
				);
		assert.ok(!all.includes('Array<?>'), all);
		assert.ok(js.includes('@return {string}'), js);
	}
});

test('variadic successors cover reachable secondary parameters and array growth', async () => {
	const file = join(dir, 'variadic_columns.ts');
	writeFileSync(
		file,
		`
 type Rotate<U,T extends unknown[],V,W>=[...T,{next:Rotate<V,[...T,U],W,U>}]
 type Grow<T extends unknown[],U>=[...T,{next:Grow<[...T,U],U[]>}]
 type Data=Rotate<number,[string],boolean,{visible:string}>
 export function third(x:Data){return x[1].next[2].next[3].next[3].visible}
 export function number(x:Data){return x[1].next[1]}
 export function child(x:Data){return x[1].next}
 export function grow(x:Grow<[string],number>){return x[1].next[2].next[2][0]}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/variadic_columns.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.ok(all.includes('string|number|boolean|{visible: string}'), all);
		assert.ok(js.includes('!Array<!Array<number>>'), js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const row = [
			'b',
			1,
			{
				next: [
					'c',
					2,
					true,
					{ next: ['d', 3, false, { visible: 'last' }] },
				],
			},
		];
		const x = ['a', { next: row }];
		assert.equal(mod.child(x), row);
		assert.equal(mod.number(x), 1);
		assert.equal(mod.third(x), 'last');
		assert.equal(
			mod.grow(['a', { next: ['b', 1, { next: ['c', 2, [7]] }] }]),
			7
		);
	}
});

test('distributed variadic inputs retain readonly slots and mutable successors', async () => {
	const file = join(dir, 'dependent_union.ts');
	writeFileSync(
		file,
		`
 type Branch<T extends readonly unknown[]>=[...T,{next:Branch<[...T,{tag:T}]>}]
 type Child = Branch<readonly [string]>
 type Mixed = Branch<readonly [number] | [string]>
 type Both = Branch<[string] | [number]>
 export function first(x:Child){return x[1].next[1].tag[0]}
 export function change(x:Child){return x[1].next[2].next[2].tag[0]='changed'}
 export function mixed(x:Mixed){return x[1].next[1].tag[0]}
 export function read(x:Both){return x[1].next[1].tag[0]}
 export function deep(x:Both){return x[1].next[2].next[2].tag[1].tag[0]}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/dependent_union.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.ok(!all.includes('<?>'), all);
		assert.ok(js.includes('!Array<(string|number)>'), js);
		assert.ok(js.includes('!ReadonlyArray<(string|number)>'), js);
		assert.match(all, /@typedef \{!ReadonlyArray<\(string\|__ccType\$/);
		assert.match(
			js,
			/tag: \(!ReadonlyArray<number>\|!Array<string>\)|tag: \(!Array<string>\|!ReadonlyArray<number>\)/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const tag = ['initial', { tag: [6] }];
		const x = [
			'root',
			{ next: ['x', { tag: ['child'] }, { next: ['x', {}, { tag }] }] },
		];
		assert.equal(mod.first(x), 'child');
		assert.equal(mod.change(x), 'changed');
		assert.equal(tag[0], 'changed');
		assert.equal(mod.mixed([1, { next: ['x', { tag: [7] }] }]), 7);
		assert.equal(mod.read(x), 'child');
		assert.equal(mod.deep(x), 6);
	}
});

test('named variadic slots preserve dependent and invariant tuple inputs', async () => {
	const file = join(dir, 'named_growth.ts');
	writeFileSync(
		file,
		`
 type Branch<U,T extends unknown[]>=[...head:T,row:{next:Branch<U,[...head:T,item:{tag:T,extra:U}]>}]
 type Front<T extends unknown[]>=readonly [row:{next:Front<[item:{tag:T},...head:T]>},...head:T]
 type Items<T extends unknown[],U>=[...head:T,row:Array<Items<[...head:T,item:U],U>>]
 type Fixed<T extends unknown[],U>=[...head:T,row:{next:Fixed<T,U>,value:U}]
 export function read(x:Branch<number,[string]>){return x[1].next[1].tag[0]}
 export function extra(x:Branch<number,[string]>){return x[1].next[2].next[2].extra}
 export function front(x:Front<[string]>){return x[0].next[1].tag[0]}
 export function item(x:Items<[string],number>){return x[1][0][1]}
 export function fixed(x:Fixed<[string],number>){return x[1].next[1].value}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/named_growth.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.ok(!all.includes('<?>'), all);
		assert.ok(all.includes('extra: number'), all);
		assert.ok(
			js.includes('!ReadonlyArray<string>') ||
				js.includes('!ReadonlyArray<{'),
			js
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const x = [
			'root',
			{
				next: [
					'b',
					{ tag: ['child'], extra: 4 },
					{ next: ['c', {}, { extra: 7 }] },
				],
			},
		];
		assert.equal(mod.read(x), 'child');
		assert.equal(mod.extra(x), 7);
		assert.equal(
			mod.front([{ next: [{}, { tag: ['first'] }] }, 's']),
			'first'
		);
		assert.equal(mod.item(['x', [['y', 9]]]), 9);
		assert.equal(mod.fixed(['a', { next: ['b', { value: 5 }] }]), 5);
	}
});

test('growing union arrays retain their first payload and preserve finite alternatives', async () => {
	const file = join(dir, 'union_tree.ts');
	writeFileSync(
		file,
		`
 type Tree<T> = T | Tree<T[]>[]
 type View<T> = T | ReadonlyArray<View<readonly T[]>>
 type Finite<T> = T | Finite<T extends number ? T[] : never>[]
 export function make<T>(x:T):Tree<T>{return x}
 export function run(x:number|string){return make(x)}
 export function read(x:View<number>){return x}
 export function finite(x:Finite<number>){return x}
 declare function foreign(t:Tree<{publicField:number}>):void
 export function pass(){foreign([[{publicField:5}]])}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/union_tree.js'), 'utf8');
		assert.ok(js.includes('!Array<(string|number)>'), js);
		assert.ok(js.includes('!ReadonlyArray<number>'), js);
		assert.ok(js.includes('!Array<!Array<__ccType'), js);
		assert.ok(js.includes('publicField: 5'), js);
	}
});

test('anonymous tuple witnesses follow local declarations and generic holders', async () => {
	const file = join(dir, 'witnesses.ts');
	writeFileSync(
		file,
		`
 type Branch<T extends unknown[]>=[...T,{next:Branch<T>}]
 type Item<T>={data:T}
 export function stable<U>(value:Item<Branch<[string]>>,other:U){return value}
 type Result<T extends unknown[]>=[...T,ReadonlyArray<Result<[...T,number]>>]
 interface Factory{get<T extends unknown[]>():Result<T>}
 export function build(factory:Factory){return factory.get<[string]>()}
 export function local(){
 type Branch<T extends unknown[]>=[...T,{next:Branch<[...T,{tag:T}]>}]
 type Forward<T extends unknown[]>=Branch<T>
 type Box<T extends unknown[]>={outer:{children:readonly [Forward<T>]}}
 return (box:Box<[string]>)=>box.outer.children[0][1].next[1].tag[0]
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/witnesses.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.ok(all.includes('@typedef'), all);
		assert.match(
			js,
			/@return \{!Array<\(string\|!ReadonlyArray<__ccType\$\d+\$\d+>\)>\}/
		);
		assert.ok(js.includes('tag: !Array<string>'), js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const children = [['a', { next: ['b', { tag: ['child'] }] }]];
		assert.equal(mod.local()({ outer: { children } }), 'child');
	}
});

test('variadic tuple witnesses follow imported declarations and distributed arguments', async () => {
	const file = join(dir, 'imported_branches.ts');
	writeFileSync(
		join(dir, 'witness_library.d.ts'),
		`
 export type Branch<T extends unknown[]>=[...T,{next:Branch<[...T,number]>}]
 export type Tree<T extends unknown[]>=[...T,ReadonlyArray<Tree<[...T,number]>>]
 `
	);
	writeFileSync(
		join(dir, 'witness_forward.d.ts'),
		`
 import type {Branch} from './witness_library.js'
 export type Forward<T extends unknown[]> = Branch<T>
 `
	);
	writeFileSync(
		file,
		`
 import type {Forward as Chain} from './witness_forward.js'
 import type * as Types from './witness_library.js'
 type Branch<T extends unknown[]>=[...T,{next:Branch<T>}]
 export function stable(x:Branch<[string]>){return x}
 export function pick(x:Chain<[string]|[boolean]>){return x[1].next[1]}
 export function bump(x:Chain<[string]|[boolean]>){return x[1].next[1]++}
 export function tree(x:Types.Tree<[string]>){return x[1][0][1]}
 export function deep(x:Chain<[string]|[boolean]>){return x[1].next[2].next}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/imported_branches.js'),
			'utf8'
		);
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.match(
			all,
			/@typedef \{!Array<\(string\|number\|!ReadonlyArray<(__ccType\$\d+\$\d+)>\)>\} \*\/ var \1;/
		);
		assert.ok(all.includes('!Array<(string|number|boolean|'), all);
		assert.ok(js.includes('!Array<(boolean|'), js);
		assert.ok(js.includes('!Array<(string|'), js);
		assert.ok(js.includes('!Array<number>'), js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const child = ['child', 1, 2, {}];
		const x = ['root', { next: [true, 4, { next: child }] }];
		assert.equal(mod.bump(x), 4);
		assert.equal(mod.pick(x), 5);
		assert.equal(mod.deep(x), child);
		assert.equal(mod.tree(['root', [['child', 7]]]), 7);
	}
});

test('variadic tuple witnesses resolve inline imports and ambient global aliases', async () => {
	const file = join(dir, 'inline_branches.ts');
	writeFileSync(
		join(dir, 'inline_library.d.ts'),
		`
 export type Chain<T extends unknown[]>=[...T,{next:Chain<[...T,number]>}]
 declare global {
  type Spine<T extends unknown[]>=[...T,ReadonlyArray<Spine<[...T,number]>>]
  type Forwarded<T extends unknown[]> = import('./inline_library.js').Chain<T>
 }
 `
	);
	writeFileSync(
		file,
		`
 export function direct(x:import('./inline_library.js').Chain<[string]>){return x[1].next[1]}
 export function ambient(x:Spine<[string]>){return x[1][0][1]}
 export function forwarded(x:Forwarded<[number]>){return x[1].next[1]}
 export function shadow(){type Spine<T extends unknown[]>=[...T,{next:Spine<T>}]
  return (x:Spine<[string]>)=>x}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/inline_branches.js'),
			'utf8'
		);
		assert.match(js, /!ReadonlyArray<__ccType\$\d+\$\d+>/);
		assert.equal(js.split('@return {number}').length, 4, js);
		assert.equal(js.split('!Array<number>').length, 4, js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.direct(['root', { next: ['child', 6] }]), 6);
		assert.equal(mod.ambient(['root', [['child', 7]]]), 7);
		assert.equal(mod.forwarded([0, { next: [1, 8] }]), 8);
		assert.equal(
			mod.shadow()(['root', { next: ['child'] }])[1].next[0],
			'child'
		);
	}
});

test('concrete callbacks read from generic containers recover their own template', async () => {
	const path = join(dir, 'contained.ts');
	writeFileSync(
		path,
		`
type Either<L,R>=<T>(left:(l:L)=>T,right:(r:R)=>T)=>T;
type Option<T>=Either<null,T>;
function some<T>(x:T):Option<T>{return (n,y)=>y(x)}
function wrap<T>(x:T){return {choice:some(x)}}
function pair<T>(x:T):[Option<T>,number]{return [some(x),0]}
function maybe<T>(x:T,b:boolean){return b?some(x):undefined}
function zero(){return 0}
function double(n:number){return n*2}
const either=<L,R,T>(e:Either<L,R>,left:(l:L)=>T,right:(r:R)=>T)=>e(left,right)
export function indirect(){const {choice}=wrap(1);return either(choice,zero,double)}
export function read(){return wrap(1).choice(zero,double)}
export function tuple(){return pair(1)[0](zero,double)}
export function optional(flag:boolean){return maybe(1,flag)?.(zero,double)}
export function safe(flag:boolean){return maybe(1,flag)?.(zero,double).toFixed()}
export function generic<T>(v:T){
 const {choice}=wrap(v);
 return [choice(zero,()=>1),choice(()=>'',x=>String(x)),choice(()=>false,()=>true)];
}
export function selected<T>(v:T){return wrap(v).choice(zero,()=>1)}
export function optionalGeneric<T>(v:T,b:boolean){const y=b?wrap(v).choice:undefined;return y?.(zero,()=>1)}
export function adapter<T>(v:T){const {choice}=wrap(v);return either(choice,zero,()=>1)}
export function independent(){const {choice}=wrap(1);return [choice(zero,double),choice(()=>'',v=>v.toFixed())]}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([path], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/contained.js'), 'utf8');
		assert.equal(
			[
				...js.matchAll(
					/@type \{typeof __ccType\$\d+\$\d+\} \*\/ \((?:wrap\(1\)\.[\w$]+|pair\(1\)\[0\]|choice)\)\(/g
				),
			].length,
			4
		);
		assert.match(js, /@type \{\(undefined\|number\)\} \*\/ \(maybe/);
		assert.match(js, /@type \{number\} \*\/ \(choice\(zero, double\)\)/);
		assert.deepEqual(
			[
				...js.matchAll(
					/@type \{function\(function\(null\): (\w+),function\(T\): \1\): \1\} \*\/ \(choice\)/g
				),
			].map(m => m[1]),
			['number', 'string', 'boolean']
		);
		assert.match(
			js,
			/@type \{function\(function\(null\): number,function\(T\): number\): number\} \*\/ \(wrap\(v\)\./
		);
		assert.match(js, /@type \{\(undefined\|number\)\} \*\/ \(y\?\./);
		assert.match(js, /@type \{number\} \*\/ \(choice\(zero, \/\*\*/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.generic('yes'), [1, 'yes', true]);
		assert.equal(mod.selected(1), 1);
		assert.equal(mod.optionalGeneric(1, false), undefined);
		assert.equal(mod.adapter('ok'), 1);
		assert.deepEqual(
			[
				mod.indirect(),
				mod.read(),
				mod.tuple(),
				mod.optional(false),
				mod.safe(false),
				mod.independent(),
			],
			[2, 2, 2, undefined, undefined, [2, '1']]
		);
	}
});

test('quoted fields preserve finite key types, receiver identity and evaluation order', async () => {
	const file = join(dir, 'quoted_keys.ts');
	writeFileSync(
		file,
		`
interface Entry { n:number; data:string; fn(this:Entry,x:number):number }
export function invoke(r:Entry) {return r['fn'](r['n'])}
export function update(r:Entry) {r['n']=5;return r.n}
export function both(r:Entry, b:boolean){const field=b?'data':'n';return r[field]}
export function read(r?:Entry) {let i=0; function key(){i++;return 'n' as const}return [r?.[key()],i]}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/quoted_keys.js'), 'utf8');
		assert.match(
			js,
			/!IObject<string, function\(this:[^,]+,number\): number>/
		);
		assert.match(
			js,
			/!IObject<string, \((string\|number|number\|string)\)>/
		);
		assert.match(js, /!IObject<string, number>/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const entry = {
			n: 4,
			data: 'ok',
			fn(x: number) {
				assert.equal(this, entry);
				return this.n + x;
			},
		};
		assert.equal(mod.invoke(entry), 8);
		assert.equal(mod.update(entry), 5);
		assert.equal(mod.both(entry, true), 'ok');
		assert.equal(mod.both(entry, false), 5);
		assert.deepEqual(mod.read(), [undefined, 0]);
		assert.deepEqual(mod.read(entry), [5, 1]);
	}
});

test('computed tuple reads use the same field name in the cast and the access', async () => {
	const file = join(dir, 'computed_tuple.ts');
	writeFileSync(
		file,
		`
 function pick<T extends readonly [{myField:number},{myField:number}]>(x:T,b:boolean){return x[b?'0':'1'].myField}
 export function run(){return pick([{myField:3},{myField:4}],false)}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/computed_tuple.js'), 'utf8');
		assert.match(js, /IObject<string, \{([\w$]+): number\}>.*\]\..*?\1;/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.run(), 4);
	}
});

test('indexed inputs of generic functions follow each resolved key', async () => {
	const file = join(dir, 'keyed_input.ts');
	writeFileSync(
		file,
		`
 function item<T,K extends keyof T>(obj:T,k:K,v:T[K]){return v}
 export function run(s:{a:string,b:number}){return [item(s,'a','ok'),item(s,'b',3)]}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/keyed_input.js'), 'utf8');
		assert.match(js, /,string,string\): string\} \*\/\s*\(item\)/);
		assert.match(js, /,string,number\): number\} \*\/\s*\(item\)/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.run({ a: '', b: 0 }), ['ok', 3]);
	}
});

test('an extracted keyed callback alias keeps each resolved input', async () => {
	const file = join(dir, 'keyed_callback.ts');
	writeFileSync(
		file,
		`
 type Access<T>=<K extends keyof T>(k:K,v:T[K])=>T[K]
 interface Store {write:Access<{name:string,count:number}>}
 export function run(s:Store){
  const put=s['write']
  return [put('name','ok'),put('count',7)]
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/keyed_callback.js'), 'utf8');
		assert.match(
			js,
			/@type \{function\(string,string\): string\} \*\/\s*\(put\)/
		);
		assert.match(
			js,
			/@type \{function\(string,number\): number\} \*\/\s*\(put\)/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.run({ write: (_k: string, v: unknown) => v }), [
			'ok',
			7,
		]);
	}
});

test('quoted generic methods specialize each keyed callback independently', async () => {
	const file = join(dir, 'quoted_generic.ts');
	writeFileSync(
		file,
		`
 interface Store<T>{update<K extends keyof T>(key:K,fn:(v:T[K])=>T[K]):this}
 type Fields={count:number,name:string};
 export function run(s:Store<Fields>){
   s['update']('count',x=>x+1)
   const key='update'
   s[key]('name',x=>x.trim())
   const method=s[key]
   method('count',x=>x+1)
   method('name',x=>x.toUpperCase())
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/quoted_generic.js'), 'utf8');
		assert.match(
			js,
			/IObject<string, function\(string,function\(number\): number\)/
		);
		assert.match(
			js,
			/IObject<string, function\(string,function\(string\): string\)/
		);
		assert.match(
			js,
			/@type \{function\(string,function\(number\): number\)[^*]+\*\/\s*\(method\)/
		);
		assert.match(
			js,
			/@type \{function\(string,function\(string\): string\)[^*]+\*\/\s*\(method\)/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const data: { count: number; name: string } = {
			count: 0,
			name: ' ok ',
		};
		mod.run({
			update<K extends keyof typeof data>(
				key: K,
				fn: (x: (typeof data)[K]) => (typeof data)[K]
			) {
				data[key] = fn(data[key]);
				return this;
			},
		});
		assert.deepEqual(data, { count: 2, name: 'OK' });
	}
});

test('nested multi-input wrappers grow only through returning type parameters', async () => {
	const file = join(dir, 'multi_input.ts');
	writeFileSync(
		file,
		`
 interface Grow<T,U>{(x:T):Grow<{left:T,right:U},U>; value:T}
 export function grow(f:Grow<number,string>){return f(2)({left:2,right:"s"}).value.left.left.toFixed()}
 type Pair<T,U> = [T,U]
 type Box<T,U> = {left:T,right:U}
 interface Mixed<T,U> {(x:T):Mixed<Box<Pair<T,U>,U>,U>; value:T}
 export function read(f:Mixed<number,string>){return f(1)({left:[2,"s"],right:"s"}).value.left[0].left[0].toFixed()}
 interface Fixed<T,U>{(x:T):Fixed<{left:U,right:string},U>; value:T}
 export function fixed(f:Fixed<number,string>){return f(2)({left:"s",right:"s"}).value.left.toUpperCase()}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/multi_input.js'), 'utf8');
		assert.match(
			js,
			/value: \{left: \{left: number, right: string\}, right: string\}/
		);
		assert.match(
			js,
			/value: \{left: !Array<.*left: !Array<\((?:string\|number|number\|string)\)>/
		);
		assert.match(
			js,
			/@param \{function\(number\): __ccType\$\d+\$\d+\} f\s+\* @return \{string\}\s+\*\/\s+export function fixed/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.grow(() => (x: unknown) => ({
				value: { left: x, right: 's' },
			})),
			'2'
		);
		assert.equal(
			mod.read(() => (x: unknown) => ({
				value: { left: [x, 's'], right: 's' },
			})),
			'2'
		);
		assert.equal(
			mod.fixed(() => (x: unknown) => ({ value: x })),
			'S'
		);
	}
});

test('callable rows keep arguments hidden or reordered by alias chains', async () => {
	const file = join(dir, 'alias_rows.ts');
	writeFileSync(
		file,
		`
interface Box<V>{next:V;key:string}
type Flip<T,U>=(b:Box<Flip<U,T[]>>,x:T)=>U;
type Reverse<P,Q> = Flip<Q,P>;
type Take<X> = Reverse<string,X[]>;
type Chain<V> = Take<V>;
type Closed=Chain<number>;
type G=Flip<string,number[][]>;
export function use(f:Closed, g:G){return f({next:g,key:'a'},[1])}
export function capture<T>(f:Chain<T>){return f}
export function recover(f:Closed):Flip<number[],string>{return f}
type Pair<T> = Flip<T,T>
type Nest<T> = Pair<T[]>
export function both(f:Nest<number>){return f}
type Out<V>=(x:V)=>Box<Out<V[]>>
type Layer<T> = Out<T[]>
type More<T> = Layer<T[]>
export function follow(f:More<number>){return f([[2]]).next([[[3]]]).key}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/alias_rows.js'), 'utf8');
		assert.doesNotMatch(js, /\?|!Function/);
		assert.ok(
			js.includes(
				'<string, !Array<!Array<number>>>,string): !Array<!Array<number>>'
			),
			js
		);
		assert.ok(
			js.includes(
				'<string, !Array<!Array<T>>>,string): !Array<!Array<T>>'
			),
			js
		);
		assert.ok(js.includes('<!Array<number>, !Array<!Array<number>>>'), js);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.use(
				(b: { key: string }, v: number[]) => b.key + v[0],
				() => [[2]]
			),
			'a1'
		);
		assert.equal(
			mod.follow(() => ({ next: () => ({ key: 'ok' }) })),
			'ok'
		);
	}
});

test('named wrappers bind recursion only in the corresponding call slot', async () => {
	const file = join(dir, 'call_row.ts');
	writeFileSync(
		file,
		`
 interface Box<V>{next:V; label:string}
 interface Visit<T>{(b:Box<Visit<T[]>>,x:T):number}
 interface Right<T>{(x:T):Box<Right<T[]>>}
 export function go(f:Visit<number>,g:Visit<number[]>){return f({next:g,label:"one"},3)}
 export function plain(b:Box<(x:string)=>string>){return b.next("ok")}
 export function chain(f?:Right<number>){return f?.(3).next([1]).label}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/call_row.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(
			all,
			/function (__ccType\$\d+\$\d+)\(\) \{\s*\/\*\* @type \{function\(!\1<!Array<T>>,!Array<T>\): number\}/
		);
		assert.match(
			all,
			/function\(!Array<T>\): !__ccType\$\d+\$\d+<!Array<T>>/
		);
		assert.match(js, /<function\(string\): string>/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.go(
				(b: { label: string }, x: number) => x + b.label.length,
				() => 0
			),
			6
		);
		assert.equal(mod.plain({ next: (s: string) => s.toUpperCase() }), 'OK');
		assert.equal(mod.chain(), undefined);
		assert.equal(
			mod.chain(() => ({ next: () => ({ label: 'kept' }) })),
			'kept'
		);
	}
});

test('resolved generic calls preserve explicit undefined for defaults', async () => {
	const file = join(dir, 'resolved_defaults.ts');
	writeFileSync(
		file,
		`
 export const first=<T extends readonly unknown[]>(i=0,x:T):T[number]=>x[i]
 export function select<T extends readonly number[]>(f:(x:T[number],n?:number)=>number=x=>x,x:T):T[number]{return f(x[0])}
 export function run(){return [first(undefined,['ok']).toUpperCase(),select(undefined,[3])]}
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/resolved_defaults.js'),
			'utf8'
		);
		assert.match(
			js,
			/function\(\(undefined\|number\),!Array<string>\): string/
		);
		assert.match(
			js,
			/function\(\(undefined\|function\(number,\(undefined\|number\)=\): number\),!Array<number>\): number/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.run(), ['OK', 3]);
	}
});

test('inline positional defaults preserve callback arity and required reads', async () => {
	const file = join(dir, 'inline_default.ts');
	writeFileSync(
		file,
		`
 function keep<T>(v:T){return v}
 function apply<T>(f:(n:number|undefined,b:T)=>T,x:T){return f(undefined,x)}
 export function run(){
   let calls=0;
   const step=keep((n=++calls,b:number)=>b+n);
   const id=keep(<T>(a=1,b:T)=>b);
   return [step(undefined,2),step(5,2),calls,id(undefined,'ok'),apply((a=1,b:number)=>b,4)];
 }
 `
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/inline_default.js'), 'utf8');
		assert.match(js, /function\(\(undefined\|number\),number\): number/);
		assert.match(js, /keep\(\(\s*\/\*\* @type \{typeof __ccType/);
		assert.match(js, /@type \{number\} \*\/\s*\(b\)/);
		assert.match(
			js,
			/function\(\(undefined\|number\),string\): string\} \*\/\s*\(id\)/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.run(), [3, 7, 1, 'ok', 4]);
	}
});

test('inline positional callbacks preserve destructuring and shorthand returns', async () => {
	const file = join(dir, 'inline_patterns.ts');
	writeFileSync(
		file,
		`
function keep<T>(v:T){return v}
export function run(){
 let calls=0;
 const mark=keep((a=++calls,b:number)=>({b}));
 const obj=keep((a=++calls,{n:k}:{n:number})=>k);
 const list=keep((a=++calls,[k]:[number])=>k);
 const nested=keep((a=++calls,[[val],{n:k}]:[[string],{n:number}])=>val+k);
 const write=keep((a=++calls,b:number)=>{({b}={b:7});return {b}});
 const generic=keep(<T>(a=++calls,[k]:[T])=>k);
 return [mark(undefined,3).b,obj(1,{n:2}),list(undefined,[4]),nested(2,[['x'],{n:5}]),write(undefined,9).b,generic(undefined,['yes']),calls];
}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/inline_patterns.js'),
			'utf8'
		);
		assert.match(
			js,
			/function\(\(undefined\|number\),!Array<number>\): number/
		);
		assert.match(js, /\[\/\*\* @type \{number\} \*\/ k\]/);
		assert.match(js, /b: \( \/\*\* @type \{number\} \*\/\(b\)/);
		assert.match(js, /\(\{ b \} = \{ b: 7 \}\)/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.run(), [3, 2, 4, 'x5', 7, 'yes', 4]);
	}
});

test('defaults before required parameters retain their argument position', async () => {
	const file = join(dir, 'defaults.ts');
	writeFileSync(
		file,
		`
export function defaulted(x=1,y:number){return x+y}
export function run(){const f:(x:number|undefined,y:number)=>number=(x=1,y)=>x+y;return defaulted(undefined,2)+f(undefined,3)}
export function trailing(x:number,y=1){return x+y}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/defaults.js'), 'utf8');
		assert.equal(
			js.split('@type {function((undefined|number),number): number}')
				.length,
			3
		);
		assert.match(js, /@param \{number=\} y/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.run(), 7);
	}
});

test('positional defaults bind generic results before the call', async () => {
	const file = join(dir, 'generic_defaults.ts');
	writeFileSync(
		file,
		`'use strict';
export function choose<T>(x=1,y:T){return y}
export const take=<T>(x=1,y:T)=>y
export function run(){return [choose(undefined,'abc').toUpperCase(),take(2,5).toFixed()]}`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(
			join(dir, 'modules/generic_defaults.js'),
			'utf8'
		);
		assert.match(js, /^['"]use strict['"]/);
		assert.match(
			js,
			/@param \{\(undefined\|number\)\} arg0\s*\* @param \{T\} arg1\s*\* @return \{T\}\s*\*\/\s*function (\w+\$\d+\$\d+)\([^)]*\) \{ throw 0; \}\s*\/\*\* @type \{typeof \1\}/
		);
		assert.match(
			js,
			/const \/\*\* @type \{typeof __ccType\$\d+\$\d+\} \*\/ take/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.deepEqual(mod.run(), ['ABC', '5']);
	}
});
test('conditional record members keep distinct phases of a primitive cycle', async () => {
	const file = join(dir, 'switching.ts');
	writeFileSync(
		file,
		`
interface Field<T>{value:T extends number?{next:Field<string>,foo:string}:{next:Field<number>,bar:number}}
export function property(s:Field<string>){return s.value.next.value.foo}
export function twice(s:Field<string>){return s.value.next.value.next.value.bar}
interface Seq<T> extends Array<T extends number ? {next:Seq<string>;num:T}: {next:Seq<number>;kind:string}>{}
export function read(s:Seq<number>){return s[0].next[0].kind}
export function check(s:Seq<number>){return s[0].next[0].next[0].num}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/switching.js'), 'utf8');
		const all =
			js +
			Object.values(
				JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
					.definitions
			).join('\n');
		assert.match(
			all,
			/string, \{next: !(__ccType\$\d+\$\d+)<number, \{next: __ccType\$\d+\$\d+, foo: string\}>, bar: number\}/
		);
		assert.match(all, /IObject<number, __ccMember\$\d+>/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		const row = {
			value: {
				bar: 2,
				next: { value: { foo: 'ok', next: { value: { bar: 3 } } } },
			},
		};
		assert.deepEqual([mod.property(row), mod.twice(row)], ['ok', 3]);
	}
});

test('branching recursive fields preserve ordered mutable and readonly layers', async () => {
	const file = join(dir, 'layers.ts');
	writeFileSync(
		file,
		`
interface Tree<T>{value:T;left:T extends string ? Tree<number>:Tree<readonly T[][]>;right:T extends number ? Tree<string>:Tree<Array<ReadonlyArray<T>>>}
export function read(x:Tree<number[]>){return x.left.right.left.value[0][0][0][0][0][0][0]}
export function other(x:Tree<boolean[]>){return x.right.left.value[0][0][0][0][0]}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/layers.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.doesNotMatch(all, /\?/);
		assert.match(all, /!ReadonlyArray<!Array<T>>>\} \*\/ this\.left/);
		assert.match(all, /!Array<!ReadonlyArray<T>>>\} \*\/ this\.right/);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.read({
				left: { right: { left: { value: [[[[[[[42]]]]]]] } } },
			}),
			42
		);
		assert.equal(
			mod.other({ right: { left: { value: [[[[[true]]]]] } } }),
			true
		);
	}
});

test('repeated array aliases descend through intervening type arguments', async () => {
	const file = join(dir, 'wrapped.ts');
	writeFileSync(
		file,
		`
type Box<T>=readonly T[]
interface NodeA<T>{value:T;next:T extends string ? NodeA<number>:NodeA<Box<Array<Box<T>>>>}
export function read(x:NodeA<number[]>){return x.next.next.next.value[0][0][0][0][0][0][0][0][0][0]}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/wrapped.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.doesNotMatch(all, /\?/);
		assert.match(
			all,
			/!ReadonlyArray<!Array<!ReadonlyArray<T>>>>\} \*\/ this\.next/
		);
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(
			mod.read({
				next: { next: { next: { value: [[[[[[[[[[12]]]]]]]]]] } } },
			}),
			12
		);
	}
});

test('recursive inference separates mutable and readonly paths to the same row', async () => {
	const file = join(dir, 'mixed_paths.ts');
	writeFileSync(
		file,
		`
interface Mixed<T>{
value:T
take:T extends (infer U)[] ? U:never
all:T extends readonly (infer U)[] ? U:never
rw:T extends number ? Mixed<string>:Mixed<T[]>
ro:T extends string ? Mixed<number>:Mixed<readonly T[]>
}
export function first(x:Mixed<number[]>){return x.ro.rw.take[0][0]}
export function second(x:Mixed<number[]>):boolean{return x.rw.ro.take}
export function both(x:Mixed<number[]>){return x.rw.ro.all[0][0]}
`
	);
	for (const mode of ['npm', 'remix'] as const) {
		await compile([file], config, dir, mode);
		const js = readFileSync(join(dir, 'modules/mixed_paths.js'), 'utf8');
		const manifest = JSON.parse(
			readFileSync(join(dir, 'manifest.json'), 'utf8')
		);
		const all = js + Object.values(manifest.definitions).join('\n');
		assert.ok(all.includes('@type {__ccMutable} */ this.take'));
		assert.ok(all.includes('<!Array<T>, T, T>} */ this.rw'));
		assert.ok(all.includes('<!ReadonlyArray<T>, T, ?>} */ this.ro'));
		const mod = await import(
			'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
		);
		assert.equal(mod.first({ ro: { rw: { take: [[9]] } } }), 9);
		assert.equal(mod.both({ rw: { ro: { all: [[4]] } } }), 4);
	}
});
