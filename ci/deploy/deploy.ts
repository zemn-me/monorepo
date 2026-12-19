import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { runfiles } from '@bazel/runfiles';

import deployToStaging from '#root/ts/pulumi/deploy_to_staging.js';
import * as Stack from '#root/ts/pulumi/stack.js';
import { deployToProduction } from './production.js';
import { verifyProviders } from './verify.js';

async function main() {
	const plugins = runfiles.resolveWorkspaceRelative(
		'bin/linux/pulumi/providers'
	);
	const home = await mkdtemp(path.join(tmpdir(), 'pulumi-deploy-'));
	try {
		await symlink(plugins, path.join(home, 'plugins'), 'dir');
		process.env.PULUMI_HOME = home;
		const revision = process.argv[2];
		switch (revision) {
			case 'verify':
				await verifyProviders(home);
				break;
			case 'cutover-staging':
			case 'cutover-production': {
				const marker = process.argv[3];
				if (!marker || !path.isAbsolute(marker)) {
					throw new Error(
						'Cutover requires an absolute update marker path'
					);
				}
				const stack = await (revision === 'cutover-staging'
					? Stack.staging()
					: Stack.production());
				const plan = path.join(home, 'cutover.plan');
				const onOutput = (output: string) =>
					process.stdout.write(`${output}\n`);
				await stack.preview({
					expectNoChanges: true,
					onOutput,
					plan,
				});
				await writeFile(marker, '', { flag: 'wx', mode: 0o600 });
				await stack.up({ expectNoChanges: true, onOutput, plan });
				break;
			}
			case 'production':
				await deployToProduction();
				break;
			case 'main':
			case 'candidate':
				await deployToStaging({
					doNotTearDown: true,
					overwrite: revision === 'main',
					skipRefresh: revision === 'candidate',
				});
				break;
			default:
				throw new Error(
					'Expected main, candidate, production, cutover-staging, cutover-production, or verify'
				);
		}
	} finally {
		await rm(home, { recursive: true, force: true });
	}
}

await main().catch(error => {
	// Pulumi may handle uncaught exceptions without setting a failing exit status.
	process.exitCode = 1;
	// biome-ignore lint/suspicious/noConsole: surface the deployment error in Actions
	console.error(error);
});
