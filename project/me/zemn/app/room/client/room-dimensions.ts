// Interior faces, in metres from the centre of the floor.
export const shell = {
	south: -3.33,
	west: 3.83,
	north: 3.335,
	east: -3.83,
	ceiling: 3.49,
};
export const writingDeskCentre = { x: 0, z: -0.75 };
export const centralRug = { x: -0.845, z: 0.05, width: 5.78, depth: 3.38 };
export const deskRug = { x: 2.97, z: 0.16, width: 1.57, depth: 2.56 };
export const bookcaseRug = { x: 2.37, z: -2.47, width: 1.68, depth: 1.46 };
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
