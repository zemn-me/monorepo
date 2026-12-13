import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { expect, test } from '@jest/globals';

import { checkProviderRollback } from '#root/ci/provider_rollback/provider_rollback.js';

test('staging can promote SDKs only after main ships their provider binaries', () => {
	const cwd = mkdtempSync(path.join(tmpdir(), 'provider-rollback-'));
	const git = (...args: string[]) => execFileSync('git', args, { cwd });
	const manifest = path.join(
		cwd,
		'bzl/pulumi_providers/checkpoint_versions.json'
	);
	const commit = (message: string) => {
		git('add', '.');
		git(
			'-c',
			'user.name=Test',
			'-c',
			'user.email=test@example.org',
			'commit',
			'-qm',
			message
		);
	};
	const sdk = (aws: string, gcp = '10.6.0') =>
		writeFileSync(
			path.join(cwd, 'package.json'),
			JSON.stringify({
				dependencies: { '@pulumi/aws': aws },
				devDependencies: { '@pulumi/gcp': gcp },
			})
		);

	try {
		git('init', '-q');
		mkdirSync(path.dirname(manifest), { recursive: true });
		sdk('7.55.0');
		writeFileSync(manifest, JSON.stringify({ aws: ['7.54.0'], gcp: [] }));
		commit('main uses AWS 7.55');

		writeFileSync(
			manifest,
			JSON.stringify({ aws: ['7.54.0', '7.56.0'], gcp: [] })
		);
		commit('ship the incoming provider on main without changing the SDK');
		checkProviderRollback(cwd, 'HEAD^', 'HEAD');

		sdk('7.56.0');
		commit('promote AWS SDK to 7.56');
		expect(() => checkProviderRollback(cwd, 'HEAD~2', 'HEAD')).toThrow(
			'main cannot load aws@7.56.0'
		);
		checkProviderRollback(cwd, 'HEAD^', 'HEAD');

		sdk('7.56.0', '10.7.0');
		commit('promote a second provider without preparation');
		expect(() => checkProviderRollback(cwd, 'HEAD^', 'HEAD')).toThrow(
			'main cannot load gcp@10.7.0'
		);
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});
