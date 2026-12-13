import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { build } from 'esbuild';

interface PackageTemplate {
	name: string;
	peerDependencies?: Record<string, string>;
}

const [entryPoint, config] = process.argv.slice(2);
if (!entryPoint || !config) throw new Error('Expected an entry point and bundle config');

const entries: Record<string, [string, string]> = JSON.parse(await readFile(config, 'utf8'));
const alias: Record<string, string> = {};
const workspaceVersions: Record<string, string> = {};
const external: string[] = [];
for (const [module, [template, versionFile]] of Object.entries(entries)) {
	const manifest: PackageTemplate = JSON.parse(await readFile(template, 'utf8'));
	if (module === entryPoint) {
		external.push(...Object.keys(manifest.peerDependencies ?? {}));
		continue;
	}
	alias[`#root/${module}`] = manifest.name;
	external.push(manifest.name);
	workspaceVersions[manifest.name] = (await readFile(versionFile, 'utf8'))
		.trim()
		.replace(/^v/, '');
}

const directory = dirname(entryPoint);
const { metafile } = await build({
	entryPoints: [entryPoint],
	outfile: join(directory, 'bundle.js'),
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
