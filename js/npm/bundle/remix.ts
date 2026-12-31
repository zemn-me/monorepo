import { writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

import { build } from 'esbuild';
import { SourceMapConsumer, SourceMapGenerator } from 'source-map';

import { annotations, closurePlugin, writeGraph } from './closure.js';

const [directory, out, compiled] = process.argv.slice(2);
if (!directory || !out)
	throw new Error('Expected annotation directory and output');
const options = {
	outdir: '.typed-emit',
	outbase: '.',
	bundle: true,
	format: 'esm',
	preserveSymlinks: true,
} as const;
if (!compiled) {
	// Preserve route boundaries. Only self-contained libraries go to Closure.
	await writeGraph(directory, out, { ...options, external: ['*'] }, true);
} else {
	const { plugin, entryPoints, map } = closurePlugin(compiled);
	const modules: Record<string, string> = {};
	// Tree-shake each entry separately to avoid loading lazy routes eagerly.
	if (entryPoints.length) {
		const result = await build({
			...options,
			entryPoints,
			write: false,
			sourcemap: 'external',
			sourcesContent: false,
			plugins: [plugin],
		});
		// Each entry sees the full Closure graph. Include only the sources
		// still referenced after tree shaking, or maps grow quadratically.
		const contents = new Map(
			map.sources.map((name, i) => [name, map.sourcesContent?.[i]])
		);
		for (const file of result.outputFiles) {
			const name = relative(options.outdir, file.path);
			if (!name.endsWith('.map')) {
				modules[name] = file.text;
				continue;
			}
			const compact = new SourceMapGenerator();
			await SourceMapConsumer.with(file.text, null, consumer => {
				consumer.eachMapping(mapping => {
					const generated = {
						line: mapping.generatedLine,
						column: mapping.generatedColumn,
					};
					const path =
						mapping.source &&
						resolve(dirname(file.path), mapping.source);
					// Synthetic export bindings have no original TS location.
					if (
						mapping.originalLine === null ||
						!path ||
						path === resolve('entry.js')
					) {
						// @ts-expect-error source-map supports generated-only segments but omits them from Mapping.
						compact.addMapping({ generated });
						return;
					}
					const source = relative(dirname(name), path);
					compact.addMapping({
						generated,
						source,
						original: {
							line: mapping.originalLine,
							column: mapping.originalColumn,
						},
						name: mapping.name ?? undefined,
					});
					const text = contents.get(path);
					if (text !== undefined)
						compact.setSourceContent(source, text);
				});
			});
			modules[name] = compact.toString();
		}
	}
	const project = relative(process.cwd(), dirname(out));
	writeFileSync(
		out,
		JSON.stringify({
			project,
			modules,
			sources: Object.values(annotations(directory).modules),
			directory: relative(dirname(out), directory),
		})
	);
}
