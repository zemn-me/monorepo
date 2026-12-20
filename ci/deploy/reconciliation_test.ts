import { expect, test } from '@jest/globals';

import { isBridgeEgress } from './reconciliation.js';

test('a valid checkpoint cannot authorize a broader planned Minecraft rule', () => {
	const group = 'sg-test';
	const saved = {
		securityGroupId: group,
		type: 'egress',
		protocol: 'tcp',
		fromPort: 25575,
		toPort: 25575,
		cidrBlocks: ['10.42.0.0/16'],
	};
	expect(isBridgeEgress(saved, group)).toBe(true);
	expect(isBridgeEgress({ ...saved, cidrBlocks: ['0.0.0.0/0'] }, group)).toBe(
		false
	);
	expect(isBridgeEgress({ ...saved, ipv6CidrBlocks: ['::/0'] }, group)).toBe(
		false
	);
	expect(isBridgeEgress({ ...saved, toPort: 65535 }, group)).toBe(false);
	expect(isBridgeEgress(saved, 'sg-other')).toBe(false);
});
