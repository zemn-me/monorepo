import * as aws from '@pulumi/aws';
import * as Pulumi from '@pulumi/pulumi';

import { ApiZemnMeLambdaImage } from '#root/project/me/zemn/api/cmd/api/ApiZemnMeLambdaImage.js';
import { JournalWorkerLambdaImage } from '#root/project/me/zemn/api/cmd/journal_worker/JournalWorkerLambdaImage.js';
import { sanitizeAwsAlphaNumericHyphenUnderscoreName } from '#root/ts/pulumi/lib/awsNames.js';
import { deriveBucketName } from '#root/ts/pulumi/lib/bucketName.js';
import Certificate from '#root/ts/pulumi/lib/certificate.js';
import { BinaryImageFunction } from '#root/ts/pulumi/lib/lambda_function.js';

const pick_env = <T extends string>(
	k: T
): Record<never, never> | Record<T, string> =>
	process.env[k] === undefined
		? {}
		: {
				[k]: process.env[k],
			};

export const openAIWorkloadIdentityAudience = 'https://api.openai.com/v1';

export interface Args {
	zoneId: Pulumi.Input<string>;
	domain: string;
	frontendOrigin: string;
	journalWorkerEnvironment: 'staging' | 'production';
	callboxPhoneNumber: Pulumi.Input<string>;
	protectDatabases: boolean;
	/**
	 * Used to auth calls from twilio to the api server.
	 */
	twilioSharedSecret: Pulumi.Input<string>;
	minecraftRconBridgeFunctionArn?: Pulumi.Input<string>;
	minecraftRconBridgeFunctionName?: Pulumi.Input<string>;
	minecraftLogGroupArn?: Pulumi.Input<string>;
	minecraftLogGroupName?: Pulumi.Input<string>;
	minecraftServerAddress?: Pulumi.Input<string>;
	minecraftWakeFunctionArn?: Pulumi.Input<string>;
	minecraftWakeFunctionName?: Pulumi.Input<string>;
	openAIIdentityProviderId?: Pulumi.Input<string>;
	openAIServiceAccountId?: Pulumi.Input<string>;
}

const lambdaImageCache = new Map<string, ApiZemnMeLambdaImage>();
const journalWorkerImageCache = new Map<string, JournalWorkerLambdaImage>();

export class ApiZemnMe extends Pulumi.ComponentResource {
	readonly lambdaFunction: aws.lambda.Function;
	readonly journalWorker: BinaryImageFunction;
	readonly journalWorkerRole: aws.iam.Role;

