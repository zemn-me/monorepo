// Validate both the checkpoint and the saved plan. A matching URN alone
// cannot constrain the destination or protocol of a recreated rule.
export function isBridgeEgress(
	inputs: Record<string, unknown> | undefined,
	group: string | undefined
) {
	return (
		!!group &&
		inputs?.['securityGroupId'] === group &&
		inputs['type'] === 'egress' &&
		inputs['protocol'] === 'tcp' &&
		inputs['fromPort'] === 25575 &&
		inputs['toPort'] === 25575 &&
		Array.isArray(inputs['cidrBlocks']) &&
		inputs['cidrBlocks'].length === 1 &&
		inputs['cidrBlocks'][0] === '10.42.0.0/16' &&
		['ipv6CidrBlocks', 'prefixListIds'].every(
			key =>
				inputs[key] == null ||
				(Array.isArray(inputs[key]) && inputs[key].length === 0)
		) &&
		!inputs['sourceSecurityGroupId'] &&
		!inputs['self']
	);
}
