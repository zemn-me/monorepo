import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { runfiles } from '@bazel/runfiles';
import * as aws from '@pulumi/aws';
import { Budget } from '@pulumi/aws/budgets/index.js';
import { CostAllocationTag } from '@pulumi/aws/costexplorer/index.js';
import * as Pulumi from '@pulumi/pulumi';
import * as random from '@pulumi/random';

import { ThermostatImage } from '#root/project/thermostat/ThermostatImage.js';
import * as Baby from '#root/ts/pulumi/baby.computer/index.js';
import * as EggsDogs from '#root/ts/pulumi/eggsfordogs.com/index.js';
import { GitHubActionsSecrets } from '#root/ts/pulumi/github_actions_secrets.js';
import { NpmPackage } from '#root/ts/pulumi/lib/npm/package.js';
import { mergeTags, tagsToFilter, tagTrue } from '#root/ts/pulumi/lib/tags.js';
import {
	getTwilioPhoneNumber,
	TwilioPhoneNumber,
} from '#root/ts/pulumi/lib/twilio/phone_number.js';
import * as PleaseIntroduceMeToYourDog from '#root/ts/pulumi/pleaseintroducemetoyour.dog/index.js';
import * as ShadwellIm from '#root/ts/pulumi/shadwell.im/index.js';
import * as WaxingIncandescent from '#root/ts/pulumi/waxingincandescent.com/index.js';
import * as ZemnMe from '#root/ts/pulumi/zemn.me/index.js';

export interface Args {
	staging: boolean;
	/** Existing resources supplied by the environment containing this stack. */
	existingZoneIds?: {
		shadwell: string;
		zemn: string;
		pleaseIntroduceMeToYourDog: string;
	};
	/** Use an existing phone number instead of provisioning one through Twilio. */
	callboxPhoneNumber?: Pulumi.Input<string>;
	tags?: Pulumi.Input<Record<string, Pulumi.Input<string>>>;
	minecraftOperators?: Pulumi.Input<Pulumi.Input<string>[]>;
	openAIIdentityProviderId?: Pulumi.Input<string>;
	openAIServiceAccountId?: Pulumi.Input<string>;
}

interface AwsGitHubActionsOidcArgs {
	tags: Pulumi.Input<Record<string, Pulumi.Input<string>>>;
}

interface GitHubActionsAwsTrustGrant {
	ref: string;
	sid: string;
	subject: string;
	workflow: string;
}

const githubRepository = 'zemn-me/monorepo';
const githubRepositoryId = '275403409';

function isMockRuntime(): boolean {
	return Pulumi.runtime.getMonitor()?.constructor.name === 'MockMonitor';
}

class AwsGitHubActionsOidc extends Pulumi.ComponentResource {
	provider: aws.iam.OpenIdConnectProvider;
	role: aws.iam.Role;

