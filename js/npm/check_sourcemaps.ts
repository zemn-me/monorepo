import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';

import type { Metafile } from 'esbuild';
import { SourceMapConsumer } from 'source-map';

const [pkg, metadata] = process.argv.slice(2);
assert.ok(pkg && metadata);
const { outputs }: Metafile = JSON.parse(readFileSync(metadata, 'utf8'));
const bundled = join(dirname(metadata), 'bundled');
let mappedFiles = 0;
for (const [output, info] of Object.entries(outputs)) {
	if (!output.endsWith('.js')) continue;
	const file = join(pkg, relative(bundled, output));
	const code = readFileSync(file, 'utf8');
	const url = code.match(/\/\/# sourceMappingURL=(\S+)\s*$/)?.[1];
	assert.equal(url, basename(file) + '.map', file);
	const map = JSON.parse(readFileSync(file + '.map', 'utf8'));
	assert.equal(map.version, 3, file);
	// esbuild can emit entry stubs that only re-export a shared chunk.
	// Their maps are empty because no input code survived in the stub.
	const hasCode = Object.values(info.inputs).some(
		input => input.bytesInOutput > 0
	);
	await SourceMapConsumer.with(map, null, consumer => {
		const sources = new Map<string, string[]>();
		const generated = code.split('\n');
		consumer.eachMapping(mapping => {
			if (!mapping.source?.match(/\.tsx?$/)) return;
			let lines = sources.get(mapping.source);
			if (!lines) {
				const source = consumer.sourceContentFor(mapping.source);
				assert.ok(source, `Missing ${mapping.source} in ${file}.map`);
				lines = source.split('\n');
				sources.set(mapping.source, lines);
			}
			assert.ok(
				mapping.originalColumn <=
					(lines[mapping.originalLine - 1]?.length ?? -1),
				`Invalid original position in ${file}.map`
			);
			assert.ok(
				mapping.generatedColumn <=
					(generated[mapping.generatedLine - 1]?.length ?? -1),
				`Invalid generated position in ${file}.map`
			);
		});
		if (hasCode)
			assert.ok(sources.size, `No mappings to TypeScript in ${file}.map`);
		if (sources.size) mappedFiles++;
	});
}
assert.ok(mappedFiles > 0, `No mapped JavaScript in ${pkg}`);
