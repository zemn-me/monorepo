import { readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';

import type { JSONSchemaForNPMPackageJsonFiles as PackageJson } from '@schemastore/package';
import { type BuildOptions, build, type TsconfigRaw } from 'esbuild';

import { closurePlugin } from './closure.js';
import { compile } from './compiler.js';

// Reverse a tsconfig path target to get the import spelling for a package entry.
function importSpecifier(specifier: string, target: string, entry: string) {
	const star = target.indexOf('*');
	if (star < 0) return target === entry && !specifier.includes('*') ? specifier : undefined;

	const prefix = target.slice(0, star);
	const suffix = target.slice(star + 1);
	if (!entry.startsWith(prefix) || !entry.endsWith(suffix) || entry.length < prefix.length + suffix.length) {
		return undefined;
	}
	const capture = entry.slice(prefix.length, entry.length - suffix.length);
	return specifier.replace('*', () => capture);
}

const [entryPoint, config, tsconfig] = process.argv.slice(2);
if (!entryPoint || !config || !tsconfig) throw new Error('Expected an entry point, bundle config and tsconfig');

const {
	entries,
	modules,
	sources,
}: {
	entries: Record<string, [string, string, string]>;
	modules: string[];
	sources: Record<string, string>;
} = JSON.parse(await readFile(config, 'utf8'));
const { compilerOptions = {} }: TsconfigRaw = JSON.parse(await readFile(tsconfig, 'utf8'));
const base = resolve(dirname(tsconfig), compilerOptions.baseUrl ?? '.');
const alias: Record<string, string> = {};
const workspaceVersions: Record<string, string> = {};
const external: string[] = [];
let main = 'index.js';
for (const [module, [source, template, versionFile]] of Object.entries(entries)) {
	const manifest: PackageJson = JSON.parse(await readFile(template, 'utf8'));
	if (!manifest.name) throw new Error(`Missing npm package name in ${template}`);
	if (module === entryPoint) {
		main = manifest.main ?? main;
		external.push(...Object.keys(manifest.peerDependencies ?? {}));
		continue;
	}
	for (const [specifier, targets] of Object.entries(compilerOptions.paths ?? {})) {
		for (const target of targets) {
			for (const entry of [source, module]) {
				const name = importSpecifier(specifier, resolve(base, target), resolve(entry));
				if (name !== undefined) alias[name] = manifest.name;
			}
		}
	}
	external.push(manifest.name);
	workspaceVersions[manifest.name] = (await readFile(versionFile, 'utf8'))
		.trim()
		.replace(/^v/, '');
}

const directory = dirname(config);
const inputs = modules.map(module => {
	const source = sources[module];
	if (!source) throw new Error(`Missing TypeScript source for ${module}`);
	const path = module === entryPoint ? main : relative(directory, module);
	return { in: source, out: path.slice(0, -extname(path).length) };
});
const properties = new Set<string>();
const emitted = await compile(
	inputs.map(input => input.in),
	tsconfig,
	properties
);
// Local builds may also have a prior SWC file beside the source. Resolve
// both spellings to the same typed output in the graph and Closure passes.
for (const [module, source] of Object.entries(sources)) {
	const output = emitted.get(resolve(source));
	if (output) emitted.set(resolve(module), output);
}
const options: BuildOptions = {
	plugins: [
		{
			name: 'typed-emit',
			setup(builder) {
				builder.onLoad({ filter: /\.[jt]sx?$/ }, ({ path }) => {
					const output = emitted.get(path);
					if (!output)
						throw new Error(`Missing compiler output for ${path}`);
					return { contents: output, loader: 'js' };
				});
			},
		},
	],
	entryPoints: inputs,
	outdir: join(directory, 'bundled'),
	splitting: true,
	packages: 'external',
	preserveSymlinks: true,
	sourcemap: true,
	format: 'esm',
	bundle: true,
	legalComments: 'inline',
	tsconfigRaw: {},
	alias,
	external,
};
// Resolve peer imports and public entry names before whole-program DCE.
const graph = await build({ ...options, metafile: true, write: false });
const { metafile } = await build({
	...options,
	plugins: [closurePlugin(graph.metafile, alias, emitted, properties)],
	metafile: true,
	minify: true,
});
await writeFile(join(directory, 'bundle.meta.json'), JSON.stringify({ ...metafile, workspaceVersions }));
