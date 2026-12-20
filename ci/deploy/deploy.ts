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
import { isBridgeEgress } from './reconciliation.js';
import { verifyProviders } from './verify.js';

const exec = promisify(execFile);

// The inline program caches Pulumi resources at module scope. Running it
// twice in one process skips registrations and can plan unintended deletes.
async function isolatedPreview(revision: string, plan: string) {
	// Re-enter the Node module directly. The Bazel launcher would prepend
	// its wrapper to PATH again, changing the OCI push command inputs.
	const entry = process.argv[1];
	if (!entry) throw new Error('Missing deployment entry point');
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
	const { deployment } = JSON.parse(original) as {
		deployment: { resources: unknown[]; pending_operations?: unknown[] };
	};
	if (!deployment.resources.length || deployment.pending_operations?.length) {
		throw new Error('Source checkpoint is empty or has pending operations');
	}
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
	delete process.env.PULUMI_ACCESS_TOKEN;

	const plan = path.join(home, 'cutover.plan');
	const onOutput = (output: string) => process.stdout.write(`${output}\n`);
	try {
		await isolatedPreview(
			production ? 'preview-production' : 'preview-staging',
			plan
		);
	} catch (previewError) {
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

interface CheckpointResource {
	type: string;
	urn: string;
	id?: string;
	retainOnDelete?: boolean;
	inputs: Record<string, unknown>;
}

// Reconcile only the two resources exposed by the live production refresh.
// Staging and production previously registered the same account-wide policy.
async function reconcile(
	home: string,
	production: boolean,
	previewPlan?: string
) {
	if (
		process.env.PULUMI_ACCESS_TOKEN ||
		!process.env.PULUMI_BACKEND_URL?.startsWith('s3://')
	) {
		throw new Error('Reconciliation requires S3 without Cloud credentials');
	}
	const stack = await (production ? Stack.production() : Stack.staging());
	const state = await stack.exportStack();
	const resources: CheckpointResource[] = state.deployment.resources;
	if (
		state.version !== 3 ||
		!Array.isArray(resources) ||
		state.deployment.pending_operations?.length
	) {
		throw new Error('Unexpected checkpoint format or pending operations');
	}
	function find(type: string, suffix: string) {
		const matches = resources.filter(
			r =>
				r.type === type &&
				r.urn.endsWith('::monorepo_zemn.me_minecraft_' + suffix)
		);
		if (matches.length !== 1 || !matches[0]?.id)
			throw new Error(
				'Missing or ambiguous Minecraft resource: ' + suffix
			);
		return matches[0];
	}
	const policy = find(
		'aws:cloudwatch/logResourcePolicy:LogResourcePolicy',
		'history_log_policy'
	);
	const shared = 'monorepo_zemn_me_minecraft_history_log_policy';
	const separate = 'zemn_me_minecraft_staging_history_log_policy';
	if (!production && policy.id === separate) return;
	if (policy.id !== shared || policy.inputs['policyName'] !== shared)
		throw new Error('Unexpected CloudWatch policy identity');
	const target = [policy.urn];
	let bridge: string | undefined;
	if (production) {
		const rule = find(
			'aws:ec2/securityGroupRule:SecurityGroupRule',
			'rcon_bridge_egress'
		);
		const group = find(
			'aws:ec2/securityGroup:SecurityGroup',
			'rcon_bridge_sg'
		);
		bridge = group.id;
		if (!isBridgeEgress(rule.inputs, bridge)) {
			throw new Error('Unexpected bridge rule');
		}
		target.push(rule.urn);
	} else if (!policy.retainOnDelete) {
		// Do not let replacing staging's reference delete production's policy.
		if (previewPlan) throw new Error('Original policy was not retained');
		policy.retainOnDelete = true;
		await stack.importStack(state);
	}
	const onOutput = (line: string) => process.stdout.write(line);
	if (previewPlan) {
		let unexpected = false;
		let allowedCreates = 0;
		const result = await stack.preview({
			target,
			refresh: true,
			plan: previewPlan,
			onOutput,
			onEvent(event) {
				const step = event.resourcePreEvent?.metadata;
				if (
					!step ||
					step.op === 'same' ||
					step.op === 'refresh' ||
					step.op === 'read'
				)
					return;
				if (production) {
					if (
						step.urn === policy.urn &&
						step.op === 'update' &&
						step.diffs?.length === 1 &&
						step.diffs[0] === 'policyDocument'
					)
						return;
					if (
						step.urn === target[1] &&
						step.op === 'create' &&
						isBridgeEgress(step.new?.inputs, bridge)
					) {
						allowedCreates++;
						return;
					}
				} else if (
					step.urn === policy.urn &&
					[
						'replace',
						'create-replacement',
						'delete-replaced',
					].includes(step.op)
				)
					return;
				unexpected = true;
			},
		});
		const changes = result.changeSummary;
		if (
			unexpected ||
			(changes.create ?? 0) !== allowedCreates ||
			changes.delete ||
			(production ? changes.replace : changes.replace !== 1)
		) {
			throw new Error(
				'Unexpected operations in Minecraft reconciliation'
			);
		}
		return;
	}
	const plan = path.join(home, 'minecraft.plan');
	await isolatedPreview(
		production ? 'plan-repair-production' : 'plan-repair-staging',
		plan
	);
	await stack.up({ target, refresh: true, plan, onOutput });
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
			case 'plan-repair-staging':
			case 'plan-repair-production': {
				const plan = process.argv[3];
				if (!plan || !path.isAbsolute(plan))
					throw new Error('Missing repair plan path');
				await reconcile(
					home,
					revision === 'plan-repair-production',
					plan
				);
				break;
			}
			case 'repair-staging':
			case 'repair-production':
				await reconcile(home, revision === 'repair-production');
				break;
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
