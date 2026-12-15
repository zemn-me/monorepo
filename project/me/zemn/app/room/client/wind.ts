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
