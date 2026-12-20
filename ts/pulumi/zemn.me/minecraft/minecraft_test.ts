import { readFile } from 'node:fs/promises';

import { expect, test } from '@jest/globals';
import * as pulumi from '@pulumi/pulumi';

import { MinecraftServerImage } from '#root/project/me/zemn/minecraft/MinecraftServerImage.js';
import { MinecraftOnDemand } from '#root/ts/pulumi/zemn.me/minecraft/minecraft.js';

const resources: pulumi.runtime.MockResourceArgs[] = [];

void pulumi.runtime.setMocks({
	newResource: args => {
		resources.push(args);
		const state = {
			...args.inputs,
			name: args.name,
			arn: `arn:aws:test:${args.name}`,
		};
		if (args.type === 'aws:ecr/repository:Repository') {
			state['repositoryUrl'] = 'registry.example.test/minecraft';
		}
		return { id: args.name, state };
	},
	call: args => args.inputs,
});

test('ECS deploys the Bazel image digest without overriding its Minecraft version', async () => {
	new MinecraftOnDemand('test_minecraft', {
		domain: 'example.test',
		environmentName: 'staging',
		zoneId: 'test-zone',
	});
	new MinecraftOnDemand('production_minecraft', {
		domain: 'production.example.test',
		environmentName: 'production',
		zoneId: 'prod-zone',
	});
	await pulumi.runtime.disconnect();
	const policies = resources.filter(r =>
		r.name.endsWith('_history_log_policy')
	);
	expect(policies.map(r => r.inputs['policyName']).sort()).toEqual([
		'production_minecraft_history_log_policy',
		'zemn_me_minecraft_staging_history_log_policy',
	]);
	const bridge = resources.find(
		r => r.name === 'test_minecraft_rcon_bridge_sg'
	);
	expect(bridge).toBeDefined();
	expect(bridge!.inputs['egress']).toBeUndefined();
	expect(
		resources.find(r => r.name === 'test_minecraft_rcon_bridge_egress')
			?.inputs
	).toMatchObject({
		securityGroupId: bridge!.name,
		type: 'egress',
		protocol: 'tcp',
		fromPort: 25575,
		toPort: 25575,
		cidrBlocks: ['10.42.0.0/16'],
	});
	const digest = (
		await readFile(MinecraftServerImage.digestPath, 'utf8')
	).trim();
	expect(digest).toMatch(/^sha256:[a-f0-9]{64}$/);
	const task = resources.find(
		resource => resource.name === 'test_minecraft_task'
	);
	expect(task).toBeDefined();
	const containers = JSON.parse(
		task!.inputs['containerDefinitions'] as string
	) as {
		image: string;
		environment: { name: string; value: string }[];
	}[];
	expect(containers).toHaveLength(1);
	expect(containers[0]!.image).toBe(
		`registry.example.test/minecraft@${digest}`
	);
	expect(
		containers[0]!.environment.some(variable => variable.name === 'VERSION')
	).toBe(false);
});