	constructor(
		name: string,
		args: AwsGitHubActionsOidcArgs,
		opts?: Pulumi.ComponentResourceOptions
	) {
		super('ts:pulumi:AwsGitHubActionsOidc', name, args, opts);

		const githubOidcUrl = 'https://token.actions.githubusercontent.com';

		this.provider = new aws.iam.OpenIdConnectProvider(
			`${name}_provider`,
			{
				clientIdLists: ['sts.amazonaws.com'],
				thumbprintLists: ['6938fd4d98bab03faadb97b34396831e3780aea1'],
				url: githubOidcUrl,
			},
			{ parent: this, protect: true }
		);

		const githubAssumeRolePolicy = (grants: GitHubActionsAwsTrustGrant[]) =>
			this.provider.arn.apply(arn =>
				JSON.stringify({
					Version: '2012-10-17',
					Statement: grants.map(grant => ({
						Sid: grant.sid,
						Effect: 'Allow',
						Principal: { Federated: arn },
						Action: 'sts:AssumeRoleWithWebIdentity',
						Condition: {
							StringEquals: {
								'token.actions.githubusercontent.com:aud':
									'sts.amazonaws.com',
								'token.actions.githubusercontent.com:repository':
									githubRepository,
								'token.actions.githubusercontent.com:repository_id':
									githubRepositoryId,
								'token.actions.githubusercontent.com:workflow':
									grant.workflow,
							},
							StringLike: {
								'token.actions.githubusercontent.com:ref':
									grant.ref,
								'token.actions.githubusercontent.com:sub':
									grant.subject,
							},
						},
					})),
				})
			);

		this.role = new aws.iam.Role(
			`${name}_role`,
			{
				assumeRolePolicy: githubAssumeRolePolicy([
					{
						ref: 'refs/heads/main',
						sid: 'SubmitMain',
						subject: `repo:${githubRepository}:ref:refs/heads/main`,
						workflow: 'Submit',
					},
					{
						ref: 'refs/heads/gh-readonly-queue/*',
						sid: 'StagingMergeQueue',
						subject: `repo:${githubRepository}:ref:refs/heads/gh-readonly-queue/*`,
						workflow: 'Staging',
					},
				]),
				tags: args.tags,
			},
			{ dependsOn: this.provider, parent: this, protect: true }
		);

		new aws.iam.RolePolicyAttachment(
			`${name}_admin`,
			{
				role: this.role.name,
				policyArn: 'arn:aws:iam::aws:policy/AdministratorAccess',
			},
			{ parent: this, protect: true }
		);

		this.registerOutputs({
			providerArn: this.provider.arn,
			roleArn: this.role.arn,
		});
	}
}

/**
 * The Pulumi infrastructure.
 */
