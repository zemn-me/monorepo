import fs from 'node:fs';
import path from 'node:path';

import * as aws from '@pulumi/aws';
import { ResponseHeadersPolicy } from '@pulumi/aws/cloudfront';
import { CostAllocationTag } from '@pulumi/aws/costexplorer/index.js';
import * as pulumi from '@pulumi/pulumi';
import { fileTypeFromFile } from 'file-type';
import mime from 'mime';
import * as guard from '#root/ts/guard.js';
import { deriveBucketName } from '#root/ts/pulumi/lib/bucketName.js';
import Certificate from '#root/ts/pulumi/lib/certificate.js';
import { mergeTags, tagTrue } from '#root/ts/pulumi/lib/tags.js';
import { RemixServer } from './remix.js';

function relative(from: string, to: string): string {
	const f = path.normalize(from),
		t = path.normalize(to);

	if (!t.startsWith(f)) {
		// try to remove as much of the prefix as possible.

		const [tl, fl] = [[...t], [...f]];

		let ctr = 0;

		for (; tl[ctr] === fl[ctr]; ctr++);

		let errorMessage = `Cannot make ${t} relative to ${f}; ${t} does not start with ${f}.`;

		errorMessage += `The issue starts after '${tl.slice(ctr).join('')}'.`;

		throw new Error(errorMessage);
	}

	return path.relative(f, t);
}

async function contentType(fPath: string): Promise<string> {
	if (fPath.endsWith('.protobuf')) return 'application/protobuf';
	// React Router's prerendered loader responses are Turbo Streams.
	if (fPath.endsWith('.data')) return 'text/x-script; charset=utf-8';
	const detected =
		mime.getType(fPath) ?? (await fileTypeFromFile(fPath))?.mime;
	if (detected == null) {
		throw new Error(`couldn't get contentType of ${fPath}`);
	}
	return detected;
}

export interface Args {
	/** Optional bundled Remix server, including its generated asset manifest. */
	serverDirectory?: string;
	/**
	 * Zone to create any needed DNS records in.
	 */
	zoneId: pulumi.Input<string>;

	/**
	 * The domain or subdomain itself in which to create the website.
	 *
	 * Leave undefined to host at the root of the domain
	 *
	 * @example
	 * "mywebsite.com."
	 */
	domain: pulumi.Input<string>;

	/**
	 * A directory to upload to the S3 bucket.
	 */
	directory: string;

	/**
	 * The index document to serve.
	 */
	index?: string;

	/** HTTPS renderer origin for HTML and route data; /assets/* stays on S3. */
	serverOrigin?: pulumi.Input<string>;

	/**
	 * The 404 document to serve.
	 */
	notFound?: string;

	/**
	 * Prevent search engines from indexing.
	 */
	noIndex: boolean;

	/**
	 * Don't deploy a cost allocation tag.
	 * AWS doesn't let you do this in one go.
	 */
	noCostAllocationTag?: boolean;

	tags?: pulumi.Input<Record<string, pulumi.Input<string>>>;

	/**
	 * Whether to set up email for this website.
	 */
	email: boolean;

	/**
	 * Other TXT records to attach to the domain.
	 */
	otherTXTRecords?: string[];

	/**
	 * Domain hosting OpenID Connect well-known resources.
	 * When provided, CloudFront will proxy
	 * `/.well-known/openid-configuration` and
	 * `/.well-known/jwks.json` to this origin.
	 */
	wellKnownOidcDomain?: pulumi.Input<string>;
}

// needed cause there's a cache policy limit of 20.
let noRobotsResponseHeadersPolicyCache: ResponseHeadersPolicy;
let robotsResponseHeadersPolicyCache: ResponseHeadersPolicy;

function noRobotsResponseHeadersPolicy() {
	if (typeof noRobotsResponseHeadersPolicyCache == 'undefined') {
		noRobotsResponseHeadersPolicyCache = responseHeadersPolicy(
			// reused because I'm already at the limit
			'monorepo_pleaseintroducemetoyour-dog_pleaseintroducemetoyour_dog_website_response_headers',
			true
		);
	}

	return noRobotsResponseHeadersPolicyCache;
}

