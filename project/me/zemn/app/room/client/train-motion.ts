// The line is compressed like the surrounding west hillside. The surveyed
// locomotive, wheels, timetable and sound propagation use uncompressed metres.
export const railwayScale = 0.14, whistleAt = 24;
export const driverRadius = 0.775, exhaustsPerTurn = 4, referenceExhaustHz = 3.5;
export const driverCircumference = 2*Math.PI*driverRadius;
export const railHeight = 6.19;
export function trackX(z: number) {
	return 65.8 - 3.05*Math.tanh((z-12)/13)
		+ 0.12*(Math.max(0,-20-z)**2 + Math.max(0,z-28)**2);
}

// Sample chainage along the curves into the cuttings; equal increments in Z
// would otherwise make the engine speed up sharply as it turns into the bank.
const firstZ = -40, stepZ = 0.2;
const route = [0];
for (let i=1; i<=410; i++) {
	const z = firstZ+i*stepZ;
	route.push(route[i-1]! + Math.hypot(stepZ,trackX(z)-trackX(z-stepZ))/railwayScale);
}
const start = route[40]!, length = route[388]!-start;
const metresPerSecondPerMph = 0.44704;
const initialSpeed = 18*metresPerSecondPerMph, finalSpeed = 25*metresPerSecondPerMph;
export const passDuration = 2*length/(initialSpeed+finalSpeed);
const acceleration = (finalSpeed-initialSpeed)/passDuration;
export function trainSpeed(t: number) { return initialSpeed + acceleration*t; }
export function trainDistance(t: number) { return t*(initialSpeed + 0.5*acceleration*t); }
export function trainTime(distance: number) {
	return 2*distance/(initialSpeed+Math.sqrt(initialSpeed**2+2*acceleration*distance));
}
export function railPosition(distance: number) {
	const chainage = start+distance;
	let lo = 0, hi = route.length-1;
	while (hi-lo > 1) {
		const mid = (lo+hi)>>>1;
		if (route[mid]! < chainage) lo = mid;
		else hi = mid;
	}
	const z = firstZ+stepZ*(lo+(chainage-route[lo]!)/(route[hi]!-route[lo]!));
	const slope = -3.05/13*(1-Math.tanh((z-12)/13)**2)
		+ 0.24*(Math.max(0,z-28)-Math.max(0,-20-z));
	return {x:trackX(z),z,heading:Math.atan(slope)};
}
