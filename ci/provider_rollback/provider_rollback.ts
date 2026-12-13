import { execFileSync } from 'node:child_process';

const checkpointManifest = 'bzl/pulumi_providers/checkpoint_versions.json';

function providersAt(cwd: string, revision: string) {
	const read = (file: string) =>
		JSON.parse(
			execFileSync('git', ['show', `${revision}:${file}`], {
				cwd,
				encoding: 'utf8',
			})
		);
	const pkg = read('package.json');
	const dependencies: Record<string, string> = {
		...pkg.devDependencies,
		...pkg.dependencies,
	};
	const checkpoints: Record<string, string[]> = read(checkpointManifest);
	return Object.entries(checkpoints).map(([name, retained]) => {
		const sdk = dependencies[`@pulumi/${name}`];
		if (!sdk)
			throw new Error(
				`Missing @pulumi/${name} in ${revision}:package.json`
			);
		return { name, sdk, retained };
	});
}

/** A candidate can leave its active provider versions in persistent staging state. */
export function checkProviderRollback(
	cwd: string,
	main: string,
	candidate: string
) {
	const baseline = new Map(providersAt(cwd, main).map(p => [p.name, p]));
	for (const { name, sdk } of providersAt(cwd, candidate)) {
		const previous = baseline.get(name);
		if (
			previous &&
			sdk !== previous.sdk &&
			!previous.retained.includes(sdk)
		) {
			throw new Error(
				`Staging rollback to main cannot load ${name}@${sdk}. ` +
					`Merge a preparation PR adding ${sdk} to ${name} in ${checkpointManifest} before changing the SDK.`
			);
		}
	}
}