function robotsResponseHeadersPolicy() {
	if (typeof robotsResponseHeadersPolicyCache == 'undefined') {
		robotsResponseHeadersPolicyCache = responseHeadersPolicy(
			// Keep this legacy identity: other sites share the policy and CloudFront
			// limits prevent creating a replacement during Lulu's retirement.
			'monorepo_lulu_lulu-computer_response_headers',
			false
		);
	}

	return robotsResponseHeadersPolicyCache;
}

function responseHeadersPolicy(name: string, noIndex: boolean) {
	return new aws.cloudfront.ResponseHeadersPolicy(
		// name re-used because we're already at the policy limit (20)
		name,
		{
			securityHeadersConfig: {
				contentTypeOptions: {
					override: false,
				},
				frameOptions: {
					frameOption: 'DENY',
					override: false,
				},
				strictTransportSecurity: {
					accessControlMaxAgeSec: 31536000,
					override: false,
					includeSubdomains: true,
					preload: true,
				},
			},
			// CloudFront omits this block when the policy has no custom headers.
			customHeadersConfig: noIndex
				? {
						items: [
							{
								header: 'x-robots-tag',
								value: 'noindex',
								override: false,
							},
						],
					}
				: undefined,
		}
	);
}

/**
 * Provisions an S3 Bucket, CloudFront instance and certificate
 * to serve a static website.
 */
export class Website extends pulumi.ComponentResource {
	constructor(
		name: string,
		args: Args,
		opts?: pulumi.ComponentResourceOptions
	) {
		super('ts:pulumi:lib:Website', name, args, opts);
		const tag = name;
		const tags = mergeTags(args.tags, tagTrue(tag));

		if (!args.noCostAllocationTag)
			new CostAllocationTag(
				`${name}_cost_tag`,
				{
					status: 'Active',
					tagKey: tag,
				},
				{ parent: this }
			);

		const certificate = new Certificate(
			`${name}_certificate`,
			{
				zoneId: args.zoneId,
				domain: args.domain,
				noCostAllocationTag: args.noCostAllocationTag,
				tags: tags,
			},
			{ parent: this }
		);

		/**
		 * The final subdomain that the website can be loaded from on the target domain.
		 */
		const bucket = new aws.s3.BucketV2(
			deriveBucketName(name),
			{
				tags,
			},
			{
				// Uploaded assets are retained, so their bucket must also survive
				// stack removal rather than failing deletion with BucketNotEmpty.
				retainOnDelete: true,
				parent: this,
			}
		);

		const getS3Key = (dest: string) => {
			// x.html files should be served without the .html extension.
			const htmlExt = '.html';

			if (dest.endsWith(htmlExt)) {
				dest = dest.slice(0, -htmlExt.length);
			}
			return dest;
		};

		const uploadDir = (dir: string): Map<string, aws.s3.BucketObjectv2> => {
			let out: Map<string, aws.s3.BucketObjectv2> = new Map();
			for (const item of fs.readdirSync(dir)) {
				/**
				 * The absolute path on disk.
				 */
				const fPath = path.join(dir, item);

				const fileInfo = fs.lstatSync(fPath);

				if (fileInfo.isDirectory()) {
					out = new Map([...out, ...uploadDir(fPath)]);
					continue;
				}

				const source = new pulumi.asset.FileAsset(fPath);

				out.set(
					fPath,
					new aws.s3.BucketObjectv2(
						`${name}_bucket_file_${fPath}`,
						{
							// Keep existing prerender object keys; public files retain their literal URLs.
							key:
								args.serverDirectory &&
								!fs.existsSync(
									path.join(
										args.serverDirectory,
										'prerendered',
										relative(args.directory, fPath)
									)
								)
									? relative(args.directory, fPath)
									: getS3Key(relative(args.directory, fPath)),
							...(args.serverDirectory
								? {
										cacheControl: /^(assets|sha256)\//.test(
											relative(args.directory, fPath)
										)
											? 'public, max-age=31536000, immutable'
											: 'public, max-age=300',
									}
								: {}),
							bucket: bucket.id,
							contentType: contentType(fPath),
							source,
							tags,
						},
						{
							retainOnDelete: true,
							parent: this,
						}
					)
				);
			}

			return out;
		};

		const objects = uploadDir(args.directory);

