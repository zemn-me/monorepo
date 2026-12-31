import { writeFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';

import { build } from 'esbuild';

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
	const { plugin, entryPoints } = closurePlugin(compiled);
	const modules: Record<string, string> = {};
	// Tree-shake each entry separately to avoid loading lazy routes eagerly.
	if (entryPoints.length) {
		const result = await build({
			...options,
			entryPoints,
			write: false,
			plugins: [plugin],
		});
		for (const file of result.outputFiles)
			modules[relative(options.outdir, file.path)] = file.text;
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
