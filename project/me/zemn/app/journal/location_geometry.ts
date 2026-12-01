// Web Mercator coordinates in a unit world; clamp polar locations to its limit.
export function projectLocation(latitude: number, longitude: number) {
	const sine = Math.sin(
		(Math.max(-85.05112878, Math.min(85.05112878, latitude)) * Math.PI) /
			180
	);
	return {
		x: (longitude + 180) / 360,
		y: 0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI),
	};
}

export function mapViewport(
	locations: readonly { latitude: number; longitude: number }[],
	width: number,
	height: number
) {
	const points = locations.map(point =>
		projectLocation(point.latitude, point.longitude)
	);
	// Cut the world at its largest empty longitude gap, so trips across the
	// antimeridian fit together rather than spanning an almost empty world.
	const sorted = points.map(point => point.x).sort((a, b) => a - b);
	let start = sorted[0] ?? 0;
	let largestGap = -1;
	for (let i = 0; i < sorted.length; i++) {
		const next = sorted[(i + 1) % sorted.length] ?? 0;
		const gap = next + (i === sorted.length - 1 ? 1 : 0) - (sorted[i] ?? 0);
		if (gap > largestGap) {
			largestGap = gap;
			start = next;
		}
	}
	const wrapped = points.map(point => ({
		...point,
		x: point.x < start ? point.x + 1 : point.x,
	}));
	let minX = Infinity,
		minY = Infinity,
		maxX = -Infinity,
		maxY = -Infinity;
	for (const { x, y } of wrapped) {
		minX = Math.min(minX, x);
		maxX = Math.max(maxX, x);
		minY = Math.min(minY, y);
		maxY = Math.max(maxY, y);
	}
	const fit = Math.min(
		Math.max(1, width - 52) / Math.max(maxX - minX, 1e-8),
		Math.max(1, height - 56) / Math.max(maxY - minY, 1e-8)
	);
	const zoom = Math.max(0, Math.min(13, Math.floor(Math.log2(fit / 256))));
	// A global itinerary can be taller than the map even at tile level zero.
	const scale = Math.min(fit, 256 * 2 ** zoom);
	const left = ((minX + maxX) / 2) * scale - width / 2;
	const top = ((minY + maxY) / 2) * scale - height / 2;
	return {
		zoom,
		displayTileSize: scale / 2 ** zoom,
		left,
		top,
		points: wrapped.map(point => ({
			x: point.x * scale - left,
			y: point.y * scale - top,
		})),
	};
}

interface MapPoint {
	readonly x: number;
	readonly y: number;
}

// Each pin has a 44px square hit area. Keep one target per overlapping area.
export function groupMapPins(points: readonly MapPoint[]) {
	const pins: { point: MapPoint; indices: number[] }[] = [];
	points.forEach((point, index) => {
		const pin = pins.find(
			({ point: anchor }) =>
				Math.abs(anchor.x - point.x) < 44 &&
				Math.abs(anchor.y - point.y) < 44
		);
		if (pin) pin.indices.push(index);
		else pins.push({ point, indices: [index] });
	});
	return pins;
}
