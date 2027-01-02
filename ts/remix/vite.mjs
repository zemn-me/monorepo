import { execFile } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reactRouter } from '@react-router/dev/vite';
import { SourceMapConsumer, SourceMapGenerator } from 'source-map';
import { defineConfig } from 'vite';

const workspace = fileURLToPath(new URL('../../', import.meta.url));
// Only explicitly public variables are embedded in browser bundles.
const publicEnvironment = Object.fromEntries(
	[
		'PUBLIC_ZEMN_ME_API_BASE',
		'PUBLIC_ZEMN_TEST_OIDC_ISSUER',
		'PUBLIC_ZEMN_TEST_OIDC_CLIENT_ID',
		'PUBLIC_ZEMN_TEST_OIDC_NAME',
	].map(key => [
		`process.env.${key}`,
		JSON.stringify(process.env[key]) ?? 'undefined',
	])
);

// Both passes use the Bazel-selected native tools and isolated scratch space.
async function optimize(mode, request) {
	const dir = await mkdtemp(resolve(tmpdir(), 'remix-closure-'));
	try {
		const output = await new Promise((accept, reject) => {
			const child = execFile(
				process.env.REMIX_ADAPTER,
				[mode, process.env.REMIX_COMPILER, dir],
				{ maxBuffer: 256 * 1024 * 1024 },
				(error, stdout) => (error ? reject(error) : accept(stdout))
			);
			child.stdin.on('error', reject);
			child.stdin.end(JSON.stringify(request));
		});
		return JSON.parse(output);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

function* nodes(ast) {
	const pending = [ast];
	while (pending.length) {
		const node = pending.pop();
		yield node;
		for (const child of Object.values(node)) {
			if (Array.isArray(child)) {
				for (const item of child) if (item?.type) pending.push(item);
			} else if (child?.type) pending.push(child);
		}
	}
}

// Collapsing a namespace can turn obj.get() into get() and discard
// fields read only through this. Keep the entire receiver in that case.
function needsReceiver({ init }) {
	return (
		init?.type === 'ObjectExpression' &&
		init.properties.some(
			property =>
				property.value?.type === 'FunctionExpression' &&
				nodes(property.value.body).some(
					node => node.type === 'ThisExpression'
				)
		)
	);
}

// React Router, JSX and the bundler introduce runtime property names after
// type checking. Protect their contracts as well as the TS public surface.
function runtimeProperties(ast, properties, privateNames, offsets) {
	for (const node of nodes(ast)) {
		if (
			(node.type === 'VariableDeclaration' &&
				node.declarations.some(needsReceiver)) ||
			(node.static &&
				(node.type === 'MethodDefinition' ||
					node.type === 'PropertyDefinition'))
		)
			offsets?.push(node.start);
		const key = node.type === 'MemberExpression' ? node.property : node.key;
		// Only a class declaration and this.field can be evidence of an
		// internal access. Never undo an extern collected from another use.
		const internal =
			node.type === 'PropertyDefinition' ||
			node.type === 'MethodDefinition' ||
			node.object?.type === 'ThisExpression';
		if (
			key?.type === 'Identifier' &&
			!node.computed &&
			!(internal && privateNames.has(key.name))
		)
			properties.add(key.name);
		if (typeof node.value === 'string' && privateNames.has(node.value))
			properties.add(node.value);
		if (typeof key?.value === 'string') properties.add(key.value);
	}
}

// Append only the declaration groups referenced by this compilation.
// Trailing type declarations leave all existing source offsets intact.
function typeDefinitions(code, definitions, bindings) {
	if (!definitions || !code.includes('__ccType$')) return '';
	const references = text => text.match(/__ccType\$\d+\$\d+/g) ?? [];
	const names = new Set(references(code));
	const declarations = [];
	const added = new Set();
	// Closure resolves @extends while reading the subclass declaration.
	function add(name) {
		const declaration = definitions[name];
		if (!declaration || added.has(name)) return;
		added.add(name);
		for (const [, parent] of declaration.matchAll(
			/@extends \{(__ccType\$\d+\$\d+)/g
		))
			add(parent);
		declarations.push(declaration);
		for (const dependency of references(declaration)) names.add(dependency);
	}
	for (const name of names) add(name);
	const text = declarations.length
		? '\n' + declarations.join('\n') + '\n'
		: '';
	return bindings
		? text.replace(/__tscc\$\d+\b/g, slot => bindings.get(slot) ?? slot)
		: text;
}

// A runtime-selected constructor may call a static factory even if no
// direct Class.factory() call exists. Preserve those slots through ADVANCED.
async function optimizeLinked(
	code,
	ast,
	properties,
	privateNames,
	shared,
	bindings,
	edits,
	definitions
) {
	const offsets = [];
	runtimeProperties(ast, properties, privateNames, offsets);
	for (const start of offsets)
		edits.push({ start, end: start, name: '/** @nocollapse */' });
	// Restore internal names only after the bundler has finished converting
	// brackets to dots. A public access with the same spelling must stay
	// quoted, including definitions, shorthand and destructuring.
	for (const key of Object.keys(shared)) properties.delete(key);
	const rewritten = new Set(
		edits.filter(e => e.end > e.start).map(e => e.start)
	);
	const bare = new Set();
	for (const node of nodes(ast)) {
		const member = node.type === 'MemberExpression';
		const key = member ? node.property : node.key;
		if (key && !node.computed) {
			bare.add(key);
			if (key.type === 'Identifier' && !rewritten.has(key.start)) {
				const { start, end, name } = key;
				if (bindings.has(name)) {
					edits.push({ start, end, name: bindings.get(name) });
				} else if (Object.hasOwn(shared, name)) {
					const quoted = JSON.stringify(name);
					if (member) {
						if (node.optional)
							edits.push({
								start,
								end,
								name: '[' + quoted + ']',
							});
						else {
							const dot = code.lastIndexOf('.', start - 1);
							if (
								dot < node.object.end ||
								!/^\s*$/.test(code.slice(dot + 1, start))
							)
								throw new Error(
									'Invalid property access at ' + start
								);
							edits.push({
								start: dot,
								end,
								name: '[' + quoted + ']',
							});
						}
					} else
						edits.push({
							start,
							end,
							name: node.shorthand ? quoted + ':' + name : quoted,
						});
				}
			}
		}
		if (node.type === 'Literal' && bindings.has(node.value)) {
			const name = bindings.get(node.value);
			edits.push({
				start: node.start,
				end: node.end,
				name: bare.has(node)
					? name
					: 'JSCompiler_renameProperty(' + JSON.stringify(name) + ')',
			});
		}
	}
	// The type emitter uses the same transport identities in record types.
	for (const comment of code.matchAll(/\/\*\*[\s\S]*?\*\//g)) {
		for (const match of comment[0].matchAll(/__tscc\$\d+\b/g)) {
			const name = bindings.get(match[0]);
			const start = comment.index + match.index;
			if (
				name &&
				!rewritten.has(start) &&
				!edits.some(e => e.start <= start && e.end > start)
			)
				edits.push({ start, end: start + match[0].length, name });
		}
	}
	const lines = new Map();
	let start = 0,
		line = 1,
		lineStart = 0,
		shift = 0;
	const parts = [];
	for (const { start: offset, end, name } of edits.sort(
		(a, b) => a.start - b.start || a.end - b.end
	)) {
		if (offset < start || code.slice(offset, end).includes('\n'))
			throw new Error('Invalid Closure annotation range');
		for (let i = start; i < offset; i++)
			if (code[i] === '\n') {
				line++;
				lineStart = i + 1;
				shift = 0;
			}
		const columns = lines.get(line) ?? [];
		const delta = name.length - (end - offset);
		columns.push({
			column: offset - lineStart + shift,
			delta,
			width: name.length,
		});
		shift += delta;
		lines.set(line, columns);
		parts.push(code.slice(start, offset), name);
		start = end;
	}
	const output = await optimize('chunk', {
		code:
			(edits.length ? parts.join('') + code.slice(start) : code) +
			typeDefinitions(code, definitions, bindings),
		properties: [...properties],
		shared,
	});
	if (output.rejected) return output;
	if (/__tscc\$[0-9]+|__ccField\$/.test(output.code))
		throw new Error('Closure left an unbound record property');
	if (!edits.length) return output;
	// Undo the column shifts before composing with the module maps.
	const generator = new SourceMapGenerator();
	await SourceMapConsumer.with(output.map, null, consumer => {
		consumer.eachMapping(m => {
			const generated = {
				line: m.generatedLine,
				column: m.generatedColumn,
			};
			if (m.originalLine === null) {
				generator.addMapping({ generated });
				return;
			}
			let column = m.originalColumn;
			const columns = lines.get(m.originalLine);
			if (columns)
				for (let i = columns.length - 1; i >= 0; i--) {
					const { column: at, width, delta } = columns[i];
					if (column >= at)
						column = column < at + width ? at : column - delta;
				}
			generator.addMapping({
				generated,
				original: { line: m.originalLine, column },
				name: m.name,
				source: m.source,
			});
		});
	});
	output.map = generator.toJSON();
	return output;
}

// Only modules with inert top-level declarations can move across the
// bundler's evaluation boundaries. Other modules can consume them, but
// keep their external imports and their own point of initialization.
function inspectModule(path, code, parse) {
	if (/\.(client|server)\.js$/.test(path) || code.includes('__graphPublish_'))
		return;
	const imports = [];
	const exports = [];
	let inert = true;
	// Literal tables and media URLs can grow considerably when duplicated
	// into consumers. Limit providers to functions with no eager work.
	if (!code.includes('export')) return;
	const ast = parse(code);
	for (const node of nodes(ast)) {
		if (
			node.static ||
			['PrivateIdentifier', 'ImportExpression', 'MetaProperty'].includes(
				node.type
			)
		)
			return;
	}
	for (const item of ast.body) {
		if (item.type === 'ImportDeclaration') {
			const id = item.source.value;
			const target = id.startsWith('#root/')
				? id.slice(6)
				: id.startsWith('.')
					? join(dirname(path), id)
					: null;
			imports.push({ item, target });
			continue;
		}
		if (item.type === 'ExportAllDeclaration' || item.source) return;
		const decl = item.declaration ?? item;
		if (item.type === 'ExportNamedDeclaration' && !item.declaration) {
			for (const spec of item.specifiers) {
				if (!spec.local.name || !spec.exported.name) return;
				exports.push([spec.local.name, spec.exported.name]);
			}
			continue;
		}
		if (
			decl.type !== 'FunctionDeclaration' &&
			!(
				decl.type === 'VariableDeclaration' &&
				decl.kind === 'const' &&
				decl.declarations.every(
					d =>
						d.id.type === 'Identifier' &&
						[
							'ArrowFunctionExpression',
							'FunctionExpression',
						].includes(d.init?.type)
				)
			)
		)
			inert = false;
		if (item === decl) continue;
		if (item.type === 'ExportDefaultDeclaration') {
			if (!decl.id?.name) return;
			exports.push([decl.id.name, 'default']);
		} else if (decl.type === 'VariableDeclaration') {
			for (const d of decl.declarations) {
				if (!d.id.name) return;
				exports.push([d.id.name, d.id.name]);
			}
		} else if (decl.id?.name) exports.push([decl.id.name, decl.id.name]);
		else return;
	}
	// React Router must first split server-only exports from browser routes.
	if (
		!exports.length ||
		exports.some(([, name]) =>
			[
				'loader',
				'action',
				'headers',
				'middleware',
				'clientLoader',
				'clientAction',
			].includes(name)
		)
	)
		return;
	return { path, imports, exports, inert };
}

// Synthetic paths never reach the deployed bundle. Vite resolves them to
// the graph outputs and can tree-shake them across shared and lazy entries.
const graphId = index => '__typed' + index + '.js';
// Rolldown excludes null-prefixed virtual modules from source maps. Give
// generated modules a private path next to the annotated inputs instead.
// The load hook supplies their code and maps without writing extra files.
const graphPath = (root, name) => resolve(root, '..', 'graph', name);
async function optimizeGraph(root, annotated, properties, parse, definitions) {
	const files = new Map();
	const read = name => readFileSync(resolve(root, name), 'utf8');
	for (const path of annotated) {
		const file = inspectModule(path, read(path), parse);
		if (file) files.set(path, file);
	}
	// A cycle, a package import, or any observable initializer terminates
	// propagation. Keep each remaining consumer as its own Closure entry.
	const providers = new Set();
	let previous;
	do {
		previous = providers.size;
		for (const file of files.values())
			if (file.inert && file.imports.every(i => providers.has(i.target)))
				providers.add(file.path);
	} while (previous !== providers.size);
	const used = new Set();
	for (const file of files.values())
		for (const { target } of file.imports)
			if (providers.has(target)) used.add(target);
	if (!used.size) return new Map();
	const modules = [
		{ code: 'export {};', deps: [], exports: [], globals: [] },
	];
	const ids = new Map();
	const entries = new Map();
	const sources = new Map();
	const reserved = new Set(properties);
	function add(file, provider) {
		let code = read(file.path);
		const ast = parse(code);
		runtimeProperties(ast, reserved, new Set());
		if (!provider) {
			// The getter publishes leaf exports. A second export list would
			// ask Closure to resolve names supplied by the external ESM imports.
			for (const item of ast.body) {
				if (item.type !== 'ExportNamedDeclaration' || item.declaration)
					continue;
				code =
					code.slice(0, item.start) +
					code.slice(item.start, item.end).replace(/[^\n]/g, ' ') +
					code.slice(item.end);
			}
		}
		const globals = [];
		let prefix = '';
		const deps = new Set();
		for (const { item, target } of file.imports.slice().reverse()) {
			const dep = ids.get(target);
			if (dep !== undefined) {
				deps.add(dep);
				code =
					code.slice(0, item.source.start) +
					JSON.stringify('./' + graphId(dep)) +
					code.slice(item.source.end);
			} else {
				globals.push(...item.specifiers.map(s => s.local.name));
				const statement = code.slice(item.start, item.end);
				prefix = statement + '\n' + prefix;
				code =
					code.slice(0, item.start) +
					statement.replace(/[^\n]/g, ' ') +
					code.slice(item.end);
			}
		}
		const map = JSON.parse(read(file.path + '.map'));
		map.sources = map.sources.map((source, i) => {
			const name = join(dirname(file.path), source);
			sources.set(name, map.sourcesContent?.[i]);
			return name;
		});
		const index = modules.length;
		modules.push({
			code: code + typeDefinitions(code, definitions),
			map: JSON.stringify(map),
			globals,
			deps: deps.size ? [...deps].reverse() : [0],
			exports: provider ? [] : file.exports,
		});
		if (provider) ids.set(file.path, index);
		else entries.set(file.path, { index, prefix });
	}
	for (const path of providers)
		if (used.has(path)) add(files.get(path), true);
	for (const file of files.values()) {
		if (ids.has(file.path)) {
			// Keep the original API for callers outside the graph, without
			// exposing Closure's synthetic cross-chunk export names.
			const dep = ids.get(file.path);
			const exports = file.exports.map(([, name], i) => [
				'binding' + i,
				name,
			]);
			const names = exports.map(([local, name]) => name + ' as ' + local);
			entries.set(file.path, { index: modules.length, prefix: '' });
			modules.push({
				code:
					'import {' +
					names.join(',') +
					'} from "./' +
					graphId(dep) +
					'";',
				globals: [],
				deps: [dep],
				exports,
			});
		} else if (file.imports.some(i => ids.has(i.target))) add(file, false);
	}
	const outputs = await optimize('graph', {
		modules,
		properties: [...reserved],
	});
	const result = new Map();
	for (const [name, output] of Object.entries(outputs)) {
		const { map } = output;
		if (map.sources.every(s => !sources.has(s))) {
			// Synthetic entry facades have no TypeScript source.
			output.map = null;
		} else
			map.sourcesContent = map.sources.map(s => sources.get(s) ?? null);
		map.sources = map.sources.map(s => resolve(workspace, s));
		result.set(graphPath(root, name), output);
	}
	for (const [path, { index, prefix }] of entries) {
		const output = outputs[graphId(index)];
		output.code = prefix + output.code;
		if (output.map)
			output.map.mappings =
				';'.repeat(prefix.split('\n').length - 1) + output.map.mappings;
		result.set(path, output);
	}
	return result;
}

// Client, server and worker plugins can reuse the same pre-link pass.
const graphs = new Map();

// ADVANCED can introduce new reserved keys during constant folding.
// A prior property map is advisory. Replan with the rejected names
// reserved, retaining only chunks whose actual assignments still agree.
async function compileOutput(
	{ jobs, runtime, uses, imports },
	slots,
	spellings
) {
	if (!jobs.length) return;
	const bindings = new Map(
		slots
			.filter(slot => uses.has(slot))
			.map(slot => {
				const key = spellings[slot];
				return [
					slot,
					/^[A-Za-z_$][\w$]*$/.test(key) &&
					key !== '__proto__' &&
					key !== 'constructor' &&
					!imports.has(key)
						? key
						: slot,
				];
			})
	);
	const plan = async previous => {
		const keys = new Set(bindings.values());
		return keys.size
			? optimize('properties', {
					properties: [...runtime].filter(p => !keys.has(p)),
					// Model linked frequency so Closure can prioritize common fields.
					slots: Array.from(bindings, ([slot, key]) =>
						Array(uses.get(slot)).fill(key)
					).flat(),
					quoted: [...keys],
					previous,
				})
			: {};
	};
	let shared = await plan({});
	// Built-in externs such as Element.title cannot be overridden by a
	// type cast. Disambiguate just those names and ask Closure again.
	for (const [slot, key] of bindings)
		if (!Object.hasOwn(shared, key)) bindings.set(slot, slot);
	if ([...bindings.values()].some(key => !Object.hasOwn(shared, key)))
		shared = await plan({});
	for (let round = 0; round < 4; round++) {
		if ([...bindings.values()].some(key => !Object.hasOwn(shared, key)))
			throw new Error('Missing Closure property assignment');
		const pending = jobs.filter(
			({ output }) =>
				!output?.assigned ||
				Object.entries(output.assigned).some(
					([slot, name]) =>
						Object.hasOwn(shared, slot) && shared[slot] !== name
				)
		);
		// Bound concurrent compilers even for many lazy routes.
		await Promise.all(
			Array.from(
				{ length: Math.min(4, availableParallelism(), pending.length) },
				async () => {
					while (pending.length) {
						const job = pending.pop();
						job.output = await job.compile(shared, bindings);
					}
				}
			)
		);
		const rejected = new Set(
			jobs.flatMap(job => job.output.rejected ?? [])
		);
		if (!rejected.size) return;
		for (const name of rejected) {
			if (runtime.has(name))
				throw new Error('Closure reused a rejected name: ' + name);
			runtime.add(name);
		}
		shared = await plan(
			Object.fromEntries(
				Object.entries(shared).filter(([, name]) => !rejected.has(name))
			)
		);
	}
	throw new Error('Closure failed to agree on shared property names');
}

function typedModules(worker = false) {
	const manifest = process.env.REMIX_TYPED_MODULES;
	if (!manifest)
		throw new Error('Missing production TypeScript module manifest');
	const project = process.env.REMIX_PROJECT;
	const { modules, properties, privateNames, slots, spellings, definitions } =
		JSON.parse(readFileSync(manifest, 'utf8'));
	const annotated = new Set(Object.values(modules));
	const linked = new Set();
	const nativeDependencies = new Set();
	const root = resolve(manifest, '..', 'modules');
	let graph, plan;
	const rootModule = project + '/app/root.js';
	if (!worker && !annotated.has(rootModule))
		throw new Error('Missing typed root module for ' + project);
	let app;
	let clientOutput;
	const roots = new Set();
	const optimized = new Set();
	return {
		name: 'typed-remix',
		apply: 'build',
		enforce: 'pre',
		configResolved(config) {
			app = resolve(config.root, 'app') + '/';
			clientOutput = resolve(
				config.root,
				config.environments.client.build.outDir
			);
		},
		async buildStart() {
			if (!graphs.has(manifest))
				graphs.set(
					manifest,
					optimizeGraph(
						root,
						annotated,
						[...properties, ...slots],
						code => this.parse(code),
						definitions
					)
				);
			graph = await graphs.get(manifest);
		},
		renderStart() {
			plan = {
				...Promise.withResolvers(),
				seen: 0,
				jobs: [],
				runtime: new Set(properties),
				uses: new Map(),
				imports: new Set(),
			};
		},
		resolveId(id) {
			if (!/^\.\/__typed\d+\.js$/.test(id)) return;
			const path = graphPath(root, id.slice(2));
			if (graph?.has(path)) return path;
		},
		load(id) {
			if (graph.has(id)) {
				linked.add(id);
				return graph.get(id);
			}
			const original = id;
			// React Router reads route chunks through query-suffixed module IDs.
			id = id.split(
				/\?(?:route-chunk=|__react-router-build-client-route)/,
				1
			)[0];
			if (!id.endsWith('.js')) return;
			const path = id.startsWith(app)
				? project + '/app/' + id.slice(app.length)
				: relative(workspace, id);

			if (!annotated.has(path)) return;
			linked.add(original);
			if (path === rootModule) roots.add(original);
			if (graph.has(path)) return graph.get(path);
			const read = name => readFileSync(resolve(root, name), 'utf8');
			const map = JSON.parse(read(path + '.map'));
			const base = resolve(workspace, dirname(path));
			map.sources = map.sources.map(source => resolve(base, source));
			return { code: read(path), map };
		},
		moduleParsed({ id, code }) {
			// Preserve native private elements that Closure cannot parse.
			if (
				!id.includes('/node_modules/') ||
				!code?.includes('class') ||
				!code.includes('#')
			)
				return;
			for (const node of nodes(this.parse(code))) {
				if (node.type !== 'PrivateIdentifier') continue;
				nativeDependencies.add(id);
				break;
			}
		},
		outputOptions(options) {
			// Preserve JSDoc until Closure has consumed the typed declarations.
			return {
				...options,
				// Worker bundle.generate has no output directory by default.
				// Its maps ship beside client chunks and need the same base.
				...(worker ? { dir: clientOutput } : {}),
				comments: { legal: true, annotation: false, jsdoc: true },
				codeSplitting: {
					groups: [
						{
							name: 'vendor',
							test: id => nativeDependencies.has(id),
							entriesAware: true,
						},
					],
				},
			};
		},
		async renderChunk(code, chunk, _options, meta) {
			// Only application chunks require Closure. Analyze bundled dependency bodies too.
			const modules = chunk.moduleIds.filter(
				id =>
					linked.has(id) ||
					((id.startsWith(app) || id.startsWith(workspace)) &&
						!id.includes('/node_modules/') &&
						!id.startsWith('\0'))
			);
			const compile = modules.length || code.includes('__tscc$');
			// Rolldown renders chunks concurrently. Collect the actual linked
			// keys (including generated namespace exports) before scheduling
			// any compiler. Each output and worker has its own plan.
			if (slots.length && compile) {
				const ast = this.parse(code);
				runtimeProperties(ast, plan.runtime, new Set());
				// Boundary::prepare declares imports as extern globals. They also
				// reserve property names in Closure, even in just one lazy chunk.
				for (const node of ast.body)
					if (node.type === 'ImportDeclaration') {
						for (const { local } of node.specifiers) {
							plan.imports.add(local.name);
							plan.runtime.add(local.name);
						}
					}
				for (const [slot] of code.matchAll(/__tscc\$\d+\b/g))
					plan.uses.set(slot, (plan.uses.get(slot) ?? 0) + 1);
			}
			const job = {
				compile: async (shared, bindings) => {
					const reserved = new Set(properties);
					// A vendor or generated module could use the same name on
					// an unrelated object. Require a wholly typed chunk to rename it.
					const internal = chunk.moduleIds.every(id => linked.has(id))
						? new Set(privateNames)
						: new Set();
					// Resolve dependency-local layouts only after linking. They
					// participate in this chunk's own ADVANCED property pass.
					const { linkedRecords } = await import(
						new URL(
							'../../js/npm/bundle/emitter/records.js',
							import.meta.url
						).href
					);
					return optimizeLinked(
						code,
						this.parse(code),
						reserved,
						internal,
						shared,
						bindings,
						code.includes('{') ? linkedRecords(code, true) : [],
						definitions
					);
				},
			};
			if (compile) plan.jobs.push(job);
			plan.expected ??= Object.keys(meta.chunks).length;
			if (++plan.seen === plan.expected)
				plan.resolve(compileOutput(plan, slots, spellings));
			await plan.promise;
			if (!compile) return;
			for (const id of modules) optimized.add(id);
			const { code: compiled, map } = job.output;
			return { code: compiled, map };
		},
		generateBundle(_, bundle) {
			plan = undefined;
			if (!worker && ![...roots].some(id => optimized.has(id)))
				this.error('Closure did not compile the root for ' + project);
			for (const chunk of Object.values(bundle)) {
				if (chunk.type !== 'chunk') continue;
				if (
					worker &&
					chunk.isEntry &&
					!chunk.moduleIds.some(id => optimized.has(id))
				)
					this.error(
						'Closure did not compile worker ' + chunk.fileName
					);
				for (const id of chunk.moduleIds) {
					if (linked.has(id) && !optimized.has(id))
						this.error('Uncompiled TypeScript module: ' + id);
				}
			}
		},
	};
}

// Keep entry names for diagnostics. Shared chunk names are repeated in
// imports and the route manifest, where Vite's hash already identifies them.
function shortChunkNames() {
	return {
		name: 'short-shared-chunk-names',
		apply: 'build',
		outputOptions(options) {
			const { chunkFileNames } = options;
			if (!chunkFileNames) return;
			return {
				...options,
				chunkFileNames(chunk) {
					const pattern =
						typeof chunkFileNames === 'function'
							? chunkFileNames(chunk)
							: chunkFileNames;
					return chunk.isEntry || chunk.isDynamicEntry
						? pattern
						: pattern.replace('[name]-[hash]', '[hash]');
				},
			};
		},
	};
}

export default defineConfig(({ command }) => ({
	// Vite builds each worker in a separate client environment.
	worker:
		command === 'build'
			? {
					format: 'es',
					plugins: () => [typedModules(true), shortChunkNames()],
				}
			: undefined,
	plugins: [
		shortChunkNames(),
		command === 'build' && typedModules(),
		{
			name: 'bazel-npm-resolution',
			apply: 'build',
			enforce: 'pre',
			async resolveId(source, importer, options) {
				const resolved = await this.resolve(source, importer, {
					...options,
					skipSelf: true,
				});
				if (
					!resolved ||
					resolved.external ||
					!resolved.id.includes('/node_modules/') ||
					resolved.id.startsWith('\0')
				)
					return resolved;
				const [file, query] = resolved.id.split('?');
				if (!existsSync(file)) return resolved;
				return {
					...resolved,
					id: realpathSync(file) + (query ? `?${query}` : ''),
				};
			},
		},
		reactRouter(),
	],
	resolve: {
		// Keep route IDs in the sandbox; npm dependencies still use their real package scopes.
		preserveSymlinks: command === 'build',
		alias: {
			// Resolve local imports from the site directory. The Vite
			// config can live in a separate Bazel tool or snapshot tree.
			...(process.env.REMIX_PROJECT && {
				['#root/' + process.env.REMIX_PROJECT + '/app']: resolve('app'),
			}),
			// A trailing slash produces // in module IDs and duplicates
			// files that are also imported through relative paths.
			'#root': resolve(workspace),
		},
		// Route modules and shared code can resolve through different Bazel roots.
		// Context providers and consumers must still share one package instance.
		dedupe: ['react', 'react-dom', 'react-router', '@tanstack/react-query'],
	},
	// Concurrent integration services can share Bazel inputs but not optimizer output.
	cacheDir: `.react-router/vite-${process.pid}`,
	// These static routes are browser-safe. Discover their shared dependencies before hydration.
	optimizeDeps: {
		entries: ['app/root.js', 'app/**/page.js', 'app/**/layout.js'],
	},
	define: publicEnvironment,
	server: {
		host: 'localhost',
		fs: { allow: [workspace, process.cwd()] },
		// Bazel runfiles contain symlinks back to the workspace, not editable inputs.
		watch: {
			ignored: [
				'**/*.runfiles{,/**}',
				'**/.react-router/**',
				'**/build/**',
			],
		},
	},
}));
