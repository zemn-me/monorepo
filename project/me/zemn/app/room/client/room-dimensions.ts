export const studyViewDistance = 160;

export const reflectionCentre = { x: -0.65, y: 1.35, z: 0.05 };
// Joinery and control coordinates stay local to the library. The original
// south face overlooks the garden, the desk faces the west valley.
export const doorCentre = -1.03;
export const skirtingProjection = 0.085;
export const chimneyBreast = { x: 1.46, width: 1.25, projection: 0.335 };
export const panelFieldDepth = 0.048;
export const masonryDepth = 0.46;
export const partitionThickness = 0.14;
export const shell = {
	south: -3.33,
	west: 3,
	north: 4.07,
	east: -3,
	ceiling: 2.77,
};
// Intersect the reflected ray with the study walls before looking it up in
// the fixed cubemap. The capture stores radiance as seen from its own centre.
export const studyReflectionGLSL = `
#ifndef STUDY_REFLECTION_RAY
#define STUDY_REFLECTION_RAY
float studyWallDistance(vec3 point,vec3 ray) {
	const vec3 lo=vec3(${shell.east.toFixed(3)},0.,${shell.south});
	const vec3 hi=vec3(${shell.west.toFixed(3)},${shell.ceiling},${shell.north});
	if(any(lessThan(point,lo-0.001)) || any(greaterThan(point,hi+0.001))) return -1.;
	vec3 wall=mix(lo,hi,step(vec3(0.),ray));
	vec3 travel=abs(wall-point)/max(abs(ray),vec3(0.00001));
	return min(travel.x,min(travel.y,travel.z));
}
vec3 studyReflectionRay(vec3 point,vec3 ray) {
	float distance=studyWallDistance(point,ray);
	if(distance<0.) return ray;
	return normalize(point+ray*distance-vec3(${reflectionCentre.x},${reflectionCentre.y},${reflectionCentre.z}));
}
#endif
`;

// Clear bore behind the mantel, aligned with the chimney pot.
export const flue = { x: chimneyBreast.x, z: shell.north - 0.24, halfWidth: 0.14, halfDepth: 0.05 };
// Centre of the plotting table, including a clear run for the full-length curtains.
export const bureauX = shell.west - 0.96;
export const bureauTop = 0.755;
export const bureauZ = 0.5;
// Centre the garden casement on the full gable, including the stair gallery.
export const wingWidth=shell.north-shell.south+2*masonryDepth;
export const studyWidth=shell.west-shell.east+2*masonryDepth;
export const studyWindows = [
	{ wall: 'south', x: (studyWidth-wingWidth)/2, z: shell.south, yaw: 0, width: 2.2, lights: 4 },
	{ wall: 'west', x: shell.west, z: bureauZ, yaw: -Math.PI / 2, width: 2.72, lights: 5 },
] as const;
export type StudyWindow = (typeof studyWindows)[number];
export const windowSill = 0.92;
export const windowHead = 2.40;
export const writingDeskCentre = { x: 0, z: -0.75 };
export const centralRug = { x: -0.86, z: 0.05, width: 4.12, depth: 3.38 };
export const deskRug = { x: shell.west - 0.86, z: bureauZ, width: 1.62, depth: 2.43 };
export const bookcaseRug = { x: shell.west - 1.05, z: shell.south + 0.89, width: 2.05, depth: 1.2 };
export const hearthRug = { x: chimneyBreast.x + 0.26, z: shell.north - 1.47, width: 2.07, depth: 0.94 };
export const rugs = [centralRug, deskRug, bookcaseRug, hearthRug];

export type RugFootprint = typeof centralRug & { elevation?: number };

export function floorMaterialAt(x:number,z:number,elevation=0,coverings:readonly RugFootprint[]=rugs): 'wood' | 'fabric' {
	return coverings.some(
		rug =>
			Math.abs(elevation-(rug.elevation ?? 0))<=0.025 &&
			Math.abs(x - rug.x) <= rug.width / 2 &&
			Math.abs(z - rug.z) <= rug.depth / 2
	)
		? 'fabric'
		: 'wood';
}

/** A walker already overlapping a solid can step toward its nearest free edge.
 * A floor pick has no origin exemption, even when the viewer is seated. */
export function blocksFootprint(
	piece: {x: number; z: number; halfX: number; halfZ: number},
	x: number,
	z: number,
	from?: {x: number; z: number}
) {
	if (Math.abs(x - piece.x) >= piece.halfX || Math.abs(z - piece.z) >= piece.halfZ) return false;
	if (!from) return true;
	const dx = from.x - piece.x, dz = from.z - piece.z;
	const toXEdge = piece.halfX - Math.abs(dx), toZEdge = piece.halfZ - Math.abs(dz);
	if (toXEdge <= 0 || toZEdge <= 0) return true;
	// Stay on the same side of the centre even when one long frame would
	// put the next sample beyond it and closer to the opposite edge.
	const outwardX = x !== from.x && (x - from.x) * dx >= 0;
	const outwardZ = z !== from.z && (z - from.z) * dz >= 0;
	return !(toXEdge <= toZEdge && outwardX || toZEdge <= toXEdge && outwardZ);
}
