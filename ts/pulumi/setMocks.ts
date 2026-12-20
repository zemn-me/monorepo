import * as pulumi from '@pulumi/pulumi';

export const mockCalls: pulumi.runtime.MockCallArgs[] = [];
export const mockResources: pulumi.runtime.MockResourceArgs[] = [];

void pulumi.runtime.setMocks({
	// Mock requests to provision cloud resources and return a canned response.
	newResource: (
		args: pulumi.runtime.MockResourceArgs
	): pulumi.runtime.MockResourceResult => {
		mockResources.push(args);

		// Here, we're returning a same-shaped object for all resource types.
		// We could, however, use the arguments passed into this function to
		// customize the mocked-out properties of a particular resource based
		// on its type. See the unit-testing docs for details:
		// https://www.pulumi.com/docs/guides/testing/unit
		return {
			id: `${args.name}-id`,
			state: {
				...args.inputs,
				...(args.type === 'aws:cloudfront/function:Function'
					? {
							arn: `arn:aws:cloudfront::123456789012:function/${args.name}`,
						}
					: {}),
				...(args.type === 'aws:s3/bucketV2:BucketV2'
					? { arn: `arn:aws:s3:::${args.name}` }
					: {}),
				...(args.type === 'aws:ses/domainDkim:DomainDkim'
					? { dkimTokens: ['test-a', 'test-b', 'test-c'] }
					: {}),
				...(args.type === 'aws:apigatewayv2/api:Api'
					? {
							apiEndpoint:
								'https://test.execute-api.us-east-1.amazonaws.com',
						}
					: {}),
			},
		};
	},

	// Mock function calls and return whatever input properties were provided.
	call: (args: pulumi.runtime.MockCallArgs) => {
		mockCalls.push(args);
		return args.inputs;
	},
});
