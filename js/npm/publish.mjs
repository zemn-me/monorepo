import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const npmCli = join(dirname(require.resolve('npm/package.json')), 'bin/npm-cli.js');
const [source, ...options] = process.argv.slice(2);
const temporary = mkdtempSync(join(tmpdir(), 'npm-publish-'));
try {
	// Deployment layers deduplicate identical files. npm tarballs must carry
	// each package path's contents, including identical entry-point source maps.
	const directory = join(temporary, 'package');
	cpSync(realpathSync(source), directory, { recursive: true, verbatimSymlinks: true });
	const result = spawnSync(process.execPath, [npmCli, 'publish', directory, ...options], {
		stdio: 'inherit',
	});
	if (result.error) throw result.error;
	process.exitCode = result.status ?? 1;
} finally {
	rmSync(temporary, { recursive: true, force: true });
}
