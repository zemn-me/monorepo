import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';

import type { Metafile, Plugin } from 'esbuild';
import {
	isBinaryExpression,
	isExpressionStatement,
	isIdentifier,
	SyntaxKind,
	isExportDeclaration,
	isImportDeclaration,
	isNamedExports,
	isNamedImports,
	isStringLiteral,
} from 'typescript/ast';
import { API } from 'typescript/sync';

interface Input {
	path: string;
	src: string;
	source_map?: string;
}

function optimize(files: Input[], externs: string) {
	const require = createRequire(
		import.meta.resolve('google-closure-compiler')
	);
	const platform =
		process.platform === 'darwin'
			? 'macos'
			: process.platform === 'win32'
				? 'windows'
				: process.arch === 'arm64'
					? 'linux-arm64'
					: 'linux';
	const binary = join(
		require.resolve('google-closure-compiler-' + platform),
		'..',
		platform === 'windows' ? 'compiler.exe' : 'compiler'
	);
	const dir = mkdtempSync(join(tmpdir(), 'closure-'));
	try {
		const path = join(dir, 'externs.js');
		writeFileSync(path, externs);
		const result = execFileSync(
			binary,
			[
				'--compilation_level=ADVANCED',
				'--use_types_for_optimization=true',
				'--dependency_mode=PRUNE',
				'--entry_point=./entry.js',
				// Keep the same native APIs as the ES2022 TypeScript emit.
				'--language_out=ECMASCRIPT_NEXT',
				'--rewrite_polyfills=false',
				'--externs=' + path,
				'--json_streams=BOTH',
				'--source_map_include_content',
				'--apply_input_source_maps',
				'--create_source_map=out.js.map',
			],
			{
				input: JSON.stringify(files),
				encoding: 'utf8',
				maxBuffer: 64 * 1024 * 1024,
			}
		);
		const [output]: Input[] = JSON.parse(result);
		if (!output?.source_map || !output.src.includes('__bundleExports'))
			throw new Error('Missing Closure output or source map');
		return output;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

// Resolve the same local graph and peer dependencies as esbuild. Closure
// must see every internal module in one invocation. Peers stay outside it.
export function closurePlugin(
	meta: Metafile,
	alias: Record<string, string>,
	emitted: Map<string, string>,
	properties: Set<string>
): Plugin {
	const root = process.cwd();
	const inputs: Input[] = [];
	const declarations: string[] = [];
	const external = new Map<string, Set<string>>();
	const api = new API();
	try {
		for (const [path, info] of Object.entries(meta.inputs)) {
			const text = emitted.get(resolve(path));
			if (!text) throw new Error('Missing typed module ' + path);
			const marker = '//# sourceMappingURL=data:application/json;base64,';
			const offset = text.lastIndexOf(marker);
			if (offset < 0) throw new Error('Missing inline map for ' + path);
			let src = text.slice(0, offset);
			const source_map = Buffer.from(
				text.slice(offset + marker.length),
				'base64'
			).toString();
			const { sourceFile } = api.createSourceFile(path + '.js', src);
			for (const statement of [...sourceFile.statements].reverse()) {
				if (
					!isImportDeclaration(statement) &&
					!isExportDeclaration(statement)
				)
					continue;
				const spec = statement.moduleSpecifier;
				if (!spec || !isStringLiteral(spec)) continue;
				const item = info.imports.find(
					i =>
						i.original === spec.text ||
						i.path === (alias[spec.text] ?? spec.text)
				);
				if (!item)
					throw new Error('Unresolved Closure import ' + spec.text);
				let target = item.path.replace(/\.tsx?$/, '.js');
				if (item.external) {
					const names = external.get(item.path) ?? new Set<string>();
					external.set(item.path, names);
					const bindings = isImportDeclaration(statement)
						? statement.importClause?.namedBindings
						: statement.exportClause;
					if (
						isImportDeclaration(statement) &&
						statement.importClause?.name
					)
						names.add('default');
					if (
						bindings &&
						(isNamedImports(bindings) || isNamedExports(bindings))
					) {
						for (const field of bindings.elements)
							names.add((field.propertyName ?? field.name).text);
					} else if (bindings || isExportDeclaration(statement))
						throw new Error(
							'Unsupported external namespace ' + spec.text
						);
					target =
						'peer' +
						[...external.keys()].indexOf(item.path) +
						'.js';
				}
				const replacement = JSON.stringify(
					'./' + relative(dirname(path), target)
				);
				src =
					src.slice(0, spec.getStart(sourceFile)) +
					replacement +
					src.slice(spec.end);
			}
			inputs.push({
				path: path.replace(/\.tsx?$/, '.js'),
				src,
				source_map,
			});
		}
	} finally {
		api.close();
	}
	let prefix = '';
	for (const [index, [path, names]] of [...external].entries()) {
		const id = '__peer' + index;
		prefix += 'import * as ' + id + ' from ' + JSON.stringify(path) + ';\n';
		declarations.push('var ' + id + ';');
		const src = [...names]
			.map(
				name =>
					'export ' +
					(name === 'default' ? 'default ' : 'const ' + name + '=') +
					id +
					'[' +
					JSON.stringify(name) +
					'];'
			)
			.join('\n');
		inputs.push({ path: 'peer' + index + '.js', src: src || 'export {};' });
	}
	for (const property of properties) {
		if (/^[a-zA-Z_$][\w$]*$/.test(property))
			declarations.push('Object.prototype.' + property + ';');
	}
	const entries = new Map<string, string>();
	const values: string[] = [];
	let bridge = '';
	for (const item of Object.values(meta.outputs)) {
		if (!item.entryPoint) continue;
		const id = 'entry' + entries.size;
		bridge +=
			'import * as ' +
			id +
			' from ' +
			JSON.stringify('./' + item.entryPoint.replace(/\.tsx?$/, '.js')) +
			';\n';
		const exports = item.exports.map(name => {
			const index = values.push(id + '.' + name) - 1;
			return 'v' + index + ' as ' + name;
		});
		entries.set(
			resolve(item.entryPoint),
			'export {' + exports.join(',') + '} from "closure:compiled";'
		);
	}
	inputs.push({
		path: 'entry.js',
		src:
			bridge +
			values
				.map((value, i) => {
					declarations.push('var __bundleExports' + i + ';');
					return '__bundleExports' + i + '=' + value + ';';
				})
				.join('\n'),
	});
	const output = optimize(inputs, declarations.join('\n'));
	// Closure keeps assignments to externs. Replace their left-hand sides
	// with same-width ESM declarations, preserving every source map column.
	const parser = new API();
	const aliases: string[] = [];
	let code = output.src;
	try {
		const { sourceFile } = parser.createSourceFile('optimized.js', code);
		const remaining = new Set(values.map((_, i) => '__bundleExports' + i));
		for (const statement of sourceFile.statements) {
			if (!isExpressionStatement(statement)) continue;
			const expr = statement.expression;
			if (
				!isBinaryExpression(expr) ||
				expr.operatorToken.kind !== SyntaxKind.EqualsToken ||
				!isIdentifier(expr.left) ||
				!remaining.delete(expr.left.text)
			)
				continue;
			const start = expr.left.getStart(sourceFile);
			const name = expr.left.text.replace(
				'__bundleExports',
				'export const  v'
			);
			code = code.slice(0, start) + name + code.slice(expr.left.end);
			// For multiple exports of one value Closure may chain assignments.
			let rhs = expr.right;
			while (
				isBinaryExpression(rhs) &&
				rhs.operatorToken.kind === SyntaxKind.EqualsToken &&
				isIdentifier(rhs.left) &&
				remaining.delete(rhs.left.text)
			) {
				const from = rhs.left.getStart(sourceFile);
				const to = rhs.operatorToken.end;
				code =
					code.slice(0, from) +
					code.slice(from, to).replace(/[^\n\r]/g, ' ') +
					code.slice(to);
				aliases.push(
					'export {' +
						expr.left.text.replace('__bundleExports', 'v') +
						' as ' +
						rhs.left.text.replace('__bundleExports', 'v') +
						'};'
				);
				rhs = rhs.right;
			}
		}
		if (remaining.size)
			throw new Error(
				'Unrecognized Closure export assignment ' +
					[...remaining].join(', ')
			);
	} finally {
		parser.close();
	}
	const map = JSON.parse(output.source_map!);
	map.sources = map.sources.map((path: string) => resolve(path));
	map.mappings = ';'.repeat(prefix.split('\n').length - 1) + map.mappings;
	const contents =
		prefix +
		code +
		'\n' +
		aliases.join('\n') +
		'\n//# sourceMappingURL=data:application/json;base64,' +
		Buffer.from(JSON.stringify(map)).toString('base64');
	return {
		name: 'closure-advanced',
		setup(builder) {
			builder.onResolve({ filter: /^closure:compiled$/ }, () => ({
				path: resolve('compiled.js'),
				namespace: 'file',
			}));
			builder.onLoad(
				{ filter: /compiled\.js$/, namespace: 'file' },
				() => ({ contents, resolveDir: root })
			);
			builder.onLoad({ filter: /\.tsx?$/ }, ({ path }) => {
				const entry = entries.get(path);
				if (!entry)
					throw new Error(
						'Unexpected Closure entry ' + basename(path)
					);
				return { contents: entry, loader: 'js' };
			});
		},
	};
}