		objects.set(
			'security.txt',
			new aws.s3.BucketObjectv2(
				`${name}_security_txt`,
				{
					key: getS3Key('.well-known/security.txt'),
					bucket: bucket.id,
					contentType: 'text/plain',
					source: new pulumi.asset.FileAsset(
						'ts/pulumi/lib/website/security.txt'
					),
					tags,
				},
				{ parent: this }
			)
		);

		// note that below we don't use the getS3Key version,
		// as they are indexed by their on-disk paths.
		const errorDocumentObject = args.notFound
			? guard.must(
					guard.isDefined,
					() =>
						`Cannot find ${getS3Key(args.notFound!)} in [${[
							...objects.keys(),
						].join(', ')}]`
				)(objects.get(args.notFound))
			: undefined;
		const indexDocumentObject = args.index
			? guard.must(
					guard.isDefined,
					() =>
						`Cannot find ${args.index} in [${[
							...objects.keys(),
						].join(', ')}]`
				)(objects.get(args.index))
			: undefined;
		if (!args.serverOrigin && !args.serverDirectory && !indexDocumentObject)
			throw new Error('A static index or server origin is required');

		const originAccessIdentity = new aws.cloudfront.OriginAccessIdentity(
			`${name}_origin_access_identity`,
			{
				comment:
					'this is needed to setup s3 polices and make s3 not public.',
			},
			{
				parent: this,
			}
		);

		// Only allow cloudfront to access content bucket.
		const bucketPolicy = new aws.s3.BucketPolicy(
			`${name}_bucket_policy`,
			{
				bucket: bucket.id, // refer to the bucket created earlier
				policy: pulumi
					.all([originAccessIdentity.iamArn, bucket.arn])
					.apply(([oaiArn, bucketArn]) =>
						JSON.stringify({
							Version: '2012-10-17',
							Statement: [
								{
									Effect: 'Allow',
									Action: ['s3:ListBucket'],
									Principal: {
										AWS: oaiArn,
									},
									Resource: [bucketArn],
								},
								{
									Effect: 'Allow',
									Principal: {
										AWS: oaiArn,
									}, // Only allow Cloudfront read access.
									Action: ['s3:GetObject'],
									Resource: [`${bucketArn}/*`], // Give Cloudfront access to the entire bucket.
								},
							],
						})
					),
			},
			{ parent: this }
		);

		// response headers policy (http headers)
		const responseHeadersPolicy = args.noIndex
			? noRobotsResponseHeadersPolicy()
			: robotsResponseHeadersPolicy();

		// create the cloudfront

		const server = args.serverDirectory
			? new RemixServer(
					`${name}_remix`,
					{
						directory: args.serverDirectory,
						domain: args.domain,
						tags,
					},
					{ parent: this }
				)
			: undefined;

		const origins: aws.types.input.cloudfront.DistributionOrigin[] = [
			...(args.serverOrigin
				? [
						{
							domainName: args.serverOrigin,
							originId: `${name}_renderer`,
							customOriginConfig: {
								originProtocolPolicy: 'https-only',
								httpPort: 80,
								httpsPort: 443,
								originSslProtocols: ['TLSv1.2'],
							},
						},
					]
				: []),
			{
				s3OriginConfig: {
					originAccessIdentity:
						originAccessIdentity.cloudfrontAccessIdentityPath,
				},
				domainName: bucket.bucketRegionalDomainName,
				originId: `${name}_cloudfront_distribution`,
			},
			...(args.wellKnownOidcDomain
				? [
						{
							domainName: args.wellKnownOidcDomain,
							originId: `${name}_oidc_api`,
							customOriginConfig: {
								originProtocolPolicy: 'https-only',
								httpPort: 80,
								httpsPort: 443,
								originSslProtocols: ['TLSv1.2'],
							},
						},
					]
				: []),
		];

