import * as T from 'three';

// Round local corners rather than interpolating through distant points along the skirting.
export function cableRoute(points: readonly T.Vector3[], radius: number) {
	const route = new T.CurvePath<T.Vector3>();
	let start = points[0]!;
	for (let i = 1; i < points.length - 1; i++) {
		const corner = points[i]!, before = points[i - 1]!, after = points[i + 1]!;
		const bend = Math.min(radius, corner.distanceTo(before) / 3, corner.distanceTo(after) / 3);
		const approach = corner.clone().addScaledVector(before.clone().sub(corner).normalize(), bend);
		const departure = corner.clone().addScaledVector(after.clone().sub(corner).normalize(), bend);
		route.add(new T.LineCurve3(start, approach));
		route.add(new T.QuadraticBezierCurve3(approach, corner, departure));
		start = departure;
	}
	route.add(new T.LineCurve3(start, points[points.length - 1]!));
	return route;
}
