import { readFile, writeFile } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve } from 'node:path';

import type { JSONSchemaForNPMPackageJsonFiles as PackageJson } from '@schemastore/package';
import { build, type TsconfigRaw } from 'esbuild';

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

const { entries, modules }: { entries: Record<string, [string, string, string]>; modules: string[] } = JSON.parse(await readFile(config, 'utf8'));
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
const { metafile } = await build({
	entryPoints: modules.map(module => {
		const path = module === entryPoint ? main : relative(directory, module);
		return { in: module, out: path.slice(0, -extname(path).length) };
	}),
	outdir: join(directory, 'bundled'),
	splitting: true,
	packages: 'external',
	preserveSymlinks: true,
	sourcemap: true,
	format: 'esm',
	bundle: true,
	metafile: true,
	minifyWhitespace: true,
	legalComments: 'inline',
	tsconfigRaw: {},
	alias,
	external,
});
await writeFile(join(directory, 'bundle.meta.json'), JSON.stringify({ ...metafile, workspaceVersions }));
