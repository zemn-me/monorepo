import * as aws from '@pulumi/aws';
import { CostAllocationTag } from '@pulumi/aws/costexplorer/index.js';
import * as Pulumi from '@pulumi/pulumi';

import { bskyDid } from '#root/project/me/zemn/bio/bio.js';
import { sanitizeAwsAlphaNumericHyphenUnderscoreName } from '#root/ts/pulumi/lib/awsNames.js';
import { BlueskyDisplayNameClaim } from '#root/ts/pulumi/lib/bluesky_username_claim.js';
import Certificate from '#root/ts/pulumi/lib/certificate.js';
import { mergeTags, tagTrue } from '#root/ts/pulumi/lib/tags.js';
import Website from '#root/ts/pulumi/lib/website/website.js';

export interface Args {
	zoneId: Pulumi.Input<string>;
	domain: string;
	redirectDomain: string;
	noIndex: boolean;
	tags?: Pulumi.Input<Record<string, Pulumi.Input<string>>>;
}

/**
 * Handles the provisioning of shadwell.im
 */
export class Component extends Pulumi.ComponentResource {
	site: Website;
	constructor(
		name: string,
		args: Args,
		opts?: Pulumi.ComponentResourceOptions
	) {
		super('ts:pulumi:shadwell.im', name, args, opts);
		const tag = name;
		const tags = mergeTags(args.tags, tagTrue(tag));

		new CostAllocationTag(
			`${name}_cost_tag`,
			{
				status: 'Active',
				tagKey: tag,
			},
			{ parent: this }
		);

		this.redirectApex(`${name}_apex`, { ...args, tags });

		this.site = new Website(
			`${name}_thomas_shadwell_im_website`,
			{
				index: 'project/im/shadwell/thomas/index.html',
				directory: 'project/im/shadwell/thomas/',
				zoneId: args.zoneId,
				domain: ['thomas', args.domain].join('.'),
				noIndex: args.noIndex,
				tags,
				email: false,
			},
			{ parent: this }
		);

		new BlueskyDisplayNameClaim(
			`${name}_bsky_name_claim`,
			{
				zoneId: args.zoneId,
				displayname: ['thomas', args.domain].join('.'),
				did: bskyDid,
			},
			{ parent: this }
		);

		const luke = new Website(`${name}_luke_shadwell_im_website`, {
			index: 'project/im/shadwell/luke/build/index.html',
			directory: 'project/im/shadwell/luke/build',
			zoneId: args.zoneId,
			domain: ['luke', args.domain].join('.'),
			noIndex: args.noIndex,
			email: false,
			tags,
		});

		const kate = new Website(`${name}_kate_shadwell_im_website`, {
			index: 'project/im/shadwell/kate/build/index.html',
			directory: 'project/im/shadwell/kate/build',
			zoneId: args.zoneId,
			domain: ['kate', args.domain].join('.'),
			noIndex: args.noIndex,
			email: false,
			tags,
		});

		const anna = new Website(`${name}_anna_shadwell_im_website`, {
			index: 'project/im/shadwell/anna/build/index.html',
			directory: 'project/im/shadwell/anna/build',
			zoneId: args.zoneId,
			domain: ['anna', args.domain].join('.'),
			noIndex: args.noIndex,
			noCostAllocationTag: true,
			email: false,
			tags,
		});

		const lucy = new Website(`${name}_lucy_shadwell_im_website`, {
			index: 'project/im/shadwell/lucy/build/index.html',
			directory: 'project/im/shadwell/lucy/build',
			zoneId: args.zoneId,
			domain: ['lucy', args.domain].join('.'),
			noIndex: args.noIndex,
			email: false,
			tags,
		});

		super.registerOutputs({ site: this.site, luke, kate, lucy, anna });
	}

	// Keep apex TXT records independent of web hosting. Website would
	// provision its own even with email disabled.
	private redirectApex(name: string, args: Args) {
		const { zoneId, domain, redirectDomain, tags } = args;
		const certificate = new Certificate(
			`${name}_certificate`,
			{ zoneId, domain, tags, noCostAllocationTag: true },
			{ parent: this }
		);
		const response = {
			statusCode: 301,
			headers: { location: { value: `https://${redirectDomain}/` } },
		};
		const redirect = new aws.cloudfront.Function(
			sanitizeAwsAlphaNumericHyphenUnderscoreName(`${name}_redirect`),
			{
				runtime: 'cloudfront-js-2.0',
				publish: true,
				code: `function handler(event) { return ${JSON.stringify(response)}; }`,
			},
			{ parent: this }
		);
		const distribution = new aws.cloudfront.Distribution(
			name,
			{
				enabled: true,
				isIpv6Enabled: true,
				aliases: [domain],
				tags,
				// CloudFront requires an origin even when the function answers every request.
				origins: [
					{
						originId: redirectDomain,
						domainName: redirectDomain,
						customOriginConfig: {
							httpPort: 80,
							httpsPort: 443,
							originProtocolPolicy: 'https-only',
							originSslProtocols: ['TLSv1.2'],
						},
					},
				],
				defaultCacheBehavior: {
					targetOriginId: redirectDomain,
					allowedMethods: ['GET', 'HEAD'],
					cachedMethods: ['GET', 'HEAD'],
					viewerProtocolPolicy: 'allow-all',
					cachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad', // AWS CachingDisabled
					functionAssociations: [
						{
							eventType: 'viewer-request',
							functionArn: redirect.arn,
						},
					],
				},
				restrictions: { geoRestriction: { restrictionType: 'none' } },
				viewerCertificate: {
					acmCertificateArn: certificate.validation.certificateArn,
					sslSupportMethod: 'sni-only',
					minimumProtocolVersion: 'TLSv1.2_2021',
				},
			},
			{ parent: this }
		);
		for (const type of ['A', 'AAAA']) {
			new aws.route53.Record(
				`${name}_${type}`,
				{
					zoneId,
					name: domain,
					type,
					aliases: [
						{
							name: distribution.domainName,
							zoneId: distribution.hostedZoneId,
							evaluateTargetHealth: false,
						},
					],
				},
				{ parent: this }
			);
		}
	}
}