	constructor(
		name: string,
		args: Args,
		opts?: Pulumi.ComponentResourceOptions
	) {
		super('ts:pulumi:zemn.me:api', name, args, opts);

		if (
			(args.openAIIdentityProviderId === undefined) !==
			(args.openAIServiceAccountId === undefined)
		) {
			throw new Error(
				'openAIIdentityProviderId and openAIServiceAccountId must be configured together'
			);
		}

		// Keep the original resource for rollback without granting the API
		// access to it. A key spec change in place schedules KMS deletion.
		new aws.kms.Key(
			`${name}-oidc-key`,
			{
				customerMasterKeySpec: 'ECC_NIST_P256',
				keyUsage: 'SIGN_VERIFY',
			},
			{ parent: this }
		);

		const oidcKey = new aws.kms.Key(
			`${name}-oidc-ml-dsa-65`,
			{
				customerMasterKeySpec: 'ML_DSA_65',
				keyUsage: 'SIGN_VERIFY',
			},
			{ parent: this }
		);

		const dynamoTable = new aws.dynamodb.Table(
			`${name}-dynamodb`,
			{
				attributes: [
					{
						name: 'id',
						type: 'S',
					},
					{
						name: 'when',
						type: 'S',
					},
				],
				billingMode: 'PAY_PER_REQUEST',
				hashKey: 'id',
				rangeKey: 'when',
			},
			{ parent: this, protect: args.protectDatabases }
		);

		const grievancesTable = new aws.dynamodb.Table(
			`${name}-grievances`,
			{
				attributes: [
					{
						name: 'id',
						type: 'S',
					},
				],
				billingMode: 'PAY_PER_REQUEST',
				hashKey: 'id',
			},
			{ parent: this, protect: args.protectDatabases }
		);

		const analyticsTable = new aws.dynamodb.Table(
			`${name}-analytics`,
			{
				attributes: [
					{
						name: 'id',
						type: 'S',
					},
					{
						name: 'when',
						type: 'S',
					},
					{
						name: 'feed',
						type: 'S',
					},
				],
				billingMode: 'PAY_PER_REQUEST',
				globalSecondaryIndexes: [
					{
						hashKey: 'feed',
						name: 'feed-when-index',
						projectionType: 'ALL',
						rangeKey: 'when',
					},
				],
				hashKey: 'id',
				rangeKey: 'when',
			},
			{ parent: this, protect: args.protectDatabases }
		);

		const usersTable = new aws.dynamodb.Table(
			`${name}-users`,
			{
				attributes: [
					{
						name: 'id',
						type: 'S',
					},
					{
						name: 'when',
						type: 'S',
					},
				],
				billingMode: 'PAY_PER_REQUEST',
				hashKey: 'id',
				rangeKey: 'when',
			},
			{ parent: this, protect: args.protectDatabases }
		);

		const keyRequestsTable = new aws.dynamodb.Table(
			`${name}-callbox-key`,
			{
				attributes: [
					{
						name: 'id',
						type: 'S',
					},
					{
						name: 'when',
						type: 'S',
					},
				],
				billingMode: 'PAY_PER_REQUEST',
				hashKey: 'id',
				rangeKey: 'when',
			},
			{ parent: this, protect: args.protectDatabases }
		);

		const oauthTable = new aws.dynamodb.Table(
			`${name}-oauth`,
			{
				attributes: [{ name: 'id', type: 'S' }],
				billingMode: 'PAY_PER_REQUEST',
				hashKey: 'id',
				ttl: { attributeName: 'expires', enabled: true },
			},
			{ parent: this, protect: args.protectDatabases }
		);

		const journalTable = new aws.dynamodb.Table(
			`${name}-journal`,
			{
				attributes: [
					{ name: 'id', type: 'S' },
					{ name: 'when', type: 'S' },
				],
				billingMode: 'PAY_PER_REQUEST',
				hashKey: 'id',
				rangeKey: 'when',
			},
			{ parent: this, protect: args.protectDatabases }
		);

		const journalBucket = new aws.s3.BucketV2(
			deriveBucketName(`${name}-journal-audio`),
			{},
			{ parent: this, protect: args.protectDatabases }
		);

		// A terminated worker can leave an empty multipart upload before its ID
		// is registered in DynamoDB. No private parts are sent before registration.
		new aws.s3.BucketLifecycleConfigurationV2(
			`${name}-journal-incomplete-mirrors`,
			{
				bucket: journalBucket.id,
				rules: [{
					id: 'AbortIncompleteEntryUploads',
					status: 'Enabled',
					filter: { prefix: 'entries/' },
					abortIncompleteMultipartUpload: { daysAfterInitiation: 1 },
				}, {
					id: 'AbortIncompleteAggregateUploads',
					status: 'Enabled',
					filter: { prefix: 'aggregates/' },
					abortIncompleteMultipartUpload: { daysAfterInitiation: 1 },
				}],
			},
			{ parent: journalBucket }
		);

		new aws.s3.BucketServerSideEncryptionConfigurationV2(
			`${name}-journal-audio-encryption`,
			{
				bucket: journalBucket.id,
				rules: [
					{
						applyServerSideEncryptionByDefault: {
							sseAlgorithm: 'AES256',
						},
					},
				],
			},
			{ parent: journalBucket }
		);

		new aws.s3.BucketPublicAccessBlock(
			`${name}-journal-audio-public-access`,
			{
				bucket: journalBucket.id,
				blockPublicAcls: true,
				blockPublicPolicy: true,
				ignorePublicAcls: true,
				restrictPublicBuckets: true,
			},
			{ parent: journalBucket }
		);

		new aws.s3.BucketVersioningV2(
			`${name}-journal-versioning`,
			{
				bucket: journalBucket.id,
				versioningConfiguration: { status: 'Enabled' },
			},
			{ parent: journalBucket }
		);

		new aws.s3.BucketCorsConfigurationV2(
			`${name}-journal-cors`,
			{
				bucket: journalBucket.id,
				corsRules: [
					{
						allowedHeaders: ['content-type', 'if-none-match'],
						allowedMethods: ['PUT', 'GET'],
						allowedOrigins: [
							'https://zemn.me',
							'https://staging.zemn.me',
							'http://localhost:3000',
						],
						exposeHeaders: ['etag'],
						maxAgeSeconds: 300,
					},
				],
			},
			{ parent: journalBucket }
		);

		// S3 returns a distinct NotFound for missing journal objects only when
		// the caller can list this bucket. Mirror cleanup must propagate AccessDenied.
		const journalBucketLookup = (arn: string) => ({
			Action: ['s3:ListBucket'],
			Effect: 'Allow',
			Resource: arn,
		});

		const lambdaRole = new aws.iam.Role(
			`${name}-lambda-role`,
			{
				assumeRolePolicy: aws.iam.assumeRolePolicyForPrincipal({
					Service: 'lambda.amazonaws.com',
				}),
				managedPolicyArns: [
					aws.iam.ManagedPolicy.AWSLambdaBasicExecutionRole,
				],
				inlinePolicies: [
					{
						name: `${name}-dynamodb-inline-policy`,
						policy: Pulumi.all([
							dynamoTable.arn,
							analyticsTable.arn,
							grievancesTable.arn,
							usersTable.arn,
							keyRequestsTable.arn,
							journalTable.arn,
							oauthTable.arn,
						]).apply(
							([
								settingsArn,
								analyticsArn,
								grievancesArn,
								usersArn,
								keyArn,
								journalArn,
								oauthArn,
							]) =>
								JSON.stringify({
									Version: '2012-10-17',
									Statement: [
										{
											Action: [
												'dynamodb:Query',
												'dynamodb:PutItem',
												'dynamodb:UpdateItem',
												'dynamodb:DeleteItem',
												'dynamodb:GetItem',
												'dynamodb:Scan',
											],
											Effect: 'Allow',
											Resource: [
												settingsArn,
												analyticsArn,
												`${analyticsArn}/index/*`,
												grievancesArn,
												usersArn,
												keyArn,
												journalArn,
												oauthArn,
											],
										},
									],
								})
						),
					},
					{
						name: `${name}-journal-audio-inline-policy`,
						policy: journalBucket.arn.apply(arn =>
							JSON.stringify({
								Version: '2012-10-17',
								Statement: [
									journalBucketLookup(arn),
									{
										Action: [
											's3:GetObject',
											's3:PutObject',
										],
										Effect: 'Allow',
										Resource: `${arn}/*`,
									},
									{
										Action: ['s3:AbortMultipartUpload', 's3:ListMultipartUploadParts'],
										Effect: 'Allow',
										Resource: [`${arn}/entries/*`, `${arn}/aggregates/*`],
									},
									{
										Action: ['s3:DeleteObject'],
										Effect: 'Allow',
										Resource: [`${arn}/entries/*`, `${arn}/aggregates/*`],
									},
								],
							})
						),
					},
					{
						name: `${name}-kms-inline-policy`,
						policy: oidcKey.arn.apply(arn =>
							JSON.stringify({
								Version: '2012-10-17',
								Statement: [
									{
										Action: ['kms:GetPublicKey', 'kms:Sign'],
										Effect: 'Allow',
										Resource: arn,
									},
								],
							})
						),
					},
					...(args.minecraftRconBridgeFunctionArn === undefined
						? []
						: [
								{
									name: `${name}-minecraft-rcon-inline-policy`,
									policy: Pulumi.output(
										args.minecraftRconBridgeFunctionArn
									).apply(arn =>
										JSON.stringify({
											Version: '2012-10-17',
											Statement: [
												{
													Action: [
														'lambda:InvokeFunction',
													],
													Effect: 'Allow',
													Resource: arn,
												},
											],
										})
									),
								},
							]),
					...(args.minecraftWakeFunctionArn === undefined
						? []
						: [
								{
									name: `${name}-minecraft-wake-inline-policy`,
									policy: Pulumi.output(
										args.minecraftWakeFunctionArn
									).apply(arn =>
										JSON.stringify({
											Version: '2012-10-17',
											Statement: [
												{
													Action: [
														'lambda:InvokeFunction',
													],
													Effect: 'Allow',
													Resource: arn,
												},
											],
										})
									),
								},
							]),
					...(args.minecraftLogGroupArn === undefined
						? []
						: [
								{
									name: `${name}-minecraft-logs-inline-policy`,
									policy: Pulumi.output(
										args.minecraftLogGroupArn
									).apply(arn =>
										JSON.stringify({
											Version: '2012-10-17',
											Statement: [
												{
													Action: [
														'logs:DescribeLogStreams',
														'logs:FilterLogEvents',
													],
													Effect: 'Allow',
													Resource: [
														arn,
														`${arn}:log-stream:*`,
													],
												},
											],
										})
									),
								},
							]),
				],
			},
			{ parent: this }
		);

		this.journalWorkerRole = new aws.iam.Role(
			`${name}-journal-worker-role`,
			{
				// Staging and production share an AWS account, so their IAM role
				// names must remain distinct even though their Pulumi stacks are not.
				name: `${name}-journal-worker-${args.journalWorkerEnvironment}`,
				assumeRolePolicy: aws.iam.assumeRolePolicyForPrincipal({
					Service: 'lambda.amazonaws.com',
				}),
				managedPolicyArns: [
					aws.iam.ManagedPolicy.AWSLambdaBasicExecutionRole,
				],
				inlinePolicies: [
					{
						name: `${name}-journal-worker-dynamodb-policy`,
						policy: journalTable.arn.apply(arn =>
							JSON.stringify({
								Version: '2012-10-17',
								Statement: [
									{
										Action: [
											'dynamodb:Query',
											'dynamodb:PutItem',
											'dynamodb:UpdateItem',
											'dynamodb:DeleteItem',
											'dynamodb:GetItem',
											'dynamodb:Scan',
										],
										Effect: 'Allow',
										Resource: arn,
									},
								],
							})
						),
					},
					{
						name: `${name}-journal-worker-audio-policy`,
						policy: journalBucket.arn.apply(arn =>
							JSON.stringify({
								Version: '2012-10-17',
								Statement: [
									journalBucketLookup(arn),
									{
										Action: [
											's3:GetObject',
											's3:PutObject',
											's3:DeleteObject',
										],
										Effect: 'Allow',
										Resource: `${arn}/*`,
									},
									{
										Action: ['s3:AbortMultipartUpload', 's3:ListMultipartUploadParts'],
										Effect: 'Allow',
										Resource: [`${arn}/entries/*`, `${arn}/aggregates/*`],
									},
								],
							})
						),
					},
					{
						name: `${name}-journal-worker-openai-identity-policy`,
						policy: JSON.stringify({
							Version: '2012-10-17',
							Statement: [
								{
									Action: 'sts:GetWebIdentityToken',
									Condition: {
										'ForAllValues:StringEquals': {
											'sts:IdentityTokenAudience':
												openAIWorkloadIdentityAudience,
										},
										NumericLessThanEquals: {
											'sts:DurationSeconds': 300,
										},
									},
									Effect: 'Allow',
									Resource: '*',
								},
							],
						}),
					},
				],
			},
			{ parent: this }
		);

		const repo = new aws.ecr.Repository(
			`${name}_repo`,
			{
				forceDelete: true,
			},
			{ parent: this }
		);

		new aws.ecr.LifecyclePolicy(
			`${name}_repo_lifecycle`,
			{
				repository: repo.name,
				policy: JSON.stringify({
					rules: [
						{
							rulePriority: 1,
							description: 'Keep recent API images',
							selection: {
								tagStatus: 'untagged',
								countType: 'imageCountMoreThan',
								countNumber: 10,
							},
							action: {
								type: 'expire',
							},
						},
					],
				}),
			},
			{ parent: repo }
		);

		const auth = aws.ecr.getAuthorizationToken();

		const imageCacheKey = `${repo.repositoryUrl}`;

		let image = lambdaImageCache.get(imageCacheKey);
		if (!image) {
			image = new ApiZemnMeLambdaImage(
				`apizemnmelambdaimage`,
				{
					repository: repo.repositoryUrl,
					token: auth.then(auth => auth.authorizationToken),
				},
				{ parent: this }
			);
			lambdaImageCache.set(imageCacheKey, image);
		}

		let journalWorkerImage = journalWorkerImageCache.get(imageCacheKey);
		if (!journalWorkerImage) {
			journalWorkerImage = new JournalWorkerLambdaImage(
				`journalworkerlambdaimage`,
				{
					repository: repo.repositoryUrl,
					token: auth.then(value => value.authorizationToken),
				},
				{ parent: this }
			);
			journalWorkerImageCache.set(imageCacheKey, journalWorkerImage);
		}

		const logGroup = new aws.cloudwatch.LogGroup(
			`${name}-log-group`,
			{
				retentionInDays: 14,
			},
			{ parent: this }
		);

		const gateway = new aws.apigatewayv2.Api(
			`${name}-api`,
			{
				protocolType: 'HTTP',
			},
			{ parent: this }
		);

		const PERSONAL_PHONE_NUMBER = process.env['PERSONAL_PHONE_NUMBER'];

		// Pass the DynamoDB table name to your Lambda environment.
		this.lambdaFunction = new BinaryImageFunction(
			`apizemnmelambdafunction`,
			image,
			{
				role: lambdaRole.arn,
				timeout: 30,
				memorySize: 512,
				environment: {
					variables: {
						ARE_VARIABLES_ACTUALLY_BEING_SET: 'yes!',
						...(PERSONAL_PHONE_NUMBER !== undefined
							? { PERSONAL_PHONE_NUMBER }
							: {}),
						CALLBOX_PHONE_NUMBER: args.callboxPhoneNumber,
						DYNAMODB_TABLE_NAME: dynamoTable.name,
						ANALYTICS_TABLE_NAME: analyticsTable.name,
						GRIEVANCES_TABLE_NAME: grievancesTable.name,
						USERS_TABLE_NAME: usersTable.name,
						CALLBOX_KEY_TABLE_NAME: keyRequestsTable.name,
						JOURNAL_TABLE_NAME: journalTable.name,
						JOURNAL_CURATION_ENABLED: 'true',
						OAUTH_TABLE_NAME: oauthTable.name,
						ZEMN_API_ORIGIN: `https://${args.domain}`,
						OAUTH_FRONTEND_ORIGIN: args.frontendOrigin,
						JOURNAL_BUCKET_NAME: journalBucket.bucket,
						TWILIO_SHARED_SECRET: args.twilioSharedSecret,
						...(args.minecraftRconBridgeFunctionName === undefined
							? {}
							: {
									MINECRAFT_RCON_BRIDGE_FUNCTION_NAME:
										args.minecraftRconBridgeFunctionName,
								}),
						...(args.minecraftServerAddress === undefined
							? {}
							: {
									MINECRAFT_SERVER_ADDRESS:
										args.minecraftServerAddress,
								}),
						...(args.minecraftWakeFunctionName === undefined
							? {}
							: {
									MINECRAFT_WAKE_FUNCTION_NAME:
										args.minecraftWakeFunctionName,
								}),
						...(args.minecraftLogGroupName === undefined
							? {}
							: {
									MINECRAFT_LOG_GROUP_NAME:
										args.minecraftLogGroupName,
								}),
						OIDC_JWT_KMS_KEY_ID: oidcKey.keyId,
						...pick_env('TWILIO_ACCOUNT_SID'),
						...pick_env('TWILIO_AUTH_TOKEN'),
						...pick_env('TWILIO_API_KEY_SID'),
					},
				},
			},
			{ parent: this }
		).function;

		this.journalWorker = new BinaryImageFunction(
			`journalworkerlambda`,
			journalWorkerImage,
			{
				role: this.journalWorkerRole.arn,
				timeout: 900,
				memorySize: 1024,
				// Aggregate summaries are read-modify-write projections. Keep uploads
				// serial so an older projection cannot overwrite a newer one.
				reservedConcurrentExecutions: 1,
				environment: {
					variables: {
						JOURNAL_TABLE_NAME: journalTable.name,
						JOURNAL_CURATION_ENABLED: 'true',
						JOURNAL_BUCKET_NAME: journalBucket.bucket,
						...(args.openAIIdentityProviderId === undefined
							? {}
							: {
									OPENAI_IDENTITY_PROVIDER_ID:
										args.openAIIdentityProviderId,
									OPENAI_SERVICE_ACCOUNT_ID:
										args.openAIServiceAccountId,
								}),
					},
				},
			},
			{ parent: this }
		);

		const permitJournalBucket = new aws.lambda.Permission(
			`${name}-journal-bucket-permission`,
			{
				action: 'lambda:InvokeFunction',
				function: this.journalWorker.function.name,
				principal: 's3.amazonaws.com',
				sourceArn: journalBucket.arn,
				statementId: 'journal-s3-invoke',
			},
			{ parent: this }
		);

		new aws.s3.BucketNotification(
			`${name}-journal-upload-notification`,
			{
				bucket: journalBucket.id,
				lambdaFunctions: [
					{
						lambdaFunctionArn: this.journalWorker.function.arn,
						events: ['s3:ObjectCreated:*'],
						filterPrefix: 'entries/',
						filterSuffix: 'source',
					},
				],
			},
			{ parent: journalBucket, dependsOn: permitJournalBucket }
		);

		// The coordinator returns while its cloud session runs. Keep it separate
		// from audio processing so long uploads cannot delay run reconciliation.
		const journalCurator = new BinaryImageFunction(
			'journalcuratorlambda',
			journalWorkerImage,
			{
				role: this.journalWorkerRole.arn,
				timeout: 120,
				memorySize: 1024,
				reservedConcurrentExecutions: 1,
				environment: {
					variables: {
						JOURNAL_TABLE_NAME: journalTable.name,
						JOURNAL_BUCKET_NAME: journalBucket.bucket,
						JOURNAL_CURATION_ENABLED: 'true',
						JOURNAL_CURATOR_MODEL: 'gpt-5.6',
						...(args.journalWorkerEnvironment === 'production' &&
						process.env['OPENAI_CURATOR_API_KEY']
							? {
									OPENAI_CURATOR_API_KEY: Pulumi.secret(
										process.env['OPENAI_CURATOR_API_KEY']
									),
								}
							: {}),
						...(args.openAIIdentityProviderId === undefined
							? {}
							: {
									OPENAI_IDENTITY_PROVIDER_ID:
										args.openAIIdentityProviderId,
									OPENAI_SERVICE_ACCOUNT_ID:
										args.openAIServiceAccountId,
								}),
					},
				},
			},
			{ parent: this }
		).function;

		const journalSummarySchedule = new aws.cloudwatch.EventRule(
			`${name}-journal-summary-schedule`,
			{
				description:
					'Reconcile cloud diary curation; one run per 24 hours with at most two retries after failure.',
				scheduleExpression: 'rate(5 minutes)',
			},
			{ parent: this }
		);

		const permitJournalSummarySchedule = new aws.lambda.Permission(
			`${name}-journal-summary-schedule-permission`,
			{
				action: 'lambda:InvokeFunction',
				function: journalCurator.name,
				principal: 'events.amazonaws.com',
				sourceArn: journalSummarySchedule.arn,
				statementId: 'journal-summary-schedule-invoke',
			},
			{ parent: this }
		);

		new aws.cloudwatch.EventTarget(
			`${name}-journal-summary-schedule-target`,
			{
				arn: journalCurator.arn,
				rule: journalSummarySchedule.name,
			},
			{
				parent: journalSummarySchedule,
				dependsOn: permitJournalSummarySchedule,
			}
		);

		const integration = new aws.apigatewayv2.Integration(
			`${name}-integration`,
			{
				apiId: gateway.id,
				integrationType: 'AWS_PROXY',
				integrationUri: this.lambdaFunction.arn,
			},
			{ parent: this }
		);

		new aws.lambda.Permission(
			`zemnmeapipermission`,
			{
				action: 'lambda:InvokeFunction',
				function: this.lambdaFunction.name,
				principal: 'apigateway.amazonaws.com',
				sourceArn: Pulumi.interpolate`${gateway.executionArn}/*/*`,
			},
			{ parent: this }
		);

		new aws.apigatewayv2.Route(
			`${name}-proxy-route`,
			{
				apiId: gateway.id,
				routeKey: '$default',
				target: Pulumi.interpolate`integrations/${integration.id}`,
			},
			{ parent: this }
		);

		new aws.apigatewayv2.Stage(
			`${name}-stage`,
			{
				apiId: gateway.id,
				name: '$default',
				autoDeploy: true,
				accessLogSettings: {
					destinationArn: logGroup.arn,
					format: JSON.stringify({
						requestId: '$context.requestId',
						sourceIp: '$context.identity.sourceIp',
						requestTime: '$context.requestTime',
						httpMethod: '$context.httpMethod',
						routeKey: '$context.routeKey',
						status: '$context.status',
						path: '$context.path',
					}),
				},
			},
			{ parent: this }
		);

		const cert = new Certificate(
			`${name}_cert`,
			{
				zoneId: args.zoneId,
				domain: args.domain,
				noCostAllocationTag: true,
			},
			{ parent: this }
		);

		const customDomain = new aws.apigatewayv2.DomainName(
			`${name}-domain`,
			{
				domainName: args.domain,
				domainNameConfiguration: {
					certificateArn: cert.validation.certificateArn,
					endpointType: 'REGIONAL',
					securityPolicy: 'TLS_1_2',
				},
			},
			{ parent: this }
		);

		new aws.apigatewayv2.ApiMapping(
			`${name}-api-mapping`,
			{
				apiId: gateway.id,
				domainName: customDomain.id,
				stage: '$default',
			},
			{ parent: this }
		);

		const orbitPolicyName = sanitizeAwsAlphaNumericHyphenUnderscoreName(
			`${name}-orbit-elements`
		);
		const orbitCachePolicy = new aws.cloudfront.CachePolicy(
			orbitPolicyName,
			{
				minTtl: 0,
				defaultTtl: 0,
				maxTtl: 365 * 24 * 60 * 60,
				parametersInCacheKeyAndForwardedToOrigin: {
					enableAcceptEncodingGzip: true,
					enableAcceptEncodingBrotli: true,
					cookiesConfig: { cookieBehavior: 'none' },
					headersConfig: { headerBehavior: 'none' },
					queryStringsConfig: { queryStringBehavior: 'none' },
				},
			},
			{ parent: this }
		);
		const orbitOriginPolicy = new aws.cloudfront.OriginRequestPolicy(
			`${orbitPolicyName}-origin`,
			{
				cookiesConfig: { cookieBehavior: 'none' },
				queryStringsConfig: { queryStringBehavior: 'none' },
				headersConfig: {
					headerBehavior: 'whitelist',
					headers: {
						items: [
							'Host',
							'Origin',
							'Access-Control-Request-Method',
							'Access-Control-Request-Headers',
						],
					},
				},
			},
			{ parent: this }
		);
		// Keep the regional custom-domain mapping and the viewer Host for signed API calls.
		const apiBehavior = {
			targetOriginId: 'regional-api',
			viewerProtocolPolicy: 'https-only',
			cachedMethods: ['GET', 'HEAD'],
		};
		const distribution = new aws.cloudfront.Distribution(
			`${name}-edge`,
			{
				enabled: true,
				aliases: [args.domain],
				origins: [
					{
						originId: apiBehavior.targetOriginId,
						domainName:
							customDomain.domainNameConfiguration
								.targetDomainName,
						customOriginConfig: {
							httpPort: 80,
							httpsPort: 443,
							originProtocolPolicy: 'https-only',
							originSslProtocols: ['TLSv1.2'],
						},
					},
				],
				defaultCacheBehavior: {
					...apiBehavior,
					allowedMethods: [
						'GET',
						'HEAD',
						'OPTIONS',
						'POST',
						'PUT',
						'PATCH',
						'DELETE',
					],
					cachePolicyId: '4135ea2d-6df8-44a3-9df3-4b5a84be39ad', // AWS CachingDisabled
					originRequestPolicyId:
						'216adef6-5c7f-47e4-b989-5492eafa07d3', // AWS AllViewer
				},
				orderedCacheBehaviors: [
					{
						...apiBehavior,
						pathPattern: '/earth-orbits/elements/*',
						compress: true,
						allowedMethods: ['GET', 'HEAD', 'OPTIONS'],
						cachePolicyId: orbitCachePolicy.id,
						originRequestPolicyId: orbitOriginPolicy.id,
					},
				],
				customErrorResponses: [
					400, 403, 404, 405, 414, 416, 500, 501, 502, 503, 504,
				].map(errorCode => ({ errorCode, errorCachingMinTtl: 0 })),
				restrictions: { geoRestriction: { restrictionType: 'none' } },
				viewerCertificate: {
					acmCertificateArn: cert.validation.certificateArn,
					sslSupportMethod: 'sni-only',
					minimumProtocolVersion: 'TLSv1.2_2021',
				},
			},
			{ parent: this }
		);

		new aws.route53.Record(
			`${name}-dns`,
			{
				zoneId: args.zoneId,
				name: args.domain,
				type: 'A',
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

		super.registerOutputs({
			lambdaEnvironment: this.lambdaFunction.environment,
			callboxPhoneNumber: args.callboxPhoneNumber,
			dynamoDBTableName: dynamoTable.name,
			grievancesTableName: grievancesTable.name,
			usersTableName: usersTable.name,
			journalTableName: journalTable.name,
			journalBucketName: journalBucket.bucket,
			journalWorkerRoleArn: this.journalWorkerRole.arn,
		});
	}
}
