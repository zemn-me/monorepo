// Interior faces, in metres from the centre of the floor.
export const shell = {
	south: -3.33,
	west: 3.83,
	north: 3.335,
	east: -3.83,
	ceiling: 3.49,
};
export const writingDeskCentre = { x: 0, z: -0.75 };
export const rug = { width: 5.25, depth: 3.38, z: 0.05 };

export function floorMaterialAt(x: number, z: number) {
	return Math.abs(x) <= rug.width / 2 && Math.abs(z - rug.z) <= rug.depth / 2
		? 'fabric'
		: 'wood';
}
