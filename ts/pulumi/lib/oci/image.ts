import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { local } from '@pulumi/command';
import {
	all,
	ComponentResource,
	ComponentResourceOptions,
	Input,
	Output,
	output,
} from '@pulumi/pulumi';

export interface OciImageArgs {
	/**
	 * The container repo to upload to.
	 */
	repository: Input<string>;
	/** Advance this tag after uploading the immutable digest. */
	tag?: string;
	/**
	 * Token used to auth to the repo.
	 */
	token?: Input<string | undefined>;
	/**
	 * Executable used to push the image — expected to be output of oci_push rule.
	 */
	push: Input<string>;
	/**
	 * Digest uniquely identifying the image.
	 */
	digest: Input<string>;
}

// The token is used only to write Crane's private config. Registering it
// (or a path derived from it) makes every preview propose a new image push.
async function createImageAuthFile(
	name: string,
	token: string,
	registry: string
): Promise<string> {
	const root = process.env['PULUMI_OCI_AUTH_DIR'];
	const key = createHash('sha256')
		.update(JSON.stringify([name, registry]))
		.digest('hex');
	const directory = root
		? path.join(root, key)
		: await mkdtemp(path.join(tmpdir(), 'pulumi-oci-'));
	if (root) await mkdir(directory, { recursive: true, mode: 0o700 });
	// Crane also looks up credentials by registry host when tagging images.
	const host = registry.split('/')[0]!;
	const auths = {
		[`https://${host}`]: { auth: token },
		[host]: { auth: token },
	};
	await writeFile(
		path.join(directory, 'config.json'),
		JSON.stringify({ auths }),
		{
			mode: 0o600,
		}
	);
	return directory;
}

function imagePushInterpreter(
	push: Input<string>,
	repository: Input<string>,
	digest: Input<string>,
	tag?: string
): Output<string[]> {
	return all([push, repository, digest]).apply(
		([push, repository, digest]) => [
			'sh',
			'-c',
			[
				'set -u',
				'stdout="$(mktemp)"',
				'stderr="$(mktemp)"',
				'cleanup() { rm -f "$stdout" "$stderr"; }',
				'trap cleanup EXIT',
				'image_ref="$2@$3"',
				'emit_push_output() {',
				// Crane prints the pushed reference to stdout on success. Keep
				// that result out of stderr, which older providers log as errors.
				'  grep -Fvx -- "$image_ref" "$stdout" >&2 || true',
				'  grep -Eiv "existing manifest: sha256:[0-9a-f]+|already exists" "$stderr" >&2 || true',
				'}',
				`if "$1" --repository "$2"${tag ? ' --tag "$4"' : ''} >"$stdout" 2>"$stderr"; then`,
				'  emit_push_output',
				'  printf "%s@%s\\n" "$2" "$3"',
				'  exit 0',
				'else',
				'  status=$?',
				'fi',
				// An existing digest does not mean its tag was updated.
				...(tag
					? []
					: [
							'if grep -Eiq "existing manifest: sha256:[0-9a-f]+|already exists" "$stderr"; then',
							'  emit_push_output',
							'  printf "%s@%s\\n" "$2" "$3"',
							'  exit 0',
							'fi',
						]),
				'cat "$stdout" >&2',
				'cat "$stderr" >&2',
				'exit "$status"',
			].join('\n'),
			'--',
			push,
			repository,
			String(digest).trim(),
			...(tag ? [tag] : []),
		]
	);
}

/**
 * Represents an OCI [Docker-like] image uploaded to an arbitrary remote OCI
 * repository such as AWS ECR.
 */
export class OCIImage extends ComponentResource {
	/**
	 * URI uniquely identifying the image as landed in the repo.
	 */
	uri: Output<string>;
	constructor(
		name: string,
		args: OciImageArgs,
		opts?: ComponentResourceOptions
	) {
		const { push, repository, digest } = args;
		super(
			'ts:pulumi:lib:oci:ociimage',
			name,
			{ push, repository, digest },
			opts
		);

		const authFile = all([args.token, repository]).apply(
			([token, registry]) => {
				if (!token || !registry) return;
				return createImageAuthFile(name, token, registry);
			}
		);

		const upload = new local.Command(
			`${name}_push`,
			{
				// The interpreter performs the push; explicitly invoke it on both
				// lifecycle paths rather than omitting the command body.
				create: '',
				update: '',
				environment: output(authFile).apply(f => {
					const environment: Record<string, string> = {};
					if (f) environment.DOCKER_CONFIG = f;
					// The provider is a separate process; it does not inherit the
					// runfiles context established by this program's Bazel launcher.
					for (const key of [
						'RUNFILES_DIR',
						'RUNFILES_MANIFEST_FILE',
						'JAVA_RUNFILES',
						'PATH',
					]) {
						const value = process.env[key];
						if (value) environment[key] = value;
					}
					// rules_js exposes this path under its own name in bazel run;
					// RUNFILES_DIR is normally supplied only by bazel test. Bash
					// executables such as oci_push require the canonical name.
					const runfilesDir =
						process.env['RUNFILES_DIR'] ||
						process.env['JS_BINARY__RUNFILES'];
					if (runfilesDir) environment.RUNFILES_DIR = runfilesDir;
					return environment;
				}),
				interpreter: imagePushInterpreter(
					push,
					repository,
					digest,
					args.tag
				),
				triggers: [digest],
			},
			{ parent: this }
		);

		// The emulator publishes a synthetic manifest with its own ECR digest.
		// Real deployments must survive refresh losing the command's stdout.
		this.uri = process.env['EMULATOR_SCENARIO']
			? upload.stdout.apply(ref => ref.trim())
			: all([repository, digest, upload.urn]).apply(
					([repo, sha]) => `${repo}@${sha.trim()}`
				);

		this.registerOutputs({ upload });
	}
}