		const orderedCacheBehaviors: aws.types.input.cloudfront.DistributionOrderedCacheBehavior[] =
			args.wellKnownOidcDomain
				? [
						{
							pathPattern: '/.well-known/openid-configuration',
							targetOriginId: `${name}_oidc_api`,
							compress: true,
							responseHeadersPolicyId: responseHeadersPolicy.id,
							allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
							cachedMethods: ['GET', 'HEAD'],
							forwardedValues: {
								queryString: false,
								cookies: { forward: 'none' },
							},
							viewerProtocolPolicy: 'redirect-to-https',
							minTtl: 0,
							defaultTtl: 0,
							maxTtl: 0,
						},
						{
							pathPattern: '/.well-known/jwks.json',
							targetOriginId: `${name}_oidc_api`,
							compress: true,
							responseHeadersPolicyId: responseHeadersPolicy.id,
							allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
							cachedMethods: ['GET', 'HEAD'],
							forwardedValues: {
								queryString: false,
								cookies: { forward: 'none' },
							},
							viewerProtocolPolicy: 'redirect-to-https',
							minTtl: 0,
							defaultTtl: 0,
							maxTtl: 0,
						},
					]
				: [];

		if (server && args.serverDirectory) {
			origins.push({
				originId: `${name}_remix`,
				domainName: server.domain,
				customHeaders: [
					{
						name: 'X-Remix-Origin-Secret',
						value: server.originSecret,
					},
				],
				customOriginConfig: {
					originProtocolPolicy: 'https-only',
					httpPort: 80,
					httpsPort: 443,
					originSslProtocols: ['TLSv1.2'],
				},
			});
			const patterns = JSON.parse(
				fs.readFileSync(
					path.join(args.serverDirectory, 'assets.json'),
					'utf8'
				)
			) as string[];
			for (const pathPattern of [
				...patterns,
				'/.well-known/security.txt',
			]) {
				orderedCacheBehaviors.push({
					pathPattern,
					targetOriginId: `${name}_cloudfront_distribution`,
					compress: true,
					responseHeadersPolicyId: responseHeadersPolicy.id,
					allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
					cachedMethods: ['GET', 'HEAD'],
					forwardedValues: {
						queryString: false,
						cookies: { forward: 'none' },
					},
					viewerProtocolPolicy: 'redirect-to-https',
					minTtl: 0,
					defaultTtl: 3600,
					maxTtl: 31536000,
				});
			}
		}

		const pageCacheBehaviors = args.serverOrigin
			? [
					...['/assets/*', '/.well-known/security.txt'].map(
						pathPattern => ({
							pathPattern,
							targetOriginId: `${name}_cloudfront_distribution`,
							compress: true,
							responseHeadersPolicyId: responseHeadersPolicy.id,
							allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
							cachedMethods: ['GET', 'HEAD'],
							forwardedValues: {
								queryString: false,
								cookies: { forward: 'none' },
							},
							viewerProtocolPolicy: 'redirect-to-https',
							minTtl: 0,
							defaultTtl: 86400,
							maxTtl: 31536000,
						})
					),
					...(orderedCacheBehaviors ?? []),
				]
			: orderedCacheBehaviors;

