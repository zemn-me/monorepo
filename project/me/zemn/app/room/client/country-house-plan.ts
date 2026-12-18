import { masonryDepth, shell } from './room-dimensions.js';

// Metres east and north from the study's north-west outside corner.
// Ranges follow the massing of Cobblestones, Braunton (Historic England
// 1325589). The central north porch and separate service end are informed
// by Little Thakeham (1001214). This is an original plan, not a survey.
export const houseOrigin = { x: shell.west + masonryDepth, z: shell.north + masonryDepth };
export const hallWidth = 22;
export const wingWidth = 6;
export const hallDepth = 9.5;
export const gableFront = hallDepth + 1.6;
export const serviceEnd = hallWidth + 7;
export const storey = 3.18;

export type Chamber = readonly [name: string, west: number, south: number, east: number, north: number];
export type Passage = readonly [east: number, north: number];
export interface FloorPlan {
	rooms: readonly Chamber[];
	doors: readonly Passage[];
}

export const groundFloor: FloorPlan = {
	rooms: [
		['Gallery', 0, 0, hallWidth, 2],
		['Drawing room', 0, 2, wingWidth, gableFront],
		['Stair', wingWidth, 2, 9, 7],
		['Music alcove', wingWidth, 7, 9, hallDepth],
		['Entrance hall', 9, 2, 13, hallDepth],
		['Cloaks', 13, 2, 16, 5],
		['WC', 13, 5, 16, 6.8],
		['Inner hall', 13, 6.8, 16, hallDepth],
		['Dining room', 16, 2, hallWidth, gableFront],
		['Pantry', hallWidth, 1, 25, 4],
		['Kitchen', hallWidth, 4, 26.5, 8.5],
		['Larder', 25, 1, serviceEnd, 4],
		['Scullery', 26.5, 4, serviceEnd, 8.5],
	],
	doors: [[3,2], [7.5,2], [9,3], [9,8], [11,2], [13,3], [14.5,5], [13,8], [16,8],
		[19,2], [22,3], [23.5,4], [25,2.5], [26.5,6]],
};

export const firstFloor: FloorPlan = {
	rooms: [
		['Landing', 0, 0, hallWidth, 2],
		['Principal bedroom', 0, 5, wingWidth, gableFront],
		['Dressing room', 0, 2, 4.5, 5],
		['Lobby', 4.5, 2, wingWidth, 5],
		['Stair', wingWidth, 2, 9, 7],
		['Store', wingWidth, 7, 9, hallDepth],
		['Guest room', 9, 2, 13, hallDepth],
		['Bath', 13, 2, 16, 5.5],
		['Linen room', 13, 5.5, 16, hallDepth],
		['Passage', 16, 2, 17.5, 6],
		['Nursery', 17.5, 2, hallWidth, 6],
		['Bedroom', 16, 6, hallWidth, gableFront],
	],
	doors: [[5.25,2], [5.25,5], [4.5,3.5], [7.5,2], [9,8], [11,2], [14.5,2], [13,7], [16.75,2], [16.75,6], [17.5,4]],
};

// A partition belongs to a pair of adjoining rooms. Deriving the common
// run once avoids doubling the wall and makes a doorway serve both rooms.
export function partitions({rooms,doors}: FloorPlan) {
	const runs = [];
	for (const [i,a] of rooms.entries()) for (const b of rooms.slice(i+1)) {
		const vertical = a[3] === b[1] || b[3] === a[1];
		if (!vertical && a[4] !== b[2] && b[4] !== a[2]) continue;
		const line = vertical ? Math.max(a[1],b[1]) : Math.max(a[2],b[2]);
		const low = vertical ? Math.max(a[2],b[2]) : Math.max(a[1],b[1]);
		const high = vertical ? Math.min(a[4],b[4]) : Math.min(a[3],b[3]);
		if (low >= high) continue;
		const opening = doors.find(([x,z]) => vertical ? x===line && z>low && z<high : z===line && x>low && x<high);
		runs.push({a:a[0], b:b[0], line, vertical, low, high, door: opening?.[vertical ? 1 : 0]});
	}
	return runs;
}

export function roomAt(plan: FloorPlan, east: number, north: number) {
	return plan.rooms.find(([,w,s,e,n]) => east>w && east<e && north>s && north<n)?.[0];
}
