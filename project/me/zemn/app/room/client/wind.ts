// World +X is west and +Z is north. Weather fronts set the wind vector
// in metres per second; individual gusts accelerate and veer within it.
export interface Wind {
	x: number;
	z: number;
}

export function windAt(
	ms: number,
	climate: { windX: number; windZ: number; gustPhase: number }
): Wind {
	const t = ms / 1000 + climate.gustPhase;
	// A thresholded combination of waves leaves genuine intervals of still air.
	const swell =
		0.54 * Math.sin(t * 0.055) +
		0.31 * Math.sin(t * 0.137 + 0.8) +
		0.15 * Math.sin(t * 0.32);
	const speed = Math.max(0, swell + 0.15);
	const veer = 0.32 * Math.sin(t * 0.083);
	const cos = Math.cos(veer),
		sin = Math.sin(veer);
	return {
		x: speed * (climate.windX * cos - climate.windZ * sin),
		z: speed * (climate.windX * sin + climate.windZ * cos),
	};
}

// Normal component of the incident rain velocity. A small background of
// splash and local turbulence can wet sheltered glass even in still air.
export function rainExposure(wind: Wind, inwardX: number, inwardZ: number) {
	const normal = wind.x * inwardX + wind.z * inwardZ;
	return (
		0.62 +
		Math.max(0, normal) * 0.17 -
		Math.min(0.37, Math.max(0, -normal) * 0.08)
	);
}

interface WindowVent {
	readonly opening: { x: number; z: number; yaw: number };
	readonly openArea: number;
}

// A windward casement admits a spreading jet. Sample its horizontal velocity
// at a room position, adding the contributions from the two walls.
export function indoorWindAt(wind: Wind, vents: readonly WindowVent[], point: Wind): Wind {
	let x = 0, z = 0;
	for (const { opening, openArea } of vents) {
		if (!openArea) continue;
		const nx = Math.sin(opening.yaw), nz = Math.cos(opening.yaw);
		const dx = point.x - opening.x, dz = point.z - opening.z;
		const depth = dx * nx + dz * nz;
		if (depth < 0) continue;
		const offset = dx * nz - dz * nx;
		const spread = Math.sqrt(openArea) + 0.45 * depth;
		const incident = Math.max(0, wind.x * nx + wind.z * nz);
		const speed = incident * openArea / (openArea + 0.6 + 0.42 * depth)
			* Math.exp(-0.5 * (offset / spread) ** 2);
		x += nx * speed;
		z += nz * speed;
	}
	return { x, z };
}

// The exposed chimney draws even with the sashes shut. The coals respond
// more slowly than the column of air above them.
export function createHearthDraught() {
	let draw = 0, heat = 0, leanX = 0, leanZ = 0;
	return (outside: Wind, inside: Wind, dt: number) => {
		const target = Math.tanh(0.09 * Math.hypot(outside.x, outside.z)
			+ 0.23 * Math.hypot(inside.x, inside.z));
		const response = -Math.expm1(-2 * dt);
		draw += (target - draw) * response;
		heat += (draw - heat) * -Math.expm1(-0.4 * dt);
		leanX += (0.18 * Math.tanh(inside.x / 2) - leanX) * response;
		leanZ += (0.24 * Math.tanh(inside.z / 2) - leanZ) * response;
		return { draw, heat, leanX, leanZ };
	};
}

export type HearthDraught = ReturnType<ReturnType<typeof createHearthDraught>>;
