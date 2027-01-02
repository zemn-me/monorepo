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
import { floorMaterialAt, type RugFootprint, masonryDepth, partitionThickness } from './room-dimensions.js';
import * as T from 'three';
import { loft as roofPlan, loftLights, loftHead, secondFloor, occupiedFloors, floorBase, type HouseWindow, wallPlate, openCourt, yardStore, courtLevel, cellarStair, hallChimney, axis, hallBay, backStair, eastWing, wingWidth, gardenFront, hallWidth, passage, passageRise, mainStair, stairCrossHead, balconyRunner, stairRise, stairBalconyHeight, landingThickness, soffitThickness, attic, bath, houseOrigin, groundFloor, partitions, storey, tower } from './country-house-plan.js';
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
	// The entrance passage has two rows of herringbone brick panels divided
	// by freestone bands. Both finishes share one level walking surface.
	function passagePaving(length:number,width:number) {
		const paving=new T.MeshStandardMaterial({color:0xffffff,roughness:.79});
		soundsLike(paving,'stone');
		paving.customProgramCacheKey=()=>'passage-paving';
		paving.onBeforeCompile=shader=>{
			shader.uniforms.pavingSize={value:new T.Vector2(length,width)};
			shader.vertexShader='uniform vec2 pavingSize; varying vec2 pavingPoint;\n'+shader.vertexShader.replace(
				'#include <begin_vertex>','#include <begin_vertex>\n pavingPoint=uv*pavingSize;');
			shader.fragmentShader='uniform vec2 pavingSize; varying vec2 pavingPoint;\n'+shader.fragmentShader.replace(
				'#include <color_fragment>', `
				#include <color_fragment>
				vec2 pitch=pavingSize/vec2(floor(pavingSize.x/1.82+.5),2.);
				vec2 band=abs(fract(pavingPoint/pitch+.5)-.5)*pitch;
				vec2 fw=max(fwidth(pavingPoint),vec2(.0001));
				vec2 inside=smoothstep(vec2(.115)-fw,vec2(.115)+fw,band);
				vec2 brick=vec2(pavingPoint.x+pavingPoint.y,pavingPoint.y-pavingPoint.x)*(.707107/.065);
				vec2 cell=floor(brick), inCell=fract(brick);
				float phase=mod(cell.x-cell.y,6.);
				bool horizontal=phase<3.;
				vec2 brickUV=horizontal ? vec2(phase+inCell.x,inCell.y) : vec2(5.-phase+inCell.y,inCell.x);
				vec2 edge=min(brickUV,vec2(3.,1.)-brickUV);
				vec2 aa=max(horizontal ? fwidth(brick) : fwidth(brick).yx,vec2(.001));
				vec2 joint=smoothstep(vec2(.024)-aa*.5,vec2(.024)+aa*.5,edge);
				vec2 origin=horizontal ? cell-vec2(phase,0.) : cell-vec2(0.,5.-phase);
				float kiln=fract(sin(dot(mod(origin,251.),vec2(19.13,37.17)))*4375.31);
				vec3 clay=mix(vec3(.154,.064,.033),vec3(.345,.158,.077),kiln);
				vec3 panel=mix(vec3(.29,.218,.149),clay,joint.x*joint.y);
				float bedding=sin(dot(pavingPoint,vec2(3.7,8.5))+.7*sin(3.*pavingPoint.y));
				diffuseColor.rgb*=mix(vec3(.51,.418,.301)*(.97+.03*bedding),panel,inside.x*inside.y);
				`);
		};
		return paving;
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
	const plateGeometry=new T.BoxGeometry(.34,.09,.004);
	const plateSpacer=new T.CylinderGeometry(.007,.007,.011,12);
	const inscriptionGeometry=new T.PlaneGeometry(.34,.09);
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
		const undercut=leaf.userData.washroom ? .01 : 0;
		for(const u of [0.0575,1.0065]) board(doorOak,u,1.11+undercut/2,0,0.115,2.194-undercut,0.041);
		for(const [y,h] of [[0.119,0.212],[1.079,0.128],[2.088,0.238]] as const)
			board(doorOak,0.532,y+(y<.2 ? undercut/2 : 0),0,0.834,h-(y<.2 ? undercut : 0),0.041);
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
			// Each 2 mm leaf is mortised 1.2 mm into the timber.
			// This leaves 0.4 mm between brass faces in the 2 mm reveal.
			const proud=.0008, thickness=.002;
			const inset=thickness/2-proud;
			board(doorBrass,inset,y,0,thickness,.09,.038);
			const fixedPlate=new T.Mesh(unit,doorBrass);
			const [x,z]=point(-.002-inset,0);
			fixedPlate.position.copy(leaf.position).add(new T.Vector3(x,y,z));
			fixedPlate.scale.set(vertical ? .038 : thickness,.09,vertical ? thickness : .038);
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
		// Washroom entrances face the passage to their south.
		// Brass spacers under the screws bridge the 16 mm fields and clear the 26 mm beads.
		if(name==='Corridor / Lavatory' || name.endsWith(' / Attic en suite') || leaf.userData.washroom) {
			const [x,z]=point(.532,-.029);
			const plate=new T.Mesh(plateGeometry,doorBrass);
			plate.name='Bathroom door plate';
			plate.position.set(x,1.556,z);
			for(const side of [-1,1]) {
				const spacer=new T.Mesh(plateSpacer,doorBrass);
				spacer.rotation.x=Math.PI/2;
				spacer.position.set(side*.156,0,.0075);
				plate.add(spacer);
			}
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
		// Each length takes a different cut from the same grain used for the study.
		// World coordinates keep the boards continuous across the faceted bay.
		shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>', `
			vec3 floorPos=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
			vec2 course=floorPos.xz*vec2(5.6,0.47);
			course.y+=fract(floor(course.x)*0.38197);
			#ifdef USE_MAP
				vec2 cut=fract(floor(course)*vec2(.618,.381));
				vec2 grainUv=floorPos.zx*vec2(.57,.78);
				diffuseColor*=textureGrad(map,grainUv+cut,dFdx(grainUv),dFdy(grainUv));
			#endif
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
	function floor(east:number,y:number,north:number,w:number,h:number,d:number,gap=0,finish:T.Material=boards) {
		block(finish,east,y,north,w,h,d);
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
		// Weaver fig. 52. The two outer openings are doors. The one between
		// them is a balustraded light through the screen beneath the landing.
		const line=stair[3], south=mainStair.screenDoor, north=10;
		const centre=(south+north)/2, railStart=centre-1.18, railEnd=centre+1.18;
		const landing=stairBalconyHeight, hand=landing+1.01;
		const ironwork=new T.MeshStandardMaterial({roughness:.42,metalness:.46,color:0x322e29});
		const mortar=new T.MeshStandardMaterial({color:0x8b7f6e});
		const ashlar=limestone(0xc6b69b), pale=limestone(0xd5c7ae);
		function course(bottom:number,top:number,a:number,b:number,row:number) {
			// Full-depth dressed blocks and thin continuous mortar beds can be
			// seen from the stair side as well as through the ground-floor arcade.
			block(mortar,line,(bottom+top)/2,(a+b)/2,.267,top-bottom,b-a);
			let left=a;
			while(left<b-0.006) {
				const right=Math.min(b,left+(left===a && row%2 ? .42 : .84));
				block((row+Math.floor(left*6))%5 ? ashlar : pale,line,(bottom+top)/2,(left+right)/2,
					.283+(row%3)*.002,top-bottom-.005,right-left-.005);
				left=right;
			}
		}
		const sill=.82, lintel=1.94, doorHead=2.19;
		for(const [row,[bottom,top]] of ([[0,.29],[.29,.56],[.56,sill],[sill,1.1],[1.1,1.37],
			[1.37,1.65],[1.65,lintel],[lintel,doorHead],[doorHead,landing]] as const).entries()) {
			if(bottom>=doorHead) course(bottom,top,gardenFront,passage,row);
			else {
				course(bottom,top,gardenFront,south-.58,row);
				course(bottom,top,north+.58,passage,row);
				if(bottom>=sill && bottom<lintel) {
					course(bottom,top,south+.58,centre-.78,row);
					course(bottom,top,centre+.78,north-.58,row);
				} else course(bottom,top,south+.58,north-.58,row);
			}
		}
		const footing=.086;
		for(const [a,b] of [[gardenFront,railStart],[railEnd,passage]] as const) {
			for(let row=0;row<3;row++)
				course(landing+row*.30,landing+(row+1)*.30,a,b,row);
			block(pale,line,landing+.947,(a+b)/2,.34,.094,b-a+.012);
			block(ashlar,line,hand,(a+b)/2,.378,.032,b-a+.03);
		}
		block(pale,line,landing-footing/2,centre,.38,footing,railEnd-railStart+.02);
		for(const h of [.09,.95]) block(ironwork,line,landing+h,centre,.047,.032,railEnd-railStart);
		const bars=20;
		for(let j=0;j<=bars;j++) {
			const n=railStart+(railEnd-railStart)*j/bars;
			const post=j===0 || j===bars;
			const width=post ? .045 : .014;
			block(ironwork,line,landing+.515,n,width,.98,width);
			if(post) {
				block(ironwork,line,hand+.022,n,.064,.068,.064).rotation.y=Math.PI/4;
				// Forged C-scrolls are confined to the end panels of the
				// balustrade; the central bars leave the stair fully visible.
				for(const h of [.16,.85]) {
					const curl=new T.Mesh(new T.TorusGeometry(.062,.006,5,20,Math.PI*1.68),ironwork);
					curl.rotation.set(0,Math.PI/2,h<.5 ? Math.PI : 0,'YXZ');
					curl.position.set(-line,landing+h,n+(j===0 ? .072 : -.072));
					fabric.add(curl);
				}
			}
		}
		block(ironwork,line,hand,centre,.056,.032,railEnd-railStart);
		block(pale,line,sill+.025,centre,.365,.05,1.65);
		block(pale,line,lintel-.035,centre,.365,.07,1.65);
		const urn=new T.LatheGeometry([[.094,0],[.094,.06],[.062,.08],[.057,.15],
			[.091,.21],[.135,.29],[.14,.39],[.13,.47],[.09,.56],[.054,.64],
			[.045,.77],[.067,.82],[.067,.85],[.055,.88],[.083,.94],[.096,1]]
			.map(([r,h])=>new T.Vector2(r,h)),20);
		for(const n of [centre-.47,centre,centre+.47]) {
			const spindle=new T.Mesh(urn,pale);
			spindle.position.set(-line,sill+.05,n);
			spindle.scale.y=lintel-sill-.12;
			fabric.add(spindle);
		}
		for(const door of [south,north]) {
			for(const jamb of [door-.697,door+.697]) {
				for(let j=0;j<7;j++) block(j%3===1 ? pale : ashlar,line+.08,doorHead*(j+.5)/7,jamb,
					j%2 ? .255 : .281,doorHead/7-.005,j%2 ? .234 : .271);
			}
			block(pale,line+.08,doorHead+.092,door,.32,.184,1.79);
		}
		// The bay-side door alone carries a segmental pediment. Its key drops
		// across the horizontal bed of the lintel, as in the hall photograph.
		const radius=1.19, halfAngle=.91, spring=doorHead+.18-radius*Math.cos(halfAngle);
		for(let j=0;j<11;j++) {
			const a=Math.PI/2-halfAngle+2*halfAngle*j/11+.0015;
			const b=a+2*halfAngle/11-.003;
			const arch=new T.Shape();
			arch.absarc(0,0,radius+.132,a,b,false);
			arch.absarc(0,0,radius,b,a,true);
			arch.closePath();
			const stone=new T.Mesh(new T.ExtrudeGeometry(arch,{depth:.125,bevelEnabled:false,curveSegments:12}),j%3===0 ? pale : ashlar);
			stone.rotation.y=-Math.PI/2;
			stone.position.set(-line-.145,spring,south);
			fabric.add(stone);
		}
		for(const [r,t] of [[radius,.024],[radius+.134,.035]] as const) {
			const roll=new T.Mesh(new T.TorusGeometry(r,t,8,40,2*halfAngle),pale);
			roll.rotation.set(0,-Math.PI/2,Math.PI/2-halfAngle,'YXZ');
			roll.position.set(-line-.27,spring,south);
			fabric.add(roll);
		}
		block(pale,line+.19,doorHead+.094,south,.24,.29,.154);
	}
	stairOverlook();
	function hallChimneypiece() {
		// The landing opens onto a shallow balcony above the hearth.
		// The straight jambs flank the firebox and carry the corbels.
		const x=hallChimney.east, face=hallChimney.north-1.94;
		const dressed=limestone(0xb8a07e);
		const edge=limestone(0xd3bc98);
		const iron=new T.MeshStandardMaterial({roughness:0.5,color:0x252324});
		iron.userData.finish='metal';
		const soot=new T.MeshStandardMaterial({color:0x372e27});
		const clay=new T.MeshStandardMaterial({color:0x8e5037});
		block(soot,x,0.056,face+0.193,2.8,0.112,1.47).name='Great Hall hearth';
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
		// Carry the overmantel on masonry cheeks and lintels around the smoke throat.
		function throatCourse(material:T.Material,y:number,z:number,width:number,height:number,depth:number) {
			const boreWidth=.48,boreDepth=.24,centre=face+.43;
			for(const side of [-1,1]) block(material,x+side*(width+boreWidth)/4,y,z,(width-boreWidth)/2,height,depth);
			const front=z-depth/2,back=z+depth/2;
			for(const [a,b] of [[front,centre-boreDepth/2],[centre+boreDepth/2,back]] as const)
				block(material,x,y,(a+b)/2,boreWidth,height,b-a);
		}
		throatCourse(dressed,1.496,face+.416,2.635,.209,.954);
		throatCourse(edge,1.625,face+.354,2.781,.084,1.193);
		throatCourse(dressed,2.284,face+.496,1.86,1.236,.815);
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
	block(plaster,(stair[3]+eastWing)/2,storey-0.105,passage,eastWing-stair[3],0.21,0.14);
	for(const [a,b] of [[stair[3],hallChimney.east-0.55],[hallChimney.east+0.55,eastWing]] as const)
		block(plaster,(a+b)/2,storey+1.34,passage,b-a,2.72,0.14);
	block(plaster,hallChimney.east,storey+2.42,passage,1.1,0.56,0.14);
	for (const [level,plan] of occupiedFloors.entries()) {
		const base = floorBase(level);
		// Bed the deck in the middle of the masonry. A thin reveal is
		// insufficient for the depth buffer at orchard viewing distances.
		const runs=partitions(plan);
		function deck(w: number,s: number,e: number,n: number) {
			floor((w+e)/2,base-0.095,(s+n)/2,e-w,0.19,n-s,0.08);
		}
		for(const [name,w,s,e,n] of plan.rooms) {
			if(plan===secondFloor) {
				floor((w+e)/2,base-.07,(s+n)/2,e-w,.14,n-s);
				block(plaster,(w+e)/2,base+roofPlan.height+.04,(s+n)/2,e-w,.08,n-s);
				continue;
			}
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
				} else if(name==='Stair') {
					// Share the hall soffit's underside across the open gallery screen.
					block(plaster,(w+e)/2,wallPlate-.13,(s+n)/2,e-w,.1,n-s);
					// Finish the short step down to the west-wing and corridor ceilings.
					const lower=base+2.53,upper=wallPlate-.18;
					block(plaster,w,(lower+upper)/2,(s+n)/2,.09,upper-lower,n-s);
					block(plaster,(w+e)/2,(lower+upper)/2,n,e-w,upper-lower,.09);
				}
				else ceiling(w+inset,e,s,n);
			}
			if(level && ['Guest room','East bedroom','Dressing room','Nursery','Night nursery','Bedroom lobby','Bedroom washroom'].includes(name)) {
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
			if(name==='Corridor' || name==='Pantry lobby') {
				const length=e-w-.14,width=n-s-.14;
				floor((w+e)/2,-.095,(s+n)/2,length,.19,width,.08,passagePaving(length,width));
				// Shallow plaster soffit and a stepped cornice above the reveals.
				block(plaster,(w+e)/2,storey-.222,(s+n)/2,length,.062,width);
				const cornice=limestone(0xb8aa91);
				for(const sign of [-1,1]) for(const [drop,projection,height] of [[.275,.11,.06],[.324,.084,.038]] as const) {
					block(cornice,(w+e)/2,storey-drop,(s+n)/2+sign*(width-projection)/2,length,height,projection);
					block(cornice,(w+e)/2+sign*(length-projection)/2,storey-drop,(s+n)/2,projection,height,width-2*projection);
				}
				continue;
			}
			if(level && w>=hallWidth)
				block(plaster,(w+e)/2,base+2.69,(s+n)/2,e-w-.12,.09,n-s-.12);
			if(level && name==='Back landing') {
				// Go down two equal risers to the head of the kitchen stair.
				deck(w+.07,s+.07,e-.07,n-.40);
				floor((w+e)/2,(base+backStair.loft)/2-.09,n-.20,e-w-.14,.18,.40,.002);
				continue;
			}
			if(level && name==='Landing') {
				// Raised central corridor between the two wing landings. The
				// doorway above the porch has its own return to the lower sill.
				const west=mainStair.balconyEast+.10,east=eastWing-.10,going=.32;
				const strip=(a:number,b:number,near:number,far:number,rise:number)=>
					floor((a+b)/2,base+rise-.095,(near+far)/2,b-a,.19,far-near,.002);
				strip(w+.07,west,s+.07,n-.07,0);
				strip(east,e-.07,s+.07,n-.07,0);
				strip(west,west+going,s+.07,n-.07,passageRise/2);
				strip(east-going,east,s+.07,n-.07,passageRise/2);
				const lo=west+going,hi=east-going;
				strip(lo,hi,s+.07,n-going-.07,passageRise);
				strip(lo,axis-.65,n-going-.07,n-.07,passageRise);
				strip(axis+.65,hi,n-going-.07,n-.07,passageRise);
				strip(axis-.65,axis+.65,n-going-.07,n-.07,passageRise/2);
				continue;
			}
			if(openCourt(name) || (level && name==='Stair')) continue;
			const inset=.07,front=name==='Hall' ? s : s+inset;
			deck(w+inset,front,e-inset,n-inset);
			// Bridge only shared partitions. Extending the timber to an
			// exterior survey line puts it flush with the masonry outside.
			const bedY=base-.10;
			for(const {a,b,line,vertical,low,high} of runs) {
				if((name!==a && name!==b) || openCourt(a) || openCourt(b)) continue;
				if(vertical) {
					const edge=line===w ? w+inset/2 : e-inset/2;
					const start=Math.max(low,front), end=Math.min(high,n-inset);
					if(end>start) block(boards,edge,bedY,(start+end)/2,inset,.19,end-start);
				} else if(line===n || front>s) {
					const left=Math.max(low,w+inset), right=Math.min(high,e-inset);
					if(right>left) block(boards,(left+right)/2,bedY,line===n ? n-inset/2 : s+inset/2,right-left,.19,inset);
				}
			}
		}
		const passagePlinth=limestone(0xb7a991);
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
			if(vertical && (a==='Stair gallery' || b==='Stair gallery') && (a==='Stair' || b==='Stair')) {
				// The gallery meets the head of the south return. Close only
				// the remaining drop to the ascending flight below.
				const start=gardenFront+.14+mainStair.returnWidth,span=high-start;
				deck(line-.07,gardenFront+.14,line,start);
				block(timber,line,base+1.01,(start+high)/2,.064,.06,span);
				for(let i=0,count=Math.ceil(span/.125);i<=count;i++)
					block(timber,line,base+.5,start+span*i/count,.023,.988,.023);
				continue;
			}
			if(door!==undefined && (a==='Study' || b==='Study')) {
				// Bridge the reveal from the back of the 140 mm lined wall
				// to the passage boards on the far side of the partition.
				deck(door-0.51,line-masonryDepth+0.14,door+0.51,line+0.07);
			} else if(door!==undefined && plan!==secondFloor) {
				floor(vertical ? line : door,base-0.04,vertical ? door : line,
					vertical ? 0.14 : 1.02,0.08,vertical ? 1.02 : 0.14);
			}
			const neighbours=[a,b];
			function span(a: number,b: number,sill: number) {
				// Straight runs share an end plane, including the mouldings.
				// Only leave clearance where a run terminates at another wall.
				if(a===low && !runs.some(r=>r.vertical===vertical && r.line===line && r.high===low)) a+=0.008;
				if(b===high && !runs.some(r=>r.vertical===vertical && r.line===line && r.low===high)) b-=0.008;
				const mid = (a+b)/2, height = (plan===secondFloor ? roofPlan.height : storey-0.19)-sill;
				sightlines.wall(neighbours,level,vertical,line,a,b,base+sill,base+sill+height);
				block(plaster,vertical ? line : mid,base+sill+height/2,vertical ? mid : line,
					vertical ? partitionThickness : b-a,height,vertical ? b-a : partitionThickness);
				if(b-a<0.15 || (!level && line===passage && mid>stair[3] && mid<eastWing)) return;
				const inPassage=neighbours.includes('Corridor') || neighbours.includes('Pantry lobby');
				// Keep the adjoining room's timber profile on its own wall face.
				const passageSide=vertical ? (line===wingWidth ? 1 : -1) : (line===passage ? 1 : -1);
				const rail=(y:number,h:number,d:number)=>{
					const thickness=inPassage ? (d-partitionThickness)/2 : d;
					const at=inPassage ? line-passageSide*(partitionThickness+thickness)/2 : line;
					block(timber,vertical ? at : mid,base+y,vertical ? mid : at,vertical ? thickness : b-a,h,vertical ? b-a : thickness);
				};
				if(plan.stairWell && neighbours[1]===plan.stairWell[0]) {
					// Skirting belongs on the passage side only.
					const side=line===backStair.west ? -1 : 1;
					block(timber,line+side*.08,base+.083,mid,.02,.16,b-a);
					return;
				}
				if(inPassage && !sill) {
					const at=line+passageSide*(partitionThickness/2+.016);
					block(passagePlinth,vertical ? at : mid,.115,vertical ? mid : at,vertical ? .032 : b-a,.23,vertical ? b-a : .032);
				}
				const moulded=(mid<hallWidth && line<hallWidth) || neighbours.includes('Nursery');
				if(plan!==secondFloor && moulded && sill<2.447) rail(2.47,0.046,0.193);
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
				if(!level && !vertical && line===passage && (a==='Corridor' || b==='Corridor')) {
					// Dressed jambs stand outside the timber lining and the leaf's sweep.
					const dress=limestone(0xc5b59a);
					for(const side of [-1,1]) for(let course=0;course<5;course++)
						block(dress,door+side*.729,.223+course*.447,line+.091,.221,.443,.091);
					block(dress,door,2.348,line+.091,1.69,.215,.105);
					block(dress,door,2.478,line+.103,1.77,.045,.126);
				}
				const passages=['West attic landing','East attic landing','Landing','Book passage','Stair gallery','Stair','Corridor','Passage','Back stair','Service lobby','Stair lobby','Bedroom lobby','Back landing','East service lobby','East stair landing','Servants’ passage'];
				const serviceScreen=a==='Corridor' && b==='Pantry lobby';
				const circulation=(room:string)=>passages.includes(room) || room==='Pantry lobby';
				const fitted=serviceScreen || !(circulation(a) && circulation(b));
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
					const serviceBedroom=!vertical && b.endsWith('service bedroom');
					const reverseSwing=b==='Porch' || b==='Service bath and WC' || b==='Attic en suite' || a==='Bedroom lobby';
					const into=reverseSwing || serviceBedroom || circulation(b) || a==='Guest room' || b==='Nursery' || a==='Lavatory' ? -1 : 1;
					const reverseHinge=a==='Scullery' || a==='Guest room' || b==='Servants’ hall';
					const pinAtStart=door-low>high-door;
					const fitting=roomDoor(vertical ? line : door,vertical ? door : line,base,into,
						pinAtStart!==reverseHinge ? -1 : 1,vertical,a+' / '+b);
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
	// The lower back stair reaches an intermediate landing below the bedrooms.
	const {west:left,east:right,south:front,upperNorth,going:tread,loft,steps}=backStair;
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
	const stairCeiling=4.93, landingCeiling=storey+2.69;
	// Bridge the floor thickness below the upper partitions and close
	// the space above the stair ceiling where it meets the landing.
	for(const side of [left,right])
		block(plaster,side,storey-.095,(front+upperNorth)/2,partitionThickness,.19,upperNorth-front);
	block(plaster,(left+right)/2,(stairCeiling+.04+landingCeiling)/2,front+.07,
		right-left,landingCeiling-stairCeiling-.04,.14);
	// The upper treads meet this landing through its south end.
	floor((left+right)/2,loft-.085,front+.04,right-left-.16,.17,.08,.002);
	block(plaster,(left+right)/2,stairCeiling,front+0.84,right-left,0.08,1.68);
	// Carry the loft soffit down the roof pitch, keeping the full
	// standing height above each tread. The upper partitions enclose both sides.
	const drop=1.96, soffitRun=2.93;
	block(plaster,(left+right)/2,stairCeiling-drop/2,edge+soffitRun/2,right-left,0.102,Math.hypot(soffitRun,drop)+0.05)
		.rotation.x=Math.atan2(drop,soffitRun);
	block(plaster,(left+right)/2,2.96,(edge+soffitRun+backStair.north)/2,
		right-left,0.098,backStair.north-edge-soffitRun+0.028);
	// Exposed purlins follow the same slope as the plaster.
	for(let j=1;j<5;j++) block(timber,(left+right)/2,4.855-j*drop/5,edge+j*soffitRun/5,
		right-left-0.14,0.083,0.101).rotation.x=Math.atan2(drop,soffitRun);
	// The lower stair follows fig. 50 around the press. Upstairs the
	// estate survey shows an east balcony and paired westbound returns.
	function principalStair() {
		const {west,width,foot,turn,balconyWest,balconyEast,returnHead,returnWidth,lower,middle,upper}=mainStair;
		const south=gardenFront+.14,north=passage-.07, middleStart=west+width;
		const stone=limestone(0xc0b398), coping=limestone(0xd0c3a9);
		const iron=new T.MeshStandardMaterial({color:0x332f2b,metalness:.68,roughness:.39});
		const treadRiser=limestone(0x9f8e77);
		const noseRound=new T.CylinderGeometry(.022,.022,1,12);
		const ironCap=new T.OctahedronGeometry(.05);
		const handrail=joineryFinish(walnut);
		handrail.color.setHex(0x563927);
		// Keep the visible nosing and the walkable surface at exactly the
		// same height. This also lets a ray pick the actual tread in VR.
		function landing(w:number,e:number,s:number,n:number,top:number) {
			floor((w+e)/2,top-landingThickness/2,(s+n)/2,e-w,landingThickness,n-s,.012,stone);
			block(plaster,(w+e)/2,top-landingThickness-soffitThickness/2,(s+n)/2,e-w,soffitThickness,n-s);
		}
		function rail(x:number,z:number,dx:number,dz:number,length:number,base:number,climb:number) {
			const bays=Math.max(1,Math.round(length/1.18)),panels=bays*Math.max(1,Math.round(length/bays/.16));
			const rake=Math.atan2(climb,length), diagonal=Math.hypot(length,climb);
			for(const [lift,size,finish] of [[.105,.026,iron],[.865,.026,iron],[.899,.049,handrail]] as const) {
				const bar=block(finish,x+dx*length/2,base+lift+climb/2,z+dz*length/2,
					dx ? diagonal : size,size*.72,dz ? diagonal : size);
				bar.rotation.x=-dz*rake;
				bar.rotation.z=-dx*rake;
			}
			for(let i=0;i<=panels;i++) {
				const t=i/panels,post=i%(panels/bays)===0,w=post ? .033 : .012;
				const u=x+dx*t*length,v=z+dz*t*length,y=base+climb*t;
				block(iron,u,y+.453,v,w,.9,w);
				if(post) {
					block(iron,u,y+.073,v,.061,.14,.061);
					block(iron,u,y+.927,v,.057,.053,.057).rotation.y=Math.PI/4;
					const cap=new T.Mesh(ironCap,iron);
						cap.position.set(-u,y+.984,v);
						cap.scale.set(.66,1.13,.66);
						fabric.add(cap);
				}
			}
		}
		function flight(x:number,z:number,dx:number,dz:number,start:number,count:number,length:number,breadth:number) {
			const going=length/(count-1);
			for(let i=0;i<count-1;i++) {
				const at=(i+.5)*going,h=(start+i+1)*stairRise;
				block(treadRiser,x+dx*at,h-(stairRise+.047)/2,z+dz*at,dx ? going : breadth,stairRise-.047,
					dz ? going : breadth);
				// The polished coping covers the tread, with a projecting
				// half-round above the recessed riser to catch raking light.
				const leading=i*going;
				floor(x+dx*at,h-.0235,z+dz*at,dx ? going : breadth,.047,dz ? going : breadth,.012,coping);
				const nose=new T.Mesh(noseRound,coping);
				nose.position.set(-(x+dx*leading),h-.024,z+dz*leading);
				nose.scale.y=breadth;
				if(dx) nose.rotation.x=Math.PI/2;
				else nose.rotation.z=Math.PI/2;
				fabric.add(nose);
			}
			// Plaster the soffit on the rake. Space beneath the flights
			// remains usable from the service passage.
			const climb=(count-1)*stairRise;
			const soffit=block(plaster,x+dx*length/2,(start+.5)*stairRise+climb/2-.146,z+dz*length/2,
				dx ? Math.hypot(length,climb) : breadth,.14,dz ? Math.hypot(length,climb) : breadth);
			soffit.rotation.x=-dz*Math.atan2(climb,length);
			soffit.rotation.z=-dx*Math.atan2(climb,length);
		}
		flight(west+width/2,foot,0,1,0,lower,turn-foot,width);
		landing(west,middleStart,turn,turn+width,lower*stairRise);
		flight(middleStart,turn+width/2,1,0,lower,middle,stairCrossHead-middleStart,width);
		landing(stairCrossHead,balconyWest,turn,turn+width,stairBalconyHeight);
		landing(balconyWest,balconyEast-.07,south,north,stairBalconyHeight);
		floors.push({east:balconyRunner.east,north:balconyRunner.north,halfWidth:balconyRunner.width/2,
			halfDepth:balconyRunner.length/2,top:stairBalconyHeight+.001+balconyRunner.thickness});
		// Return the lower flight's guard round the quarter landing. The
		// drawing-room partition already encloses the west string.
		rail(middleStart-.035,foot,0,1,turn-foot,stairRise,(lower-1)*stairRise);
		rail(west+.04,turn+width-.035,1,0,width-.04,lower*stairRise,0);
		for(const side of [turn+width-.035,turn+.035]) {
			rail(middleStart,side,1,0,stairCrossHead-middleStart,(lower+1)*stairRise,(middle-1)*stairRise);
			rail(stairCrossHead+.04,side,1,0,balconyWest-stairCrossHead-.04,stairBalconyHeight,0);
		}
		for(const [outer,side] of [[south,1],[north,-1]] as const) {
			const centre=outer+side*returnWidth/2,inside=outer+side*(returnWidth-.03);
			flight(balconyWest,centre,-1,0,lower+middle,upper,balconyWest-returnHead,returnWidth);
			landing(stair[1],returnHead,centre-returnWidth/2,centre+returnWidth/2,storey);
			rail(returnHead,inside,1,0,balconyWest-returnHead,storey,-(upper-1)*stairRise);
			rail(stair[1]+.065,inside,1,0,returnHead-stair[1]-.065,storey,0);
		}
		// Leave the balcony open to both returns and to the cross flight.
		rail(balconyWest+.03,south+returnWidth,0,1,turn-south-returnWidth,stairBalconyHeight,0);
		rail(balconyWest+.03,turn+width,0,1,north-returnWidth-turn-width,stairBalconyHeight,0);
		// The timber press sits in the square recess shown at the foot.
		const oak=joineryFinish(walnut), centre=middleStart+.52;
		const edge=new T.MeshStandardMaterial({color:0x825d42,roughness:.38});
		const press=bootPress(1.04,{oak,joinery:handrail,edge,timber,brass:doorBrass},unit,knob);
		for(const item of [...press.children]) {
			item.position.x-=centre;
			item.position.z+=foot;
			fabric.add(item);
		}
		block(oak,centre,2.341,foot+.333,1.055,.031,.685);
		for(const sign of [-1,1]) block(oak,centre+sign*.512,1.16,foot+.337,.017,2.32,.677);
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
	const corridorTop=storey+passageRise;
	const slope=Math.atan2(atticHeight-corridorTop,rises*going);
	const rake=(rises-1)*going/Math.cos(slope);
	const midFlight=top+(rises-1)*going/2;
	for(const side of [-1,0,1]) {
		const z=attic.north+side*(flightWidth/2-0.044);
		block(side ? timber : plaster,midFlight,(atticHeight+corridorTop)/2-(side ? 0.165 : 0.276),
			z,rake-0.04,side ? 0.307 : 0.067,side ? 0.101 : flightWidth-0.13).rotation.z=slope;
		if(side) block(field,midFlight,(atticHeight+corridorTop)/2-0.246,z+side*0.053,
			rake-0.12,0.043,0.02).rotation.z=slope;
	}
	for(let i=1;i<rises;i++) {
		const y=atticHeight-i*(atticHeight-corridorTop)/rises;
		const x=top+(i-0.5)*going;
		floor(x,y-0.09,attic.north,going,0.18,flightWidth,0.001);
		for(const side of [-1,1]){
			const z=attic.north+side*(flightWidth/2-0.03);
			block(timber,x,y+0.46,z,0.035,0.92,0.035);
			if(i===1) {
				const climb=atticHeight-corridorTop;
				const run=rises*going;
				block(timber,top+run/2-going/2,atticHeight+0.92-climb/2,z,
					(rises-2)*Math.hypot(run,climb)/rises+0.11,0.065,0.07).rotation.z=Math.atan(climb/run);
			}
		}
	}
	const end=bath.south;
	roomDoor(axis,end,atticHeight,1,1,false,'Attic / Bath Room');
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
	opal.userData.lampHousing=true;
	opal.userData.optics='opal';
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
		// The solid backing must end behind the source at local z=0.
		fittingPart(glass,ironCase,0,-0.075).scale.set(0.093,0.146,0.065);
		fittingPart(glass,opal,0,-0.021).scale.set(0.069,0.111,0.054);
		fittingPart(glass,brass,0.084,-0.025).scale.set(0.089,0.053,0.081);
		for(const y of [-0.046,0.019]) fittingPart(new T.TorusGeometry(0.064,0.005,6,32),brass,y,-0.024).rotation.x=Math.PI/2;
		for(const x of [-0.038,0.038]) {
			const guard=fittingPart(new T.CylinderGeometry(0.004,0.004,0.164,8),brass,-0.012,0.022);
			guard.position.x=x;
		}
	}
	const atticCeiling=atticHeight+attic.headroom;
	// The landing crosses the enclosed walk below its lower ceiling.
	// Return the plaster above each opening and above the existing lining.
	for(const east of [roofPlan.walkWest-.045,roofPlan.walkEast+.045])
		block(plaster,east,atticCeiling+(roofPlan.height-attic.headroom)/2,(roofPlan.south+roofPlan.north)/2,
			.09,roofPlan.height-attic.headroom,roofPlan.north-roofPlan.south);
	function eaves(line:number,from:number,to:number,vertical=false) {
		const half=roofPlan.height/2,mid=(from+to)/2;
		for(const [mat,y,h,d] of [[plaster,half,roofPlan.height,.14],[timber,.082,.164,.18],[timber,.885,.044,.181]] as const)
			block(mat,vertical ? line : mid,atticHeight+y,vertical ? mid : line,
				vertical ? d : to-from,h,vertical ? to-from : d);
	}
	eaves(roofPlan.west,roofPlan.south,roofPlan.north,true);
	eaves(roofPlan.east,roofPlan.south,roofPlan.bathNorth,true);
	eaves(roofPlan.north,roofPlan.west,roofPlan.walkWest);
	eaves(roofPlan.north,roofPlan.walkEast,roofPlan.bathWest);
	eaves(roofPlan.bathWest,roofPlan.north,roofPlan.bathNorth,true);
	eaves(roofPlan.bathNorth,roofPlan.bathWest,roofPlan.east);
	// Return the plaster into each leaded light. The lining runs through
	// the hidden main pitch to meet the glass in the garden elevation.
	for(const light of loftLights) {
		const {east,north,width,sill}=light;
		const room=secondFloor.rooms.find(([,w,s,e])=>s===roofPlan.south && east>w && east<e)!;
		const left=east-width/2,right=east+width/2;
		eaves(roofPlan.south,room[1],left);
		eaves(roofPlan.south,right,room[3]);
		const depth=roofPlan.south-north+.08, centre=roofPlan.south+.07-depth/2;
		block(plaster,east,atticHeight+sill/2,centre,width,sill-.04,depth);
		block(timber,east,atticHeight+sill-.016,centre+.025,width,.036,depth+.05);
		for(const side of [-1,1])
			block(plaster,east+side*(width/2-.015),atticHeight+(sill+loftHead)/2,centre,.03,loftHead-sill,depth);
		block(plaster,east,atticHeight+(loftHead+roofPlan.height)/2,centre,width,roofPlan.height-loftHead,depth);
	}
	// Low painted matchboarding protects the narrow roof passage from
	// baskets and luggage. The limewashed upper field lends it borrowed light.
	const atticBoards=soundsLike(new T.MeshStandardMaterial({color:0x99a394,roughness:.54}),'wood');
	for(const side of [-1,1]) {
		const east=tower.east+side*(flightWidth/2+0.045);
		// The top tread meets the east side. Keep the full stair width open.
		const spans:readonly (readonly [number,number])[]=[
			[join,roofPlan.landing],
			...(side<0 ? [[roofPlan.north,end] as const] : [[roofPlan.north,attic.north-flightWidth/2],[attic.north+flightWidth/2,end]] as const),
		];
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
	const coverings:RugFootprint[]=[];
	const furnish=furnishHouse(fabric,grates,coverings,walnut,windows);
	function floorSurfaceAt(x:number,z:number,feet:number) {
		const height=floorAt(x,z,feet);
		if(height===undefined) return;
		return {height,material:floorMaterialAt(z-houseOrigin.z,x-houseOrigin.x,height,coverings)};
	}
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
	return Object.assign(fabric,{boards,fires:grates.fires,floorAt,floorSurfaceAt,weaveCarpets(...args:Parameters<typeof furnish>) { chart.print(); return furnish(...args); }});
}
