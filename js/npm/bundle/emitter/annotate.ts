import { readFileSync } from 'node:fs';

import { compile } from './compiler.js';

const [manifest, config, out] = process.argv.slice(2);
if (!manifest || !config || !out)
	throw new Error(
		'Expected input manifest, tsconfig and annotation directory'
	);
const input: string[] | { modules: string[]; sources: Record<string, string> } =
	JSON.parse(readFileSync(manifest, 'utf8'));
if (Array.isArray(input)) {
	await compile(input, config, out, 'remix');
} else {
	const files = input.modules.map(name => {
		const file = input.sources[name];
		if (!file) throw new Error('Missing source for ' + name);
		return file;
	});
	await compile(files, config, out, 'npm');
}