export class Component extends Pulumi.ComponentResource {
	pleaseIntroduceMeToYourDog: PleaseIntroduceMeToYourDog.Component;
	zemnMe: ZemnMe.Component;
	shadwellIm: ShadwellIm.Component;
	readonly journalWorkerRoleArn: Pulumi.Output<string>;
	readonly openAIWorkloadIdentityAudience: string;
	readonly openAIWorkloadIdentityIssuer?: Pulumi.Output<string>;
	constructor(
		name: string,
		args: Args,
		opts?: Pulumi.ComponentResourceOptions
	) {
		super('ts:pulumi:Component', name, args, opts);
		const tag = name;
		const tagsa = mergeTags(args.tags, tagTrue(tag));
		const tags = mergeTags(
			tagsa,
			tagTrue(args.staging ? 'staging' : 'production')
		);

		const githubActionsOidc = args.staging
			? undefined
			: new AwsGitHubActionsOidc(
					`${name}_github_actions`,
					{ tags },
					{ parent: this }
				);
		const githubActionsSecrets = args.staging
			? undefined
			: new GitHubActionsSecrets(`${name}_github_actions_secrets`, {
					parent: this,
				});
		// AWS exposes a single outbound issuer for the account. Production owns
		// that shared resource; the staging worker has its own OpenAI mapping.
		const openAIOutboundIdentity = args.staging
			? undefined
			: new aws.iam.OutboundWebIdentityFederation(
					`${name}_openai_outbound_identity`,
					{},
					{ parent: this }
				);
		this.openAIWorkloadIdentityIssuer =
			openAIOutboundIdentity?.issuerIdentifier;

		if (!args.staging) {
			const token = process.env['GITHUB_TOKEN'];
			const actor = process.env['GITHUB_ACTOR'];
			new ThermostatImage(
				`${name}_thermostat`,
				{
					repository: 'ghcr.io/zemn-me/thermostat',
					tag: 'stable',
					token:
						token && actor
							? Buffer.from(`${actor}:${token}`).toString('base64')
							: undefined,
				},
				{ parent: this }
			);

			const publisher = runfiles.resolve(
				'monorepo/js/npm/publish_/publish'
			);
			const publishTargets = [
				['ts/do-sync', 'do_sync'],
				['ts/down-under', 'down_under'],
				['ts/down-under-react', 'down_under_react'],
				['ts/future', 'future'],
				['ts/knowitwhenyouseeit', 'knowitwhenyouseeit'],
				['ts/result', 'result'],
				['ts/text/tabwriter', 'tabwriter'],
			] as const;
			const packages = new Map(publishTargets.map(([path, resourceName]) => {
				const target = `monorepo/${path}/npm_pkg`;
				const packageDirectory = runfiles.resolve(target);
				const manifest: { name: string; dependencies?: Record<string, string> } =
					JSON.parse(readFileSync(join(packageDirectory, 'package.json'), 'utf8'));
				return [manifest.name, { target, resourceName, packageDirectory, manifest }] as const;
			}));
			const published = new Map<string, NpmPackage>();
			const visiting = new Set<string>();
			const publish = (packageName: string): NpmPackage => {
				const existing = published.get(packageName);
				if (existing) return existing;
				if (visiting.has(packageName)) throw new Error(`Circular npm publish dependency: ${packageName}`);
				visiting.add(packageName);
				const { resourceName, target, packageDirectory, manifest } = packages.get(packageName)!;
				const dependsOn = Object.keys(manifest.dependencies ?? {})
					.filter(dep => packages.has(dep))
					.map(publish);
				const resource = new NpmPackage(
					`${name}_${resourceName}_npm`,
					{
						archive: runfiles.resolve(`${target}.tgz`),
						packageDirectory,
						packageName,
						publish: publisher,
						versionFile: runfiles.resolve(`${target}_version.version.txt`),
					},
					{ parent: this, dependsOn }
				);
				published.set(packageName, resource);
				visiting.delete(packageName);
				return resource;
			};
			for (const packageName of packages.keys()) publish(packageName);
		}

		new CostAllocationTag(
			`${name}_cost_tag`,
			{
				status: 'Active',
				tagKey: tag,
			},
			{ parent: this }
		);

		// i think pulumi kinda fucks up a little here, because you can totally
		// register hosted zones with duplicate names (and I have committed this crime)
		const zone = {
			im: {
				shadwell: aws.route53.getZone({
					zoneId:
						args.existingZoneIds?.shadwell ??
						'Z0819383I2XV8V6UY6NO',
				}),
			},
			me: {
				zemn: aws.route53.getZone({
					zoneId: args.existingZoneIds?.zemn ?? 'ZG99IJ8QHXTSI',
				}),
			},
			dog: {
				pleaseintroducemetoyour: aws.route53.getZone({
					zoneId:
						args.existingZoneIds?.pleaseIntroduceMeToYourDog ??
						'Z0627984320AKGYW3FTZ5',
				}),
			},
		};

		const stage = (s: string) =>
			[...(args.staging ? ['staging'] : []), s].join('.');

		this.pleaseIntroduceMeToYourDog =
			new PleaseIntroduceMeToYourDog.Component(
				`${name}_pleaseintroducemetoyour.dog`,
				{
					zoneId: Pulumi.output(
						zone.dog.pleaseintroducemetoyour.then(z => z.id)
					),
					domain: stage('pleaseintroducemetoyour.dog'),
					noIndex: args.staging,
					tags,
				},
				{ parent: this }
			);

		new Budget(
			`${name}_budget`,
			{
				budgetType: 'COST',
				timeUnit: 'MONTHLY',
				limitUnit: 'USD',
				limitAmount: '100',
				costFilters: [
					{
						name: 'TagKeyValue',
						values: tagsToFilter(tagTrue(tag)),
					},
				],
			},
			{ parent: this }
		);

		const twilioSharedSecret = new random.RandomPassword(
			'callbox_twilio_shared_secret',
			{
				length: 16,
			},
			{ parent: this }
		);

		const voiceUrl = twilioSharedSecret.result.apply(
			secret =>
				`https://api.zemn.me/phone/init?secret=${encodeURIComponent(secret)}`
		);

		const twilioOptions = voiceUrl.apply(voiceUrl => ({
			voiceMethod: 'POST',
			voiceUrl,
		}));

		const existingPhoneNumber =
			args.callboxPhoneNumber ?? (isMockRuntime() ? 'dummy' : undefined);
		const phoneNumberInfo =
			existingPhoneNumber !== undefined
				? { phoneNumber: existingPhoneNumber }
				: new TwilioPhoneNumber(
						`callboxphonenumber2`,
						{
							countryCode: 'US',
							options: twilioOptions,
						},
						{ parent: this, protect: !args.staging }
					).id.apply(v => getTwilioPhoneNumber(v));

		this.zemnMe = new ZemnMe.Component(
			`${name}_zemn.me`,
			{
				cloudWorkstations: false, // it was not cheaper than GitHub
				zoneId: Pulumi.output(zone.me.zemn.then(z => z.id)),
				domain: stage('zemn.me'),
				noIndex: args.staging,
				callboxPhoneNumber: phoneNumberInfo.phoneNumber,
				tags,
				protectDatabases: !args.staging,
				gcpProjectId: 'extreme-cycling-441523-a9',
				twilioSharedSecret: twilioSharedSecret.result,
				journalWorkerEnvironment: args.staging
					? 'staging'
					: 'production',
				minecraftOnDemand: true,
				minecraftEnvironment: args.staging ? 'staging' : 'production',
				minecraftManageDnsWake: !args.staging,
				minecraftOperators: args.minecraftOperators ?? ['zemnmez'],
				openAIIdentityProviderId: args.openAIIdentityProviderId,
				openAIServiceAccountId: args.openAIServiceAccountId,
			},
			{ parent: this }
		);
		this.journalWorkerRoleArn = this.zemnMe.api.journalWorkerRole.arn;
		this.openAIWorkloadIdentityAudience =
			this.zemnMe.openAIWorkloadIdentityAudience;

		this.shadwellIm = new ShadwellIm.Component(
			`${name}_shadwell.im`,
			{
				zoneId: Pulumi.output(zone.im.shadwell.then(z => z.id)),
				domain: stage('shadwell.im'),
				redirectDomain: stage('zemn.me'),
				noIndex: args.staging,
				tags,
			},
			{ parent: this }
		);

		new WaxingIncandescent.Component(
			`${name}_waxingincandescent`,
			{ staging: args.staging, tags },
			{ parent: this }
		);

		new Baby.Component(
			`${name}_baby`,
			{ staging: args.staging, tags },
			{ parent: this }
		);

		/**
		 * This zone is for @eggsfordogs to point their namecheap record at;
		 * all the other domains are registered with AWS, so the logic is a
		 * bit different.
		 */
		const eggsForDogsDotComZoneId = args.staging
			? // staging needs to share the same zone as prod
				Pulumi.output(
					aws.route53
						.getZone({ name: 'eggsfordogs.com' })
						// deleting this infra may crash something...
						.then(v => v.zoneId)
				)
			: new aws.route53.Zone(
					`${name}_eggsfordogs.com_zone`,
					{
						name: 'eggsfordogs.com',
					},
					{ parent: this, protect: !args.staging }
				).zoneId;

		new EggsDogs.Component(
			`${name}_eggsdogs`,
			{ staging: args.staging, tags, zoneId: eggsForDogsDotComZoneId },
			{ parent: this }
		);

		super.registerOutputs({
			pleaseIntroduceMeToYourDog: this.pleaseIntroduceMeToYourDog,
			eggsForDogsDotComZoneId,
			githubActionsRoleArn: githubActionsOidc?.role.arn,
			githubActionsSecrets,
			githubOidcProviderArn: githubActionsOidc?.provider.arn,
			journalWorkerRoleArn: this.journalWorkerRoleArn,
			openAIWorkloadIdentityAudience: this.openAIWorkloadIdentityAudience,
			openAIWorkloadIdentityIssuer: this.openAIWorkloadIdentityIssuer,
		});
	}
}
