import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { type BuildOptions, build, type Plugin } from 'esbuild';

interface Manifest {
	modules: Record<string, string>;
	properties: string[];
	leaves: string[];
}

export function annotations(directory: string): Manifest {
	return JSON.parse(readFileSync(join(directory, 'manifest.json'), 'utf8'));
}

// Only pass paths and graph metadata across the action boundary. The Rust
// adapter reads each JS/map pair directly from the annotation tree.
export async function writeGraph(
	directory: string,
	out: string,
	options: BuildOptions,
	remix = false
) {
	const { modules, properties, leaves } = annotations(directory);
	const paths = new Map<string, string>();
	for (const [source, name] of Object.entries(modules)) {
		paths.set(resolve(source), name);
		paths.set(resolve(name), name);
	}
	function lookup(path: string) {
		const name = paths.get(resolve(path));
		if (!name) throw new Error('Missing annotated module ' + path);
		return name;
	}
	const candidates = remix ? leaves : options.entryPoints;
	if (!candidates?.length) {
		writeFileSync(
			out,
			JSON.stringify({ modules: [], entries: [], properties: [] })
		);
		return;
	}
	const { metafile } = await build({
		...options,
		entryPoints: candidates,
		write: false,
		metafile: true,
		sourcemap: false,
		plugins: [
			{
				name: 'annotated-js',
				setup(builder) {
					builder.onLoad({ filter: /\.[jt]sx?$/ }, ({ path }) => ({
						contents: readFileSync(
							join(directory, 'modules', lookup(path))
						),
						loader: 'js',
					}));
				},
			},
		],
	});
	const entries = Object.values(metafile.outputs).filter(item => {
		if (!item.entryPoint) return false;
		return (
			!remix ||
			(item.exports.length &&
				!metafile.inputs[item.entryPoint]?.imports.length)
		);
	});
	const selected = new Set(entries.map(item => item.entryPoint));
	const inputs = Object.entries(metafile.inputs)
		.filter(([path]) => !remix || selected.has(path))
		.map(([path, info]) => ({
			path,
			file: lookup(path),
			imports: info.imports.map(item => ({
				...item,
				specifier:
					item.original ??
					Object.keys(options.alias ?? {}).find(
						key => options.alias?.[key] === item.path
					) ??
					item.path,
			})),
		}));
	writeFileSync(
		out,
		JSON.stringify({
			modules: inputs,
			properties,
			entries: entries.map(({ entryPoint, exports }) => ({
				entryPoint,
				exports,
			})),
		})
	);
}

export function closurePlugin(file: string) {
	const output: {
		code: string;
		entries: Record<string, string>;
		map: { sources: string[]; sourcesContent?: string[] };
	} = JSON.parse(readFileSync(file, 'utf8'));
	const entries = new Map(
		Object.entries(output.entries).map(([path, code]) => [
			resolve(path),
			code,
		])
	);
	output.map.sources = output.map.sources.map(source => resolve(source));
	const contents =
		output.code +
		'\n//# sourceMappingURL=data:application/json;base64,' +
		Buffer.from(JSON.stringify(output.map)).toString('base64');
	const plugin: Plugin = {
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
	return { plugin, entryPoints: [...entries.keys()], map: output.map };
}
