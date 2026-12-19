import { buildHousePartitions } from './country-house-interior.js';
import * as T from 'three';
import { batchRigidParts } from './rigid-parts.js';
import { firstFloor, gableFront, groundFloor, hallDepth, hallWidth, houseOrigin, roomAt, serviceEnd, storey, wingWidth } from './country-house-plan.js';
import { doorway } from './doorway.js';

interface Finishes {
	slate: T.MeshLambertMaterial;
	stone: T.MeshLambertMaterial;
	joinery: T.MeshLambertMaterial;
	iron: T.MeshLambertMaterial;
}

export function buildCountryHouse(garden: T.Group, { slate, stone, joinery, iron }: Finishes) {
	const house = new T.Group();
	house.name = 'North court and service range';
	house.position.set(houseOrigin.x, 0, houseOrigin.z);
	garden.add(house);
	const lime = new T.MeshLambertMaterial({ color: 0xcabb9e });
	const frame = new T.MeshLambertMaterial({ color: 0xe5d8b9 });
	const brick = new T.MeshLambertMaterial({ color: 0x99583e });
	const oak = new T.MeshLambertMaterial({ color: 0x53392b });
	const glass = new T.MeshLambertMaterial({color:0x526669});
	const lamplit = new T.MeshLambertMaterial({color:0x526669, emissive:0x996133});
	const opal = new T.MeshLambertMaterial({color:0xffefd4,emissive:0xffcc7a,emissiveIntensity:2});
	const unit = new T.BoxGeometry();
	const plate = 2 * storey - 0.2;
	const pitch = 0.78;
	function part(geometry: T.BufferGeometry, material: T.Material, x: number, y: number, z: number) {
		const mesh = new T.Mesh(geometry, material);
		mesh.position.set(-x, y, z);
		mesh.castShadow = mesh.receiveShadow = true;
		house.add(mesh);
		return mesh;
	}
	function box(material: T.Material, x: number, y: number, z: number, w: number, h: number, d: number) {
		const mesh = part(unit, material, x, y, z);
		mesh.scale.set(w, h, d);
		return mesh;
	}

	// On each elevation s runs east or north, and p projects out from the wall.
	function elevation(side: 'north' | 'south' | 'east' | 'west', line: number) {
		const alongX = side === 'north' || side === 'south';
		const sign = side === 'north' || side === 'east' ? 1 : -1;
		function block(material: T.Material, s: number, y: number, p: number, w: number, h: number, d: number) {
			const offset = line + sign * p;
			return alongX ? box(material, s, y, offset, w, h, d) : box(material, offset, y, s, d, h, w);
		}
		function wall(a: number, b: number, low: number, high: number) {
			if (b - a > 0.001) block(lime, (a+b)/2, (low+high)/2, -0.15, b-a, high-low, 0.3);
		}
		function light(s: number, sill: number, w: number, h: number) {
			const inside = line-sign*0.35;
			const room = roomAt(sill<storey ? groundFloor : firstFloor, alongX ? s : inside, alongX ? inside : s);
			const occupied = room==='Drawing room' || room==='Guest room' || room==='Kitchen';
			block(occupied ? lamplit : glass, s, sill+h/2, -0.105, w, h, 0.035);
			block(stone, s, sill-0.055, -0.1, w+0.28, 0.11, 0.42);
			block(stone, s, sill+h+0.078, -0.12, w+0.32, 0.156, 0.37);
			const lights = Math.round(w / 0.54);
			for (let i=0; i<=lights; i++) {
				const x = s - w/2 + i*w/lights;
				block(frame, x, sill+h/2, -0.041, 0.075, h, 0.116);
				if (i<lights) for (const k of [1,2])
					block(iron, x + k*w/(3*lights), sill+h/2, -0.08, 0.012, h, 0.018);
			}
			for (let i=0; i<=6; i++) {
				const rail = i===0 || i===4 || i===6;
				block(rail ? frame : iron, s, sill+h*i/6, rail ? -0.034 : -0.07,
					w, rail ? 0.061 : 0.012, rail ? 0.11 : 0.015);
			}
		}
		function floor(a: number, b: number, level: number, windows: readonly number[], width: number, door?: number) {
			const bottom = level * storey, top = bottom + (level ? storey-0.2 : storey);
			if (!level) {
				block(stone, (a+b)/2, -0.6, -0.13, b-a, 1.2, 0.34);
				block(stone, (a+b)/2, 0.036, -0.11, b-a, 0.072, 0.38);
			}
			let cursor = a;
			for (const s of [...windows, ...(door === undefined ? [] : [door])].sort((l,r)=>l-r)) {
				const w = s === door ? 1.48 : width;
				const left = s-w/2;
				wall(cursor, left, bottom, top);
				const sill = bottom + (level ? 0.86 : 0.77);
				const head = bottom + (level ? 2.34 : 2.55);
				if (s === door) {
					block(joinery, s, head/2, -0.17, w, head, 0.07);
					for (let i=-4; i<=4; i++) block(oak, s+i*0.16, 1.24, -0.122, 0.154, 2.46, 0.04);
					for (const y of [0.38,1.94]) block(iron, s-0.24, y, -0.085, 0.97, 0.068, 0.045);
					block(iron,s+0.51,1.05,-0.056,0.1,0.18,0.1);
					for (const d of [-1,1]) block(stone, s+d*0.81, head/2, -0.07, 0.17, head, 0.32);
					block(stone, s, head+0.09, 0, 1.95, 0.18, 0.28);
					const landing = side === 'north' && line === hallDepth ? 1.95 : 0.94;
					block(stone,s,-0.6,landing/2,2.36,1.2,landing);
					for (let i=1; i<=5; i++) block(stone,s,-0.6-i*0.08,landing+(i-0.5)*0.35,2.36+i*0.16,1.2-i*0.16,0.35);
				} else {
					wall(left,left+w,bottom,sill);
					light(s,sill,w,head-sill);
				}
				wall(left,left+w,head,top);
				cursor = left+w;
			}
			wall(cursor,b,bottom,top);
		}
		return {floor, block};
	}

	const north = elevation('north',hallDepth);
	const front = elevation('north',gableFront);
	const south = elevation('south',0);
	const west = elevation('west',0);
	const east = elevation('east',hallWidth);
	const axis = hallWidth/2;
	for (const level of [0,1]) {
		north.floor(wingWidth,hallWidth-wingWidth,level,level ? [7.5,axis,14.5] : [7.5,14.5],1.65,level ? undefined : axis);
		for (const mid of [wingWidth/2,hallWidth-wingWidth/2])
			front.floor(mid-wingWidth/2,mid+wingWidth/2,level,[mid],level ? 2.75 : 3.32);
		west.floor(0.3,gableFront-0.3,level,[3.4,7.9],2.17);
		for (const [side,x] of [['east',wingWidth],['west',hallWidth-wingWidth]] as const)
			elevation(side,x).floor(hallDepth,gableFront-0.3,level,[],0);
		if (level) {
			east.floor(0.3,gableFront-0.3,level,[3.4,7.9],2.17);
			south.floor(0,hallWidth,level,[3.6,6.25,8.9,12.2,15.7,19.2],2.12);
		}
	}
	east.floor(0.3,1,0,[],0);
	east.floor(8.5,gableFront-0.3,0,[9.64],1.12);
	// Reserve openings into the study and the projecting garden passage.
	const study = houseOrigin.x - doorway.x;
	for (const [a,b] of [[0,study-doorway.openingWidth/2],[study+doorway.openingWidth/2,8.1]] as const)
		south.floor(a,b,0,[],0);
	south.block(lime,study, (storey+doorway.openingHeight)/2,-0.15,doorway.openingWidth,storey-doorway.openingHeight,0.3);
	south.block(lime,8.725,2.79,-0.15,1.25,0.78,0.3);
	south.floor(9.35,hallWidth,0,[12.2,15.7,19.2],2.12);
	elevation('north',8.5).floor(hallWidth,serviceEnd,0,[24],1.95,27.75);
	elevation('south',1).floor(hallWidth,serviceEnd,0,[23.5,27],1.32);
	elevation('east',serviceEnd).floor(1.3,8.2,0,[2.6,6.3],1.1);

	// A pair of cross gables dies into the long slate roof. Each pitch
	// starts inside the main roof, leaving the valley at their intersection.
	function roof(x: number, z: number, width: number, depth: number, y: number, across: boolean, ends: number, gradient = pitch) {
		const run = width/2;
		const rise = run*gradient;
		const angle = Math.atan(gradient);
		const over = 0.24;
		const half = run+over;
		const length = depth+2*over;
		const map = slate.map!.clone();
		map.repeat.set(length/1.12,half/(Math.cos(angle)*0.68));
		const tiles = new T.MeshLambertMaterial({map});
		for (const side of [-1,1]) {
			const high = y+rise-half*gradient/2;
			const offset = side*half/2;
			const slope = box(tiles,across ? x : x+offset,high,across ? z+offset : z,
				length,0.115,half/Math.cos(angle));
			slope.rotation.order = 'YXZ';
			slope.rotation.y = across ? 0 : -Math.PI/2;
			slope.rotation.x = side*angle;
			const edge = side*(half-0.035);
			box(oak,across ? x : x+edge,y-over*gradient-0.06,across ? z+edge : z,
				across ? length : 0.095,0.18,across ? 0.095 : length);
		}
		box(brick,x,y+rise+0.05,z,across ? length : 0.18,0.15,across ? 0.18 : length);
		for (const side of [-1,1]) {
			if (side<0 && ends===1) continue;
			const shape = new T.Shape();
			shape.moveTo(-run,0);
			shape.lineTo(0,rise);
			shape.lineTo(run,0);
			shape.closePath();
			const offset = side*(depth/2-0.12);
			const gable = part(new T.ExtrudeGeometry(shape,{depth:0.12,bevelEnabled:false}),lime,
				across ? x+offset : x,y,across ? z : z+offset);
			gable.rotation.y = across ? -side*Math.PI/2 : side<0 ? Math.PI : 0;
		}
	}
	roof(axis,hallDepth/2,hallDepth,hallWidth,plate,true,2);
	for (const x of [3,19]) roof(x,(gableFront+5.75)/2,wingWidth,gableFront-5.75,plate,false,1);
	// A lower north-south ridge presents the eaves, not a gable, to the
	// bedroom windows. The inner fall drains to a lead-lined box gutter.
	roof((serviceEnd+hallWidth)/2,4.75,serviceEnd-hallWidth,7.5,storey,false,2,0.49);
	roof(axis,hallDepth+0.87,3.2,2.2,2.88,false,1,0.49);
	for (const x of [axis-1.32,axis+1.32]) {
		box(stone,x,-0.21,hallDepth+1.68,0.46,1.9,0.46);
		box(oak,x,1.78,hallDepth+1.68,0.24,2.1,0.24);
		box(oak,x,2.79,hallDepth+0.91,0.26,0.22,2.13);
	}
	box(oak,axis,2.78,hallDepth+1.68,2.92,0.21,0.26);
	const lantern = hallDepth+1.07;
	box(iron,axis,2.82,lantern,0.032,0.48,0.032);
	box(opal,axis,2.43,lantern,0.21,0.33,0.21);
	for (const dy of [-0.18,0.18]) box(iron,axis,2.43+dy,lantern,0.28,0.041,0.28);
	for (const a of [-0.11,0.11]) for (const b of [-0.11,0.11])
		box(iron,axis+a,2.43,lantern+b,0.017,0.35,0.017);
	for (const [x,z,top] of [[5.6,5.5,10.83],[16.4,5.5,10.83],[25.7,4.6,7.13]] as const) {
		box(brick,x,top-2.45,z,1.29,4.9,0.73);
		for (const dy of [-0.52,-0.26,-0.1]) box(brick,x,top+dy,z,1.42,0.105,0.86);
		box(stone,x,top,z,1.49,0.12,0.93);
		for (const d of [-0.42,0,0.42]) {
			part(new T.CylinderGeometry(0.145,0.18,0.63,12,1,true),brick,x+d,top+0.365,z);
			part(new T.CylinderGeometry(0.17,0.17,0.077,12,1,true),brick,x+d,top+0.65,z);
		}
	}
	box(iron,hallWidth+0.09,storey+0.026,4.75,0.21,0.1,8.04);
	box(iron,hallWidth+0.1,1.12,0.77,0.104,4.11,0.11);
	// Lead hoppers and cast rainwater pipes return the eaves to the plinth.
	for (const [face,from,to,height] of [
		[north,6,16,plate], [south,0,hallWidth,plate],
		[elevation('east',serviceEnd),1,8.5,storey],
	] as const) {
		face.block(iron,(from+to)/2,height-0.26,0.29,to-from,0.105,0.135);
		for (const x of [from+0.38,to-0.38]) {
			face.block(iron,x,height-0.39,0.21,0.23,0.19,0.31);
			face.block(iron,x,(height-1.49)/2,0.116,0.088,height+0.55,0.088);
			for (const y of [0.5, height-0.7]) face.block(iron,x,y,0.08,0.127,0.043,0.19);
		}
	}
	for (const x of [wingWidth/2,hallWidth-wingWidth/2]) {
		front.block(oak,x,plate+0.48,0.026,0.76,0.87,0.065);
		for (let i=0; i<7; i++) front.block(joinery,x,plate+0.13+i*0.112,0.074,0.69,0.084,0.09).rotation.x = -0.39;
		front.block(stone,x,plate+0.03,0.063,0.95,0.11,0.17);
		for (const sign of [-1,1]) {
			front.block(oak,x+sign*1.58,plate+1.07,0.228,4.09,0.162,0.089).rotation.z=sign*Math.atan(pitch);
			for (const level of [0,1]) {
				const centre = x+sign*(level ? 1.79 : 2.08);
				const y = level ? 4.78 : 1.66;
				front.block(joinery,centre,y,0.047,0.68,level ? 1.47 : 1.78,0.076);
				for (const dy of [-0.37,0.37]) front.block(oak,centre,y+dy,0.095,0.63,0.062,0.036);
				for (let i=-2; i<=2; i++) front.block(iron,centre+i*0.112,y,0.087,0.009,level ? 1.46 : 1.77,0.008);
			}
		}
	}
	// A pair of clipped yews marks each end of the garden and entrance fronts.
	const foliage = new T.MeshLambertMaterial({color:0x374b29, flatShading:true});
	const crown = new T.IcosahedronGeometry(1,1);
	const shaft = new T.CylinderGeometry(0.069,0.095,1.2,9);
	for (const [x,z] of [[0.82,12],[5.1,12],[16.9,12],[21.18,12],[12,-1.2],[20,-1.2]] as const) {
		part(shaft,oak,x,-0.4,z);
		part(crown,foliage,x,0.55,z).scale.set(0.61,1.12,0.61);
	}
	for (const [start,end,z] of [[0.4,5.6,11.76],[16.4,21.6,11.76],[11.5,21.2,-0.84]] as const) {
		box(stone,(start+end)/2,-0.76,z,end-start,0.66,0.89);
		box(oak,(start+end)/2,-0.42,z,end-start-0.16,0.05,0.74);
		for (let i=0; i<(end-start-0.44)/0.36; i++) {
			const size = 0.3+0.07*Math.sin(i*3.78);
			part(crown,foliage,start+0.26+i*0.36,-0.29,z).scale.set(0.32,size,0.37);
		}
	}
	// Keep each bay cullable. A single instance bound spanning both wings
	// would submit the whole north front even when looking south.
	const bays = new Map<string,T.Group>();
	for (const mesh of [...house.children]) {
		const key = Math.floor(mesh.position.y/storey) + "/" + Math.floor(-mesh.position.x/5) + '/' + Math.floor(mesh.position.z/5);
		let bay = bays.get(key);
		if (!bay) {
			bay = new T.Group();
			house.add(bay);
			bays.set(key,bay);
		}
		bay.add(mesh);
	}
	for (const bay of bays.values()) batchRigidParts(bay);
	buildHousePartitions(house, lime, oak);
}