		const distribution = new aws.cloudfront.Distribution(
			`${name}_cloudfront_distribution`,
			{
				origins,
				...(pageCacheBehaviors.length
					? { orderedCacheBehaviors: pageCacheBehaviors }
					: {}),
				enabled: true,
				isIpv6Enabled: true,
				defaultRootObject: server
					? undefined
					: indexDocumentObject?.key,
				// this is the host that the distribution will expect
				// (other than the default).
				aliases: [args.domain],
				// in the future we could maybe take a bunch of these as args, but
				// we're not overengineering today!
				// im sorry this bit kinda sucks
				...(args.serverOrigin || server
					? {
							customErrorResponses: [
								400, 403, 404, 405, 414, 416, 500, 501, 502,
								503, 504,
							].map(errorCode => ({
								errorCode,
								errorCachingMinTtl: 0,
							})),
						}
					: errorDocumentObject !== undefined
						? {
								customErrorResponses: [
									{
										errorCode: 404,
										responseCode: 404,
										responsePagePath: pulumi.interpolate`/${errorDocumentObject.key}`,
									},
								],
							}
						: {}),
				defaultCacheBehavior: {
					compress: true,
					responseHeadersPolicyId: responseHeadersPolicy.id,
					// i dont think we use most of these but it's probably not
					// important
					allowedMethods: [
						'DELETE',
						'GET',
						'HEAD',
						'OPTIONS',
						'PATCH',
						'POST',
						'PUT',
					],
					cachedMethods: ['GET', 'HEAD'],
					// i'm fairly sure this is correct, but the docs kinda suck
					// on which of AWS's many IDs this might be and sapling histgrep
					// is broken.
					targetOriginId: args.serverOrigin
						? `${name}_renderer`
						: `${name}_cloudfront_distribution`,
					forwardedValues: {
						queryString: !!args.serverOrigin,
						// I'm not using cookies for anything yet.
						// and to be honest, i prefer localStorage.
						cookies: {
							forward: 'none',
						},
					},
					viewerProtocolPolicy: 'redirect-to-https',
					minTtl: 0,
					defaultTtl: args.serverOrigin ? 0 : 3600,
					maxTtl: args.serverOrigin ? 0 : 86400,
					...(server
						? {
								targetOriginId: `${name}_remix`,
								cachePolicyId: server.cachePolicy.id,
								// AWS managed AllViewerExceptHostHeader: preserve forms and request headers while API Gateway receives its own Host.
								originRequestPolicyId:
									'b689b0a8-53d0-40ab-baf2-68738e2966ac',
								forwardedValues: undefined,
								minTtl: undefined,
								defaultTtl: undefined,
								maxTtl: undefined,
							}
						: {}),
				},
				restrictions: {
					geoRestriction: {
						restrictionType: 'none',
					},
				},
				tags: mergeTags(tags, {
					Environment: 'production',
				}),
				viewerCertificate: {
					// important to use this so that it waits for the cert
					// to come up
					acmCertificateArn: certificate.validation.certificateArn,
					sslSupportMethod: 'sni-only', // idk really what this does
				},
			},
			// creating CloudFront Distribution: CNAMEAlreadyExists: One or more of the CNAMEs you provided are already associated with a different resource.
			{ parent: this, deleteBeforeReplace: true }
		);

		// create the alias record that allows the distribution to be located
		// from the DNS record.

		const record = new aws.route53.Record(
			`${name}_distribution_record`,
			{
				zoneId: args.zoneId,
				name: args.domain,
				type: 'A',
				aliases: [
					{
						name: distribution.domainName,
						zoneId: distribution.hostedZoneId,
						evaluateTargetHealth: true,
					},
				],
			},
			// records must be unique
			{ parent: this, deleteBeforeReplace: true }
		);

		if (args.email) {
			new aws.route53.Record(
				`${name}_dmarc_record`,
				{
					zoneId: args.zoneId,
					name: pulumi.interpolate`_dmarc.${args.domain}`,
					type: 'TXT',
					records: pulumi
						.output(args.domain)
						.apply(name => [
							`v=DMARC1; p=none; rua=mailto:dmarc-reports@${name}; ruf=mailto:dmarc-failures@${name}; sp=none; adkim=s; aspf=s`,
						]),
					ttl: 300,
				},
				{ parent: this }
			);

			new aws.route53.Record(
				`${name}_mx`,
				{
					zoneId: args.zoneId,
					name: args.domain,
					type: 'MX',
					records: [
						'1 ASPMX.L.GOOGLE.COM',
						'5 ALT1.ASPMX.L.GOOGLE.COM',
						'5 ALT2.ASPMX.L.GOOGLE.COM',
						'10 ALT3.ASPMX.L.GOOGLE.COM',
						'10 ALT4.ASPMX.L.GOOGLE.COM',
					],
					ttl: 300,
				},
				{ parent: this }
			);
		}

		new aws.route53.Record(
			`${name}_txt_record`,
			{
				zoneId: args.zoneId,
				name: args.domain,
				type: 'TXT',
				records: [
					`google-site-verification=I7-1voPtMM91njshXSCMfLFPTPgY_lFFeScPYIgklRM`,
					`google-site-verification=plPeQFN6n0_8HZ8hr3HMXbYHrU_Yh5wPP9OUwH0ErGY`,
					`google-site-verification=byw27UvCg87CmNCBN_1gweAhrlxa_5TW-GDD_ht1lug`,
					`v=spf1 include:_spf.google.com ~all`,
					...(args.otherTXTRecords ?? []),
				],
				ttl: 1800,
			},
			{ protect: false }
		);

		this.registerOutputs({
			distribution,
			record,
			bucketPolicy,
		});
	}
}

export default Website;
