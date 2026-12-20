import { execFile, fork } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { runfiles } from '@bazel/runfiles';

import { pulumiCommand } from '#root/ts/pulumi/cli.js';
import deployToStaging from '#root/ts/pulumi/deploy_to_staging.js';
import * as Stack from '#root/ts/pulumi/stack.js';
import { deployToProduction } from './production.js';
import { verifyProviders } from './verify.js';

const exec = promisify(execFile);

interface Snapshot {
	resources: {
		urn: string;
		custom?: boolean;
		id?: string;
		delete?: boolean;
	}[];
	pending_operations?: unknown[];
}

// Compare physical identities independently of order and secrets encryption.
// Never print the checkpoint contents, even on a mismatch.
function inventory(snapshot: Snapshot) {
	if (!snapshot?.resources?.length || snapshot.pending_operations?.length) {
		throw new Error('Empty checkpoint or pending operations');
	}
	const resources = snapshot.resources.filter(resource => resource.custom);
	if (!resources.length || resources.some(r => !r.urn || !r.id || r.delete)) {
		throw new Error('Incomplete or pending resource in checkpoint');
	}
	return resources.map(r => JSON.stringify([r.urn, r.id])).sort();
}

// The inline program caches Pulumi resources at module scope. Running it
// twice in one process skips registrations and can plan unintended deletes.
async function preview(production: boolean, plan: string) {
	// Re-enter the Node module directly. The Bazel launcher would prepend
	// its wrapper to PATH again, changing the OCI push command inputs.
	const entry = process.argv[1];
	if (!entry) throw new Error('Missing deployment entry point');
	const revision = production ? 'preview-production' : 'preview-staging';
	await new Promise<void>((resolve, reject) => {
		const child = fork(entry, [revision, plan]);
		child.once('error', reject);
		child.once('exit', code => {
			if (code === 0) resolve();
			else reject(new Error('Isolated cutover preview failed'));
		});
	});
}

async function cutover(home: string, production: boolean, marker: string) {
	const source = process.env.PULUMI_CUTOVER_SOURCE;
	const provider = process.env.PULUMI_CUTOVER_SECRETS_PROVIDER;
	const backend = process.env.PULUMI_BACKEND_URL;
	const stackName = production ? 'prod' : 'staging';
	if (
		!source?.endsWith(`/${Stack.projectName}/${stackName}`) ||
		!provider?.startsWith('awskms://') ||
		!backend?.startsWith('s3://') ||
		!process.env.PULUMI_ACCESS_TOKEN
	) {
		throw new Error(
			'Cutover requires a Cloud source, an S3 backend, and a KMS provider'
		);
	}
	const cloud = 'https://api.pulumi.com';
	const cloudEnv = { ...process.env, PULUMI_BACKEND_URL: cloud };
	const { command } = await pulumiCommand();
	const checkpoint = path.join(home, 'source.json');
	await writeFile(
		path.join(home, 'Pulumi.yaml'),
		`name: ${Stack.projectName}\nruntime: nodejs\n`
	);

	const exportSource = async () => {
		await exec(
			command,
			['stack', 'export', '--stack', source, '--file', checkpoint],
			{
				cwd: home,
				env: cloudEnv,
			}
		);
		return readFile(checkpoint, 'utf8');
	};
	const original = await exportSource();
	const { deployment } = JSON.parse(original) as { deployment: Snapshot };
	const ids = inventory(deployment);
	const recovered = process.env.PULUMI_RECOVERY_CHECKPOINT;
	if (recovered) {
		const { checkpoint } = JSON.parse(
			await readFile(recovered, 'utf8')
		) as {
			checkpoint: { latest: Snapshot };
		};
		if (
			production ||
			JSON.stringify(inventory(checkpoint.latest)) !== JSON.stringify(ids)
		) {
			throw new Error(
				'Recovered S3 and Cloud resource identities differ'
			);
		}
		process.stdout.write(
			'Staging resource identities match. No pending operations.\n'
		);
	} else {
		await exec(
			command,
			[
				'stack',
				'migrate',
				cloud,
				source,
				'--target',
				stackName,
				'--secrets-provider',
				provider,
				'--yes',
			],
			{ cwd: home }
		);
	}
	delete process.env.PULUMI_ACCESS_TOKEN;

	const plan = path.join(home, 'cutover.plan');
	const onOutput = (output: string) => process.stdout.write(`${output}\n`);
	try {
		await preview(production, plan);
	} catch (previewError) {
		if (recovered) throw previewError;
		try {
			// Discard only the state copy created above. No deployment has run.
			await exec(
				command,
				['stack', 'rm', stackName, '--force', '--yes'],
				{ cwd: home }
			);
		} catch (cleanupError) {
			throw new AggregateError(
				[previewError, cleanupError],
				'Cutover preview and checkpoint cleanup both failed'
			);
		}
		throw previewError;
	}
	const stack = await (production ? Stack.production() : Stack.staging());
	await writeFile(marker, '', { flag: 'wx', mode: 0o600 });
	await stack.up({ expectNoChanges: true, onOutput, plan });
	if (original !== (await exportSource())) {
		throw new Error(
			'The Cloud checkpoint changed during cutover. Reconcile it before routing to S3.'
		);
	}
}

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
				await cutover(home, revision === 'cutover-production', marker);
				break;
			}
			case 'preview-staging':
			case 'preview-production': {
				const plan = process.argv[3];
				if (
					!plan ||
					!path.isAbsolute(plan) ||
					!process.env.PULUMI_BACKEND_URL?.startsWith('s3://') ||
					process.env.PULUMI_ACCESS_TOKEN
				) {
					throw new Error(
						'Expected an isolated S3 preview and plan path'
					);
				}
				const stack = await (revision === 'preview-staging'
					? Stack.staging()
					: Stack.production());
				await stack.preview({
					expectNoChanges: true,
					plan,
					onOutput: output => process.stdout.write(output),
				});
				break;
			}
			case 'verify-staging':
			case 'verify-production': {
				if (!process.env.PULUMI_BACKEND_URL?.startsWith('s3://')) {
					throw new Error('Expected a migrated S3 backend');
				}
				const stack = await (revision === 'verify-staging'
					? Stack.staging()
					: Stack.production());
				await stack.preview({
					expectNoChanges: true,
					refresh: true,
					onOutput: output => process.stdout.write(output),
				});
				await stack.outputs();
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
					'Expected main, candidate, production, cutover-staging, cutover-production, verify-staging, verify-production, or verify'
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
