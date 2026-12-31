import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Metafile, Plugin } from 'esbuild';

interface Output {
	code: string;
	entries: Record<string, string>;
	map: { sources: string[] };
}

// Bazel rootpaths are relative to the tool's runfiles, which may differ
// from the working directory containing the application being compiled.
function toolPath(name: 'CLOSURE_COMPILER' | 'CLOSURE_HARNESS') {
	const path = process.env[name];
	if (!path) throw new Error('Missing Bazel tool path ' + name);
	return resolve(fileURLToPath(new URL('../../../', import.meta.url)), path);
}

function runHarness(request: unknown): Output {
	const compiler = toolPath('CLOSURE_COMPILER');
	const harness = toolPath('CLOSURE_HARNESS');
	const dir = mkdtempSync(join(tmpdir(), 'closure-'));
	try {
		return JSON.parse(
			execFileSync(harness, [compiler, dir], {
				input: JSON.stringify(request),
				encoding: 'utf8',
				maxBuffer: 64 * 1024 * 1024,
			})
		);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function closureModules(
	meta: Metafile,
	alias: Record<string, string>,
	emitted: Map<string, string>,
	properties: Set<string>
) {
	const modules = Object.entries(meta.inputs).map(([path, info]) => {
		const text = emitted.get(resolve(path));
		if (!text) throw new Error('Missing typed module ' + path);
		const marker = '//# sourceMappingURL=data:application/json;base64,';
		const offset = text.lastIndexOf(marker);
		if (offset < 0) throw new Error('Missing inline map for ' + path);
		const map = JSON.parse(
			Buffer.from(text.slice(offset + marker.length), 'base64').toString()
		);
		// The emitter uses source basenames. The harness flattens module paths.
		map.sources = map.sources.map((source: string) =>
			join(path, '..', source)
		);
		const imports = info.imports.map(item => ({
			...item,
			specifier:
				item.original ??
				Object.keys(alias).find(key => alias[key] === item.path) ??
				item.path,
		}));
		return {
			path,
			src: text.slice(0, offset),
			source_map: JSON.stringify(map),
			imports,
		};
	});
	const output = runHarness({
		modules,
		properties: [...properties],
		entries: Object.values(meta.outputs).filter(item => item.entryPoint),
	});
	output.map.sources = output.map.sources.map(source => resolve(source));
	const contents =
		output.code +
		'\n//# sourceMappingURL=data:application/json;base64,' +
		Buffer.from(JSON.stringify(output.map)).toString('base64');
	const entries = new Map(
		Object.entries(output.entries).map(([path, code]) => [
			resolve(path),
			code,
		])
	);
	return { entries, contents };
}

export function closurePlugin(
	meta: Metafile,
	alias: Record<string, string>,
	emitted: Map<string, string>,
	properties: Set<string>
): Plugin {
	const { entries, contents } = closureModules(
		meta,
		alias,
		emitted,
		properties
	);
	return {
		name: 'closure-advanced',
		setup(builder) {
			builder.onResolve({ filter: /^closure:compiled$/ }, () => ({
				path: resolve('compiled.js'),
				namespace: 'file',
			}));
			builder.onLoad(
				{ filter: /compiled\.js$/, namespace: 'file' },
				() => ({ contents, resolveDir: process.cwd() })
			);
			builder.onLoad({ filter: /\.tsx?$/ }, ({ path }) => {
				const entry = entries.get(path);
				if (!entry) throw new Error('Unexpected Closure entry ' + path);
				return { contents: entry, loader: 'js' };
			});
		},
	};
}
