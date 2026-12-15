/** Enumerate the visible divisions of a scale, keeping major marks anchored to its origin. */
export function* graduations({
	min,
	max,
	tick,
	major,
	tickOrigin = 0,
}: {
	min: number;
	max: number;
	tick: number;
	major: number;
	tickOrigin?: number;
}) {
	// Integer indices avoid accumulated drift on fractional scales.
	const first = Math.ceil((min - tickOrigin) / tick);
	const last = Math.floor((max - tickOrigin) / tick);
	const majorInterval = Math.round(major / tick);
	for (let index = first; index <= last; index++) {
		yield {
			value: index * tick + tickOrigin,
			major: index % majorInterval === 0,
		};
	}
}
