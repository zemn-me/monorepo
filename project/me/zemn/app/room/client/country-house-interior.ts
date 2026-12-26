import { circuitSwitch } from './light-switch.js';
import { bootPress } from './boot-press.js';
import { houseGrates } from './grate-fire.js';
import { oakLeafMass } from './door-mechanics.js';
import { soundsLike } from './contact-material.js';
import { joinPartitions, type FinishPartitions } from './partition-bake.js';
import { ChamberPartitions } from './chamber-visibility.js';
import { polarChart } from './polar-chart.js';
import { roofLamps } from './house-lighting.js';
import { fitDoorLatch, hangDoor, raisedDoorPanel, turnedDoorKnob } from './house-door.js';
import { furnishHouse, joineryFinish } from './country-house-furnishings.js';
import { doorway } from './doorway.js';
import { masonryDepth, partitionThickness } from './room-dimensions.js';
import * as T from 'three';
import { type HouseWindow, openCourt, yardStore, courtLevel, cellarStair, hallChimney, axis, hallBay, backStair, eastWing, gardenFront, hallWidth, passage, mainStair, attic, bath, houseOrigin, firstFloor, groundFloor, partitions, storey, tower } from './country-house-plan.js';
import { batchRigidParts } from './rigid-parts.js';

export function buildHousePartitions(house: T.Group, plaster: T.Material, timber: T.Material, walnut?:T.Texture,windows?:ReadonlyMap<string,HouseWindow[]>,finish:FinishPartitions=joinPartitions,bathroomPlate?:T.Texture) {
	const fabric = new T.Group();
	fabric.name = 'Hall and landing';
	const sightlines=new ChamberPartitions();
	fabric.userData.chamberPartitions=sightlines;
	house.add(fabric);
	const unit = new T.BoxGeometry();
	// Register stone flecks and the bedding to the building, even after batching.
	function limestone(color:number) {
		const stone=new T.MeshStandardMaterial({color});
		stone.customProgramCacheKey=()=>'hall-ashlar';
		stone.onBeforeCompile=shader=>{
			shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`
				#include <color_fragment>
				vec3 rock=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
				float pores=fract(52.982*fract(dot(floor(201.*rock),vec3(.064,.006,.12))));
				float nearStone=1.-smoothstep(.004,.014,length(fwidth(rock)));
				float vein=sin(dot(rock,vec3(6.,22.,4.))+sin(rock.x*8.+rock.z*3.));
				diffuseColor.rgb*=.95+.052*vein+.22*nearStone*(pores-.5);
			`);
		};
		return stone;
	}
	function block(material: T.Material,x: number,y: number,z: number,w: number,h: number,d: number) {
		const part = new T.Mesh(unit,material);
		part.position.set(-x,y,z);
		part.scale.set(w,h,d);
		fabric.add(part);
		return part;
	}
		const brass=new T.MeshStandardMaterial({roughness:0.26,color:0xd8ac63});
	const field=new T.MeshStandardMaterial({roughness:0.43,color:0x7d5439});
	const knob=turnedDoorKnob();
	const doorOak=joineryFinish(walnut);
	doorOak.color.setHex(0x71503b);
	const doorBrass=new T.MeshStandardMaterial({color:0xb99a61,roughness:0.27,metalness:0.65});
	soundsLike(doorOak,'wood');
	soundsLike(doorBrass,'metal');
	const plateFace=doorBrass.clone();
	plateFace.map=bathroomPlate ?? null;
	const plateGeometry=new T.BoxGeometry(.17,.045,.004);
	const inscriptionGeometry=new T.PlaneGeometry(.17,.045);
	const upperPanel=raisedDoorPanel(0.371,0.826);
	const lowerPanel=raisedDoorPanel(0.371,0.79);
	const hingeKnuckle=new T.CylinderGeometry(.005,.005,.017,12);
	function roomDoor(east:number,north:number,base:number,into:number,hand:number,vertical:boolean,name:string) {
		const leaf=new T.Group();
		leaf.name=name;
		if(name==='Landing / Lavatory') leaf.userData.washroom='Lavatory';
		if(name==='Attic / Bath Room') leaf.userData.washroom='Bath Room';
		// Place the pin just proud of the opening face. The closed leaf sits
		// inside the lining, with 2–4 mm clearance at its vertical edges.
		const hinge=hand*0.533, face=into*0.064;
		for(const side of [-1,1]) {
			const offset=side*0.575;
			block(timber,vertical ? east : east+offset,base+1.11,vertical ? north+offset : north,
				vertical ? .17 : .08,2.22,vertical ? .08 : .17);
			// A fixed stop behind the leaf meets its closing face.
			const stop=side*.522;
			block(timber,vertical ? east-into*.0015 : east+stop,base+1.11,vertical ? north+stop : north-into*.0015,
				vertical ? .04 : .026,2.22,vertical ? .026 : .04);
		}
		block(timber,east,base+2.254,north,vertical ? .17 : 1.23,.088,vertical ? 1.23 : .17);
		leaf.position.set(-east-(vertical ? face : hinge),base,north+(vertical ? hinge : face));
		function point(run:number,offset:number) {
			const v=offset-into*.025;
			return vertical ? [-v,-hand*run] as const : [hand*run,v] as const;
		}
		function board(mat:T.Material,u:number,y:number,v:number,w:number,h:number,d:number,geometry:T.BufferGeometry=unit) {
			const [x,z]=point(u,v);
			const part=new T.Mesh(geometry,mat);
			part.position.set(x,y,z);
			part.scale.set(vertical ? d : w,h,vertical ? w : d);
			leaf.add(part);
		}
		// Two full-height stiles carry the rails. A muntin divides
		// each opening; the quarter-round bead captures a floating panel.
		for(const u of [0.0575,1.0065]) board(doorOak,u,1.11,0,0.115,2.194,0.041);
		for(const [y,h] of [[0.119,0.212],[1.079,0.128],[2.088,0.238]] as const)
			board(doorOak,0.532,y,0,0.834,h,0.041);
		for(const [bottom,height,profile] of [[0.225,0.79,lowerPanel],[1.143,0.826,upperPanel]] as const) {
			board(doorOak,0.532,bottom+height/2,0,0.092,height,0.041);
			for(const u of [0.3005,0.7635]) {
				const [x,z]=point(u,0);
				const panel=new T.Mesh(profile,doorOak);
				panel.scale.set(0.371,height,0.041);
				panel.position.set(x,bottom+height/2,z);
				if(vertical) panel.rotation.y=Math.PI/2;
				leaf.add(panel);
			}
		}
		// Interleaved knuckles share the actual pivot. One hinge leaf is
		// screwed to the lining and the other travels with the door.
		for(const y of [0.23,1.09,1.95]) {
			board(doorBrass,.001,y,0,.002,.09,.038);
			const fixedPlate=new T.Mesh(unit,doorBrass);
			const [x,z]=point(-.0015,0);
			fixedPlate.position.copy(leaf.position).add(new T.Vector3(x,y,z));
			fixedPlate.scale.set(vertical ? .038 : .002,.09,vertical ? .002 : .038);
			fabric.add(fixedPlate);
			for(let i=0;i<5;i++) {
				const knuckle=new T.Mesh(hingeKnuckle,doorBrass);
				knuckle.position.y=y+(i-2)*.018;
				if(i%2===0) {
					knuckle.position.add(leaf.position);
					fabric.add(knuckle);
				} else leaf.add(knuckle);
			}
		}
		for(const side of [-1,1]) {
			const [x,z]=point(0.986,side*0.0205);
			const pull=new T.Mesh(knob,doorBrass);
			pull.position.set(x,1.021,z);
			pull.rotation.y=vertical ? -side*Math.PI/2 : side<0 ? Math.PI : 0;
			leaf.add(pull);
		}
		// All three washroom entrances open off circulation to their south.
		// Mount on the lock-side raised field, where both screws find wood.
		if(name==='Corridor / Lavatory' || leaf.userData.washroom) {
			const [x,z]=point(.7635,-.018);
			const plate=new T.Mesh(plateGeometry,doorBrass);
			plate.name='Bathroom door plate';
			plate.position.set(x,1.56,z);
			const inscription=new T.Mesh(inscriptionGeometry,plateFace);
			inscription.rotation.y=Math.PI;
			inscription.position.z=-.0021;
			plate.add(inscription);
			leaf.add(plate);
		}
		batchRigidParts(leaf);
		const [dx,dz]=point(1.064,into*.025);
		const [ox,oz]=point(0,0);
		const swing=(vertical ? 1 : -1)*hand*into*Math.PI/2;
		fitDoorLatch(leaf,fabric,dx,dz,1.021,doorBrass,swing,ox,oz);
		const door=hangDoor(leaf,dx,dz,swing,oakLeafMass(1.064,2.194,.041,2*.371*(.79+.826),.026));
		fabric.add(leaf);
		return door;
	}
	// Record only walkable tops, before batching merges them with rails
	// and walls. Small gaps at the edges of boards sit under partitions.
	const boards=new T.MeshStandardMaterial({roughness:0.47,color:0x79513a});
	boards.customProgramCacheKey=()=>'hall-oak-boards';
	boards.onBeforeCompile=shader=>{
		shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>', `
			#include <color_fragment>
			vec3 floorPos=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
			vec2 course=floorPos.xz*vec2(5.6,0.47);
			course.y+=fract(floor(course.x)*0.38197);
			vec2 seam=abs(fract(course)-0.5);
			float grain=sin(231.0*floorPos.x+sin(floorPos.z*2.2)+sin(61.0*floorPos.x));
			float variation=fract(dot(floor(course),vec2(0.382,0.734)));
			vec2 pixel=max(fwidth(course),vec2(0.001));
			vec2 seams=smoothstep(vec2(0.488,0.499)-pixel*0.5,vec2(0.5)+pixel*0.5,seam)*min(vec2(1.),vec2(0.012,0.001)/pixel);
			float gap=max(seams.x,seams.y);
			diffuseColor.rgb*=0.83+0.25*variation+0.048*grain-0.49*gap;
		`).replace('#include <roughnessmap_fragment>',`
			#include <roughnessmap_fragment>
			// Wax wears smooth on the walking face. The exposed underside keeps its satin finish.
			float underside=max(0.,-inverseTransformDirection(normalize(vNormal),viewMatrix).y);
			roughnessFactor=mix(roughnessFactor+0.10*(variation-0.5)+0.025*grain,.69,underside);
		`);
	};
	const floors: {east:number; north:number; halfWidth:number; halfDepth:number; top:number}[]=[];
	function floor(east:number,y:number,north:number,w:number,h:number,d:number,gap=0) {
		block(boards,east,y,north,w,h,d);
		if(w>0.1 && d>0.1) sightlines.deck(east-w/2,north-d/2,east+w/2,north+d/2,y);
		floors.push({east,north,halfWidth:w/2+gap,halfDepth:d/2+gap,top:y+h/2});
	}
	// Pick the same faceted oak floor that is drawn inside the oriel.
	const outline=new T.Shape(hallBay.map(([u,v])=>new T.Vector2(-u,v)));
	const parquet=new T.Mesh(new T.ExtrudeGeometry(outline,{depth:0.016,bevelEnabled:false}),boards);
	parquet.position.set(-axis,0,gardenFront);
	parquet.rotation.x=Math.PI/2;
	parquet.receiveShadow=true;
	fabric.add(parquet);
	const rows=new Map<number,typeof floors>();
	function floorAt(x:number,z:number,feet:number) {
		const east=z-houseOrigin.z, north=x-houseOrigin.x;
		let highest:number|undefined;
		if(north<=gardenFront && feet>=-0.22 && Math.abs(east-axis)<=3) {
			for(let i=1;i<hallBay.length;i++) {
				const [u,v]=hallBay[i-1]!,[a,b]=hallBay[i]!;
				if(east-axis>=u && east-axis<=a && north>=gardenFront+v+(b-v)*(east-axis-u)/(a-u)) highest=0;
			}
		}
		if(feet+0.22>=attic.floor && Math.hypot(east-tower.east,north-tower.north)<=chamberRadius)
			highest=attic.floor;
		const row=Math.floor(north);
		let candidates=rows.get(row);
		if(!candidates) {
			candidates=floors.filter(f=>f.north+f.halfDepth>=row && f.north-f.halfDepth<=row+1);
			if(candidates.length) rows.set(row,candidates);
		}
		for(const f of candidates) {
			if(f.top>feet+0.22 || (highest!==undefined && highest>=f.top)) continue;
			if(Math.abs(east-f.east)<=f.halfWidth && Math.abs(north-f.north)<=f.halfDepth) highest=f.top;
		}
		return highest;
	}
	const stair = groundFloor.rooms.find(([room]) => room==='Stair')!;
	// The hall has no first-floor deck, so it cannot contribute shared
	// partitions. Return the room linings around all three sides of the void.
	const span=passage-gardenFront;
	block(plaster,eastWing,storey+1.34,(passage+gardenFront)/2,0.14,2.72,span);
	for(const y of [0.09,0.861,2.48])
		block(timber,eastWing,storey+y,(passage+gardenFront)/2,0.184,y<0.2 ? 0.158 : 0.053,span);
	function stairOverlook() {
		// The upper flight looks into the double-height hall. One parapet
		// runs from the top steps across the landing, below the iron screen.
		const overlook=stair[3], start=7.26, end=11.32;
		const ironwork=new T.MeshStandardMaterial({roughness:0.48,color:0x292722});
		const mortar=new T.MeshStandardMaterial({color:0x806b55});
		const ashlar=limestone(0xc6ab84);
		const pale=limestone(0xd7be98);
		for(const [lo,hi] of [[gardenFront,start],[end,passage]] as const) {
			// There is no intermediate floor slab to close the wall here.
			block(plaster,overlook,storey+1.245,(lo+hi)/2,0.14,2.87,hi-lo);
			for(const y of [0.09,0.861]) block(timber,overlook,storey+y,(lo+hi)/2,0.184,y===0.09 ? 0.158 : 0.053,hi-lo);
		}
		const mid=(start+end)/2;
		block(ashlar,overlook,storey-0.071,mid,0.388,0.26,end-start+0.18);
		block(ironwork,overlook,storey+0.161,mid,0.048,0.044,end-start);
		block(timber,overlook,storey+1.026,mid,0.102,0.068,end-start+0.14);
		block(plaster,overlook,storey+2.51,mid,0.14,0.342,end-start);
		block(pale,overlook,storey+2.331,mid,0.29,0.158,end-start+0.57);
		for(let j=0;j<=32;j++) {
			const at=start+(end-start)*j/32;
			const post=j%8===0;
			block(ironwork,overlook,storey+(post ? 0.59 : 0.52),at,post ? 0.071 : 0.022,post ? 1.12 : 0.96,post ? 0.071 : 0.022);
			for(const y of [0.232,0.905]) block(ironwork,overlook,storey+y,at,0.053,0.054,0.054);
			// Paired lozenges echo the library fender tiles in forged strip.
			if(j%2===1) for(const sign of [-1,1]) for(const end of [-1,1])
				block(ironwork,overlook,storey+0.566+end*0.117,at+sign*0.053,0.016,0.258,0.013).rotation.x=sign*end*0.43;
			if(post) block(timber,overlook,storey+1.173,at,0.095,0.066,0.095);
		}
		for(const n of [start-0.135,end+0.135]) {
			for(let i=0;i<7;i++) block(i%3===2 ? ashlar : pale,overlook,storey+0.16+0.332*i,n,0.222,0.327,0.272);
		}
		// Fig. 52 shows two passages and an open balustrade between them.
		const south=mainStair.screenDoor, centre=(south+10)/2;
		for(let course=0;course<10;course++) {
			const y=0.148+0.298*course;
			const between=course<3 ? [[south+0.56,9.44]] : [[south+0.56,centre-0.67],[centre+0.67,9.44]];
			const spans=course<8 ? [[gardenFront,south-0.56],...between,[10.56,passage]] : [[gardenFront,passage]];
			for(const [a,b] of spans as [number,number][]) {
				block(mortar,overlook+0.115,y,(a+b)/2,0.101,0.298,b-a);
				let left=a;
				while(left<b) {
					const right=Math.min(b,left+(left===a && course%2 ? 0.38 : 0.79));
					block((course+Math.round(left*4))%5 ? ashlar : pale,overlook+0.115,y,(left+right)/2,0.127+0.006*Math.sin(37*left),0.288,right-left-0.012);
					left=right;
				}
			}
		}
		for(const [y,w,h] of [[2.998,0.308,0.062],[3.059,0.377,0.053],[3.134,0.419,0.099]] as const)
			block(pale,overlook+0.065,y,(gardenFront+passage)/2,w,h,passage-gardenFront-0.18);
		for(const h of [0.862,1.584,2.953]) {
			const length=h<2 ? 1.58 : passage-gardenFront-0.21;
			block(ashlar,overlook+0.081,h,h<2 ? centre : (gardenFront+passage)/2,0.336,0.032,length);
		}
		block(pale,overlook,0.921,centre,0.39,0.094,1.54);
		block(pale,overlook,1.51,centre,0.39,0.112,1.54);
		// Carved urn balusters between the two stair openings (Weaver, fig. 52).
		const urn=new T.LatheGeometry([
			[0.083,0],[0.083,0.039],[0.063,0.045],[0.051,0.068],[0.049,0.082],
			[0.085,0.094],[0.101,0.134],[0.098,0.169],[0.072,0.227],[0.048,0.266],
			[0.039,0.32],[0.039,0.363],[0.061,0.369],[0.061,0.39],[0.046,0.396],
			[0.048,0.416],[0.081,0.445],[0.085,0.486],
		].map(([r,h])=>new T.Vector2(r,h)),20);
		for(let i=-2;i<=2;i++) {
			const n=centre+i*0.26;
			const carved=new T.Mesh(urn,pale);
			carved.position.set(-overlook-0.142,0.968,n);
			fabric.add(carved);
			for(const h of [0.973,1.443]) block(ashlar,overlook+0.142,h,n,0.211,0.028,0.211);
		}
		for(const y of [0.921,1.51]) {
			block(pale,overlook+0.166,y,centre,0.31,0.089,1.55);
			block(ashlar,overlook+0.173,y+0.044,centre,0.328,0.024,1.573);
		}
		for(const centre of [south,10]) {
			// Rusticated jambs continue the line of the west landing down to
			// the stair door, without narrowing the opening through the panelling.
			for(const n of [centre-0.783,centre+0.783]) {
				for(let j=0;j<8;j++) block(j%3===1 ? pale : ashlar,overlook+0.211,0.144+j*0.293,n,
					j%2 ? 0.189 : 0.198,0.288,j%2 ? 0.368 : 0.425);
				const sign=Math.sign(n-centre);
				for(const [lift,width] of [[0,0.071],[0.048,0.032],[0.081,0.024]] as const)
					block(pale,overlook+0.303+lift/2,1.188,n-sign*(0.148-lift),0.05,width+2.22,width);
				for(const y of [0.158,2.225,2.289]) block(pale,overlook+0.232,y,n,0.327,0.053,0.436);
			}
			block(pale,overlook+0.207,2.429,centre,0.376,0.177,2.125);
			// Stepped archivolt following the segmental head, with a recessed
			// shadow line between its outer fillet and inner roll.
			for(const [radius,depth,size] of [[1.71,0.347,0.026],[1.746,0.321,0.015],[1.908,0.337,0.032],[1.956,0.312,0.012]] as const) {
				const roll=new T.Mesh(new T.TorusGeometry(radius,size,8,48,1.16),pale);
				roll.rotation.set(0,Math.PI/2,Math.PI/2-0.58,'YXZ');
				roll.position.set(-overlook-depth,1.07,centre);
				fabric.add(roll);
			}
			for(let j=-9;j<=9;j++) {
				const angle=j*0.065;
				block(j%3 ? ashlar : pale,overlook+0.205,1.07+1.796*Math.cos(angle),centre+1.796*Math.sin(angle),
					0.211,j ? 0.184 : 0.257,0.113).rotation.x=angle;
			}
		}
	}
	stairOverlook();
	function hallChimneypiece() {
		// The landing opens onto a shallow balcony above the hearth.
		// The straight jambs flank the firebox and carry the corbels.
		const x=hallChimney.east, face=hallChimney.north-1.94;
		const dressed=limestone(0xb8a07e);
		const edge=limestone(0xd3bc98);
		const iron=new T.MeshStandardMaterial({roughness:0.5,color:0x252324});
		const soot=new T.MeshStandardMaterial({color:0x372e27});
		const clay=new T.MeshStandardMaterial({color:0x8e5037});
		block(soot,x,0.056,face+0.193,2.8,0.112,1.47);
		block(soot,x,0.715,face+0.799,1.83,1.32,0.19);
		for(let k=0;k<12;k++) for(let j=0;j<7;j++)
			block(k<6 && j>1 && j<5 ? soot : clay,x+(j-3)*0.264+0.061*(k%2),0.166+0.101*k,face+0.681,0.253,0.094,0.05);
		for(const sign of [-1,1]) {
			for(let j=0;j<5;j++) block(j%2 ? edge : dressed,x+sign*1.089,0.244+0.264*j,face+0.425,0.451,0.259,0.912);
			block(edge,x+sign*0.866,0.744,face-0.042,0.082,1.29,0.136);
			block(iron,x+sign*0.566,0.282,face+0.197,0.055,0.376,0.055);
			block(iron,x+sign*0.566,0.481,face+0.197,0.092,0.066,0.092);
			for(let j=0;j<9;j++) block(j%3 ? dressed : edge,x+sign*1.072,1.597+j*0.162,face+0.456,0.352,0.159,0.875);
			for(let j=0;j<4;j++) block(edge,x+sign*0.955,2.616+0.087*j,face+0.021-j*0.061,0.334,0.094,0.268+0.094*j);
		}
		for(let i=0;i<4;i++) block(iron,x,0.189+i*0.069,face+0.197,1.192,0.031,0.03);
		for(let i=-5;i<=5;i++) block(iron,x+i*0.112,0.197,face+0.424,0.042,0.044,0.486);
		block(dressed,x,1.496,face+0.416,2.635,0.209,0.954);
		block(edge,x,1.625,face+0.354,2.781,0.084,1.193);
		block(dressed,x,2.284,face+0.496,1.86,1.236,0.815);
		// Raised, carved centre panel below the balcony.
		for(const sign of [-1,1]) {
			block(edge,x+sign*0.78,2.249,face+0.076,0.057,0.901,0.087);
			block(edge,x,2.249+sign*0.45,face+0.076,1.614,0.057,0.087);
			block(dressed,x+sign*0.851,4.531,face+0.944,0.531,2.774,0.361);
			block(plaster,x+sign*0.712,storey+1.26,face+1.515,0.334,2.59,1.17);
			block(edge,x+sign*0.554,4.229,face+0.706,0.125,2.123,0.189);
		}
		for(const y of [1.403,1.559,1.684])
			block(edge,x,y,face-0.081,2.696,0.044,0.209);
		for(const sign of [-1,1]) {
			for(const inset of [0.036,0.097]) {
				block(edge,x+sign*(0.78-inset),2.249,face+0.046,0.024,0.91-inset*2,0.066);
				block(edge,x,2.249+sign*(0.45-inset),face+0.046,1.58-inset*2,0.029,0.066);
			}
			for(let j=0;j<6;j++) block(edge,x+sign*0.951,2.553+j*0.068,face-0.047-0.051*j,0.248,0.07,0.151+0.033*j);
		}
		block(edge,x,5.338,face+0.722,1.436,0.141,0.222);
		block(dressed,x,5.699,face+0.922,1.24,0.662,0.328);
		block(edge,x,2.974,face+0.134,2.564,0.114,1.471);
		floor(x,storey-0.077,face+0.083,2.41,0.154,1.54);
		const edgeNorth=face+0.853;
		floor(x,storey-0.09,(edgeNorth+passage+0.07)/2,1.3,0.18,passage+0.07-edgeNorth);
		block(plaster,x,storey+2.32,face+1.51,1.12,0.44,1.17);
		for(let j=-10;j<=10;j++) {
			const w=j%5===0 ? 0.058 : 0.021;
			if(j%2===0) for(const sign of [-1,1]) for(const end of [-1,1])
				block(iron,x+0.114*j+sign*0.046,storey+0.478+end*0.11,face-0.642,0.013,0.238,0.016).rotation.z=sign*end*0.393;
			block(iron,x+0.114*j,storey+0.479,face-0.642,w,0.958,w);
			for(const y of [0.158,0.805]) block(iron,x+0.114*j,storey+y,face-0.642,w*1.86,0.064,w*1.86);
		}
		for(const h of [0.116,0.936]) {
			block(iron,x,storey+h,face-0.642,2.344,0.064,0.075);
			for(const sign of [-1,1]) block(iron,x+sign*1.14,storey+h,face+0.071,0.068,0.067,1.468);
		}
		for(const sign of [-1,1]) for(let j=1;j<=12;j++)
			block(iron,x+sign*1.14,storey+0.47,face-0.642+j*0.12,0.028,0.94,0.028);
	}
	hallChimneypiece();
	block(plaster,(13+eastWing)/2,storey-0.105,passage,eastWing-13,0.21,0.14);
	for(const [a,b] of [[stair[3],hallChimney.east-0.55],[hallChimney.east+0.55,eastWing]] as const)
		block(plaster,(a+b)/2,storey+1.34,passage,b-a,2.72,0.14);
	block(plaster,hallChimney.east,storey+2.42,passage,1.1,0.56,0.14);
	for (const [level,plan] of [groundFloor,firstFloor].entries()) {
		const base = level*storey;
		// Bed the deck in the middle of the masonry. A thin reveal is
		// insufficient for the depth buffer at orchard viewing distances.
		function deck(w: number,s: number,e: number,n: number) {
			floor((w+e)/2,base-0.095,(s+n)/2,e-w,0.19,n-s,0.08);
		}
		for(const [name,w,s,e,n] of plan.rooms) {
			if(name==='Drawing room') {
				// Continuous finish beneath both the library and its passages.
				block(plaster,(w+e)/2,storey-0.248,(s+n)/2,e-w-0.12,0.092,n-s-0.12);
				for(const side of [-1,1]) block(timber,(w+e)/2,storey-0.318,(s+n)/2+side*((n-s)/2-0.354),
					e-w-0.67,0.088,0.103);
			}
			if(name==='Study') {
				// Register the library deck for walking without doubling the boards.
				floors.push({east:(w+e)/2,north:(s+n)/2,halfWidth:(e-w)/2,halfDepth:(n-s)/2,top:base});
				sightlines.deck(w+0.07,s+0.07,e-0.07,n-0.07,base-0.14);
				block(plaster,(w+e)/2,base-0.14,(s+n)/2,e-w-0.14,0.1,n-s-0.14);
				continue;
			}
			// Carry the plaster soffit under the valley gutter. Leave the
			// double-height stairwell free of floorboards.
			if(level && (name==='Stair gallery' || name==='Book passage' || name==='Stair')) {
				// Bed the edges in the outer masonry, stopping at its centre.
				const inset=0.15;
				function ceiling(left:number,right:number,start:number,end:number) {
					block(plaster,(left+right)/2,base+2.58,(start+end)/2,right-left,0.1,end-start);
				}
				if(name==='Stair gallery') {
					ceiling(w,e-inset,s+inset,stair[2]);
					ceiling(w,e,stair[2],n);
				} else if(name==='Stair') ceiling(w,e,s+inset,n);
				else ceiling(w+inset,e,s,n);
			}
			if(level && ['Guest room','East bedroom','Dressing room','Nursery','Linen'].includes(name)) {
				block(plaster,(w+e)/2,base+2.64,(s+n)/2,e-w-0.22,0.1,n-s-0.22);
			}
			if(level && name==='Landing') {
				// Leave the stair to the observatory open through the centre.
				for(const [start,end] of [[w+0.15,tower.east-0.8],[tower.east+attic.width/2+attic.going*attic.rises,e-0.15]] as const)
					block(plaster,(start+end)/2,base+2.64,(s+n)/2,end-start,0.1,n-s);
			}
			if(!level && ['Kitchen','Scullery','Store','Servants’ hall','Larders','Passage','Boots','Yard WC','Coal','Fuel'].includes(name)) {
				block(plaster,(w+e)/2,2.99,(s+n)/2,e-w-0.13,0.11,n-s-0.13);
			}
			if(yardStore(name)) {
				floor((w+e)/2,courtLevel-0.085,(s+n)/2,e-w-0.14,0.17,n-s-0.14,0.08);
				continue;
			}
			if(openCourt(name) || (level && name==='Stair')) continue;
			deck(w+0.07,name==='Hall' ? s : s+0.07,e-0.07,n-0.07);
		}
		const runs = partitions(plan);
		for (const {a,b,line,vertical,low,high,door} of runs) {
			// The exterior elevations already contain the yard doors and windows.
			if(openCourt(a) || openCourt(b)) continue;
			if(a==='Book passage' && b==='Landing') {
				// The desk recess and landing share an open span under a beam.
				block(plaster,1.63,base+1.27,line,3.26,2.54,0.14);
				block(timber,3.26,base+1.25,line,0.15,2.5,0.2);
				block(timber,(3.26+high)/2,base+2.44,line,high-3.26,0.18,0.194);
				deck(3.26,line-0.07,high,line+0.07);
				continue;
			}
			if(yardStore(a) && yardStore(b))
				block(plaster,line,courtLevel/2,(low+high)/2,0.14,-courtLevel,high-low-0.14);
			if(a==='Stair' && b==='Hall') continue; // Built as the open ashlar screen above.
			// The return flight runs on the far side of the stairwell.
			// Leave the upper gallery open to the half landing below.
			if(vertical && (a==='Stair gallery' || b==='Stair gallery') && (a==='Stair' || b==='Stair')) {
				const span=high-low, intervals=Math.ceil(span/0.14);
				block(timber,line,base+1.01,(low+high)/2,0.095,0.075,span);
				block(timber,line,base+0.06,(low+high)/2,0.09,0.12,span);
				block(timber,line,base-0.095,(low+high)/2,0.14,0.19,span);
				for(let i=0;i<=intervals;i++) {
					const width=i===0 || i===intervals ? 0.09 : 0.04;
					block(timber,line,base+0.53,low+span*i/intervals,width,0.92,width);
				}
				continue;
			}
			if(door!==undefined && (a==='Study' || b==='Study')) {
				// Bridge the reveal from the back of the 140 mm lined wall
				// to the passage boards on the far side of the partition.
				deck(door-0.51,line-masonryDepth+0.14,door+0.51,line+0.07);
			} else if(door!==undefined) {
				floor(vertical ? line : door,base-0.04,vertical ? door : line,
					vertical ? 0.14 : 1.02,0.08,vertical ? 1.02 : 0.14);
			}
			const neighbours=[a,b];
			function span(a: number,b: number,sill: number) {
				// Straight runs share an end plane, including the mouldings.
				// Only leave clearance where a run terminates at another wall.
				if(a===low && !runs.some(r=>r.vertical===vertical && r.line===line && r.high===low)) a+=0.008;
				if(b===high && !runs.some(r=>r.vertical===vertical && r.line===line && r.low===high)) b-=0.008;
				const mid = (a+b)/2, height = storey-0.19-sill;
				sightlines.wall(neighbours,level,vertical,line,a,b,base+sill,base+sill+height);
				block(plaster,vertical ? line : mid,base+sill+height/2,vertical ? mid : line,
					vertical ? partitionThickness : b-a,height,vertical ? b-a : partitionThickness);
				if(b-a<0.15 || (!level && line===passage && mid>13 && mid<eastWing)) return;
				const rail=(y:number,h:number,d:number)=>block(timber,vertical ? line : mid,base+y,
					vertical ? mid : line,vertical ? d : b-a,h,vertical ? b-a : d);
				const moulded=(mid<hallWidth && line<hallWidth) || neighbours.includes('Nursery');
				if(moulded && sill<2.447) rail(2.47,0.046,0.193);
				if(sill) return;
				rail(0.083,0.16,0.18);
				rail(0.171,0.02,0.173);
				if(moulded) {
					rail(0.86,0.069,0.177);
					rail(0.909,0.031,0.201);
				}
			}
			if (door === undefined) span(low,high,0);
			else if(a==='Study' || b==='Study') {
				// The study supplies the single lined doorway and both architraves.
				const half=doorway.openingWidth/2;
				span(low,door-half,0);
				span(door-half,door+half,doorway.openingHeight);
				span(door+half,high,0);
			} else {
				const passages=['Landing','Book passage','Stair gallery','Stair','Corridor','Passage','Back stair'];
				const fitted=!(passages.includes(a) && passages.includes(b));
				const jamb=fitted ? .615 : .51;
				span(low,door-jamb,0);
				span(door-jamb,door+jamb,2.22);
				span(door+jamb,high,0);
				if(!fitted) for(const side of [-1,1]) {
					const edge=door+side*0.54;
					block(timber,vertical ? line : edge,base+1.11,vertical ? edge : line,
						vertical ? 0.19 : 0.08,2.22,vertical ? 0.08 : 0.19);
				}
				// Keep circulation spaces open. The study has its own fitted oak leaf.
				if(fitted) {
					const into=(level && b==='Lavatory') || passages.includes(b) || a==='Guest room' || b==='Nursery' || a==='Lavatory' ? -1 : 1;
					const fitting=roomDoor(vertical ? line : door,vertical ? door : line,base,into,
						door-low>high-door ? -1 : 1,vertical,a+' / '+b);
					// Use the plane of the actual leaf and stop short of the edges.
					// As soon as the latch turns the doorway transmits sightlines.
					sightlines.wall(neighbours,level,vertical,line+into*0.039,door-0.50,door+0.50,
						base+0.03,base+2.18,()=>!fitting.ajar);
				}
				if(!fitted) block(timber,vertical ? line : door,base+2.26,vertical ? door : line,
					vertical ? 0.2 : 1.21,0.1,vertical ? 1.21 : 0.2);
			}
		}
	}
	// Stone flags are drawn with the exterior. Register the same walkable
	// courtyard, cut out the cellar flight and build the individual steps.
	const cellar=cellarStair;
	function flags(w:number,e:number,s:number,n:number) {
		floors.push({east:(w+e)/2,north:(s+n)/2,halfWidth:(e-w)/2,halfDepth:(n-s)/2,top:courtLevel});
	}
	flags(36,50,cellar.north,28);
	flags(50,54,26,28);
	flags(cellar.east,50,20,cellar.north);
	const treadStone=new T.MeshStandardMaterial({color:0xb09f88});
	const goingDown=(cellar.east-cellar.west-cellar.landing)/(cellar.steps-1);
	for(let i=1;i<=cellar.steps;i++) {
		const width=i===cellar.steps ? cellar.landing : goingDown;
		const east=cellar.east-(i-1)*goingDown-width/2;
		const top=courtLevel-i*cellar.drop/cellar.steps;
		const north=(cellar.north+cellar.south)/2,depth=cellar.north-cellar.south;
		block(treadStone,east,top-0.103,north,width,0.206,depth);
		block(timber,east-width/2+0.029,top+0.001,north,0.027,0.003,depth-0.048);
		floors.push({east,north,halfWidth:width/2,halfDepth:depth/2,top});
	}
	// Square ends house the turned shafts in the tread and handrail.
	const spindle=new T.LatheGeometry([
		[0.018,0],[0.018,0.12],[0.025,0.14],[0.025,0.16],[0.014,0.18],
		[0.021,0.205],[0.029,0.27],[0.024,0.32],[0.014,0.38],[0.02,0.4],
		[0.02,0.43],[0.013,0.45],[0.011,0.67],[0.016,0.745],[0.023,0.76],
		[0.024,0.79],[0.015,0.81],[0.018,0.85],[0.018,1],
	].map(([r,y])=>new T.Vector2(r,y)),10);
	const finial=new T.SphereGeometry(0.052,12,8);
	function baluster(material:T.Material,x:number,z:number,base:number,top:number) {
		const shaft=new T.Mesh(spindle,material);
		shaft.position.set(-x,base,z);
		shaft.scale.y=top-base;
		fabric.add(shaft);
		for(const y of [base+0.055,top-0.055])
			block(material,x,y,z,0.041,0.112,0.041);
	}
	function newel(material:T.Material,x:number,z:number,base:number,top:number) {
		block(material,x,(base+top)/2,z,0.091,top-base,0.091);
		for(const [y,w,h] of [[base+0.084,0.116,0.169],[base+0.185,0.127,0.036],
			[top-0.109,0.11,0.026],[top,0.116,0.081],[top+0.049,0.143,0.022],
			[top+0.073,0.116,0.03],[top+0.094,0.073,0.019]] as const)
			block(material,x,y,z,w,h,w);
		const ball=new T.Mesh(finial,material);
		ball.position.set(-x,top+0.142,z);
		fabric.add(ball);
	}
	// The service range has no full upper floor. Climb back towards
	// the ridge where there is standing room over the kitchen passage.
	const {west:left,east:right,south:front,going:tread,loft,steps}=backStair;
	const edge=front+1.68, centre=right-0.84, riseBack=loft/steps;
	floor((left+right)/2,loft-0.085,front+0.88,right-left-0.16,0.17,1.6);
	// Set both joints from the same pitch line as the turned shafts.
	const railHeight=(at:number)=>loft+0.92-(at-edge)*riseBack/tread;
	const head=edge-0.045, foot=edge+(steps-1.5)*tread;
	const nosing=new T.MeshStandardMaterial({color:0xaf855e,roughness:0.53});
	// Housed strings. Plumb-cut the head into the landing, scribe the
	// lower end to the floor and enclose the backs of the risers.
	const run=(steps-1)*tread, pitch=Math.atan2(riseBack,tread);
	const string=new T.Shape();
	string.moveTo(-0.032,loft);
	string.lineTo(0,loft+0.028);
	string.lineTo(run,riseBack+0.028);
	string.lineTo(run,0);
	string.lineTo((loft-0.424)*tread/riseBack,0);
	string.lineTo(-0.032,loft-0.424);
	string.closePath();
	const sideBoard=new T.ExtrudeGeometry(string,{depth:0.071,bevelEnabled:false});
	for(const sign of [-1,1]) {
		const cheek=new T.Mesh(sideBoard,timber);
		cheek.rotation.y=-Math.PI/2;
		cheek.position.set(-centre-sign*0.578+0.0355,0,edge);
		fabric.add(cheek);
		block(field,centre+sign*0.578,(loft+riseBack)/2+0.025,edge+run/2,
			0.082,0.026,Math.hypot(run,loft-riseBack)).rotation.x=pitch;
	}
	const lining=(loft-0.395)*tread/riseBack;
	block(plaster,centre,(loft-0.395)/2,edge+lining/2,
		1.094,0.031,Math.hypot(lining,loft-0.395)).rotation.x=pitch;
	block(timber,centre,loft-0.206,edge-0.027,1.214,0.414,0.066);
	block(timber,centre,riseBack/2,edge+run-0.016,1.115,riseBack,0.032);
	for(let i=1;i<steps;i++) {
		const at=edge+(i-0.5)*tread, top=loft-i*riseBack;
		floor(centre,top-riseBack/2,at,1.12,riseBack,tread,0.002);
		block(nosing,centre,top-0.013,at+tread/2-0.007,1.12,0.03,0.046);
		const hand=railHeight(at);
		if(i===steps-1) newel(timber,centre-0.53,at,top,hand);
		else {
			baluster(timber,centre-0.53,at,top,hand);
			const next=at+tread*0.44;
			baluster(timber,centre-0.53,next,top,railHeight(next));
		}
	}
	block(timber,centre-0.53,railHeight((head+foot)/2),(head+foot)/2,
		0.078,0.072,Math.hypot(foot-head,railHeight(head)-railHeight(foot))).rotation.x=Math.atan(riseBack/tread);
	for(let j=0;j<=12;j++) baluster(timber,left+0.14+j*0.115,edge-0.045,loft,loft+0.92);
	newel(timber,centre-0.53,head,loft,railHeight(head));
	block(timber,left+0.85,loft+0.92,edge-0.045,1.54,0.072,0.077);
	// Close the sides of the loft beneath the service ridge.
	for(const side of [left,right]) block(plaster,side,3.945,front+0.84,0.14,1.91,1.68);
	block(plaster,(left+right)/2,3.945,front,right-left,1.91,0.14);
	block(plaster,(left+right)/2,4.93,front+0.84,right-left,0.08,1.68);
	// Carry the loft soffit down the roof pitch, keeping the full
	// standing height above each tread. Close the two cheek walls.
	const drop=1.96, soffitRun=2.93;
	block(plaster,(left+right)/2,4.93-drop/2,edge+soffitRun/2,right-left,0.102,Math.hypot(soffitRun,drop)+0.05)
		.rotation.x=Math.atan2(drop,soffitRun);
	for(const x of [left,right]) {
		for(let i=0;i<16;i++) {
			const h=drop*(1-i/16);
			block(plaster,x,2.94+h/2,edge+(i+0.5)*soffitRun/16,0.138,h,soffitRun/16);
		}
	}
	block(plaster,(left+right)/2,2.96,(edge+soffitRun+backStair.north)/2,
		right-left,0.098,backStair.north-edge-soffitRun+0.028);
	// Transverse segmental arches at the ends of the entrance gallery.
	// The undercurve springs above the door heads and clears the runner.
	const sandstone=new T.MeshStandardMaterial({color:0xb79b72});
	for(const east of [10.36,27.36]) {
		for(const side of [-1,1]) {
			const n=passage+2+side*1.82;
			for(let j=0;j<8;j++) {
				block(j%3===2 ? timber : sandstone,east,0.135+0.269*j,n,0.45,0.265,0.218);
				block(sandstone,east,0.135+0.269*j,n,0.47+0.009*Math.cos(j*7),0.259,0.231);
			}
			block(sandstone,east,2.16,n,0.55,0.104,0.295);
			block(timber,east,0.105,n,0.49,0.21,0.262);
		}
		for(let j=-9;j<=9;j++) {
			const angle=j*0.072;
			const foot=2.92*Math.cos(angle)-0.095;
			const centre=passage+2+2.92*Math.sin(angle);
			block(plaster,east,(foot+storey)/2,centre,0.365,storey-foot,0.211);
			block(timber,east,2.792*Math.cos(angle)-0.112,passage+2+2.792*Math.sin(angle),
				0.482,0.048,0.203).rotation.x=angle;
			block(sandstone,east,2.92*Math.cos(angle)-0.112,passage+2+2.92*Math.sin(angle),
				0.456,j===0 ? 0.321 : 0.263,0.212).rotation.x=angle;
		}
	}
	// Exposed purlins follow the same slope as the plaster.
	for(let j=1;j<5;j++) block(timber,(left+right)/2,4.855-j*drop/5,edge+j*soffitRun/5,
		right-left-0.14,0.083,0.101).rotation.x=Math.atan2(drop,soffitRun);
	// Start from the garden lobby. Two quarter landings bring the
	// visitor round to the gallery looking into the hall.
	function principalStair() {
		const joinery=new T.MeshStandardMaterial({roughness:0.36,color:0x744024,map:walnut ?? null});
		const {west,width,cross,foot,turn,lower,middle,upper}=mainStair;
		const east=west+2*width+cross, end=turn+width;
		const rise=storey/(lower+middle+upper);
		const oak=new T.MeshStandardMaterial({color:walnut ? 0xaf805e : 0x623824,map:walnut ?? null,roughness:0.43});
		const edge=new T.MeshStandardMaterial({color:0x996849,map:walnut ?? null,roughness:0.33});
		for(const finish of [oak,edge,joinery]) {
			finish.customProgramCacheKey=()=>'stair-french-polish';
			finish.onBeforeCompile=shader=>{
				shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>',`
					#include <uv_vertex>
					#if defined(USE_MAP) && defined(USE_INSTANCING)
						vec3 dim=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
						vec3 p=position*dim;
						vec2 cut=dim.y>max(dim.x,dim.z) ? vec2(p.y,p.x+p.z) :
							dim.x>dim.z ? vec2(p.x,p.y+p.z) : vec2(p.z,p.y+p.x);
						vMapUv=cut*vec2(0.82,2.9)+fract(instanceMatrix[3].xz*vec2(7.3,5.2));
					#endif
				`);
			};
		}
		function platform(w:number,e:number,s:number,n:number,top:number) {
			floor((w+e)/2,top-0.09,(s+n)/2,e-w,0.18,n-s,0.012);
			block(plaster,(w+e)/2,top-0.21,(s+n)/2,e-w,0.06,n-s);
		}
		// Return the stair strings round both quarter landings.
		for(const [x,y] of [[west+width/2,lower*rise],[east-width/2,(lower+middle)*rise]] as const) {
			block(joinery,x,(y-0.24)/2,turn+width/2,width-0.035,y-0.24,width-0.035);
			{
				const u=x+(x<west+width ? -1 : 1)*(width/2-0.053);
				for(let j=1;j<9;j++) baluster(oak,u,turn+width*j/9,y,y+0.91);
				for(const h of [0.053,0.91]) block(oak,u,y+h,turn+width/2,0.071,0.072,width);
				newel(oak,u,end-0.046,y,y+0.91);
			}
		}
		platform(west,west+width,turn,end,lower*rise);
		platform(east-width,east,turn,end,(lower+middle)*rise);
		platform(stair[1]+0.07,east,stair[2]+0.14,foot,storey);
		platform(east,stair[3]-0.07,stair[2]+0.14,passage-0.07,storey);
		platform(stair[1]+0.07,east,end,passage-0.07,storey);
		function flight(x:number,z:number,dx:number,dz:number,start:number,count:number,length:number) {
			const going=length/(count-1);
			for(let i=0;i<count-1;i++) {
				const u=x+dx*(i+0.5)*going,v=z+dz*(i+0.5)*going,h=rise*(start+i+1);
				floor(u,h-rise/2,v,dx ? going : width,rise,dz ? going : width,0.012);
				block(edge,u-dx*going/2,h-0.022,v-dz*going/2,dx ? 0.045 : width,0.042,dz ? 0.045 : width);
				// Close the underside and string the treads together.
				block(timber,u,(h-rise)/2,v,dx ? going : width-0.035,Math.max(0.001,h-rise),dz ? going : width-0.035);
			}
			for(const sign of [-1,1]) {
				const u=x+dz*sign*(width/2-0.053),v=z-dx*sign*(width/2-0.053);
				const slope=rise/going;
				const length3D=Math.hypot(length,(count-1)*rise);
				for(let i=0;i<=3*(count-1);i++) {
					const at=i*going/3,post=i===0 || i===3*(count-1);
					const top=(start+1)*rise+at*slope+0.91;
					const base=(start+1+Math.floor(i/3))*rise;
					const bx=u+dx*at,bz=v+dz*at;
					if(post) newel(oak,bx,bz,base,top);
					else baluster(oak,bx,bz,base,top);
				}
				// Moulding follows the pitch, including the rail's underside.
				for(const [lift,breadth,height] of [[-0.036,0.078,0.018],[0,0.064,0.056],[0.031,0.095,0.021],[0.047,0.072,0.016]] as const) {
					const rail=block(oak,u+dx*length/2,(start+(count+1)/2)*rise+0.91+lift,v+dz*length/2,
						dx ? length3D : breadth,height,dz ? length3D : breadth);
					rail.rotation.x=-dz*Math.atan(slope);
					rail.rotation.z=-dx*Math.atan(slope);
				}
			}
		}
		flight(west+width/2,foot,0,1,0,lower,turn-foot);
		flight(west+width,turn+width/2,1,0,lower,middle,cross);
		flight(east-width/2,turn,0,-1,lower+middle,upper,turn-foot);
		// Panel the back beneath the turns and guard the gallery edges.
		block(joinery,(west+east)/2,1.47,end+0.046,east-west,2.94,0.092);
		for(let i=1;i<6;i++) block(edge,west+(east-west)*i/6,1.975,end-0.009,0.049,1.911,0.037);
		for(const h of [2.184,2.876]) block(oak,(west+east)/2,h,end-0.016,east-west,0.057,0.051);
		// Under-stair press, panelled to match the strings.
		const mid=(west+east)/2;
		block(joinery,mid,2.191,(foot+turn)/2,cross,0.162,turn-foot);
		const press=bootPress(cross,{oak,joinery,edge,timber,brass:doorBrass},unit,knob);
		for(const item of [...press.children]) {
			item.position.x-=mid;
			item.position.z+=foot;
			fabric.add(item);
		}
		// Ramped panelling closes the narrow well to the underside of the cross flight.
		for(const side of [-1,1])
			block(oak,mid+side*(cross/2-0.03),1.02,(foot+turn)/2,0.06,2.04,turn-foot);
		for(let i=0;i<5;i++) {
			const z=foot+0.338+i*0.65;
			block(oak,east+0.016,0.898,z,0.042,1.673,0.614);
			block(joinery,east+0.043,0.898,z,0.019,1.452,0.506);
			for(const side of [-1,1]) {
				block(edge,east+0.06,0.898,z+side*0.253,0.032,1.49,0.034);
				block(edge,east+0.06,0.898+side*0.732,z,0.032,0.031,0.472);
			}
		}
		for(const [x,z,w,d] of [[(west+east)/2,end,east-west,0], [east,(foot+end)/2,0,end-foot],
			[west+(width+cross)/2,foot,width+cross,0]] as const) {
			const count=Math.ceil((w+d)/0.125);
			for(let i=0;i<=count;i++) {
				const t=i/count-0.5;
				if(i===0 || i===count) {
					if(!d || i===0) newel(oak,x+w*t,z+d*t,storey,storey+0.99);
				} else baluster(oak,x+w*t,z+d*t,storey,storey+0.99);
			}
			block(oak,x,storey+0.99,z,w || 0.069,0.075,d || 0.069);
			block(edge,x,storey+1.024,z,w || 0.098,0.024,d || 0.098);
			block(oak,x,storey+1.043,z,w || 0.077,0.016,d || 0.077);
			block(oak,x,storey+0.037,z,w || 0.078,0.074,d || 0.078);
		}
	}
	principalStair();
	// Return the landing ceiling around the stair opening rather than
	// leaving the entire width of the corridor open to the tiled roof.
	const cutWest=tower.east-0.8,cutEast=tower.east+attic.width/2+attic.going*attic.rises;
	const lip=attic.north+attic.width/2+0.12;
	block(plaster,(cutEast+cutWest)/2,storey+2.64,(lip+15.94)/2,cutEast-cutWest,0.1,15.94-lip);
	block(plaster,(cutEast+cutWest)/2,storey+2.92,lip,cutEast-cutWest,0.55,0.062);
	// Ascend west along the landing, then turn south above the hall ceiling.
	const { floor:atticHeight, going, rises, width: flightWidth } = attic;
	const top = tower.east+flightWidth/2;
	// House the attic treads on a continuous raking soffit with beaded strings.
	const slope=Math.atan2(atticHeight-storey,rises*going);
	const rake=(rises-1)*going/Math.cos(slope);
	const midFlight=top+(rises-1)*going/2;
	for(const side of [-1,0,1]) {
		const z=attic.north+side*(flightWidth/2-0.044);
		block(side ? timber : plaster,midFlight,(atticHeight+storey)/2-(side ? 0.165 : 0.276),
			z,rake-0.04,side ? 0.307 : 0.067,side ? 0.101 : flightWidth-0.13).rotation.z=slope;
		if(side) block(field,midFlight,(atticHeight+storey)/2-0.246,z+side*0.053,
			rake-0.12,0.043,0.02).rotation.z=slope;
	}
	for(let i=1;i<rises;i++) {
		const y=atticHeight-i*(atticHeight-storey)/rises;
		const x=top+(i-0.5)*going;
		floor(x,y-0.09,attic.north,going,0.18,flightWidth,0.001);
		for(const side of [-1,1]){
			const z=attic.north+side*(flightWidth/2-0.03);
			block(timber,x,y+0.46,z,0.035,0.92,0.035);
			if(i===1) {
				const climb=atticHeight-storey;
				const run=rises*going;
				block(timber,top+run/2-going/2,atticHeight+0.92-climb/2,z,
					(rises-2)*Math.hypot(run,climb)/rises+0.11,0.065,0.07).rotation.z=Math.atan(climb/run);
			}
		}
	}
	const end=bath.south;
	roomDoor(axis,end,atticHeight,-1,1,false,'Attic / Bath Room');
	for(const side of [-1,1]) block(plaster,axis+0.905*side,atticHeight+1.22,end-0.07,0.79,2.44,0.14);
	block(plaster,axis,atticHeight+2.33,end-0.07,1.02,0.22,0.14);
	// Line the occupied side of the drum. Its exterior masonry has outward
	// normals, and the roof tiles stop at the outer face of the wall.
	const chamberRadius=tower.radius-0.16;
	const halfOpening=Math.asin(flightWidth/(2*chamberRadius));
	const join=tower.north+chamberRadius*Math.cos(halfOpening);
	const height=tower.deck-atticHeight;
	const lime=plaster.clone();
	lime.side=T.BackSide;
	const dado=timber.clone();
	dado.side=T.BackSide;
	function ring(material:T.Material,radius:number,bottom:number,top:number,opening:number) {
		const shape=new T.CylinderGeometry(radius,radius,top-bottom,64,1,true,opening,2*Math.PI-2*opening);
		const wall=new T.Mesh(shape,material);
		wall.position.set(-tower.east,(top+bottom)/2,tower.north);
		wall.receiveShadow=true;
		fabric.add(wall);
	}
	ring(lime,chamberRadius,atticHeight,tower.deck,halfOpening);
	ring(dado,chamberRadius-0.025,atticHeight,atticHeight+0.14,halfOpening);
	ring(dado,chamberRadius-0.018,atticHeight+0.89,atticHeight+0.95,halfOpening);
	// Matchboard follows the drum in narrow staves under the chair rail.
	const boardsAround=52,arc=2*Math.PI-2*halfOpening,staveAngle=arc/boardsAround;
	const boardRadius=chamberRadius-0.016;
	for(let i=0;i<boardsAround;i++) {
		const a=halfOpening+(i+0.5)*staveAngle;
		const x=tower.east-boardRadius*Math.sin(a),z=tower.north+boardRadius*Math.cos(a);
		block(doorOak,x,atticHeight+0.504,z,2*boardRadius*Math.tan(staveAngle/2)-0.004,0.768,0.031).rotation.y=a;
	}
	// A continuous handrail runs along the west return from the door
	// towards the ladder. Leave the entry throat and the rungs clear.
	const railRadius=chamberRadius-0.102;
	const railCentre=new T.Vector3(-tower.east,atticHeight+0.99,tower.north);
	const railPath=new T.CatmullRomCurve3(Array.from({length:14},(_,i)=>{
		const a=halfOpening+0.04+i*1.15/13;
		return railCentre.clone().add(new T.Vector3(railRadius*Math.sin(a),0,railRadius*Math.cos(a)));
	}));
	const rail=new T.Mesh(new T.TubeGeometry(railPath,32,0.025,12,false),doorOak);
	fabric.add(rail);
	for(const t of [0,0.33,0.66,1]) {
		const point=railPath.getPoint(t);
		const a=Math.atan2(point.x-railCentre.x,point.z-railCentre.z);
		block(brass,-point.x-0.035*Math.sin(a),point.y-0.031,point.z+0.035*Math.cos(a),
			0.022,0.035,0.13).rotation.y=a;
	}
	const chart=polarChart(doorOak);
	const chartAngle=2.88;
	chart.board.position.set(-tower.east+(chamberRadius-0.072)*Math.sin(chartAngle),
		atticHeight+1.62,tower.north+(chamberRadius-0.072)*Math.cos(chartAngle));
	chart.board.rotation.y=chartAngle+Math.PI;
	fabric.add(chart.board);
	const lintel=atticHeight+attic.headroom;
	const throat=new T.Mesh(new T.CylinderGeometry(chamberRadius,chamberRadius,tower.deck-lintel,12,1,true,-halfOpening,2*halfOpening),lime);
	throat.position.set(-tower.east,(tower.deck+lintel)/2,tower.north);
	fabric.add(throat);
	for(const side of [-1,1]) block(timber,tower.east+side*(flightWidth/2+0.014),atticHeight+attic.headroom/2,join,0.072,attic.headroom,0.25);
	block(timber,tower.east,lintel+0.048,join,flightWidth+0.10,0.096,0.25);
	const deckBoard=new T.Mesh(new T.CylinderGeometry(chamberRadius+0.005,chamberRadius+0.005,0.12,64),boards);
	deckBoard.position.set(-tower.east,atticHeight-0.06,tower.north);
	deckBoard.receiveShadow=true;
	fabric.add(deckBoard);
	// Clip the walkway end to the chord of the circular landing. A timber
	// threshold covers the small segment between the curve and the chord.
	// Hooded brass bulkheads light the rungs from below the observer's
	// sight line. Conduit enters through the same masonry as the backplate.
	const ironCase=new T.MeshStandardMaterial({color:0x39382c,roughness:0.48,metalness:0.56});
	const opal=new T.MeshStandardMaterial({color:0xffdfad,emissive:0xffb06c,emissiveIntensity:0.74,roughness:0.31});
	const roofPower={value:1};
	fabric.userData.roofPower=roofPower;
	const stairLamp=roofLamps[1]!;
	circuitSwitch({dark:field,brass,black:ironCase},fabric,
		[-stairLamp.east+.13,attic.floor+1.19,stairLamp.north-.24],-Math.PI/2,'roof','Attic stair light switch',on=>{
			roofPower.value=on ? 1 : 0;
			opal.emissiveIntensity=.74*roofPower.value;
		});
	for(const lamp of roofLamps) {
		const fitting=new T.Group();
		fitting.userData.lampHousing=true;
		fitting.position.set(-lamp.east,lamp.height,lamp.north);
		fitting.rotation.y=lamp.angle;
		fabric.add(fitting);
		function fittingPart(geometry:T.BufferGeometry,material:T.Material,y:number,z:number) {
			const mesh=new T.Mesh(geometry,material);
			mesh.position.set(0,y,z);
			fitting.add(mesh);
			return mesh;
		}
		const glass=new T.SphereGeometry(1,24,16);
		fittingPart(glass,ironCase,0,-0.075).scale.set(0.093,0.146,0.08);
		fittingPart(glass,opal,0,-0.021).scale.set(0.069,0.111,0.054);
		fittingPart(glass,brass,0.084,-0.025).scale.set(0.089,0.053,0.081);
		for(const y of [-0.046,0.019]) fittingPart(new T.TorusGeometry(0.064,0.005,6,32),brass,y,-0.024).rotation.x=Math.PI/2;
		for(const x of [-0.038,0.038]) {
			const guard=fittingPart(new T.CylinderGeometry(0.004,0.004,0.164,8),brass,-0.012,0.022);
			guard.position.x=x;
		}
	}
	const atticCeiling=atticHeight+attic.headroom;
	// Low painted matchboarding protects the narrow roof passage from
	// baskets and luggage. The limewashed upper field lends it borrowed light.
	const atticBoards=soundsLike(new T.MeshStandardMaterial({color:0x99a394,roughness:.54}),'wood');
	for(const side of [-1,1]) {
		const east=tower.east+side*(flightWidth/2+0.045);
		// The top tread meets the east side. Keep the full stair width open.
		const spans:readonly (readonly [number,number])[]=side<0 ? [[join,end]] : [[join,attic.north-flightWidth/2],[attic.north+flightWidth/2,end]];
		for(const [from,to] of spans) {
			const length=to-from,middle=(to+from)/2;
			block(plaster,east,(atticHeight+atticCeiling)/2,middle,0.09,attic.headroom,length);
			const count=Math.ceil(length/.115), pitch=length/count;
			for(let i=0;i<count;i++)
				block(atticBoards,east-side*.05,atticHeight+.45,from+(i+.5)*pitch,.014,.85,pitch-.002);
			block(atticBoards,east-side*.057,atticHeight+.887,middle,.035,.034,length);
			block(timber,east-side*0.061,atticHeight+0.071,middle,0.03,0.142,length);
		}
	}
	block(plaster,tower.east,atticCeiling+0.037,(join+end)/2,flightWidth+0.18,0.074,end-join);
	for(let north=join+0.25;north<end;north+=1.32)
		block(timber,tower.east,atticCeiling-0.039,north,flightWidth+0.09,0.078,0.105);
	floor(tower.east,atticHeight-0.072,(end+join)/2,flightWidth,0.14,end-join,0.007);
	block(timber,tower.east,atticHeight+0.006,join+0.035,flightWidth,0.012,0.21);
	floor(tower.east,atticHeight-0.07,(bath.north+bath.south)/2,bath.east-bath.west,0.14,bath.north-bath.south,0.001);
	const soffit=new T.Mesh(new T.CylinderGeometry(chamberRadius,chamberRadius,0.08,64),timber);
	soffit.position.set(-tower.east,tower.deck-0.105,tower.north);
	fabric.add(soffit);
	// Closed underside of the same trap whose hinges are visible on the observing floor.
	function access(part:T.Mesh) {
		part.userData.action='upstairs';
		part.userData.destination='Observatory';
		return part;
	}
	access(block(field,tower.east-1.48,tower.deck-0.162,tower.north,0.96,0.034,1.24)).name='Observatory hatch underside';
	for(const side of [-1,1]) access(block(timber,tower.east-1.48+side*0.37,tower.deck-0.196,tower.north,0.077,0.039,1.18));
	// Rebated oak lining and ledged planks articulate the trap from below.
	for(const side of [-1,1]) {
		access(block(doorOak,tower.east-1.48+side*0.502,tower.deck-0.169,tower.north,0.039,0.057,1.318));
		access(block(doorOak,tower.east-1.48,tower.deck-0.169,tower.north+side*0.639,0.965,0.057,0.038));
	}
	for(let i=-2;i<=2;i++)
		access(block(doorOak,tower.east-1.48,tower.deck-0.182,tower.north+i*0.244,0.94,0.013,0.241));
	function ladder(y:number,z:number,w:number,h:number,d:number) {
		access(block(timber,tower.east-1.78,y,z,w,h,d));
	}
	for(const side of [-1,1]) ladder(atticHeight+height/2,tower.north+side*0.28,0.075,height,0.055);
	for(let i=1;i<10;i++) ladder(atticHeight+i*height/10,tower.north,0.08,0.04,0.52);
	finish(fabric,unit);
	const grates=houseGrates();
	const furnish=furnishHouse(fabric,grates,walnut,windows);
	// Three normally propagates the scene transform through every room
	// even while the entire furnished interior is hidden. Initialise once,
	// then catch up on the first frame in which the interior is visible.
	const propagate=fabric.updateMatrixWorld;
	let initialized=false,skipped=false;
	fabric.updateMatrixWorld=function(force) {
		if(initialized && !this.visible) {
			skipped=true;
			return;
		}
		propagate.call(this,force || skipped);
		initialized=true;
		skipped=false;
	};
	return Object.assign(fabric,{fires:grates.fires,floorAt,weaveCarpets(prints?:Parameters<typeof furnish>[0]) { chart.print(); furnish(prints); }});
}
