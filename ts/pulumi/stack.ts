import {
	type InlineProgramArgs,
	LocalWorkspace,
	Stack,
} from '@pulumi/pulumi/automation/index.js';

import { pulumiCommand } from '#root/ts/pulumi/cli.js';
import * as monorepo from '#root/ts/pulumi/index.js';

const projectName = 'monorepo-2';

async function openStack(args: InlineProgramArgs): Promise<Stack> {
	if (!process.env.PULUMI_BACKEND_URL?.startsWith('s3://')) {
		throw new Error('An explicit S3 Pulumi backend is required');
	}
	// Bundles have no stack config file. Read the KMS provider from state.
	process.env.PULUMI_FALLBACK_TO_STATE_SECRETS_MANAGER = 'true';
	const stack = await LocalWorkspace.selectStack(args, {
		pulumiCommand: await pulumiCommand(),
	});
	await stack.setConfig('aws:region', { value: 'us-east-1' });
	return stack;
}

const baseComponentName = 'monorepo';

// OpenAI creates these resources outside Pulumi, but their non-secret IDs are
// versioned here so each stack's Lambda configuration remains reproducible.
const openAIIdentityProviderId = 'idp_XmRQyI2VtPZzqhhsRZB2GqPx';
const openAIServiceAccountIds = {
	production: 'user-32T4FdsHhAxxKLlLPgRjWfFU',
	staging: 'user-uPqLgRuopbBeGjM1R98zxgky',
} as const;

function openAIWorkloadIdentityConfig(
	environment: keyof typeof openAIServiceAccountIds
) {
	return {
		identityProviderId: openAIIdentityProviderId,
		serviceAccountId: openAIServiceAccountIds[environment],
	};
}

function exportOpenAIWorkloadIdentityOutputs(component: monorepo.Component) {
	return {
		journalWorkerRoleArn: component.journalWorkerRoleArn,
		openAIWorkloadIdentityAudience:
			component.openAIWorkloadIdentityAudience,
		...(component.openAIWorkloadIdentityIssuer === undefined
			? {}
			: {
					openAIWorkloadIdentityIssuer:
						component.openAIWorkloadIdentityIssuer,
				}),
	};
}

export async function production(): Promise<Stack> {
	return openStack({
		stackName: 'prod',
		projectName,
		async program() {
			const openAI = openAIWorkloadIdentityConfig('production');
			const component = new monorepo.Component(baseComponentName, {
				staging: false,
				openAIIdentityProviderId: openAI.identityProviderId,
				openAIServiceAccountId: openAI.serviceAccountId,
			});
			return exportOpenAIWorkloadIdentityOutputs(component);
		},
	});
}

export async function staging(): Promise<Stack> {
	return openStack({
		stackName: 'staging',
		projectName,
		async program() {
			const openAI = openAIWorkloadIdentityConfig('staging');
			const component = new monorepo.Component(baseComponentName, {
				staging: true,
				openAIIdentityProviderId: openAI.identityProviderId,
				openAIServiceAccountId: openAI.serviceAccountId,
			});
			return exportOpenAIWorkloadIdentityOutputs(component);
		},
	});
}
