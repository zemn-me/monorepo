import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, expect, test } from '@jest/globals';
import * as pulumi from '@pulumi/pulumi';

import { OCIImage } from './image.js';

const fixtureRef = `127.0.0.1:5000/test@sha256:${'a'.repeat(64)}`;
const images: pulumi.runtime.MockResourceArgs[] = [];
const commands: pulumi.runtime.MockResourceArgs[] = [];
void pulumi.runtime.setMocks({
	newResource: args => {
		if (args.type === 'ts:pulumi:lib:oci:ociimage') images.push(args);
		if (args.type === 'command:local:Command') commands.push(args);
		const stdout = args.name === 'fixture_push' ? fixtureRef : '';
		return { id: args.name, state: { ...args.inputs, stdout } };
	},
	call: args => args.inputs,
});

afterAll(() => pulumi.runtime.disconnect());

test('the provider can run an OCI push from the program runfiles', async () => {
	const directory = mkdtempSync(
		path.join(process.env['TEST_TMPDIR'] ?? tmpdir(), 'oci-runfiles-')
	);
	try {
		const wrapper = path.join(directory, 'help.sh');
		// Exercise the real generated push and its crane dependency without
		// contacting a registry: --help makes crane exit before uploading.
		writeFileSync(wrapper, '#!/bin/sh\nexec "$TEST_PUSH" --help "$@"\n', {
			mode: 0o755,
		});
		const image = new OCIImage('runfiles_test', {
			push: wrapper,
			repository: 'example.invalid/not-uploaded',
			digest: `sha256:${'0'.repeat(64)}`,
		});
		await new Promise<void>(resolve => image.uri.apply(() => resolve()));

		// bazel test supplies these variables, but bazel run of our js_binary
		// deployment launcher supplies JS_BINARY__RUNFILES instead. Remove the
		// test-only context while Pulumi constructs the provider's RPC inputs.
		expect(process.env['JS_BINARY__RUNFILES']).toBeTruthy();
		const savedEnvironment = { ...process.env };
		try {
			for (const key of [
				'RUNFILES_DIR',
				'RUNFILES_MANIFEST_FILE',
				'JAVA_RUNFILES',
				'TEST_SRCDIR',
			]) {
				delete process.env[key];
			}
			const launcherImage = new OCIImage('launcher_test', {
				push: wrapper,
				repository: 'example.invalid/not-uploaded',
				digest: `sha256:${'0'.repeat(64)}`,
			});
			await new Promise<void>(resolve =>
				launcherImage.uri.apply(() => resolve())
			);
		} finally {
			process.env = savedEnvironment;
		}
		const failingPush = path.join(directory, 'failed.sh');
		writeFileSync(
			failingPush,
			'#!/bin/sh\necho "push failed" >&2\nexit 23\n',
			{
				mode: 0o755,
			}
		);
		const failedImage = new OCIImage('failed_test', {
			push: failingPush,
			repository: 'example.invalid/not-uploaded',
			digest: `sha256:${'0'.repeat(64)}`,
		});
		await new Promise<void>(resolve =>
			failedImage.uri.apply(() => resolve())
		);
		expect(commands).toHaveLength(3);
		for (const name of ['runfiles_test_push', 'launcher_test_push']) {
			const command = commands.find(item => item.name === name)!;
			const [executable, ...args] = command.inputs[
				'interpreter'
			] as string[];
			// The provider process does not inherit environment changes made by
			// the Node program's Bazel launcher; only explicit inputs cross RPC.
			for (const lifecycle of ['create', 'update']) {
				const body = command.inputs[lifecycle];
				expect(typeof body).toBe('string');
				const result = spawnSync(
					executable!,
					[...args, body as string],
					{
						env: {
							PATH: process.env.PATH,
							TEST_PUSH: path.resolve(process.env['TEST_PUSH']!),
							...(command.inputs['environment'] as Record<
								string,
								string
							>),
						},
						encoding: 'utf8',
					}
				);
				expect({
					status: result.status,
					stderr: result.stderr,
				}).toEqual({
					status: 0,
					stderr: expect.stringContaining('Usage:'),
				});
				expect(result.stderr).toContain('Usage:');
				expect(result.stderr).not.toContain('cannot find');
				expect(result.stdout.trim()).toBe(
					`example.invalid/not-uploaded@sha256:${'0'.repeat(64)}`
				);
			}
		}
		const failure = commands.find(
			item => item.name === 'failed_test_push'
		)!;
		const [failureExecutable, ...failureArgs] = failure.inputs[
			'interpreter'
		] as string[];
		const failed = spawnSync(failureExecutable!, failureArgs, {
			encoding: 'utf8',
		});
		expect(failed.status).toBe(23);
		expect(failed.stderr).toContain('push failed');
		expect(failed.stdout).toBe('');
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

const repository = 'example.invalid/not-uploaded';
const digest = `sha256:${'0'.repeat(64)}`;
const imageRef = `${repository}@${digest}`;

test.each([
	{
		name: 'successful push',
		stdout: `${imageRef}\n`,
		stderr: '',
		status: 0,
		expectedStatus: 0,
		expectedStderr: '',
	},
	{
		name: 'successful push with diagnostics',
		stdout: `${imageRef}\nstdout diagnostic\n${imageRef} unexpected suffix\n`,
		stderr: 'stderr diagnostic\n',
		status: 0,
		expectedStatus: 0,
		expectedStderr:
			`stdout diagnostic\n${imageRef} unexpected suffix\n` +
			'stderr diagnostic\n',
	},
	{
		name: 'different repository reference',
		stdout: `${imageRef.replace('example.invalid', 'exampleXinvalid')}\n`,
		stderr: '',
		status: 0,
		expectedStatus: 0,
		expectedStderr: `${imageRef.replace('example.invalid', 'exampleXinvalid')}\n`,
	},
	{
		name: 'reference reported on stderr',
		stdout: `${imageRef}\n`,
		stderr: `${imageRef}\n`,
		status: 0,
		expectedStatus: 0,
		expectedStderr: `${imageRef}\n`,
	},
	{
		name: 'existing image',
		stdout: `${imageRef}\n`,
		stderr: `2026/11/04 00:00:00 existing manifest: ${digest}\n`,
		status: 1,
		expectedStatus: 0,
		expectedStderr: '',
	},
	{
		name: 'failed push',
		stdout: `${imageRef}\nstdout diagnostic\n`,
		stderr: 'permission denied\n',
		status: 23,
		expectedStatus: 23,
		expectedStderr: `${imageRef}\nstdout diagnostic\npermission denied\n`,
	},
])('$name preserves the image result and diagnostics', async scenario => {
	const directory = mkdtempSync(
		path.join(process.env['TEST_TMPDIR'] ?? tmpdir(), 'oci-output-')
	);
	try {
		const push = path.join(directory, 'push.sh');
		writeFileSync(
			push,
			[
				'#!/bin/sh',
				'printf "%s" "$PUSH_STDOUT"',
				'printf "%s" "$PUSH_STDERR" >&2',
				'exit "$PUSH_STATUS"',
			].join('\n'),
			{ mode: 0o755 }
		);
		const image = new OCIImage(scenario.name, {
			push,
			repository,
			digest: `${digest}\n`,
		});
		await new Promise<void>(resolve => image.uri.apply(() => resolve()));
		const command = commands.find(
			item => item.name === `${scenario.name}_push`
		)!;
		const [executable, ...args] = command.inputs['interpreter'] as string[];
		for (const lifecycle of ['create', 'update']) {
			const result = spawnSync(
				executable!,
				[...args, command.inputs[lifecycle] as string],
				{
					env: {
						...process.env,
						PUSH_STDOUT: scenario.stdout,
						PUSH_STDERR: scenario.stderr,
						PUSH_STATUS: String(scenario.status),
					},
					encoding: 'utf8',
				}
			);
			expect(result.error).toBeUndefined();
			expect(result.status).toBe(scenario.expectedStatus);
			expect(result.stderr).toBe(scenario.expectedStderr);
			expect(result.stdout).toBe(
				scenario.expectedStatus === 0 ? `${imageRef}\n` : ''
			);
		}
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test('a failed tag update fails publication even when the digest already exists', async () => {
	const directory = mkdtempSync(
		path.join(process.env['TEST_TMPDIR'] ?? tmpdir(), 'oci-tag-')
	);
	try {
		const push = path.join(directory, 'push.sh');
		writeFileSync(
			push,
			[
				'#!/bin/sh',
				'printf "%s\\n" "$@"',
				'echo "blob already exists" >&2',
				'echo "tag denied" >&2',
				'exit 23',
			].join('\n'),
			{ mode: 0o755 }
		);
		const image = new OCIImage('tagged', {
			push,
			repository,
			digest,
			tag: 'stable',
		});
		await new Promise<void>(resolve => image.uri.apply(() => resolve()));
		const command = commands.find(item => item.name === 'tagged_push')!;
		const [executable, ...args] = command.inputs['interpreter'] as string[];
		const result = spawnSync(executable!, args, { encoding: 'utf8' });
		expect(result.status).toBe(23);
		expect(result.stderr).toContain(
			`--repository\n${repository}\n--tag\nstable\n`
		);
		expect(result.stderr).toContain('tag denied');
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

test('the emulator uses the published fixture digest while real deployments tolerate missing stdout', async () => {
	const previous = process.env['EMULATOR_SCENARIO'];
	try {
		const uri = (name: string, repo: string) => {
			const image = new OCIImage(name, {
				push: 'push.sh',
				repository: repo,
				digest: `${digest}\n`,
			});
			return new Promise<string>(resolve => image.uri.apply(resolve));
		};
		process.env['EMULATOR_SCENARIO'] = 'staging';
		expect(await uri('fixture', '127.0.0.1:5000/test')).toBe(fixtureRef);
		delete process.env['EMULATOR_SCENARIO'];
		expect(await uri('refreshed', repository)).toBe(imageRef);
	} finally {
		if (previous === undefined) delete process.env['EMULATOR_SCENARIO'];
		else process.env['EMULATOR_SCENARIO'] = previous;
	}
});

test('rotating registry credentials preserves push inputs but updates the Docker config', async () => {
	const root = mkdtempSync(
		path.join(process.env['TEST_TMPDIR'] ?? tmpdir(), 'oci-auth-')
	);
	const previous = process.env['PULUMI_OCI_AUTH_DIR'];
	process.env['PULUMI_OCI_AUTH_DIR'] = root;
	try {
		async function deploy(token: string, imageDigest: string) {
			const image = new OCIImage('rotation', {
				push: 'push.sh',
				repository,
				digest: imageDigest,
				token,
			});
			await new Promise<void>(resolve =>
				image.uri.apply(() => resolve())
			);
			const command = commands.at(-1)!;
			expect(command.name).toBe('rotation_push');
			expect(images.at(-1)!.inputs).not.toHaveProperty('token');
			const config = command.inputs['environment']['DOCKER_CONFIG'];
			expect(path.dirname(config)).toBe(root);
			const file = readFileSync(path.join(config, 'config.json'), 'utf8');
			expect(JSON.parse(file).auths['example.invalid'].auth).toBe(
				token
			);
			return command.inputs;
		}
		const initial = await deploy('first-token', digest);
		expect(await deploy('second-token', digest)).toEqual(initial);
		const changed = await deploy(
			'second-token',
			`sha256:${'1'.repeat(64)}`
		);
		expect(changed['triggers']).not.toEqual(initial['triggers']);
	} finally {
		if (previous === undefined) delete process.env['PULUMI_OCI_AUTH_DIR'];
		else process.env['PULUMI_OCI_AUTH_DIR'] = previous;
		rmSync(root, { recursive: true, force: true });
	}
});
