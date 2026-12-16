// Inside plaster faces in metres. Bateman’s first-floor chamber fits the
// 6.92 m crosswing between two 0.46 m walls. Depth is estimated from the
// parlour below in How Houses Evolved, fig. 4.98b. Storey height is the
// 2.77 m reported by the Archaeology South-East survey (report 165, p. 3).
export const skirtingProjection = 0.085;
export const chimneyBreast = { x: 1.46, width: 1.25 };
export const panelFieldDepth = 0.048;
export const masonryDepth = 0.46;
export const shell = {
	south: -3.33,
	west: 3,
	north: 4.07,
	east: -3,
	ceiling: 2.77,
};
// In fig. 4.98b the four-light front surround scales to about 2.35 m.
// The return window spans the plotting table, with space for the gathered curtains.
// Rotate the house to give our garden front its established southern aspect.
// Centre of the plotting table, including a clear run for the full-length curtains.
export const bureauX = shell.west - 0.96;
export const bureauTop = 0.755;
export const bureauZ = 0.5;
export const studyWindows = [
	{ wall: 'south', x: 0, z: shell.south, yaw: 0, width: 2.2, lights: 4 },
	{ wall: 'west', x: shell.west, z: bureauZ, yaw: -Math.PI / 2, width: 2.72, lights: 5 },
] as const;
export type StudyWindow = (typeof studyWindows)[number];
export const windowSill = 0.92;
export const windowHead = 2.40;
export const writingDeskCentre = { x: 0, z: -0.75 };
export const centralRug = { x: -0.86, z: 0.05, width: 4.12, depth: 3.38 };
export const deskRug = { x: shell.west - 0.86, z: bureauZ, width: 1.62, depth: 2.43 };
export const bookcaseRug = { x: shell.west - 1.05, z: shell.south + 0.89, width: 2.05, depth: 1.2 };
export const rugs = [centralRug, deskRug, bookcaseRug];

export function floorMaterialAt(x: number, z: number) {
	return rugs.some(
		rug =>
			Math.abs(x - rug.x) <= rug.width / 2 &&
			Math.abs(z - rug.z) <= rug.depth / 2
	)
		? 'fabric'
		: 'wood';
}
