import { readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve } from 'node:path';

import { build } from 'esbuild';

import { closurePlugin } from './closure.js';
import { compile } from './compiler.js';

const [manifest, config, out] = process.argv.slice(2);
if (!manifest || !config || !out)
	throw new Error('Expected a source list, tsconfig and output');
const files: string[] = JSON.parse(await readFile(manifest, 'utf8'));
const properties = new Set<string>();
const leaves = new Set<string>();
const emitted = await compile(files, config, properties, leaves);
const modules: Record<string, string> = {};
const names = (path: string) =>
	relative(process.cwd(), path).replace(/\.tsx?$/, '.js');
for (const [path, code] of emitted) {
	modules[names(path)] = code.slice(
		0,
		code.lastIndexOf('//# sourceMappingURL=')
	);
}

// React Router analyses individual route exports and cuts out server-only code.
// Leave that boundary to Vite and optimise self-contained libraries together.
const candidates = [...leaves].filter(path => emitted.has(path));
if (candidates.length) {
	const { metafile } = await build({
		entryPoints: candidates,
		write: false,
		metafile: true,
		outdir: '.typed-emit',
		outbase: '.',
		bundle: true,
		preserveSymlinks: true,
		format: 'esm',
		external: ['*'],
		plugins: [
			{
				name: 'typed-modules',
				setup(builder) {
					builder.onLoad({ filter: /\.ts$/ }, ({ path }) => ({
						contents: emitted.get(path),
						loader: 'js',
					}));
				},
			},
		],
	});
	const entryPoints = [];
	for (const [output, item] of Object.entries(metafile.outputs)) {
		const source = item.entryPoint;
		if (!source) continue;
		if (!item.exports.length || metafile.inputs[source]?.imports.length) {
			delete metafile.inputs[source];
			delete metafile.outputs[output];
		} else {
			entryPoints.push(source);
		}
	}
	if (entryPoints.length) {
		// Tree-shake the shared Closure result separately for each entry.
		// A single virtual module would pull lazy routes into the homepage.
		const outdir = '.typed-emit';
		const result = await build({
			entryPoints,
			write: false,
			outdir,
			outbase: '.',
			bundle: true,
			format: 'esm',
			preserveSymlinks: true,
			plugins: [closurePlugin(metafile, {}, emitted, properties)],
		});
		for (const file of result.outputFiles)
			modules[relative(outdir, file.path)] = file.text;
	}
}
const project = relative(process.cwd(), dirname(out));
await writeFile(out, JSON.stringify({ project, modules }));
