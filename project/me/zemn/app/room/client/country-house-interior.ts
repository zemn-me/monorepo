import * as T from 'three';
import { firstFloor, gableFront, groundFloor, hallDepth, hallWidth, partitions, serviceEnd, storey, wingWidth } from './country-house-plan.js';
import { batchRigidParts } from './rigid-parts.js';

export function buildHousePartitions(house: T.Group, plaster: T.Material, timber: T.Material) {
	const fabric = new T.Group();
	fabric.name = 'Hall and landing';
	house.add(fabric);
	const unit = new T.BoxGeometry();
	function block(material: T.Material,x: number,y: number,z: number,w: number,h: number,d: number) {
		const part = new T.Mesh(unit,material);
		part.position.set(-x,y,z);
		part.scale.set(w,h,d);
		fabric.add(part);
	}
	const stair = groundFloor.rooms.find(([room]) => room==='Stair')!;
	for (const [level,plan] of [groundFloor,firstFloor].entries()) {
		const base = level*storey;
		// Bed the deck in the middle of the masonry. A thin reveal is
		// insufficient for the depth buffer at orchard viewing distances.
		function deck(w: number,s: number,e: number,n: number) {
			block(timber,(w+e)/2,base-0.095,(s+n)/2,e-w,0.19,n-s);
		}
		const bearing = 0.15;
		const front = hallDepth-bearing;
		const end = hallWidth-bearing;
		if (level) {
			const [,w,s,e,n] = stair;
			deck(bearing,bearing,end,s);
			deck(bearing,s,w,n);
			deck(e,s,end,n);
			deck(bearing,n,end,front);
		} else {
			deck(bearing,bearing,end,front);
			deck(end,1+bearing,serviceEnd-bearing,8.5-bearing);
		}
		deck(bearing,front,wingWidth-bearing,gableFront-bearing);
		deck(hallWidth-wingWidth+bearing,front,end,gableFront-bearing);
		for (const {line,vertical,low,high,door} of partitions(plan)) {
			function span(a: number,b: number,sill: number) {
				const mid = (a+b)/2, height = storey-0.19-sill;
				block(plaster,vertical ? line : mid,base+sill+height/2,vertical ? mid : line,
					vertical ? 0.14 : b-a,height,vertical ? b-a : 0.14);
			}
			if (door === undefined) span(low,high,0);
			else {
				span(low,door-0.51,0);
				span(door-0.51,door+0.51,2.22);
				span(door+0.51,high,0);
			}
		}
	}
	// Two flights of nine equal rises with a half landing at the north.
	const [,west,south,east,north] = stair;
	const width = (east-west)/2-0.12, rise = storey/18;
	const run = (north-south-2.42)/8;
	for (let i=0; i<8; i++) {
		const z = south+1.1+(i+0.5)*run;
		for (const flight of [0,1]) {
			const h = (flight ? 17-i : i+1)*rise;
			block(timber,west+0.75+1.5*flight,h-0.09,z,width,0.18,run);
		}
	}
	block(timber,(west+east)/2,storey/2-0.1,north-0.7,east-west-0.18,0.2,1.24);
	block(timber,(west+east)/2,storey-0.095,south+0.55,east-west-0.14,0.19,1.1);
	block(plaster,hallWidth/2,2*storey-0.12,hallDepth/2,hallWidth-0.6,0.12,hallDepth-0.6);
	batchRigidParts(fabric);
}
