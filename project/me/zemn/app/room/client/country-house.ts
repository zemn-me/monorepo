import type { RainPane } from './window-rain.js';
import { ChamberPartitions } from './chamber-visibility.js';
import { hangChamberPaper } from './chamber-paper.js';
import { privacyGlass } from './privacy-glass.js';
import { oakLeafMass } from './door-mechanics.js';
import { soundsLike } from './contact-material.js';
import { installPartitions, type HouseBake } from './partition-bake.js';
import { joinBoxFaces } from './coplanar-boxes.js';
import { batchElevationCasements, elevationCasement, type ElevationCasement } from './casement-motion.js';
import { fitDoorLatch, hangDoor, turnedDoorKnob } from './house-door.js';
import { drawCurtains, rollerBlind } from './house-curtain.js';
import { roomCurtain } from './house-textiles.js';
import { plantedBorder } from './bay-hedge.js';
import { wallIvy } from './wall-ivy.js';
import { seededRandom } from '#root/ts/math/random/seeded.js';
import { buildHousePartitions } from './country-house-interior.js';
import * as T from 'three';
import { batchRigidParts, joinRigidBays } from './rigid-parts.js';
import { loftLights, loftHead, secondFloor, loft, type HearthRoom, type HouseWindow, washroomPlans, westStack, yardGate, yardStores, backStair, cellarStair, mainStair, stairBalconyHeight, landingThickness, soffitThickness, hallChimney, hallBay, hallBayArch, hallBayGlazingInset, partitions, courtLevel, drawingRoomWindows, surveyGLSL, studyWidth, studyDepth, studySite, attic, bath, terraceWindow, porch, gardenPeakRise, hallPitch, roofProfile, wallPlate, axis, eastWing, eastBedroomSouth, gardenFront, passage, tower, firstFloor, gableFront, groundFloor, hallDepth, hallWidth, houseOrigin, roomAt, serviceEnd, storey, wingWidth } from './country-house-plan.js';
import { flue } from './room-dimensions.js';

export const gritNoise=`
			float gritHash(vec3 cell) {
				cell=fract(cell*vec3(0.1031,0.11369,0.13787));
				cell+=dot(cell,cell.yzx+19.19);
				return fract((cell.x+cell.y)*cell.z);
			}
			float gritNoise(vec3 v) {
				vec3 c=floor(v), f=smoothstep(vec3(0.),vec3(1.),fract(v));
				vec3 a=vec3(1.,0.,0.), b=a.zxy, d=a.yzx;
				return mix(mix(mix(gritHash(c),gritHash(c+a),f.x),mix(gritHash(c+b),gritHash(c+a+b),f.x),f.y),
					mix(mix(gritHash(c+d),gritHash(c+a+d),f.x),mix(gritHash(c+b+d),gritHash(c+a+b+d),f.x),f.y),f.z);
			}
`;

interface Finishes {
	wallPaper?: T.Texture | undefined;
	bathroomPlate?: T.Texture | undefined;
	facing: T.MeshStandardMaterial;
	walnut?: T.Texture | undefined;
	brick: T.MeshStandardMaterial;
	slate: T.MeshStandardMaterial;
	stone: T.MeshStandardMaterial;
	joinery: T.MeshStandardMaterial;
	iron: T.MeshStandardMaterial;
}

export function buildCountryHouse(garden: T.Group, { wallPaper, bathroomPlate, walnut, slate, stone, joinery, iron, facing, brick }: Finishes, ground:(east:number,north:number)=>number=()=>-0.78,bake?:HouseBake) {
	const house = new T.Group();
	house.name = 'Little Thakeham';
	house.rotation.y = Math.PI/2;
	house.position.set(houseOrigin.x, 0, houseOrigin.z);
	garden.add(house);
	const lime = new T.MeshStandardMaterial({ color: 0xcabb9e });
	const frame = new T.MeshStandardMaterial({roughness:0.53, color: 0xc4b696 });
	// Stair stones run the depth of a tread. Keep the terrace paving
	// shader off the nosings and leave a shadow line below each lip.
	const stepStone=new T.MeshStandardMaterial({map:stone.map,color:0xb5a68f});
	stepStone.userData.exposed=true;
	const riserStone=new T.MeshStandardMaterial({map:stone.map,color:0x71634f});
	// Keep the drawing-room stack outside the plaster and north of
	// the desk casement, in line with the library's own chimney.

	const oak = new T.MeshStandardMaterial({roughness:0.39, color: 0x53392b });
	oak.userData.finish='wood';
	lime.userData.finish=frame.userData.finish='stone';
	for (const masonry of [stone, facing, frame, stepStone, riserStone]) soundsLike(masonry,'stone');
	soundsLike(joinery,'wood');
	soundsLike(oak,'wood');
	soundsLike(iron,'metal');
	const boards=oak.clone();
	boards.customProgramCacheKey=()=> 'weathered-garden-door';
	boards.onBeforeCompile=shader=>{
		shader.fragmentShader=gritNoise+shader.fragmentShader.replace('#include <map_fragment>',`
			vec3 p=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
			p=${surveyGLSL("p")};
			float grain=gritNoise(p*vec3(95.,3.,95.));
			float wear=gritNoise(p*vec3(13.,0.83,13.));
			diffuseColor.rgb*=0.51+0.53*grain+0.61*wear;
			diffuseColor.rgb*=smoothstep(-0.26,0.42,p.y+0.11*wear);
		`);
	};
	const wornFlag=new T.BoxGeometry(1,1,1,4,2,3);
	const vertices=wornFlag.getAttribute('position');
	const corner=new T.Vector3(), inner=new T.Vector3();
	for(let i=0;i<vertices.count;i++) {
		corner.fromBufferAttribute(vertices,i).multiply(new T.Vector3(0.9,0.082,0.386));
		inner.copy(corner).clampScalar(-0.44,0.44);
		inner.y=T.MathUtils.clamp(inner.y,-0.031,0.031);
		inner.z=T.MathUtils.clamp(inner.z,-0.183,0.183);
		corner.sub(inner).setLength(0.01).add(inner);
		const wear=0.006*Math.exp(-18*corner.x*corner.x)*Math.abs(corner.z)/0.193;
		vertices.setXYZ(i,corner.x/0.9,(corner.y-wear)/0.082,corner.z/0.386);
	}
	wornFlag.computeVertexNormals();
	stepStone.onBeforeCompile=shader=>{
		shader.fragmentShader=gritNoise+shader.fragmentShader.replace('#include <map_fragment>',`
			#include <map_fragment>
			vec3 site=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
			float fleck=gritNoise(site*37.);
			float mark=gritNoise(site*4.2);
			diffuseColor.rgb*=0.56+0.32*mark+0.33*fleck;
		`);
	};
	// A second, recessed layer behind the leadwork. Project the folds
	// onto a plane behind the glass so they shift as the viewer moves.
	function windowGlass(occupied:boolean) {
		const pane=new T.MeshStandardMaterial({emissive:occupied ? 0x996133 : 0});
		soundsLike(pane,'glass');
		pane.name='Leaded glass';
		// Keep direct sunlight off the recessed reflection behind the leadwork.
		pane.userData.leadedPane=true;
		pane.customProgramCacheKey=()=> 'country-house-leaded-glass';
		const varyings='varying vec2 paneUV; varying float roomSeed;\n';
		pane.onBeforeCompile=shader=>{
			shader.vertexShader=varyings+shader.vertexShader.replace('#include <begin_vertex>',`
				#include <begin_vertex>
				paneUV=uv;
				vec4 centre=vec4(0.,0.,0.,1.);
				#ifdef USE_INSTANCING
					centre=instanceMatrix*centre;
				#endif
				roomSeed=fract(sin(dot((modelMatrix*centre).xyz,vec3(3.1,17.3,6.8)))*975.2);
			`);
			shader.fragmentShader=varyings+shader.fragmentShader.replace('#include <normal_fragment_maps>', `
				#include <normal_fragment_maps>
				vec3 eye=normalize(vViewPosition);
				vec3 reflected=inverseTransformDirection(reflect(-eye,normal),viewMatrix);
				vec2 edge=min(paneUV,1.-paneUV);
				float reveal=smoothstep(0.,0.18,min(edge.x,edge.y));
				vec2 cell=floor(paneUV*vec2(12.,6.));
				float ripple=fract(sin(dot(cell,vec2(19.7,8.2))+roomSeed)*503.2);
				vec3 windowPoint=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
				windowPoint=${surveyGLSL("windowPoint")};
				vec3 treeLine=windowPoint+reflected*12.;
				float horizon=(1.85+0.85*sin(1.33*treeLine.z)+0.61*cos(0.67*treeLine.x)+0.52*ripple-windowPoint.y)/12.;
				float sky=smoothstep(-0.055,0.074,reflected.y-horizon+0.044*ripple+0.065*(roomSeed-0.5));
				float grazing=pow(1.0-clamp(dot(eye,normal),0.0,1.0),4.0);
				vec3 view=inverseTransformDirection(eye,viewMatrix);
				float u=paneUV.x+0.085*dot(view,cross(vec3(0.,1.,0.),normalize(exteriorNormal)));
				// Drapes are physical folds at the outer jambs. The leaded
				// lights share one continuous, unobstructed interior.
				float transom=step(0.64,paneUV.y);
				float blind=smoothstep(0.45+0.78*fract(roomSeed*7.3),0.55+0.78*fract(roomSeed*7.3),paneUV.y+0.08*view.y);
				float light=(0.24+0.76*reveal)*(1.-0.55*paneUV.y);
				float wall=smoothstep(0.1,0.3,abs(u-0.5)+0.14*view.y);
				float depth=2.2+1.8*roomSeed;
				vec2 rear=paneUV+vec2(u-paneUV.x,-view.y*0.16)*depth;
				vec3 paint=mix(vec3(0.035,0.054,0.053),vec3(0.24,0.205,0.15),smoothstep(0.25,0.63,roomSeed));
				paint*=mix(vec3(1.19,0.87,0.68),vec3(0.65,0.96,1.06),smoothstep(5.,18.,windowPoint.z));
				float lightPatch=smoothstep(0.31,0.36,rear.x-0.24*rear.y)*step(rear.y,0.83);
				vec3 room=paint*(0.55+wall+0.81*lightPatch);
				vec3 reflection=mix(vec3(0.038,0.056,0.047),vec3(0.18,0.245,0.30),sky);
				float roomType=fract(roomSeed*13.2);
				vec3 panelling=vec3(0.18,0.094,0.047)*(0.5+0.35*transom+0.25*step(0.14,fract(rear.x*6.)));
				room=mix(room,panelling,step(0.55,roomType));
				// A dresser against the far wall, occluded by the hanging fabric.
				float cabinet=step(rear.y,0.33+0.17*roomType)*step(abs(rear.x-roomType),0.33);
				room=mix(room,vec3(0.068,0.029,0.014),cabinet);
				room=mix(room,vec3(0.32,0.235,0.13),blind*step(0.36,roomType));
				// A book press at intermediate depth gives the shelves their own parallax.
				vec2 press=mix(paneUV,rear,0.61);
				if(roomType<0.34 && abs(press.x-0.27-roomSeed*0.5)<0.28 && press.y<0.71) {
					float spine=fract(sin(floor(press.x*37.)+floor(press.y*6.)*9.)*177.);
					vec3 binding=mix(vec3(0.046,0.072,0.058),vec3(0.19,0.071,0.029),spine);
					room=mix(binding,vec3(0.24,0.14,0.078),step(0.88,fract(press.y*6.)));
				}
				float canopy=sin(26.*reflected.x+1.7*roomSeed)+0.45*sin(94.*reflected.z);
				reflection=mix(reflection,vec3(0.04,0.075,0.028),0.64*smoothstep(0.,0.11,0.09*canopy-reflected.y));
				reflection*=0.38+0.94*sky+0.72*grazing;
				diffuseColor.rgb=room*light+reflection*(0.09+0.86*fract(roomSeed*5.6)+0.24*ripple+1.9*grazing)*(0.35+0.65*reveal);
				// Draw the curtains and a recessed lamp against the far wall.
				vec2 lamp=rear-vec2(0.31+0.39*roomSeed,0.39);
				// Both north lights look into the same guest room. Project the
				// bedside lamp onto the rear plane from each viewing direction.
				vec3 local=windowPoint-vec3(${houseOrigin.x},0.,${houseOrigin.z});
				bool guest=local.z<${wingWidth.toFixed(3)} && local.x>${gableFront-0.6} && local.y>${storey};
				if(guest) lamp=(local.zy-vec2(-view.x,view.y)*(1.46/max(0.2,view.z))-vec2(2.2,4.57))/1.52;
				float pool=exp(-dot(lamp,lamp)*14.);
				float shade=1.-smoothstep(0.06,0.08,max(abs(lamp.y),abs(lamp.x)+0.35*lamp.y));
				float casing=1.-smoothstep(0.23,0.26,abs(rear.x-0.5));
				float panel=step(rear.y,0.21)*0.74;
				diffuseColor.rgb+=vec3(0.19,0.15,0.09)*light*casing*pool;
				float litRoom=(0.11+0.27*casing+pool*1.55+shade*2.1)*(1.-panel);
				if(guest) litRoom=0.10+0.21*casing+1.47*pool+1.84*shade;
				totalEmissiveRadiance*=reveal*litRoom*(1.-0.82*blind);
			`);
		};
		return pane;
	}
	const roofGlass=windowGlass(false);
	// Bounced light from the hall lamps falls off up the plaster.
	const plaster=new T.MeshStandardMaterial({color:0xc6b9a1,emissive:0x936339});
	plaster.userData.finish='plaster';
	plaster.customProgramCacheKey=()=> 'hall-plaster';
	plaster.onBeforeCompile=shader=>{
		shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`
			#include <normal_fragment_maps>
			vec3 p=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
			p=${surveyGLSL("p")};
			float wall=abs(p.z-${houseOrigin.z+axis});
			float light=exp(-0.53*pow(abs(wall-2.38),2.)-0.67*pow(abs(p.y-2.65),2.));
			totalEmissiveRadiance*=0.22+1.04*light;
			float recess=0.5+0.5*smoothstep(0.,1.2,abs(wall-1.15));
			float beam=exp(-1.32*pow(abs(p.y-3.2-0.34*wall),2.));
			float sunPatch=smoothstep(0.,0.38,cos(3.96*(p.z+0.37*p.y)))*smoothstep(0.,0.25,sin(3.15*p.y+0.71*p.z));
			float rake=smoothstep(0.4,2.7,p.y-0.42*(p.z-${houseOrigin.z+axis}));
			diffuseColor.rgb*=recess*(0.23+0.36*light+0.58*beam+0.63*sunPatch*rake);
		`);
	};
	const gardenDoorKnob=turnedDoorKnob();
	const brass=soundsLike(new T.MeshStandardMaterial({metalness:0.78,roughness:0.28,color:0xb78d4c}),'metal');
	const moulding=new T.MeshStandardMaterial({roughness:0.43,color:0x805135,emissive:0x311707});
	const rainPanes:RainPane[]=[];
	const oriel=soundsLike(new T.MeshStandardMaterial({color:0xcbdce2,transparent:true,depthWrite:false}),'glass');
	oriel.name='Leaded glass';
	oriel.customProgramCacheKey=()=> 'oriel-reflections';
	oriel.onBeforeCompile=shader=>{
		const varying='varying vec2 paneCell;\n';
		shader.vertexShader=varying+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n paneCell=uv;');
		shader.fragmentShader=varying+shader.fragmentShader;
		shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`
			#include <normal_fragment_maps>
			vec3 eye=normalize(vViewPosition);
			vec3 ray=inverseTransformDirection(reflect(-eye,normal),viewMatrix);
			// Slightly different inclinations of the individual leaded lights.
			vec2 cell=floor(paneCell*vec2(8.,20.));
			float glint=fract(73.21*sin(dot(cell,vec2(17.32,4.29))));
			float az=atan(ray.x,ray.z);
			float hedge=0.064*sin(6.*az)+0.023*cos(37.*az)+0.014*sin(82.*az);
			float crown=0.063*pow(max(0.,sin(11.*az+0.7)),3.)+0.017*sin(143.*az);
			float horizon=-0.053-hedge-crown+0.034*(glint-0.5);
			float sky=smoothstep(-0.052,0.08,ray.y+horizon);
			float cloud=0.5+0.28*sin(17.*ray.y+4.*ray.z)+0.22*cos(26.*ray.y-13.*ray.x);
			float fresnel=pow(1.-clamp(dot(eye,normal),0.,1.),4.);
			diffuseColor.rgb*=mix(vec3(0.093,0.186,0.052)*(0.65+0.61*glint+0.31*cos(91.*az+31.*ray.y)),vec3(0.62,0.88,1.28)*(0.58+0.96*cloud),sky);
			diffuseColor.a=0.113+0.193*sky+0.43*fresnel+0.117*glint+0.057*sin(7.*az);
			diffuseColor.a*=0.32;
		`);
	};
	// Reflected sky must not inherit a second shadow of the lead cames.
	oriel.userData.reflectingPane=true;
	// Each pane keeps its portion of the original window reflection and
	// distant room image as it swings away from its neighbours.
	function dividedGlazing(original:T.MeshStandardMaterial) {
		const finish=original.clone();
		const program=original.customProgramCacheKey()+'-casement';
		const customize=original.onBeforeCompile.bind(original);
		finish.customProgramCacheKey=()=>program;
		finish.onBeforeCompile=(shader,renderer)=>{
			customize(shader,renderer);
			shader.vertexShader='attribute vec4 windowUV; attribute vec3 windowCentre;\n'+shader.vertexShader
				.replace(/(paneCell|paneUV)=uv;/g,
					'$1=uv*windowUV.zw+vec2(normal.x+normal.z>0.5 ? 1.-windowUV.x-windowUV.z : windowUV.x,windowUV.y);')
				.replace('centre=instanceMatrix*centre;', 'centre=vec4(windowCentre,1.);');
		};
		return finish;
	}
	function rolledGlass(width:number) {
		const fixed=soundsLike(privacyGlass(width),'glass');
		return {fixed,leaf:dividedGlazing(fixed)};
	}
	const rolledPanes=new Map<number,ReturnType<typeof rolledGlass>>();
	const dividedOriel=dividedGlazing(oriel);
	// Only the inner lip of an upward-facing sill sees the lamp.
	const litReveal=soundsLike(new T.MeshStandardMaterial({color:0xb5aa93,emissive:0x382009}),'stone');
	litReveal.customProgramCacheKey=()=> 'inner-sill-spill';
	litReveal.onBeforeCompile=shader=>{
		shader.vertexShader='varying vec3 lip;\n'+shader.vertexShader.replace('#include <begin_vertex>',
			'#include <begin_vertex>\nlip=position;');
		shader.fragmentShader='varying vec3 lip;\n'+shader.fragmentShader.replace('#include <emissivemap_fragment>',`
			#include <emissivemap_fragment>
			vec3 surface=cameraPosition-inverseTransformDirection(normalize(vViewPosition),viewMatrix)*length(vViewPosition);
			surface=${surveyGLSL("surface")};
			float inner=1.-smoothstep(0.04,0.36,abs(lip.z));
			float lampDistance=abs(surface.z-${houseOrigin.z+axis});
			float pool=lampDistance<3.2 ? exp(-1.3*pow(abs(lampDistance-1.6),2.)-0.7*pow(abs(surface.y-2.5),2.))
				: exp(-14.*pow(abs(lip.x-0.13),2.));
			totalEmissiveRadiance*=max(0.,exteriorNormal.y)*inner*pool;
		`);
	};
	const revealStone=soundsLike(new T.MeshStandardMaterial({color:0x897b61}),'stone');
	const recess = new T.MeshStandardMaterial({color:0x281f18});
	const unit = new T.BoxGeometry();
	const glazingBay=new Map<T.Object3D,string>();
	const closedGlazing=new Set<T.Object3D>();
	const casements=new Map<T.Object3D,ElevationCasement>();
	const windows=new Map<string,HouseWindow[]>();
	const distemper=new Map<string,T.MeshStandardMaterial>();
	for(const [name,color] of Object.entries({
		'Stair':0xd8ccb5,'Hall':0xd8ccb5,'Corridor':0xe1d6be,
		'Drawing room':0x96a493,'Library':0xe4cda5,'Dining room':0x9a7358,
		'Guest room':0xb1b5a0,'East bedroom':0xb2bfc3,Nursery:0xe0ccac,
		Landing:0xcabb9e,'Book passage':0xcabb9e,'Stair gallery':0xcabb9e,
		'Dressing room':0xc8b99f,Kitchen:0xe1d7bc,Scullery:0xd4ddcc,
		'Servants’ passage':0xe1d7bc,'East stair landing':0xe1d7bc,'Service bath and WC':0xe1d7bc,
		'Servants’ hall':0xd5bea1,Pantry:0xded7c0,Linen:0xe6dbc8,
	})) distemper.set(name,new T.MeshStandardMaterial({color}));
	// Mottling in limewash is fixed in world space across adjacent panels.
	for(const [room,finish] of [[undefined,lime] as const,...distemper.entries()]) {
		soundsLike(finish,'plaster');
		finish.customProgramCacheKey=()=> 'limewash';
		finish.onBeforeCompile=shader=>{
			shader.fragmentShader=gritNoise+shader.fragmentShader.replace('#include <map_fragment>',`
				#include <map_fragment>
				vec3 coat=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
				float tooth=1.-smoothstep(0.006,0.027,length(fwidth(coat)));
				diffuseColor.rgb*=0.95+0.1*gritNoise(coat*3.6)+0.19*tooth*(gritNoise(coat*61.)-0.5);
			`);
		};
		if(wallPaper) hangChamberPaper(finish,wallPaper,room);
	}
	const roomFabrics=new Map<string,ReturnType<typeof roomCurtain>>();
	function clothFor(room:string) {
		let cloth=roomFabrics.get(room);
		if(!cloth) {
			cloth=roomCurtain(room);
				soundsLike(cloth.material,'drapery');
			roomFabrics.set(room,cloth);
		}
		return cloth;
	}
	const windowDressings:T.Group[]=[];
	const curtainOpenings=new Map<HouseWindow,number>();
	const curtainLighting:{update?:(window:HouseWindow,fraction:number)=>void}={};
	const finial=new T.SphereGeometry(.039,8,5);
	const plate = wallPlate;
	const pitch = hallPitch;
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

	// Keep a continuous walking surface across the mortar joints between flags.
	const thresholdVertices:number[]=[];
	// One forged blade with upturned ears and an open arch underneath for mud.
	const scraperProfile=new T.Shape();
	scraperProfile.moveTo(-.17,-.012);
	scraperProfile.lineTo(-.17,.13);
	scraperProfile.quadraticCurveTo(-.18,.19,-.154,.19);
	scraperProfile.quadraticCurveTo(-.14,.19,-.144,.15);
	scraperProfile.lineTo(.144,.15);
	scraperProfile.quadraticCurveTo(.14,.19,.154,.19);
	scraperProfile.quadraticCurveTo(.18,.19,.17,.13);
	scraperProfile.lineTo(.17,-.012);
	scraperProfile.lineTo(.147,-.012);
	scraperProfile.lineTo(.147,.078);
	scraperProfile.quadraticCurveTo(.144,.115,.094,.115);
	scraperProfile.lineTo(-.094,.115);
	scraperProfile.quadraticCurveTo(-.144,.115,-.147,.078);
	scraperProfile.lineTo(-.147,-.012);
	scraperProfile.closePath();
	const scraperBlade=new T.ExtrudeGeometry(scraperProfile,{depth:.012,bevelEnabled:true,
		bevelThickness:.0015,bevelSize:.0015,bevelSegments:1,curveSegments:8});
	function bootScraper(east:number,north:number) {
		const blade=part(scraperBlade,iron,east,.009,north);
		blade.rotation.y=Math.PI/2;
		blade.name='Boot scraper';
		for(const end of [-1,1]) {
			const foot=north+end*.158;
			box(iron,east,.006,foot,.106,.012,.056);
			for(const dx of [-.036,.036]) box(iron,east+dx,.014,foot,.011,.005,.011);
		}
	}
	// On each elevation s runs east or north, and p projects out from the wall.
	const exteriorPartitions=new ChamberPartitions();
	function elevation(side: 'north' | 'south' | 'east' | 'west', line: number) {
		const alongX = side === 'north' || side === 'south';
		const sign = side === 'north' || side === 'east' ? 1 : -1;
		function block(material: T.Material, s: number, y: number, p: number, w: number, h: number, d: number) {
			const offset = line + sign * p;
			return alongX ? box(material, s, y, offset, w, h, d) : box(material, offset, y, s, d, h, w);
		}
		function walkableTop(s:number,p:number,w:number,d:number,y:number) {
			for(const [u,v] of [[-1,-1],[-1,1],[1,1],[-1,-1],[1,1],[1,-1]] as const) {
				const x=alongX ? -s+u*w/2 : -(line+sign*p)+u*d/2;
				const z=alongX ? line+sign*p+v*d/2 : s+v*w/2;
				thresholdVertices.push(x,y,z);
			}
		}
		// The stair is a single tall plastered volume; the return flight is
		// lit through two small lights high in the south garden elevation.
		const stairWall=(s:number)=>side==='south' && line===gardenFront && s>=wingWidth && s<=axis-3;
		function wall(a: number, b: number, low: number, high: number) {
			if(b-a<=0.001) return;
			const s=(a+b)/2, mid=(low+high)/2;
			block(facing,s,mid,-0.15,b-a,high-low,0.3);
			exteriorPartitions.wall([],0,!alongX,line-sign*.15,a,b,low,high);
			// Line only the occupied face of each solid wall segment, leaving
			// the actual masonry reveals and the depth of the openings intact.
			const inside=line-sign*0.35;
			const name=roomAt(mid<storey ? groundFloor : firstFloor,alongX ? s : inside,alongX ? inside : s);
			const finish=name && distemper.get(name);
			if(!finish || high>wallPlate+0.001) return;
			if(stairWall(s)) {
				// Show the interior lime plaster and its low stone plinth on
				// the occupied face of the south wall, also behind the screen.
				const plinth=.69, plasterBottom=Math.max(low,plinth);
				if(high>plasterBottom) block(finish,s,(plasterBottom+high)/2,-.31,b-a,high-plasterBottom,.02);
				const cap=Math.min(high,plinth);
				for(let y=low;y<cap-.001;y+=.345) {
					const rise=Math.min(.345,cap-y);
					for(let start=a;start<b-.001;) {
						const run=Math.min(b-start,.86-(start===a && y>.3 ? .32 : 0));
						block(frame,start+run/2,y+rise/2,-.319,run-.004,rise-.004,.037);
						start+=run;
					}
				}
				return;
			}
			block(finish,s,mid,-0.31,b-a,high-low,0.02);
			if(low===0 || low===storey) {
				block(oak,s,low+0.08,-0.334,b-a,0.16,0.03);
				block(oak,s,low+0.17,-0.329,b-a,0.02,0.022);
			}
			const cornice=mid<storey ? 2.86 : storey+2.48;
			if(low<cornice && high>cornice) {
				block(lime,s,cornice,-0.348,b-a,0.096,0.075);
				block(lime,s,cornice+0.06,-0.373,b-a,0.032,0.118);
			}
		}
		function light(s: number, sill: number, w: number, h: number, bedroom?:string) {
			const inside = line-sign*0.35;
			const washroom=side==='north' && line===porch.north && s===axis ?
				[washroomPlans.bathroom,washroomPlans.lavatory].find(r=>Math.abs(r.window.sill-sill)<.001) : undefined;
			const room = bedroom ?? (washroom===washroomPlans.bathroom ? 'Bath Room' : roomAt(sill<storey ? groundFloor : firstFloor, alongX ? s : inside, alongX ? inside : s));
			const stairLight=stairWall(s), clerestory=stairLight && sill>=storey;
			const glassPlane=washroom || stairLight || bedroom ? line-sign*.086 : inside;
			const opening:HouseWindow=[alongX ? s : glassPlane,sill+h/2,alongX ? glassPlane : s,w*h,w,alongX ? 1 : 0,sign];
			if(room && (sill<plate || washroom || bedroom)) {
				let openings=windows.get(room);
				if(!openings) windows.set(room,openings=[]);
				openings.push(opening);
			}
			const setback=0.009*Math.sin(3*s+line+sill);
			const occupied = room==='Drawing room' || room==='Guest room' || room==='Kitchen';
			const salon=side==='south' && line===0 && s===drawingRoomWindows.south && sill<storey;
			// Attic lights are mounted 160 mm proud of the solid gable.
			const gallery=side==='north' && line===hallDepth;
			const deep=!stairLight && room!=='Guest room' && room!=='Lavatory' && alongX && sill<plate && !gallery && !salon;
			// Seat both representations of an opening light in its casement rebate.
			const depth=sill>=plate && !bedroom ? .127-setback : .086;
			const reception=side==='west' && (room==='Library' || room==='Drawing room');
			const wcWindow=room==='WC' || room==='Bedroom washroom';
			const dressed=room && room!=='Study' && !wcWindow && (sill<plate || washroom || bedroom);
			const setOpening=(fraction:number)=>{
				curtainOpenings.set(opening,fraction);
				curtainLighting.update?.(opening,fraction);
			};
			if(dressed && room) {
				const inset=room==='Drawing room' ? -.46 : -.48, offset=line+sign*inset;
				const bottom=reception ? .035 : sill-.045, top=sill+h+.055;
				const middle=(top+bottom)/2;
				const {material,fullness}=clothFor(room);
				const pair=drawCurtains(w,top-bottom,material,brass,setOpening,fullness);
				pair.position.set(alongX ? -s : -offset,middle,alongX ? offset : s);
				if(!alongX) pair.rotation.y=Math.PI/2;
				const dressing=new T.Group();
				dressing.name='Curtain fittings';
				dressing.userData.furnishedChamber=room;
				const rodY=top+.024;
				const rod=part(new T.CylinderGeometry(.014,.014,w+.40,12),brass,alongX ? s : offset,rodY,alongX ? offset : s);
				if(alongX) rod.rotation.z=Math.PI/2; else rod.rotation.x=Math.PI/2;
				dressing.add(rod);
				for(const side of [-1,1]) {
					const tip=s+side*(w/2+.20);
					dressing.add(part(finial,brass,alongX ? tip : offset,rodY,alongX ? offset : tip));
					dressing.add(block(brass,s+side*(w/2+.12),rodY,(inset-.29)/2,.026,.025,-inset-.29));
				}
				batchRigidParts(dressing);
				dressing.add(pair);
				windowDressings.push(dressing);
			}
			if(wcWindow) {
				const back=-(deep ? .55+setback : .217-setback)-.059;
				const offset=line+sign*back;
				const blind=rollerBlind(w,h,clothFor(room).material,oak,iron,setOpening);
				blind.position.set(alongX ? -s : -offset,sill+h,alongX ? offset : s);
				blind.rotation.y=alongX ? (sign>0 ? Math.PI : 0) : sign*Math.PI/2;
				blind.userData.furnishedChamber=room;
				windowDressings.push(blind);
			}
			const hinged=!!room && (sill<plate || !!bedroom);
			let rolled;
			if(washroom || wcWindow) {
				rolled=rolledPanes.get(w) ?? rolledGlass(w);
				rolledPanes.set(w,rolled);
			}
			const glazing=rolled?.fixed ?? (sill>=plate && !bedroom ? roofGlass : oriel);
			const cell=Math.floor(sill/storey)+'/'+Math.floor((alongX ? s : line)/5)+'/'+Math.floor((alongX ? line : s)/5);
			const fixedPart=(part:T.Mesh)=>{ if(hinged) { closedGlazing.add(part); glazingBay.set(part,cell); } };
			const fixedPane=block(glazing,s,sill+h/2,-depth,w,h,rolled?.fixed.thickness ?? .035);
			fixedPane.castShadow=glazing===roofGlass;
			fixedPart(fixedPane);
			// The reveal returns from the casement to the finished plaster face
			// 320 mm inside the elevation. Only the sill noses into the room.
			if(room && sill<plate && !stairLight) {
				const lining=distemper.get(room) ?? lime;
				const inner=.320, outer=.116, run=inner-outer;
				const centre=-(inner+outer)/2, cheek=.014;
				for(const edge of [-1,1])
					block(lining,s+edge*(w-cheek)/2,sill+h/2,centre,cheek,h,run);
				block(lining,s,sill+h-cheek/2,centre,w-2*cheek,cheek,run);
			}
			for(const edge of [-1,1]) {
				block(revealStone,s+edge*(w/2+0.04),sill+h/2,-0.024,0.08,h,0.144);
			}
			// Bed the projecting stone above the wall cap, with a separate
			// timber stool inside the leadwork. Avoid a coplanar masonry top.
			block(occupied ? litReveal : stone,s,sill-0.048,-0.12,w+0.28,0.12,0.472);
			if(stairLight) {
				// Between the casement rebate and distemper, keep all four
				// faces of the deep masonry reveal visible from the half landing.
				for(const edge of [-1,1]) {
					block(lime,s+edge*(w/2-.014),sill+h/2,-.20,.028,h,.234);
					block(edge<0 ? frame : lime,s,sill+h*(edge+1)/2,-.20,w,.028,.234);
				}
			}
			block(stone, s, sill+h+0.078, -0.12, w+0.30, 0.156, 0.37);
			const lights = clerestory ? 1 : Math.round(w / 0.54);
			for (let i=0; i<=lights; i++) {
				const x = s - w/2 + i*w/lights;
				block(frame, x, sill+h/2, -0.075, 0.067, h, 0.078-2*setback);
				if (i<lights) for (const k of [1,2]) {
					const bar=block(iron, x + k*w/(3*lights), sill+h/2, -0.102+setback, 0.012, h, 0.018);
					fixedPart(bar);
				}
			}
			for (let i=0; i<=6; i++) {
				const rail = i===0 || i===4 || i===6;
				const bar=block(rail ? frame : iron, s, sill+h*i/6, rail ? -0.066 : -0.098+setback,
					w, rail ? 0.061 : 0.012, rail ? 0.098 : 0.015);
				if(!rail) fixedPart(bar);
			}
			const yaw=alongX ? (sign>0 ? Math.PI : 0) : sign*Math.PI/2;
			if(!hinged) {
				rainPanes.push({centre:fixedPane.position.clone(),yaw,width:w,height:h,columns:lights*3,rows:6,offset:fixedPane.scale[alongX ? 'z' : 'x']/2+.001});
				return;
			}
			const pitch=w/lights, width=pitch-0.071, plane=-0.086;
			for(let i=0;i<lights;i++) for(const [bottom,top] of [[0,4],[4,6]] as const) {
				const hand=i%2 ? -1 : 1;
				const centre=s-w/2+(i+0.5)*pitch;
				const hinge=centre-hand*width/2, offset=line+sign*plane;
				const mid=sill+h*(bottom+top)/12, height=h*(top-bottom)/6-0.066;
				const pivot=new T.Vector3(alongX ? -hinge : -offset,mid,alongX ? offset : hinge);
				const leaf=elevationCasement(pivot,(alongX ? 1 : -1)*hand*sign,width,height);
				function member(mat:T.Material, run:number, y:number, projection:number, span:number, rise:number, thick:number) {
					const part=block(mat,centre+run,mid+y,plane+projection,span,rise,thick);
					casements.set(part,leaf); glazingBay.set(part,cell);
					return part;
				}
				const pane=member(rolled?.leaf ?? dividedOriel,0,0,0,width,height,0.004);
				rainPanes.push({centre:pane.position.clone(),yaw,width,height,columns:3,rows:top-bottom,offset:.003,hinge:leaf});
				pane.userData.windowUV=[(centre-s-width/2)/w+0.5,(mid-sill-height/2)/h,width/w,height/h];
				pane.userData.windowCentre=[alongX ? -s : -(line-sign*depth),sill+h/2,alongX ? line-sign*depth : s];
				pane.castShadow=false;
				for(const edge of [-1,1]) {
					member(iron,edge*(width/2-0.008),0,0,0.016,height,0.018);
					member(iron,0,edge*(height/2-0.008),0,width-0.032,0.016,0.018);
					member(iron,edge*width/6,0,0,0.009,height-0.032,0.009);
				}
				for(let j=bottom+1;j<top;j++)
					member(iron,0,h*j/6-h*(bottom+top)/12,0,width-0.032,0.009,0.01);
				member(brass,hand*(width/2-0.022),-height*0.07,-0.021,0.022,0.032,0.042);
				member(brass,hand*(width/2-0.022),-height*0.07-0.026,-0.041,0.014,0.079,0.014);
			}
		}
		function floor(a: number, b: number, level: number, windows: readonly number[], width: number, door?: number) {
			// All four stores are loaded directly from a level cartway.
			const atGrade=side==='south' && line===yardStores[0][2];
			const base=atGrade ? courtLevel : 0;
			const bottom = level * storey+base, top = bottom + (level ? storey-0.2 : storey);
			if (!level) {
				// Bury the footings below the crossfall of the forecourt.
				block(facing, (a+b)/2, base-1.5, -0.13, b-a, 3, 0.34);
				// Stop the plinth at the reveals. The crossing has a flush sill.
				const plinth=(from:number,to:number)=>{
					if(to>from) block(stone,(from+to)/2,base+.036,-.111,to-from,.072,.38);
				};
				if(door===undefined) plinth(a+.012,b-.012);
				else {
					const half=side==='north' && line===porch.north ? 1.08 : .74;
					plinth(a+.012,door-half);
					plinth(door+half,b-.012);
				}
			}
			let cursor = a;
			for (const s of [...windows, ...(door === undefined ? [] : [door])].sort((l,r)=>l-r)) {
				const entrance=side==='north' && line===porch.north && s===axis && s===door;
				const w = entrance ? 2.16 : s === door ? 1.48 : width;
				const left = s-w/2;
				wall(cursor, left, bottom, top);
				const porchLight=side==='north' && line===porch.north && level===1 ? washroomPlans.lavatory.window : undefined;
				const highLight=level===1 && stairWall(s);
				const sill = porchLight?.sill ?? bottom + (highLight ? 1.25 : level ? 0.86 : 0.77);
				// Match the two garden windows flanking the door. The lower
				// landing must clear the 156 mm lintel as well as the rail.
				const underStair=level===0 && stairWall(s) && s!==door;
				const head = underStair ? stairBalconyHeight-landingThickness-soffitThickness-.16 :
					porchLight?.head ?? bottom + (highLight ? 2.49 : level ? 2.34 : 2.55);
				if (entrance) {
					// Recessed oak door under a semicircular stone head. Build the
					// spandrels around the opening rather than painting an arch on it.
					const spring=1.68, radius=w/2;
					const arch=new T.Shape();
					arch.moveTo(-radius,head+0.26);
					arch.lineTo(-radius,spring);
					arch.absarc(0,spring,radius,Math.PI,0,true);
					arch.lineTo(radius,head+0.26);
					arch.closePath();
					part(new T.ExtrudeGeometry(arch,{depth:0.3,bevelEnabled:false}),facing,s,0,line-0.3);
					const reveal=stone.clone();
					reveal.color.setHex(0x786956);
					for(const [r,thickness,projection,finish] of [[0.8,0.14,-0.13,reveal],[0.94,0.14,0.085,lime]] as const) {
						const moulding=new T.Shape();
						moulding.moveTo(-r,0);
						moulding.absarc(0,0,r,Math.PI,0,true);
						moulding.absarc(0,0,r+thickness,0,Math.PI,false);
						moulding.closePath();
						part(new T.ExtrudeGeometry(moulding,{depth:0.72+projection,bevelEnabled:false}),finish,s,spring,line-0.72);
						for(const sign of [-1,1]) block(finish,s+sign*(r+thickness/2),spring/2,(projection-0.72)/2,thickness,spring,0.72+projection);
					}
					block(stone,s,-0.6,0.4125,2.36,1.2,0.825);
					walkableTop(s,0.4125,2.36,0.825,0);
					bootScraper(s+1.08,line+.43);
					for(let i=1;i<=5;i++) {
						const centre=0.825+(i-0.5)*0.35, width=2.36+i*0.16;
						block(stone,s,-0.6-i*0.08,centre,width,1.2-i*0.16,0.35);
						walkableTop(s,centre,width,0.35,-i*0.16);
					}
				} else if (s === door) {
					if(line===gardenFront && side==='south') {
						let strike:T.Group|undefined;
						for(const edge of [-1,1]) {
							block(stone,s+edge*0.82,head/2,-0.29,0.16,head,0.16);
							const start=house.children.length;
							const u=s+edge*w/4;
							block(joinery,u,head/2,-0.17,w/2-0.008,head-0.014,0.07);
							for(const face of [-1,1]) {
								for(const height of [0.56,1.755]) {
									block(oak,u,height,-0.17+face*0.047,0.572,height<1 ? 0.86 : 1.304,0.04);
									block(joinery,u,height,-0.17+face*0.074,0.493,height<1 ? 0.778 : 1.213,0.024);
								}
								block(oak,s+edge*0.03,head/2,-0.17+face*0.058,0.042,head-0.016,0.047);
								const pull=part(gardenDoorKnob,brass,s+edge*0.095,1.123,line+0.17-face*0.035);
								pull.rotation.y=face>0 ? Math.PI : 0;
								for(const y of [0.34,2.14]) block(iron,s+edge*0.56,y,-0.17+face*0.095,0.34,0.043,0.017);
							}
							const leaf=new T.Group();
							leaf.name='Garden double door';
							// Put the pin on the garden side of the stone reveal.
							const pinOffset=.114;
							leaf.position.set(-s-edge*w/2,0,line+.17-pinOffset);
							for(const part of house.children.slice(start)) {
								part.position.sub(leaf.position);
								leaf.add(part);
							}
							batchRigidParts(leaf);
							const swing=edge*Math.PI/2;
							if(edge<0) strike=fitDoorLatch(leaf,house,edge*(w/2-.004),0,1.123,brass,swing,0,pinOffset);
							else if(strike) {
								strike.position.sub(leaf.position);
								leaf.add(strike);
							}
							hangDoor(leaf,edge*w/2,0,swing,oakLeafMass(w/2-.008,head-.014,.07));
							house.add(leaf);
						}
						block(stone,s,head+0.072,-0.292,1.94,0.145,0.181);
					} else {
						const firstPart=house.children.length;
						block(joinery, s, (base+head)/2, -0.17, w-.014, head-base-.012, 0.07);
						for (let i=-4; i<=4; i++) block(boards, s+i*0.16, base+1.24, -0.122, 0.154, 2.46, 0.04);
						for (const y of [0.38,1.94]) block(iron, s-0.24, base+y, -0.085, 0.97, 0.068, 0.045);
						block(iron,s+0.51,base+1.05,-0.096,0.11,0.23,0.019);
						block(iron,s+0.51,base+1.104,-0.064,0.031,0.032,0.066);
						const pull=part(new T.TorusGeometry(0.062,0.011,6,18),iron,alongX ? s+0.51 : line-sign*0.033,base+1.05,alongX ? line-sign*0.033 : s+0.51);
						if(!alongX) pull.rotation.y=Math.PI/2;
						const leaf=new T.Group();
						leaf.name='Yard and garden door';
						const hinge=s-w/2, inset=line-sign*.211;
						leaf.position.set(alongX ? -hinge : -inset,base,alongX ? inset : hinge);
						for(const part of house.children.slice(firstPart)) {
							if(part instanceof T.Mesh && part.material!==stone) {
								part.position.sub(leaf.position);
								leaf.add(part);
							}
						}
						batchRigidParts(leaf);
						const swing=(alongX ? -1 : 1)*sign*Math.PI/2;
						fitDoorLatch(leaf,house,alongX ? -w+.007 : 0,alongX ? 0 : w-.007,1.05,iron,swing,alongX ? 0 : -sign*.041,alongX ? sign*.041 : 0);
						hangDoor(leaf,alongX ? -w : 0,alongX ? 0 : w,swing,oakLeafMass(w,head-base,.07));
						house.add(leaf);
					}
					for (const d of [-1,1]) block(stone, s+d*0.825, (base+head)/2, -0.07, 0.17, head-base, 0.32);
					block(stone, s, head+0.09, 0, 1.95, 0.18, 0.28);
					if(atGrade) {
						block(stone,s,base-0.035,-0.15,w,0.07,0.36);
						walkableTop(s,-0.15,w,0.36,base);
					}
					else {
						const landing = side === 'north' && line === hallDepth ? 1.95 : 0.94;
						// Divide the fall to the lawn into six equal rises, including
						// the one from the gravel onto the lowest flag.
						const rise=side==='south' && line===gardenFront
							? -ground(s,line-landing-5*0.35)/6 : 0.16;
						block(stone,s,-0.6,landing/2,2.36,1.2,landing);
						walkableTop(s,landing/2,2.36,landing,0);
						if(side==='south' && line===gardenFront && s===mainStair.gardenDoor) bootScraper(s-1.08,line-.45);
						for(let i=1;i<=5;i++) {
							const top=-i*rise, centre=landing+(i-0.5)*0.35, span=2.36+i*0.16;
							walkableTop(s,centre+0.018,span,0.386,top);
							block(riserStone,s,(top-1.28)/2,centre,span,1.12+top,0.35);
							for(const cut of [-1,0,1]) {
								block(stepStone,s+cut*span/3,top-0.041,centre+0.018,span/3-0.009,0.082,0.386).geometry=side==='south' && line===gardenFront ? wornFlag : unit;
							}
						}
					}
				} else {
					wall(left,left+w,bottom,sill);
					light(s,sill,w,head-sill);
				}
				wall(left,left+w,entrance ? head+0.26 : head,top);
				cursor = left+w;
			}
			wall(cursor,b,bottom,top);
		}
		return {floor, block, light};
	}

	const north = elevation('north',hallDepth);
	const front = elevation('north',gableFront);
	const south = elevation('south',gardenFront);
	const west = elevation('west',0);
	const east = elevation('east',hallWidth);
	for (const level of [0,1]) {
		for(const [lo,hi] of [[wingWidth+2.4,porch.west],[porch.east,eastWing]] as const) {
			const centre=(lo+hi)/2;
			north.floor(lo,hi,level,level ? [centre] : [centre-1.16,centre+1.16],level ? hi-lo-0.54 : 1.55);
		}
		if(level) elevation('south',0).floor(studyWidth,wingWidth,level,[],0);
		else elevation('south',0).floor(0,wingWidth,level,[drawingRoomWindows.south],3.48);
		elevation('south',0).floor(eastWing,hallWidth,level,[hallWidth-wingWidth/2],level ? 2.22 : 3.48);
		front.floor(eastWing,hallWidth,level,level ? [] : [eastWing+1.65,hallWidth-1.65],1.55);
		front.floor(0,wingWidth,level,[1.65,wingWidth-1.65],1.55);
		west.floor(level ? studyDepth : 0.3,gableFront-0.3,level,
			level ? [10.36,14,19.4] : [drawingRoomWindows.west,10.36,14,19.4],1.96);
		east.floor(0.3,11.2,level,[2,level ? 9 : 9.64],2);
		if(level) east.floor(18,gableFront-0.3,level,[(eastBedroomSouth+gableFront)/2],1.55);
		if(!level) east.floor(19,gableFront-0.3,level,[21],1.32);
		elevation('east',wingWidth).floor(0.3,gardenFront,level,[2.3],1.7);
		elevation('west',eastWing).floor(0.3,gardenFront,level,[2.3],1.7);
		elevation('west',eastWing).floor(hallDepth,gableFront-0.3,level,level ? [(hallDepth+eastBedroomSouth)/2] : [17.8,21],level ? .85 : 1.33);
		elevation('east',wingWidth).floor(20,gableFront-0.3,level,[21.35],1.12);
		elevation('east',wingWidth+2.4).floor(hallDepth,20,level,[18],1.3);
		elevation('north',20).floor(wingWidth,wingWidth+2.4,level,[],0);
		south.floor(wingWidth,axis-3,level,level ? [10.15,12.65] : [9.65,14],level ? .91 : 1.38,level ? undefined : mainStair.gardenDoor);
		south.floor(axis+3,eastWing,level,[terraceWindow,25.8],2);
	}
	// The cream passage wall continues behind the great hall. A low stone
	// plinth takes scuffs along its uninterrupted run opposite the porch.
	const screenLength=eastWing-mainStair.balconyEast;
	box(lime,(mainStair.balconyEast+eastWing)/2,.115,passage+.086,screenLength-.02,.23,.043);
	// Both lining faces follow the plan partitions. The bay is offset
	// within the hall, so mirroring the stair wall would divide the room.
	const doors=partitions(groundFloor).filter(p=>p.vertical && (p.a==='Hall'||p.b==='Hall'));
	for(const {line,door} of doors) {
		if(door===undefined) continue;
		const side=Math.sign(line-axis), inside=(inset:number)=>line-side*inset;
		if(side>0) {
			for(const [a,b] of [[gardenFront+0.2,door-0.51],[door+0.51,passage-0.2]] as const) {
				box(oak,inside(0.13),0.74,(a+b)/2,0.12,1.46,b-a);
				box(oak,inside(0.21),1.47,(a+b)/2,0.09,0.12,b-a);
			}
			for(let i=0;i<7;i++) if(Math.abs(5.2+i-door)>0.65)
				box(oak,inside(0.21),0.72,5.2+i,0.08,1.38,0.09);
		}
		if(side<0) continue;
		for(const edge of [-1,1]) box(oak,inside(0.12),1.11,door+edge*0.57,0.26,2.22,0.12);
		box(oak,inside(0.12),2.28,door,0.26,0.12,1.29);
		box(lime,inside(0.17),5.78,8.35,0.21,0.19,6.72);
		box(lime,inside(0.25),5.91,8.35,0.29,0.1,6.72);
	}
	// The arch springs at the top of the stair screen. The stone soffit and
	// cheek faces share one intrados, so the crown reads from either balcony.
	const {springLine,intrados,extrados,orielFace}=hallBayArch, hallFace=orielFace+hallBayArch.depth;
	const bayHead=new T.Shape();
	bayHead.moveTo(-3,springLine);
	bayHead.lineTo(-intrados,springLine);
	bayHead.absarc(0,springLine,intrados,Math.PI,0,true);
	bayHead.lineTo(3,springLine);
	bayHead.lineTo(3,5.98);
	bayHead.lineTo(-3,5.98);
	bayHead.closePath();
	part(new T.ExtrudeGeometry(bayHead,{depth:hallFace-orielFace,bevelEnabled:false,curveSegments:48}),lime,axis,0,orielFace);
	const bedJoint=new T.MeshStandardMaterial({color:0x998a76});
	for(let j=0;j<19;j++) {
		const step=Math.PI/19, a=j*step+.001, b=(j+1)*step-.001;
		const key=j===9, arch=new T.Shape();
		arch.absarc(0,0,extrados+(key ? .076 : 0),a,b,false);
		arch.absarc(0,0,intrados-(key ? .028 : 0),b,a,true);
		arch.closePath();
		part(new T.ExtrudeGeometry(arch,{depth:key ? .048 : .022,bevelEnabled:false,curveSegments:24}),
			j%4===1 ? lime : frame,axis,springLine,hallFace);
	}
	for(const r of [intrados+.032,extrados-.024])
		part(new T.TorusGeometry(r,.018,8,72,Math.PI),frame,axis,springLine,hallFace+.022);
	for(const side of [-1,1]) {
		const centre=axis+side*(3+intrados)/2;
		box(bedJoint,centre,springLine/2,(orielFace+hallFace)/2,3-intrados,springLine,hallFace-orielFace-.01);
		for(let j=0;j<8;j++) box(j%3 ? frame : lime,centre,(j+.5)*springLine/8,(hallFace+orielFace)/2,
			3-intrados-.002,springLine/8-.005,hallFace-orielFace+.022);
		box(frame,centre,springLine-.054,hallFace-.175,.385,.108,.42);
	}
	// The hall's five-sided oriel rises uninterrupted through the storeys.
	const bayStone=soundsLike(new T.MeshStandardMaterial({color:0xb2a282}),'stone');
	bayStone.customProgramCacheKey=()=> 'chamfered-bay';
	bayStone.onBeforeCompile=shader=>{
		shader.fragmentShader=gritNoise+shader.fragmentShader.replace('#include <color_fragment>',`
			#include <color_fragment>
			vec3 rock=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
			float worn=gritNoise(rock*vec3(6.,13.,5.));
			float flecks=gritNoise(rock*72.);
			diffuseColor.rgb*=0.54+0.42*worn+0.28*flecks;
		`);
	};
	const bay=hallBay;
	for(let i=1;i<bay.length;i++) {
		const [a,b]=bay[i-1]!,[u,v]=bay[i]!, w=Math.hypot(u-a,v-b);
		function panel(material:T.Material,y:number,h:number,offset:number,width:number,inset=0,depth=0.24) {
			const east=axis+(a+u)/2+(offset*(u-a)-inset*(v-b))/w;
			const north=gardenFront+(b+v)/2+(offset*(v-b)+inset*(u-a))/w;
			const mesh=box(material,east,y,north,width,h,depth);
			mesh.rotation.y=Math.atan2(v-b,u-a);
			return mesh;
		}
		panel(facing,-0.15,1.9,0,w);
		// Four tiers of paired casements. The broad stone bed and jambs
		// show their depth on the room side; the fine leadwork sits in
		// a common rebate on both sides of the canted wall.
		const glazingPlane=hallBayGlazingInset, jambEdge=w/2-.16, mullionEdge=.063;
		const sill=.80, pitch=1.17, transom=.09, rebate=.004;
		const bayPane=panel(oriel,sill+2*pitch,4*pitch,0,w-.28,glazingPlane,.003);
		bayPane.castShadow=false;
		for(const side of [-1,1]) {
			panel(stone,sill+2*pitch,4*pitch,side*(w/2-.06),.20,0,.39);
			panel(bayStone,sill+2*pitch,4*pitch,side*(w/2-.083),.154,.20,.17);
		}
		panel(bayStone,sill+2*pitch,4*pitch,0,.126,.014,.34);
		panel(frame,sill+2*pitch,4*pitch,0,.084,.202,.044);
		for(let row=0;row<=4;row++) {
			const y=sill+row*pitch;
			panel(bayStone,y,transom,0,w-.17,.026,.26);
			panel(frame,y-.014,.067,0,w-.20,.193,row===0 ? .231 : .094);
		}
		// Stone panelling under the sill and the deep shelf continue
		// around all five splays. Each vertical joint sits below a mullion.
		for(const side of [-1,1]) {
			panel(bayStone,.401,.782,side*w*.236,w*.469,.173,.118);
			panel(frame,.752,.053,side*w*.236,w*.47,.23,.111);
		}
		const lightWidth=jambEdge-mullionEdge+2*rebate;
		for(const side of [-1,1]) for(let row=0;row<4;row++) {
			const centre=side*(jambEdge+mullionEdge)/2, middle=sill+(row+.5)*pitch;
			const height=pitch-transom+2*rebate;
			const origin=new T.Vector3(-centre,middle-bayPane.position.y,0).applyQuaternion(bayPane.quaternion).add(bayPane.position);
			rainPanes.push({centre:origin,yaw:bayPane.rotation.y,width:lightWidth,height,columns:4,rows:5,offset:.0025});
			for(const edge of [-1,1]) {
				panel(iron,middle,height,centre+edge*(lightWidth/2-.009),.020,glazingPlane,.021);
				panel(iron,middle+edge*(height/2-.009),.020,centre,lightWidth,glazingPlane,.021);
			}
			for(let bar=1;bar<4;bar++)
				panel(iron,middle,height,centre+(bar/4-.5)*lightWidth,.007,glazingPlane,.009);
			for(let bar=1;bar<5;bar++)
				panel(iron,middle+(bar/5-.5)*height,.007,centre,lightWidth,glazingPlane,.009);
		}
		panel(facing,5.88,0.67,0,w);
	}
	// Continue the hall floor to the five projecting facets. The closed
	// study hides the rest of the interior, including the main floor.
	const parquet=new T.Shape(bay.map(([u,v])=>new T.Vector2(-u,v)));
	// The occupied oak floor sits above the structural bed, which also
	// masks the paving when the interior is culled.
	part(new T.ExtrudeGeometry(parquet,{depth:0.15,bevelEnabled:false}),oak,axis,-0.03,gardenFront).rotation.x=Math.PI/2;
	const hall=groundFloor.rooms.find(([name])=>name==='Hall')!;
	box(recess,(hall[1]+hall[3])/2,-0.111,(gardenFront+passage)/2,hall[3]-hall[1]-0.04,0.19,passage-gardenFront-0.04);
	// Continuous head over the open hall and its projecting bay.
	part(new T.ExtrudeGeometry(parquet,{depth:0.18,bevelEnabled:false}),stone,axis,plate,gardenFront).rotation.x=Math.PI/2;
	box(lime,(hall[1]+hall[3])/2,plate-.09,(gardenFront+passage)/2,hall[3]-hall[1],.18,passage-gardenFront);
	// North entrance and the lobby above it.
	for(const level of [0,1]) {
		elevation('north',porch.north).floor(porch.west,porch.east,level,level ? [axis] : [],washroomPlans.lavatory.window.width,level ? undefined : axis);
		elevation('west',porch.west).floor(hallDepth,porch.north,level,[],0);
		elevation('east',porch.east).floor(hallDepth,porch.north,level,[],0);
	}
	// The service range wraps a paved yard, with solid fuel stores beyond.
	elevation('south',11.2).floor(hallWidth,serviceEnd,1,[40,44,48,52.45,57.25,61.5],1.22);
	elevation('north',18).floor(hallWidth,44,1,[37.1,41],1.15);
	// Keep the return roof behind solid masonry. Split at the stair
	// so each occupied passage gets its own plaster lining.
	elevation('north',18).floor(49.9,backStair.west,1,[],0);
	elevation('north',18).floor(backStair.west,backStair.east,1,[],0);
	elevation('north',18).floor(backStair.east,serviceEnd,1,[55.5,61.5],1.15);
	elevation('north',20).floor(44,49.9,1,[48],.87);
	elevation('east',49.9).floor(18,20,1,[],0);
	elevation('west',44).floor(18,20,1,[],0);
	elevation('east',serviceEnd).floor(11.2,18,1,[14.8],1.35);
	elevation('south',11.2).floor(hallWidth,serviceEnd,0,[38,42,46,50,55,58,61],1.48);
	elevation('east',serviceEnd).floor(11.2,18,0,[15],1.7);
	elevation('north',18).floor(54,serviceEnd,0,[56,61],2);
	elevation('west',41).floor(19,20,0,[],0);
	elevation('north',19).floor(hallWidth,41,0,[38.5],1.8);
	elevation('north',20).floor(41,50,0,[43,48],1.6,45);
	for(const x of [50,54]) elevation(x===50?'west':'east',x).floor(x===50?20:18,26,0,[24],1.3,x===50?22:undefined);
	elevation('north',26).floor(50,54,0,[],0);
	// Air the fuel stores through louvred vents above the coal line.
	const rear=elevation('north',31);
	rear.floor(hallWidth,54,0,[],0);
	for(const x of [39,44.5,48,51.5]) {
		box(recess,x,2.14,31.034,1.25,0.68,0.05);
		for(let j=0;j<6;j++) box(oak,x,1.88+0.105*j,31.088,1.18,0.046,0.13).rotation.x=0.42;
		box(stone,x,2.54,31.02,1.55,0.15,0.27);
		box(stone,x,1.77,31.02,1.43,0.1,0.25);
	}
	for(const [,start,front,end] of yardStores)
		elevation('south',front).floor(start,end,0,[],0,(start+end)/2);
	for(const x of [36,54]) elevation(x===36?'west':'east',x).floor(28,31,0,[],0);
	// Keep the same opening in the paving, terrain and walking surfaces.
	const cellar=cellarStair;
	// Weaver Fig. 50 separates the pump yard from the approach.
	// A boarded wicket beside the fuel store is normally shut.
	const gateCentre=(yardGate.south+yardGate.north)/2;
	// Leave room for the latch edge to sweep past the pier.
	const clearance=.018;
	const gateWidth=yardGate.north-yardGate.south-2*clearance;
	const wallLength=yardGate.south-gableFront;
	const wallCentre=gableFront+wallLength/2;
	box(facing,hallWidth,0.35,wallCentre,0.37,2.45,wallLength);
	box(stone,hallWidth,1.625,wallCentre,0.46,0.1,wallLength);
	for(const north of [yardGate.south-0.235,yardGate.north+0.235]) {
		box(facing,hallWidth,0.45,north,0.49,2.69,0.47);
		box(stone,hallWidth,1.844,north,0.58,0.098,0.54);
		box(stone,hallWidth,1.93,north,0.49,0.079,0.465);
	}
	const gateStart=house.children.length;
	for(let i=0;i<10;i++)
		box(boards,hallWidth,0.42,yardGate.south+clearance+(i+0.5)*gateWidth/10,0.06,2.24,gateWidth/10-0.004);
	for(const y of [-0.38,1.26]) {
		box(oak,hallWidth+0.054,y,gateCentre,0.048,0.118,gateWidth-0.017);
		box(iron,hallWidth+0.09,y,yardGate.north-clearance-.34,0.026,0.053,.68);
	}
	box(oak,hallWidth+0.054,0.44,gateCentre,0.048,1.976,0.099).rotation.x=-0.69;
	box(iron,hallWidth+0.105,0.38,yardGate.south+.165,0.042,0.057,.28);
	box(iron,hallWidth-0.055,0.4,yardGate.south+0.136,0.052,0.216,0.038);
	const wicket=new T.Group();
	wicket.name='Stable yard wicket';
	// Hinge on the strap side so the gate folds into the paved yard.
	wicket.position.set(-hallWidth-.103,courtLevel,yardGate.north-clearance);
	for(const part of house.children.slice(gateStart)) {
		part.position.sub(wicket.position);
		wicket.add(part);
	}
	batchRigidParts(wicket);
	hangDoor(wicket,.103,-gateWidth,Math.PI/2,oakLeafMass(gateWidth,2.24,.06));
	house.add(wicket);
	box(stone,43,courtLevel-0.085,(28+cellar.north)/2,14,0.17,28-cellar.north);
	for(const [w,e,s] of [[36,cellar.west,19],[cellar.east,41,19],[41,50,20]] as const)
		box(stone,(w+e)/2,courtLevel-0.085,(s+cellar.north)/2,e-w,0.17,cellar.north-s);
	const bottom=courtLevel-cellar.drop, entrance=cellar.west+cellar.landing/2;
	box(stone,cellar.west-0.09,(bottom+courtLevel)/2,19.74,0.18,cellar.drop,1.48);
	box(stone,38.6,(bottom+courtLevel)/2,cellar.north+0.11,4.24,cellar.drop-0.08,0.22);
	for(let i=-3;i<=3;i++) box(oak,entrance+i*0.135,bottom+0.987,19.082,0.132,1.974,0.073);
	for(const y of [0.24,1.62]) box(iron,entrance,bottom+y,19.13,0.91,0.069,0.033);
	box(iron,entrance+0.31,bottom+0.96,19.18,0.086,0.16,0.1);
	for(let j=0;j<=20;j++) box(iron,36.54+j*0.204,courtLevel+0.5,20.58,0.034,1,0.034);
	box(iron,38.58,courtLevel+1,20.58,4.19,0.057,0.057);
	for(let j=0;j<=7;j++) box(iron,36.415,courtLevel+0.5,19.18+j*0.2,0.034,1,0.034);
	box(iron,36.415,courtLevel+1,19.88,0.057,0.057,1.46);
	// Continue the cartway through the gap between the larders and stores.
	box(stone,53,-0.83,27,6,0.17,2);
	for(let i=0;i<5;i++) box(stepStone,56.16,-0.827,26.2+i*0.4,0.32,0.15,0.393);
	for(let i=0;i<17;i++) box(riserStone,-3.52,-0.517,hallDepth+(i-8)*0.805,0.14,0.11,0.79);
	function roof(x: number, z: number, width: number, depth: number, y: number, across: boolean, ends: number, gradient = 0.78) {
		const run = width/2;
		const rise = run*gradient;
		const angle = Math.atan(gradient);
		const over = 0.24;
		const half = run+over;
		const length = depth+2*over;
		// The hall ridge stands higher than the two wing ridges.
		// Hipped ends run down to the intersection rather than leaving
		// a small vertical gable standing on the lower roof.
		const hall=across && x===axis;
		const hipRun=hall ? (rise-roofProfile.wing)/gradient : 0;
		const ridgeEnd=depth/2-hipRun;
		const yardReturn=x===52 && z===22;
		const kitchen=x===44 && z===18;
		const paired=!across && depth===gableFront;
		// Keep the taller cross-gable peaks on the garden side. Return the
		// last metre as a half hip, ending at the main ridge.
		const hip=!across && gradient===roofProfile.gardenPitch;
		// Keep courses aligned across the pieces cut around the flue.
		const tiles = new T.MeshStandardMaterial({map:slate.map});
		tiles.customProgramCacheKey=()=> 'coursed-clay';
		const tileCourse=new T.Vector3(across ? 0 : 1, 2.24*Math.sin(angle), across ? 1 : 0);
		tiles.onBeforeCompile=shader=>{
			shader.uniforms.tileCourse={value:tileCourse};
			// Discolouration from different firings and patches of lichen
			// extend over several courses, independent of the repeating bond.
			shader.fragmentShader=`
				${gritNoise}
				float roofOcclusion(vec3 origin, vec3 bearing, vec3 obstacle, vec3 halfSize) {
					vec3 inv=sign(bearing)/max(vec3(0.0001),abs(bearing));
					vec3 a=(obstacle-halfSize-origin)*inv;
					vec3 b=(obstacle+halfSize-origin)*inv;
					vec3 lo=min(a,b),hi=max(a,b);
					float entry=max(0.,max(lo.x,max(lo.y,lo.z)));
					return smoothstep(-0.08,0.08,min(hi.x,min(hi.y,hi.z))-entry);
				}
			`+shader.fragmentShader.replace('#include <map_fragment>',`
				#include <map_fragment>
				// Darken the underlap and catch light on the exposed clay nose.
				float row=vMapUv.y*16.;
				float tail=fract(row);
				float relief=smoothstep(0.06,0.15,tail)-smoothstep(0.72,0.96,tail);
				float detail=1.-smoothstep(0.18,0.52,fwidth(row));
				diffuseColor.rgb*=1.+detail*(0.37*relief-0.22);
				vec2 r=vMapUv*mat2(0.27,-0.17,0.17,0.27);
				// Average over whole tiles to exclude their lap lines.
				float fired=textureLod(map,r,5.).r-textureLod(map,0.31*r.yx,5.).r;
				diffuseColor.rgb*=clamp(vec3(1.)+vec3(0.59,0.42,0.32)*fired,0.59,1.32);
				vec3 at=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
				at=${surveyGLSL("at")};
				vec2 plan=at.zx-vec2(${houseOrigin.z},${houseOrigin.x});
				vec2 stackBase=abs(vec2(abs(plan.x-16.8)-4.4,plan.y-11.8));
				float soot=length(max(stackBase-vec2(0.55,0.51),0.));
				float wingBase=length(plan-(plan.x<18. ? vec2(${westStack.east},${westStack.north}) : vec2(36.,5.9)));
				float gutter=abs(abs(abs(plan.x-18.)-${axis-(wingWidth+axis-3)/2})-(${gardenPeakRise}-(plan.y-${gardenFront})*${pitch})/${roofProfile.gardenPitch});
				float damp=(1.-smoothstep(0.02,0.5,gutter))*step(4.6,plan.y)*step(plan.y,10.3);
				float smoke=1.-smoothstep(0.,1.33,min(soot,wingBase));
				float rain=0.64*gritNoise(at*0.16)+0.36*gritNoise(at*0.066+2.48);
				float age=smoothstep(0.21,0.84,0.65*rain+0.35*gritNoise(at*0.61+rain));
				float lichen=smoothstep(0.49,0.79,0.56*rain+0.44*gritNoise(1.6*at));
				diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.12,0.115,0.071),0.62*lichen);
				// A different kiln batch in each patch of laid tiles.
				vec2 tileId=floor(vMapUv*16.);
				float batch=gritHash(vec3(tileId,floor(plan.x*0.05)));
				diffuseColor.rgb*=0.82+0.36*batch;
				// Project the masonry and dormer cheeks along the current
				// solar vector even beyond the orchard shadow camera.
				if(plan.x<37. && gardenSolar.y>0.){
					vec3 o=vec3(plan,at.y), d=vec3(-gardenSolar.x,gardenSolar.z,gardenSolar.y);
					float shade=0.;
					for(int i=0;i<2;i++){
						float side=float(i)*2.-1.;
						shade=max(shade,roofOcclusion(o,d,vec3(16.8+4.4*side,11.8,9.4),vec3(0.58,0.55,3.35)));
						shade=max(shade,roofOcclusion(o,d,vec3(side<0. ? vec2(${westStack.east},${westStack.north}) : vec2(36.,5.9),8.5),vec3(0.55,1.16,3.7)));
						shade=max(shade,roofOcclusion(o,d,vec3(18.+side*${axis-wingWidth/2},${gableFront-0.47},10.),vec3(1.1,0.54,4.1)));
						for(int j=0;j<2;j++)
							shade=max(shade,roofOcclusion(o,d,vec3(18.+side*(4.2+2.8*float(j)),13.4,8.44),vec3(0.7,0.75,0.49)));
					}
					diffuseColor.rgb*=1.-0.33*shade*daylight;
				}
				diffuseColor.rgb*=mix(vec3(1.),vec3(0.48,0.57,0.44),damp*(0.58+0.42*age))*(1.-0.29*smoke*(0.74+0.38*age));
				diffuseColor.rgb*=mix(vec3(0.71,0.79,0.82),vec3(1.21,1.13,1.04),age);
			`);
			shader.vertexShader='uniform vec3 tileCourse;\n'+shader.vertexShader.replace('#include <uv_vertex>',`
				#include <uv_vertex>
				vec4 tile=vec4(position,1.);
				#ifdef USE_INSTANCING
					tile=instanceMatrix*tile;
				#endif
				vec3 roofPoint=(modelMatrix*tile).xyz;
				roofPoint=${surveyGLSL("roofPoint")};
				vMapUv=vec2(dot(roofPoint.xz,tileCourse.xz)/3.36,roofPoint.y/tileCourse.y);
			`);
		};
		tiles.userData.exposed=true;
		for (const side of [-1,1]) {
			const high = y+rise-half*gradient/2;
			const offset = side*half/2;
			if(across && x===tower.east && side===-1) {
				// Trim the south pitch around the drum. Each roof coordinate is
				// measured across the slope, so the circular cut is an ellipse.
				// Set the pitch back into the two garden cross-gables so
				// tiles and fascia never run across their stone fronts.
				const face=new T.Shape(), width=depth/2, span=(run-0.24)/Math.cos(angle);
				face.moveTo(-ridgeEnd,0);
				face.lineTo(ridgeEnd,0);
				face.lineTo(width,hipRun/Math.cos(angle));
				face.lineTo(width,span);
				const cut=tower.radius-0.04;
				const end=-Math.asin(0.24/cut);
				for(let i=0;i<=48;i++) {
					const a=-end+(Math.PI+2*end)*i/48;
					face.lineTo(cut*Math.cos(a),(run-cut*Math.sin(a))/Math.cos(angle));
				}
				face.lineTo(-width,span);
				face.lineTo(-width,hipRun/Math.cos(angle));
				face.closePath();
				// Cut the concealed course of tiles from each window well.
				for(const light of loftLights) {
					const u=axis-light.east, halfWidth=light.width/2+.012;
					const lo=(z-loft.south+.04)/Math.cos(angle);
					const hi=(z-light.north-.32)/Math.cos(angle);
					const opening=new T.Path();
					opening.moveTo(u-halfWidth,lo);
					opening.lineTo(u-halfWidth,hi);
					opening.lineTo(u+halfWidth,hi);
					opening.lineTo(u+halfWidth,lo);
					opening.closePath();
					face.holes.push(opening);
				}
				const surface=new T.ExtrudeGeometry(face,{depth:0.115,bevelEnabled:false});
				const uv=surface.getAttribute('uv');
				for(let i=0;i<uv.count;i++) uv.setXY(i,uv.getX(i)/length,uv.getY(i)/span);
				part(surface,tiles,x,y+rise-0.06,z).rotation.x=-Math.PI/2-angle;
				continue;
			}
			if(hall) {
				const pitchFace=new T.Shape();
				pitchFace.moveTo(-ridgeEnd,0);
				pitchFace.lineTo(ridgeEnd,0);
				// Leave headroom where the walk enters the porch gable.
				const cut=(bath.east-bath.west)/2+0.06;
				const valley=(attic.north-z)/Math.cos(angle);
				const outer=depth/2;
				const bottom=-half/Math.cos(angle);
				const corner=-hipRun/Math.cos(angle);
				pitchFace.lineTo(outer,corner);
				pitchFace.lineTo(outer,bottom);
				pitchFace.lineTo(cut,bottom);
				pitchFace.lineTo(cut,-valley);
				pitchFace.lineTo(-cut,-valley);
				pitchFace.lineTo(-cut,bottom);
				pitchFace.lineTo(-outer,bottom);
				pitchFace.lineTo(-outer,corner);
				pitchFace.closePath();
				const surface=new T.ExtrudeGeometry(pitchFace,{depth:0.115,bevelEnabled:false});
				part(surface,tiles,x,y+rise-0.06,z).rotation.x=angle-Math.PI/2;
				const edge=z+half-0.065;
				const segment=(length-5)/2;
				for (const sign of [-1,1]) {
					const centre=x+sign*(segment+5)/2;
					box(brick,centre,y-over*gradient+0.036,edge,segment,0.084,0.14);
					part(new T.CylinderGeometry(0.072,0.072,segment,10),iron,centre,y-over*gradient-0.059,z+half+0.042).rotation.z=Math.PI/2;
					box(oak,centre,y-over*gradient-0.06,z+half-0.035,segment,0.18,0.095);
				}
				continue;
			}
			// The scullery and passage roofs meet at north 17. The
			// concealed slope has no eaves, gutter or fascia in the loft.
			if(kitchen && side===-1) {
				const reach=z-17;
				const slope=box(tiles,x,y+rise-gradient*reach/2,z-reach/2,length,0.115,reach/Math.cos(angle));
				slope.rotation.x=-angle;
				continue;
			}
			// Lead gutter carried along the outside of the fascia.
			const serviceRange=across && z===14.6 && y===storey && side===1;
			// Eaves end where another pitch joins. The inside corners drain
			// into the lead valley rather than through the kitchen ceiling.
			const start=serviceRange ? 54+over : yardReturn && side===-1 ? 20+over : (across ? x : z)-length/2;
			const end=hip ? gardenFront+(y-over*gradient-plate)/pitch
				: kitchen && side===1 ? 50-over : (across ? x : z)+length/2;
			const edgeLength=end-start, middle=(start+end)/2;
			const tail=side*(half-0.065);
			box(brick,across ? middle : x+tail,y-over*gradient+0.036,across ? z+tail : middle,
				across ? edgeLength : 0.14,0.084,across ? 0.14 : edgeLength-0.04);
			const lip=side*(half+0.042);
			const gutter=part(new T.CylinderGeometry(0.072,0.072,edgeLength,10),iron,
				across ? middle : x+lip,y-over*gradient-0.059,across ? z+lip : middle);
			if(across) gutter.rotation.z=Math.PI/2;
			else gutter.rotation.x=Math.PI/2;
			if(serviceRange) {
				const cut=52;
				// The kitchen meets this slope at north 17. Retain the
				// weathering beneath the gable end of the narrower yard return.
				for(const [lo,hi,reach] of [[x-length/2,cut,17-z],[cut,x+length/2,half]] as const) {
					const pitch=box(tiles,(lo+hi)/2,y+rise-gradient*reach/2,z+reach/2,hi-lo,0.115,reach/Math.cos(angle));
					pitch.rotation.x=angle;
				}
				box(oak,middle,y-over*gradient-0.06,z+half-0.035,edgeLength,0.18,0.095);
				continue;
			}
			if(paired) {
				// Cut both the paired breast and the library flue out of the
				// same pitch, so neither opening cancels the other.
				const cut=(roofProfile.shaftSpacing+0.9)/2;
				function course(lo:number,hi:number,start:number,end:number) {
					if(hi<=lo || end<=start) return;
					const segment=box(tiles,x+side*(lo+hi)/2,y+rise-gradient*(lo+hi)/2,
						(start+end)/2,end-start,0.115,(hi-lo)/Math.cos(angle));
					segment.rotation.set(side*angle,-Math.PI/2,0,'YXZ');
				}
				course(0,cut,-over,gableFront-1.02);
				if(x===wingWidth/2 && side===-1) {
					const centre=westStack.north;
					const offset=x-(studySite.z-flue.x-houseOrigin.z);
					course(cut,half,-over,centre-0.29);
					course(cut,half,centre+0.29,gableFront+over);
					course(cut,offset-0.34,centre-0.29,centre+0.29);
					course(offset+0.34,half,centre-0.29,centre+0.29);
				} else course(cut,half,-over,gableFront+over);
				box(iron,x+side*cut,y+rise-gradient*cut+0.095,gableFront-0.47,0.16,0.17,1.19);
				box(oak,x+side*(half-0.035),y-over*gradient-0.06,z,0.095,0.18,length);
				continue;
			}
			if(hip) {
				const section=new T.BoxGeometry(length,0.115,half/Math.cos(angle),8,1,12);
				section.rotateX(side*angle);
				section.rotateY(-Math.PI/2);
				const points=section.getAttribute('position');
				for(let i=0;i<points.count;i++) {
					const north=points.getZ(i);
					const height=points.getY(i)+high;
					const cap=plate+roofProfile.hall-0.09+(depth/2-north)*0.65;
					// Stop the rake just inside the lead valley. Continuing the
					// low courses to the ridge takes them through the bedrooms.
					const valley=gardenFront+(height-plate+.16)/pitch;
					points.setZ(i,Math.min(north,depth/2,valley-z));
					points.setY(i,Math.min(height,cap)-high);
				}
				section.computeVertexNormals();
				part(section,tiles,x+offset,high,z);
				continue;
			}
			if((kitchen && side===1) || (yardReturn && side===-1)) {
				// Clip both pitches to the same diagonal, leaving the lead
				// channel visible between the tile edges.
				const panel=new T.BoxGeometry(length,0.115,half/Math.cos(angle));
				panel.rotateX(side*angle);
				if(!across) panel.rotateY(-Math.PI/2);
				panel.translate(across ? 0 : -offset,0,across ? offset : 0);
				const vertex=panel.getAttribute('position');
				for(let i=0;i<vertex.count;i++){
					const east=x-vertex.getX(i), north=z+vertex.getZ(i);
					if(kitchen) vertex.setX(i,x-Math.min(east,52-(north-18)-0.13));
					else vertex.setZ(i,Math.max(north,18+(52-east)+0.13)-z);
				}
				panel.computeVertexNormals();
				part(panel,tiles,x,high,z);
				const edge=half-0.035;
				if(kitchen) box(oak,42.77,y-over*gradient-0.06,z+edge,14.02,0.18,0.095);
				else box(oak,x-edge,y-over*gradient-0.06,23.24,0.095,0.18,6);

				continue;
			}
			const slope = box(tiles,across ? x : x+offset,high,across ? z+offset : z,
				length,0.115,half/Math.cos(angle));
			slope.rotation.order = 'YXZ';
			slope.rotation.y = across ? 0 : -Math.PI/2;
			slope.rotation.x = side*angle;
			const edge = side*(half-0.035);
			box(oak,across ? x : x+edge,y-over*gradient-0.06,across ? z+edge : z,
				across ? length : 0.095,0.18,across ? 0.095 : length);
		}
		const trim=paired ? 1.02+over : hip ? 1.04+over : 0;
		if(kitchen || yardReturn) {
			const cap=new T.BoxGeometry(across ? length : 0.18,0.15,across ? 0.18 : length);
			const vertex=cap.getAttribute('position');
			for(let i=0;i<vertex.count;i++){
				if(kitchen && vertex.getX(i)<0) vertex.setX(i,x-52+vertex.getZ(i));
				if(yardReturn && vertex.getZ(i)<0) vertex.setZ(i,18-z+vertex.getX(i));
			}
			cap.computeVertexNormals();
			part(cap,brick,x,y+rise+0.05,z);
		} else box(brick,x,y+rise+0.05,z-trim/2,hall ? 2*ridgeEnd : across ? length : 0.18,0.15,across ? 0.18 : length-trim);
		for (const side of [-1,1]) {
			if (!ends || (side<0 && ends===1) || (side>0 && ends===-1) || (hip && side>0)) continue;
			if(hall) {
				const end=new T.Shape();
				end.moveTo(0,0);
				end.lineTo(-hipRun,-hipRun/Math.cos(angle));
				end.lineTo(hipRun,-hipRun/Math.cos(angle));
				end.closePath();
				const cap=new T.ExtrudeGeometry(end,{depth:0.115,bevelEnabled:false});
				cap.rotateX(angle-Math.PI/2);
				cap.rotateY(-side*Math.PI/2);
				part(cap,tiles,x+side*ridgeEnd,y+rise-0.06,z);
				continue;
			}
			const shape = new T.Shape();
			shape.moveTo(-run,0);
			shape.lineTo(0,rise);
			shape.lineTo(run,0);
			if(hip && side<0) {
				const {width}=loftLights.find(light=>light.east===x)!;
				const head=attic.floor+loftHead-y;
				shape.lineTo(width/2,0);
				shape.lineTo(width/2,head);
				shape.lineTo(-width/2,head);
				shape.lineTo(-width/2,0);
			}
			if(!across && x===axis && side===1 && gradient===roofProfile.porchPitch) {
				const {width,head}=washroomPlans.bathroom.window;
				shape.lineTo(width/2,0);
				shape.lineTo(width/2,head-y);
				shape.lineTo(-width/2,head-y);
				shape.lineTo(-width/2,0);
			}
			shape.closePath();
			const offset = side*(depth/2-0.12);
			const gable = part(new T.ExtrudeGeometry(shape,{depth:0.12,bevelEnabled:false}),facing,
				across ? x+offset : x,y,across ? z : z+offset);
			gable.rotation.y = across ? -side*Math.PI/2 : side<0 ? Math.PI : 0;

		}
	}
	roof(axis,(gardenFront+hallDepth)/2,hallDepth-gardenFront,hallWidth-wingWidth,plate,true,2,pitch);
	// The garden elevation has four gables. The inner pair spring from
	// the hall wall, set back from the projecting drawing and dining rooms.
	const ridge=(gardenFront+hallDepth)/2;
	const innerWidth=axis-3-wingWidth;
	const wingPitch=2*roofProfile.wing/wingWidth;
	for(const x of [wingWidth/2,hallWidth-wingWidth/2]) {
		roof(x,gableFront/2,wingWidth,gableFront,plate,false,2,wingPitch);
		elevation('south',-0.16).light(x,plate+0.43,1.18,0.88);
	}
	// The garden photograph shows both peaks clearing the ridge.
	// Allow half a metre above it in the adapted hall, retaining the
	// measured rake rather than steepening these narrower cross-gables.
	const spring=plate+gardenPeakRise-innerWidth*roofProfile.gardenPitch/2;
	for(const {east:x,north,width,sill} of loftLights) {
		const base=attic.floor+sill;
		if(north===gardenFront) {
			for(const side of [-1,1]) box(facing,x+side*(innerWidth+width)/4,(plate+spring)/2,
				north+.9,(innerWidth-width)/2,spring-plate,1.8);
			box(facing,x,(plate+base)/2,north+.15,width,base-plate,.3);
			roof(x,(gardenFront+ridge)/2,innerWidth,ridge-gardenFront,spring,false,2,roofProfile.gardenPitch);
		} else {
			const depth=loft.south-north,top=attic.floor+loftHead+.13;
			for(const side of [-1,1]) box(iron,x+side*(width/2+.046),(top+base)/2-.16,
				north+depth/2,.092,top-base+.32,depth);
			box(iron,x,top,north+depth/2,width+.37,.095,depth+.42);
		}
		const room=roomAt(secondFloor,x,loft.south+.1);
		elevation('south',north-.16).light(x,base,width,loftHead-sill,room);
	}
	const flashing=new T.MeshStandardMaterial({color:0x807e75});
	// Lead valleys trace the intersections of the hall and the two
	// cross-gable pitches. Solve both roof planes at each end of the run.
	for(const centre of [wingWidth+innerWidth/2,eastWing-innerWidth/2]) {
		for(const side of [-1,1]) {
			const start=Math.max(gardenFront,gardenFront+(spring-plate)/pitch);
			const seam=(north:number)=>{
				const rise=(north-gardenFront)*pitch;
				const east=centre+side*(gardenPeakRise-rise)/roofProfile.gardenPitch;
				return new T.Vector3(-east,plate+rise+0.14,north);
			};
			const a=seam(start), b=seam(ridge);
			// Continue down the common eaves channel to the gutter.
			const outlet=gardenFront-0.24;
			if(start>outlet) {
				const channel=box(flashing,-a.x,a.y-0.02,(start+outlet)/2,0.29,0.058,start-outlet);
				channel.rotation.x=-Math.atan(0.04/(start-outlet));
			}
			const middle=a.clone().lerp(b,0.5);
			const lead=box(flashing,-middle.x,middle.y,middle.z,0.24,0.056,a.distanceTo(b));
			lead.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),b.sub(a).normalize());
			for(const lip of [-1,1]) {
				const edge=box(iron,0,0,0,0.028,0.067,lead.scale.z);
				edge.quaternion.copy(lead.quaternion);
				edge.position.copy(middle).add(new T.Vector3(lip*0.117,0.022,0).applyQuaternion(lead.quaternion));
			}
		}
	}
	// The longer north valleys meet the outer wing roofs above the court.
	for(const side of [-1,1]) {
		const distance=roofProfile.wing/pitch;
		const vector=new T.Vector3(-side*wingWidth/2,roofProfile.wing,-distance);
		const valley=box(flashing,axis+side*(axis-wingWidth*0.75),plate+roofProfile.wing/2+0.14,hallDepth-distance/2,
			0.25,0.065,vector.length());
		valley.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),vector.normalize());
	}
	// Raise the porch through the north pitch, with an attic over the lobby.
	// The porch roof edge runs from (575,402) to (667,295).
	const {porchPitch}=roofProfile;
	const porchPlate=plate+roofProfile.porch-2.5*porchPitch;
	const porchFoot=hallDepth-(porchPlate-plate)/pitch;
	const mid=(plate+porchPlate)/2;
	for(const side of [-1,1]) box(facing,axis+side*2.35,mid,(porch.north+porchFoot)/2,0.3,porchPlate-plate,porch.north-porchFoot);
	const bathLight=washroomPlans.bathroom.window;
	for(const side of [-1,1]) box(facing,axis+side*(4.4+bathLight.width)/4,mid,porch.north-.15,
		(4.4-bathLight.width)/2,porchPlate-plate,.3);
	box(facing,axis,(plate+bathLight.sill)/2,porch.north-.15,bathLight.width,bathLight.sill-plate,.3);
	// Only the outer gable is closed. The inner end meets the attic route.
	// Trim the concealed tail of the porch roof inside the main pitch.
	// Otherwise its eaves cross both ends of the attic landing.
	const porchStart=loft.north+.4;
	roof(axis,(porch.north+porchStart)/2,5,porch.north-porchStart,porchPlate,false,1,porchPitch);
	elevation('north',porch.north).light(axis,bathLight.sill,bathLight.width,bathLight.head-bathLight.sill);
	// Four low lead-roofed dormers, bedded into the main roof slope.
	for(const x of [11,13.8,22.2,25]) {
		const nose=hallDepth-1.85, sill=plate+1.85*pitch;
		box(iron,x,sill+0.035,nose+0.07,1.63,0.095,0.23).rotation.x=Math.atan(pitch);
		box(oak,x,sill+0.44,nose-0.75,1.38,1.04,1.5);
		for(const side of [-1,1]) box(iron,x+side*0.7,sill+0.45,nose-0.63,0.075,1.05,1.58);
		elevation('north',nose+0.16).light(x,sill+0.06,1.16,0.82);
		box(iron,x,sill+1.04,nose-0.66,1.62,0.11,1.76).rotation.x=0.08;
	}
	roof(wingWidth+1.2,18,2.4,4,plate,false,1);
	roof((serviceEnd+hallWidth)/2,14.6,6.8,serviceEnd-hallWidth,wallPlate,true,2);
	// Continue the kitchen pitch over the recessed scullery as a sheltered walk.
	box(slate,40,storey+.80,19.08,8,.115,2.28*Math.hypot(1,.78)).rotation.x=Math.atan(.78);
	box(slate,46.95,wallPlate+.80,19.08,6.18,.115,2.28*Math.hypot(1,.78)).rotation.x=Math.atan(.78);
	// The pitches intersect at north 17. Step the lead up the east wall.
	for(const [from,to,rise] of [[11.2,14.6,0],[14.6,17,3.4],[17,18,1],[18,20.24,2]] as const) {
		const rising=from===11.2 || from===17;
		const run=to-from;
		const upstand=box(flashing,hallWidth+0.039,storey+0.78*(rise+(rising ? 1 : -1)*run/2)+0.143,
			(from+to)/2,0.078,0.24,run*Math.hypot(1,0.78));
		upstand.rotation.x=(rising ? -1 : 1)*Math.atan(0.78);
	}
	for(const east of [36.38,40.64]) {
		box(oak,east,storey-0.31,19.52,0.14,0.14,1.32);
		box(oak,east,storey-0.64,19.49,0.12,0.12,1.14).rotation.x=-0.62;
	}
	roof(52,22,4,8,storey,false,1);
	// Fold the valley up beneath each cut tile edge.
	const drain=new T.Vector3(-49.76,storey-0.24*0.78+0.075,20.24);
	const junction=new T.Vector3(-52,storey+2*0.78+0.075,18);
	const centre=drain.clone().lerp(junction,0.5);
	const tray=box(flashing,-centre.x,centre.y,centre.z,0.42,0.055,drain.distanceTo(junction));
	tray.rotation.set(Math.atan(0.78/Math.SQRT2),Math.PI/4,0,'YXZ');
	for(const side of [-1,1]) {
		const welt=box(iron,-centre.x+side*0.075,centre.y+0.052,centre.z-side*0.075,0.034,0.096,tray.scale.z);
		welt.rotation.copy(tray.rotation);
	}
	roof(45,29.5,3,18,storey,true,2);
	// Tall, separately capped brick shafts rise from a shared shoulder.
	// The court stacks stand across the ridge, the side stacks along it.
	const flueMouths=new Map<HearthRoom,T.Vector3>();
	function stack(x:number,z:number,base:number,shoulder:number,top:number,count:number,across:boolean,hearth?:HearthRoom) {
		const spacing=across && count===2 ? z===11.8 ? 0.62 : roofProfile.shaftSpacing : 0.76;
		const span=(count-1)*spacing+0.9;
		function course(material:T.Material,y:number,h:number,w:number,d:number) {
			const bore=.32;
			function strip(along:number,cross:number,width:number,depth:number) {
				box(material,x+(across?along:cross),y,z+(across?cross:along),across?width:depth,h,across?depth:width);
			}
			for(const side of [-1,1]) strip(0,side*(d+bore)/4,w,(d-bore)/2);
			let edge=-w/2;
			for(let i=0;i<count;i++) {
				const centre=(i-(count-1)/2)*spacing;
				const end=centre-bore/2;
				strip((edge+end)/2,0,end-edge,bore);
				edge=centre+bore/2;
			}
			strip((edge+w/2)/2,0,w/2-edge,bore);
		}
		if(x===42 && z===15) {
			// The service stack is seen from beside the range. Build the
			// exposed courses with 6 mm mortar beds and staggered joints.
			const ceiling=2.96;
			course(facing,(ceiling+shoulder)/2,shoulder-ceiling,span,1.1);
			course(lime,(ceiling+base)/2,ceiling-base,span-0.024,1.076);
			for(let row=0;row<16;row++) {
				const bottom=ceiling*row/16, height=ceiling/16;
				const widths=row%2 ? [0.334,0.596,span-0.93] : [0.651,0.593,span-1.244];
				let edge=-span/2;
				for(const [i,width] of widths.entries()) {
					const block=box(stepStone,x,bottom+height/2,z+edge+width/2,1.10,height-0.006,width-0.006);
					block.scale.x-=0.004*(1+Math.sin(row*13+i*41));
					edge+=width;
				}
			}
		} else course(facing,(base+shoulder)/2,shoulder-base,span,1.1);
		// The upper bedrooms and nursery see a plastered chimney breast.
		// Line its front and returns only up to the inner face of the gable.
		const gableBreast=z===gableFront-.47, nurseryBreast=x===hallWidth && z===5.9;
		if(gableBreast || nurseryBreast) {
			const room=nurseryBreast ? 'Nursery' : x<axis ? 'Guest room' : 'East bedroom';
			const paper=distemper.get(room)!;
			const face=(gableBreast ? z : x)-.55;
			const wall=gableBreast ? gableFront-.32 : hallWidth-.32;
			const along=gableBreast ? x : z;
			function breast(m:T.Material,y:number,h:number,depth:number,thickness:number) {
				box(m,gableBreast ? along : face-depth,y,gableBreast ? face-depth : along,
					gableBreast ? span+2*depth+thickness : thickness,h,gableBreast ? thickness : span+2*depth+thickness);
				for(const side of [-1,1]) {
					const end=along+side*(span/2+depth);
					const start=face-depth+thickness/2, mid=(start+wall)/2;
					box(m,gableBreast ? end : mid,y,gableBreast ? mid : end,
						gableBreast ? thickness : wall-start,h,gableBreast ? wall-start : thickness);
				}
			}
			breast(paper,(storey+plate)/2,plate-storey,.005,.01);
			breast(oak,storey+.085,.17,.021,.025);
			breast(lime,storey+2.49,.06,.022,.036);
		}
		// Fold the apron over the downhill tiles and turn it up
		// against the breast. Each wing straddles two opposing pitches.
		if(z===11.8) {
			const bottom=plate+roofProfile.hall-(z+0.55-ridge)*pitch;
			box(flashing,x,bottom+0.14,z+0.57,span+0.08,0.32,0.055);
			box(flashing,x,bottom+0.075-0.13*pitch,z+0.68,span+0.16,0.046,0.31*Math.hypot(1,pitch)).rotation.x=Math.atan(pitch);
		} else if(z===gableFront-0.47) {
			const bottom=plate+roofProfile.wing-span*0.5*wingPitch;
			for(const side of [-1,1]) {
				box(flashing,x+side*(span/2+0.018),bottom+0.13,z,0.046,0.29,1.14);
				box(flashing,x+side*(span/2+0.12),bottom+0.09-0.12*wingPitch,z,
					0.29*Math.hypot(1,wingPitch),0.045,1.16).rotation.z=side*Math.atan(wingPitch);
			}
		}
		course(iron,shoulder-0.65,0.16,span+0.065,1.165);
		course(stone,shoulder-0.46,0.14,span+0.16,1.24);
		course(brick,shoulder,0.29,span+0.1,1.2);
		for(let i=0;i<count;i++) {
			const offset=(i-(count-1)/2)*spacing;
			const sx=across?x+offset:x, sz=across?z:z+offset;
			function rim(material:T.Material,y:number,h:number,width:number) {
				const bore=.32, thick=(width-bore)/2, offset=(width+bore)/4;
				for(const side of [-1,1]) {
					box(material,sx+side*offset,y,sz,thick,h,width);
					box(material,sx,y,sz+side*offset,bore,h,thick);
				}
			}
			rim(brick,(shoulder+top)/2,top-shoulder,.57);
			rim(brick,top-.14,.11,.64);
			rim(stone,top,.1,.71);
			if(hearth && i===0) flueMouths.set(hearth,new T.Vector3(houseOrigin.x+sz,top+.05,houseOrigin.z+sx));
		}
	}
	stack(westStack.east,westStack.north,-1.2,9.2,plate+roofProfile.sideStack,3,false,'Drawing room');
	stack(hallWidth,5.9,-1.2,9.2,plate+roofProfile.sideStack,3,false,'Dining room');
	for(const x of [wingWidth/2,hallWidth-wingWidth/2]) {
		stack(x,gableFront-0.47,storey,plate+roofProfile.wing,plate+roofProfile.cap,2,true,x===wingWidth/2?'Library':undefined);
	}
	stack(12.4,11.8,plate,10.1,plate+roofProfile.hallStack,1,true);
	stack(hallChimney.east,hallChimney.north,plate,10.1,plate+roofProfile.hallStack,2,true,'Hall');
	stack(42,15,-1.2,5.65,7.6,2,false);
	// The garden bay carries the copper dome on the centreline of the hall.
	const copper=new T.MeshStandardMaterial({roughness:0.49,metalness:0.55,color:0x446e64,side:T.DoubleSide});
	// Standing seams follow the shell as the slit rotates.
	copper.customProgramCacheKey=()=> 'standing-seam-copper';
	copper.onBeforeCompile=shader=>{
		shader.vertexShader='varying vec3 copperPoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',
			'#include <begin_vertex>\ncopperPoint=position;');
		shader.fragmentShader='varying vec3 copperPoint;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
			#include <map_fragment>
			float strip=atan(copperPoint.z,copperPoint.x)*16.0/PI;
			float width=max(0.014,fwidth(strip));
			float seam=1.-smoothstep(0.0,width,abs(fract(strip+0.5)-0.5));
			float patina=sin(strip*1.9+sin(copperPoint.y*6.))*cos(5.*strip+copperPoint.y);
			diffuseColor.rgb*=1.+0.12*patina+0.09*sin(54.*floor(strip))-0.46*seam*min(1.,0.12/width);
		`);
	};
	const {east:tx,north:tz,radius:r,deck}=tower;
	// Unroll the drum by arc length. A planar projection collapses
	// the masonry along the two diagonal tangents of the cylinder.
	// Capture before the garden wraps each material with its lighting pass.
	const stoneCourses=facing.onBeforeCompile.bind(facing);
	const drum=facing.clone();
	drum.customProgramCacheKey=()=> 'observatory-drum';
	drum.onBeforeCompile=(shader,renderer)=>{
		stoneCourses(shader,renderer);
		shader.fragmentShader='#define ROUND_MASONRY\n'+shader.fragmentShader;
		shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',
			'#include <begin_vertex>\nvMapUv.x=uv.x;');
	};
	// Leave the north doorway inside the roof, above the hall ceiling.
	const halfDoor=Math.asin(attic.width/(2*r));
	const lintel=attic.floor+attic.headroom;
	function drumSection(bottom:number,segments:number,start:number,arc:number) {
		const section=new T.CylinderGeometry(r,r,deck+1-bottom,segments,1,true,start,arc);
		const uv=section.getAttribute('uv');
		// Both sections share one circumference, including the narrow lintel.
		for(let i=0;i<uv.count;i++) uv.setX(i,(start+uv.getX(i)*arc)/(2*Math.PI));
		part(section,drum,tx,(deck+1+bottom)/2,tz);
	}
	drumSection(plate,32,halfDoor,2*Math.PI-2*halfDoor);
	drumSection(lintel,3,-halfDoor,2*halfDoor);
	// Subfloor visible through the slit before the deck furnishings are loaded.
	part(new T.CircleGeometry(r,32),recess,tx,deck-0.012,tz).rotation.x=-Math.PI/2;
	const lining=new T.MeshStandardMaterial({color:0x283431,side:T.BackSide});
	part(new T.CylinderGeometry(r-0.025,r-0.025,1,32,1,true),lining,tx,deck+0.5,tz);
	for(const y of [plate,deck,deck+1]) part(new T.CylinderGeometry(r+0.1,r+0.1,0.14,32,1,true),stone,tx,y,tz);
	const cap=part(new T.SphereGeometry(r,40,16,tower.slit,2*Math.PI-2*tower.slit,0,Math.PI/2),copper,tx,deck+1,tz);
	cap.name='Observatory shutter';
	cap.rotation.y=-house.rotation.y;
	const shield=new T.Mesh(new T.SphereGeometry(r+0.045,14,20,-tower.slit-0.025,2*tower.slit+0.05,0,Math.PI/2),copper);
	shield.name='Storm shutter';
	shield.rotation.y=tower.slit*2+0.055;
	cap.add(shield);
	for(let i=0;i<12;i++) {
		const a=i*Math.PI/6;
		const base=i===0 ? lintel : plate;
		const band=box(stone,tx+(r+0.01)*Math.sin(a),(base+deck+1)/2,tz+(r+0.01)*Math.cos(a),0.14,deck+1-base,0.14);
		band.rotation.y=-a;
		// Narrow leaded stair lights between the ribs on the garden side.
		if(i<3 || i>8) continue;
		const mid=a+Math.PI/12;
		function light(material:T.Material,y:number,width:number,height:number,offset:number) {
			const d=r+offset;
			box(material,tx+d*Math.sin(mid),y,tz+d*Math.cos(mid),width,height,0.075).rotation.y=-mid;
		}
		const sill=plate+0.44;
		light(stone,sill+0.69,0.82,1.52,0.012);
		light(roofGlass,sill+0.69,0.58,1.29,0.056);
		rainPanes.push({centre:new T.Vector3(-tx-(r+.056)*Math.sin(mid),sill+.69,tz+(r+.056)*Math.cos(mid)),
			yaw:Math.PI-mid,width:.58,height:1.29,columns:2,rows:3,offset:.0385});
		light(stone,sill,0.93,0.11,0.1);
		light(iron,sill+0.69,0.032,1.3,0.098);
		for(const y of [0.45,0.92]) light(iron,sill+y,0.58,0.025,0.098);
	}
	// The two wing gutters discharge at their outer corners. Offset the
	// shoes below the eaves and hold each pipe clear of the string course.
	const pipe=new T.CylinderGeometry(1,1,1,10);
	for(const side of [-1,1]) for(const n of [0.46,gableFront-0.46]) {
		const x=axis+side*(axis+0.16);
		const head=plate-0.24*wingPitch-0.06;
		part(pipe,iron,x,(head-0.52)/2,n).scale.set(0.058,head+0.52,0.058);
		box(iron,x+side*0.06,head-0.05,n,0.27,0.19,0.22);
		for(const y of [0.42,storey+0.42,head-0.45]) {
			part(pipe,iron,x,y,n).scale.set(0.079,0.068,0.079);
			box(iron,x-side*0.09,y,n,0.18,0.055,0.06);
		}
	}
	// Moulded string courses tie the projecting wings to the central range.
	for (const [face,start,end] of [[west,0, gableFront],[front,0,wingWidth],
		[front,eastWing,hallWidth],[elevation('south',0),0,wingWidth],[elevation('south',0),eastWing,hallWidth],
		[south,wingWidth,axis-3],[south,axis+3,eastWing]] as const) {
		face.block(stone,(start+end)/2,storey-0.04,0.032,end-start,0.14,0.13);
		face.block(stone,(start+end)/2,storey+0.07,0.01,end-start,0.09,0.11);
	}
	for(const face of [elevation('east',wingWidth),elevation('west',eastWing)] as const) {
		const end=gardenFront-0.097;
		face.block(stone,end/2,storey-0.04,0.032,end,0.14,0.13);
		face.block(stone,end/2,storey+0.07,0.01,end,0.09,0.11);
	}
	// A tiled canopy of small overlapping sprays breaks up the silhouette
	// of the clipped plants without submitting individual leaves.
	const random=seededRandom(1937);
	const needles=new Uint8Array(128*128*4);
	for(let i=0;i<needles.length;i+=4) {
		const light=104+70*random();
		needles.set([light,light,light,255],i);
	}
	for(let i=0;i<1500;i++) {
		const x=random()*128, y=random()*128, angle=random()*Math.PI*2;
		const tone=135+110*random();
		for(let j=0;j<5;j++) {
			const u=x+j*Math.cos(angle), v=y+j*Math.sin(angle);
			for(const side of [-1,1]) {
				const a=angle+side*0.94;
				for(let k=0;k<3;k++) {
					const col=Math.floor(u+k*Math.cos(a))&127;
					const row=Math.floor(v+k*Math.sin(a))&127;
					needles.set([tone-16,tone,tone-12,255],4*(row*128+col));
				}
			}
		}
	}
	const foliage=new T.DataTexture(needles,128,128);
	foliage.wrapS=foliage.wrapT=T.RepeatWrapping;
	foliage.magFilter=T.LinearFilter;
	foliage.minFilter=T.LinearMipmapLinearFilter;
	foliage.generateMipmaps=true;
	foliage.needsUpdate=true;
	const yew=new T.MeshLambertMaterial({color:0x526133,map:foliage,vertexColors:true});
	foliage.repeat.set(6,6);
	const crown=new T.IcosahedronGeometry(1,7);
	const leaf=crown.getAttribute('position');
	const shades=[];
	for(let i=0;i<leaf.count;i++) {
		const n=Math.sin(leaf.getX(i)*177+leaf.getY(i)*217+leaf.getZ(i)*311);
		const tint=0.85+0.25*n+0.28*leaf.getY(i);
		shades.push(tint,tint,tint);
		const scale=1+0.025*n+0.019*Math.sin(leaf.getY(i)*9+leaf.getZ(i)*5);
		leaf.setXYZ(i,leaf.getX(i)*scale,leaf.getY(i)*scale,leaf.getZ(i)*scale);
	}
	crown.setAttribute('color',new T.Float32BufferAttribute(shades,3));
	const hedge=new T.BoxGeometry(12.94,3.62,0.96,165,38,5);
	const hedging=hedge.getAttribute('position'), hedgeUV=hedge.getAttribute('uv');
	const tips=[];
	for(let i=0;i<hedging.count;i++) {
		const x=hedging.getX(i),y=hedging.getY(i),z=hedging.getZ(i);
		// Duplicate corners on adjacent faces must get the same offset.
		const hash=Math.sin(71*x+42*y+51*z)*3141;
		const growth=2*(hash-Math.floor(hash))-1;
		const shoulder=T.MathUtils.smoothstep(y,1.54,1.81);
		const tone=0.73+0.21*growth+0.27*y-0.19*shoulder;
		const taper=0.16*shoulder*Math.sign(z)*Math.min(1,Math.abs(z)/0.48);
		tips.push(tone,tone,tone);
		hedging.setXYZ(i,x,y+(y>1.72 ? 0.029 : 0.018)*growth+0.131*Math.cos(x*2.4)+0.026*Math.sin(x*4)+0.038*Math.cos(x*0.94),z-taper+0.029*growth+0.04*Math.sin(x*4+y*3));
		hedgeUV.setXY(i,(x+z)/3.6,(y+z)/3.6);
	}
	hedge.setAttribute('color',new T.Float32BufferAttribute(tips,3));
	hedge.computeVertexNormals();
	// The hedge is clipped to a rounded shoulder, without a hard seam
	// between the upper leaves and the two vertical faces.
	const normals=hedge.getAttribute('normal');
	for(let i=0;i<hedging.count;i++) {
		const z=hedging.getZ(i),y=hedging.getY(i);
		if(y<1.53 || Math.abs(normals.getX(i))>0.8) continue;
		const a=Math.atan2(Math.max(0,y-1.53),Math.max(0,Math.abs(z)-0.17));
		normals.setXYZ(i,0,Math.sin(a),Math.sign(z)*Math.cos(a));
	}
	// Fine stippled leaf faces on the clipped hedge, independent of the
	// longer sprays on the free-growing shrubs.
	const speckle=new Uint8Array(128*128*4);
	for(let i=0;i<speckle.length;i+=4) {
		const tone=100+random()*148;
		speckle.set([tone-14,tone,tone-8,255],i);
	}
	// Overlap individual leaves across the texture boundary, so the
	// clipped face retains small sprays even between the outer shoots.
	const sprays=seededRandom(8462);
	for(let i=0;i<850;i++) {
		const x=Math.floor(128*sprays()), y=Math.floor(128*sprays());
		const angle=sprays()*Math.PI, c=Math.cos(angle), s=Math.sin(angle);
		const light=100+150*sprays();
		for(let dx=-4;dx<=4;dx++) for(let dy=-4;dy<=4;dy++) {
			const u=dx*c+dy*s, v=dy*c-dx*s;
			if(u*u/16+v*v/4>1) continue;
			const tone=light*(v>0 ? 1 : 0.63);
			const pixel=((x+dx+128)%128+128*((y+dy+128)%128))*4;
			speckle.set([tone*0.89,tone,tone*0.69,255],pixel);
		}
	}
	const hedgeMap=new T.DataTexture(speckle,128,128);
	hedgeMap.wrapS=hedgeMap.wrapT=T.RepeatWrapping;
	hedgeMap.repeat.set(1.54,1.54);
	hedgeMap.anisotropy=4;
	hedgeMap.generateMipmaps=true;
	hedgeMap.minFilter=T.LinearMipmapLinearFilter;
	hedgeMap.magFilter=T.LinearFilter;
	hedgeMap.needsUpdate=true;
	const clipped=new T.MeshLambertMaterial({color:0x526133,map:hedgeMap,vertexColors:true});
	// Distribute short leaf sprays over the clipped surface at the
	// library windows. A golden-angle spiral avoids bunching at the poles.
	const tipsGeometry=new T.BufferGeometry();
	const blades:number[]=[], hues:number[]=[];
	for(let i=0;i<900;i++) {
		const y=2*(i+0.5)/900-1, angle=i*2.39996323;
		const reach=Math.sqrt(1-y*y);
		const radial=new T.Vector3(reach*Math.cos(angle),y,reach*Math.sin(angle));
		const tangent=new T.Vector3(-Math.sin(angle),0,Math.cos(angle));
		const up=new T.Vector3().crossVectors(tangent,radial);
		const base=radial.clone().multiplyScalar(0.96+random()*0.07);
		const green=0.63+0.34*y+random()*0.62;
		for(let j=0;j<4;j++) {
			const turn=j*1.57+random();
			const end=base.clone().addScaledVector(radial,0.036+random()*0.073)
				.addScaledVector(tangent,0.084*Math.cos(turn)).addScaledVector(up,0.058*Math.sin(turn));
			const spread=tangent.clone().multiplyScalar(-0.028*Math.sin(turn)).addScaledVector(up,0.019*Math.cos(turn));
			blades.push(...base.clone().sub(spread).toArray(),...base.clone().add(spread).toArray(),...end.toArray());
			for(const value of [green*0.46,green*0.7,green]) hues.push(value,value,value);
		}
	}
	tipsGeometry.setAttribute('position',new T.Float32BufferAttribute(blades,3));
	tipsGeometry.setAttribute('color',new T.Float32BufferAttribute(hues,3));
	tipsGeometry.computeVertexNormals();
	// The lower third of each gate yew is buried in the bank.
	const aboveGround=tipsGeometry.clone();
	aboveGround.setIndex(Array.from({length:600*12},(_,i)=>300*12+i));
	const shoots=new T.MeshLambertMaterial({color:0x536932,vertexColors:true,side:T.DoubleSide});
	function clippedYew(x:number,y:number,n:number,w:number,h:number,close:boolean,buried=false) {
		const shrub=part(crown,yew,x,y,n);
		shrub.rotation.y=5*random();
		shrub.scale.set(w,h,w);
		if(close) {
			const leaves=part(buried ? aboveGround : tipsGeometry,shoots,x,y,n);
			leaves.rotation.y=shrub.rotation.y;
			leaves.scale.copy(shrub.scale);
		}
	}
	for(const x of [1.4,5.3,hallWidth-6.75,hallWidth-2.4]){
		for(const n of [-1.3,gableFront+1.5]){
			part(new T.CylinderGeometry(0.09,0.105,1.14,8),oak,x,-0.28,n);
			const low=x===1.4 || x===hallWidth-6.75;
			const stature=(low ? 0.49 : 1.04)+0.19*Math.cos(x+n);
			clippedYew(x,stature-0.45,n,(low ? 0.67 : 0.44)+random()*0.16,stature+random()*0.19,true);
		}
	}
	// Staggered clumps follow the wing footings and climb the blind
	// corners. Keep the two library lights and the entrance path clear.
	function tuft(x:number,y:number,n:number,w:number,h:number,d:number) {
		const leaves=part(borderLeaves,shoots,x,y,n);
		leaves.rotation.z=0.48*Math.cos(x*7+1.5*Math.cos(3*n));
		leaves.rotation.y=random()*6.28;
		const habit=0.82+0.36*Math.sin(6.2*x+2.7*n);
		leaves.scale.set(w*(1.72-habit*0.79),h*habit,d);
		// Keep the entire rotated spray on the garden side of the pump-yard wall.
		if(x>hallWidth-2 && n>gableFront && n<yardGate.north) {
			leaves.updateMatrix();
			if(!borderLeaves.boundingBox) borderLeaves.computeBoundingBox();
			const spread=borderLeaves.boundingBox!.clone().applyMatrix4(leaves.matrix);
			const gardenFace=-hallWidth+0.24;
			leaves.position.x+=Math.max(0,gardenFace-spread.min.x);
		}
	}
	// Each border clump has nine overlapping shoots. The two folded
	// leaves at each node share the same root, with no solid underbody.
	const borderLeaves=new T.BufferGeometry();
	const leafPoints:number[]=[], leafColours:number[]=[];
	const leafRandom=seededRandom(31142);
	for(let i=0;i<9;i++) {
		const a=i*2.4, r=Math.sqrt(i/9);
		const u=Math.cos(a), v=Math.sin(a);
		const height=1.16-0.67*r+0.33*leafRandom();
		for(const level of [0,1]) for(const side of [-1,1]){
			const reach=0.52*r+0.12+0.34*level;
			const spread=0.19+0.23*leafRandom();
			const h=height*(1-0.27*level);
			const root=[r*u*0.38,-0.14,r*v*0.38];
			const mid=[reach*u*0.8,h*0.71,reach*v*0.8];
			const wing=[reach*u-side*v*spread,h*0.56,reach*v+side*u*spread];
			const tip=[reach*u*1.13-side*v*spread*0.48,h,reach*v*1.13+side*u*spread*0.48];
			leafPoints.push(...root,...mid,...wing,...wing,...mid,...tip);
			const tint=0.74+leafRandom()*0.58;
			for(const tone of [0.24,0.93,0.67,0.67,0.93,1.31])
				leafColours.push(tint*tone,tint*tone,tone);
		}
	}
	borderLeaves.setAttribute('position',new T.Float32BufferAttribute(leafPoints,3));
	borderLeaves.setAttribute('color',new T.Float32BufferAttribute(leafColours,3));
	borderLeaves.computeVertexNormals();
	const footing=-2.5;
	for(const finish of [stone,copper,clipped,yew,shoots]) finish.userData.exposed=true;
	const vineGrowth=seededRandom(333);
	const runners=shoots.clone();
	runners.color.setHex(0x475f2b);
	const ivy=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
	for(const side of [-1,1]) {
		const corner=axis+side*(axis-wingWidth+0.32);
		for(const face of [-1,1]) {
			const vine=wallIvy(vineGrowth,side,face);
			const plant=part(vine,ivy,corner,0,face>0 ? gableFront : 0);
			if(side<0) plant.scale.set(face>0 ? 0.88 : 0.78,face>0 ? 1.08 : 0.69,1);
			else plant.scale.set(face>0 ? 0.84 : 0.77,face>0 ? 0.69 : 1.16,1);
			if(face<0) {
				// Short lateral sprays trained across the masonry below the sill.
				for(let j=0;j<(side>0 ? 17 : 6);j++) {
					const u=0.23+(side>0 ? 0.27 : 0.21)*j;
					const lateral=part(borderLeaves,runners,corner+side*u,(side>0 ? 2.94 : 1.99)+0.13*u+0.24*Math.sin(2*u+side),-0.13);
					const taper=1-0.75*Math.pow(j/(side>0 ? 17 : 6),2);
					lateral.scale.set(0.39*taper,taper*(0.33+0.14*Math.sin(j*1.3)),0.18);
					lateral.rotation.z=-side*(0.79+0.52*Math.cos(j*0.84));
				}
			}
			// Train the return up the masonry pier before the nearest jamb.
			// Its lower shoots start at the local soil level.
			const end=face>0 ? gableFront : 0;
			const nearest=face>0 ? (side<0 ? 21.35+0.56 : 21+0.665) : 2.3-0.85;
			vine.computeBoundingBox();
			const bounds=vine.boundingBox!;
			const reach=Math.max(Math.abs(bounds.min.x),Math.abs(bounds.max.x));
			const spread=(Math.abs(end-nearest)-0.42)/reach;
			const rootX=corner-side*0.33;
			const returnVine=part(vine,ivy,rootX,ground(rootX,end)+0.17,end-face*0.21);
			returnVine.rotation.y=-side*face*Math.PI/2;
			returnVine.scale.set(spread,face>0 ? 1.09 : 0.97,1);
		}
		for(let i=0;i<22;i++) {
			const x=axis+side*(axis-wingWidth+0.13+i*0.37+random()*0.31);
			const size=0.15+0.52*random()+0.19*Math.cos(i*0.86+side);
			const row=gableFront+0.64+random()*0.48;
			const shoulder=Math.pow(Math.abs(Math.cos(i*0.15)),4);
			tuft(x,ground(x,row)+0.14,row,0.52,size+0.35+0.69*shoulder,0.58);
			const z=-0.46-random()*0.68;
			if(i%3===0) tuft(x,ground(x,z)+0.08,z-0.42,0.77,0.22,0.53);
			else tuft(x,ground(x,z)+0.06,z,0.42+random()*0.27,size+0.26+0.55*shoulder,0.53+random()*0.38);
		}
		// Ground the outer border below the fall of the drive. Let the
		// coping show through between distinct groups of ground cover.
		for(const centre of [3.6,7.9,13.8]) {
			// Three established yews flank each gatepost. Use full leaf
			// sprays here and smaller clumps farther along the boundary.
			const gate=centre===3.6;
			for(let i=-1;i<=1;i++) {
				const x=axis+side*(centre+i*0.73+random()*0.13);
				const size=0.34+random()*0.32;
				const z=35.15+random()*0.93+0.26*Math.cos(3.3*x);
				const y=ground(x,z)+0.29*size;
				const height=size*(0.71+random()*0.56);
				if(gate || i===0) clippedYew(x,y,z,size,height,true,true);
				else tuft(x,y,z,size,height,size*0.88);
			}
		}
	}
	// Historic England 1001214: four lawn quarters with herbaceous and shrub
	// edges. Group the flowers in drifts around the crossed walks; leave the
	// junction open and keep the approach to the porch and gate piers clear.
	const courtGrowth=seededRandom(1902);
	const stem=new T.CylinderGeometry(0.003,0.005,1,5);
	const stalk=new T.MeshLambertMaterial({color:0x566640});
	const floret=new T.IcosahedronGeometry(1,0);
	const ivory=new T.MeshLambertMaterial({color:0xe9dfc2});
	const mauve=new T.MeshLambertMaterial({color:0xaf96b4});
	for(const side of [-1,1]) {
		for(const [start,end] of [[porch.north+1,25.38],[27.83,33.76]] as const) {
			plantedBorder(house,end-start,(along,across)=>{
				const n=start+along, x=axis+side*(1.83+across);
				return new T.Vector3(-x,ground(x,n),n);
			},courtGrowth);
			for(let i=0;i<4;i++) {
				const n=start+(i+0.5)*(end-start)/4;
				const x=axis+side*(2.33+0.24*courtGrowth());
				const size=0.35+0.26*courtGrowth();
				clippedYew(x,ground(x,n)+0.14,n,size,size*(0.74+0.43*courtGrowth()),false);
				for(let j=0;j<11;j++) {
					const east=x+0.6*(courtGrowth()-0.5), north=n+1.12*(courtGrowth()-0.5);
					const base=ground(east,north), height=size+0.18+0.35*courtGrowth();
					part(stem,stalk,east,base+height/2,north).scale.y=height;
					for(let k=0;k<6;k++) {
						const angle=k*2.4, radial=Math.sqrt(k/5)*0.058;
						part(floret,i%2 ? ivory : mauve,east+radial*Math.cos(angle),
							base+height-0.018*k/5,north+radial*Math.sin(angle)).scale.set(.035,.027,.035);
					}
				}
			}
		}
		for(const n of [25.13,28.07]) {
			plantedBorder(house,9.8,(along,across)=>{
				const x=axis+side*(2.8+along), north=n+across*0.85;
				return new T.Vector3(-x,ground(x,north),north);
			},courtGrowth);
		}
	}
	// Shrubs under the hall lights and around the feet of the wing yews.
	const underplant=seededRandom(736);
	for(const side of [-1,1]) {
		for(let i=0;i<11;i++) {
			const x=axis+side*(3.15+0.54*i+0.37*underplant());
			const n=hallDepth+0.51+underplant()*0.41;
			tuft(x,ground(x,n)+0.13,n,0.53,0.33+0.81*underplant(),0.63);
		}
		for(let i=0;i<11;i++) {
			const x=axis+side*(11+0.48*i+0.33*underplant());
			const n=gableFront+1.12+0.47*underplant();
			tuft(x,ground(x,n)+0.09,n,0.44,0.18+0.46*underplant(),0.49);
		}
	}
	// Layer leafy drifts in front of the yews, with taller shoulders
	// against the blind returns and gaps below the library lights.
	for(const side of [-1,1]) {
		for(const group of [10.9,13.4,16.7]) {
			const spread=0.53+underplant()*0.42;
			for(let i=0;i<8;i++) {
				const x=axis+side*(group+spread*Math.cos(i*2.4));
				const n=gableFront+1.6+underplant()*0.97;
				const h=(group===13.4 ? 0.34 : 0.81)*(0.5+underplant());
				tuft(x,ground(x,n)+0.08,n,0.39+0.25*underplant(),h,0.53);
			}
		}
		for(const face of [-1,1]){
			const runner=part(wallIvy(vineGrowth,-side,face),ivy,axis+side*17.79,0,face>0 ? gableFront : 0);
			runner.scale.set(face<0 ? (side<0 ? 0.63 : 0.87) : 0.58,(side*face>0 ? 0.48 : 0.98)+underplant()*0.27,1);
		}
	}
	// Low evergreen mounds outside the formal clipped hedge. Grow
	// overlapping heads from each stool, leaving gaps for the gardener.
	const shrubRandom=seededRandom(17541);
	for(const [east,north,width,height] of [
		[39.2,9.25,1.34,1.14],[41,8.6,1.2,0.91],[47.7,9.36,1.04,1.43],
		[57,8.26,1.43,1.02],[60.1,7.39,1.13,1.37],[62.3,8.9,1.27,1.09],
		[4.3,35.94,1.07,0.94],[6.1,35.34,0.91,1.21],[12.8,35.6,1.26,0.86],
		[24.3,35.56,0.77,1.33],[28.5,35.88,1.13,1.09],[30.2,35.48,1.04,0.77],
		[2.1,-1.21,1.09,0.89],[7.14,-1.33,0.86,1.24],[28.93,-1.11,0.9,1.05],
		[32.7,-1.56,1.52,0.87],[34.1,-1.3,0.86,1.3],
	] as const) {
		for(let i=0;i<7;i++) {
			const a=2.4*i, radius=width*Math.sqrt(i/7)*0.76;
			const x=east+Math.sin(a)*radius,n=north+0.62*Math.cos(a)*radius;
			const h=height*(1-0.077*i)*(0.86+0.24*shrubRandom());
			const crownlet=part(borderLeaves,shoots,x,ground(x,n)+0.09,n);
			crownlet.rotation.y=a;
			crownlet.rotation.z=0.39*Math.sin(a);
			crownlet.scale.set(width*0.59,h*0.84,width*0.58);
		}
	}
	// Low, spreading ground cover on the damp margins of the offices.
	for(const [start,north,span,sign] of [[36.6,11.2,27,-1],[36.5,31,17,1]] as const) {
		for(let i=0;i<span*2;i++) {
			const x=start+0.5*i+0.24*underplant();
			const mass=0.5+0.27*Math.cos(x*1.16)+0.21*Math.sin(x*2.07);
			const n=north+sign*(0.29+mass*underplant());
			tuft(x,ground(x,n)+0.03,n,0.24+0.43*mass,0.13+mass*0.45,0.25+mass*0.41);
		}
	}
	// Turn the herbaceous planting around the end of the kitchen
	// and step the low west border back at each flight of steps.
	for(let i=0;i<16;i++) {
		const n=11.2+i*0.43;
		const w=0.32+0.18*Math.sin(2.1*n)+0.15*underplant();
		const x=serviceEnd+0.27+w;
		tuft(x,ground(x,n),n,w,0.24+0.64*w,0.41);
	}
	for(let i=0;i<18;i++) {
		const n=0.48+0.44*i;
		const x=-0.48-0.5*underplant();
		tuft(x,ground(x,n),n,0.47,0.22+0.79*underplant(),0.58);
	}
	// One bay of the great pergola at the west end of the terrace.
	// Historic England 1001214 records alternating stone piers on
	// 2.7 m centres. Stop short of the working orchard's cart track.
	const roundPier=new T.CylinderGeometry(0.208,0.226,1,16);
	const walkX=4.36,head=-6.94,pierPitch=2.7;
	const levels=[0,1,2,3,4,5].map(j=>{
		const z=head-j*pierPitch/5;
		return Math.max(...[-1.7,0,1.7].map(dx=>ground(walkX+dx,z)))+0.04;
	});
	const datum=Math.max(...levels);
	for(const z of [head,head-pierPitch]) {
		for(const side of [-1,1]) {
			const x=walkX+side*1.39;
			const base=Math.min(datum,ground(x,z))-0.25;
			box(facing,x,(base+datum)/2,z,0.59,datum-base,0.59);
			if(z===head) part(roundPier,stone,x,datum+1.1,z).scale.y=2.2;
			else box(facing,x,datum+1.1,z,0.456,2.2,0.456);
			box(stepStone,x,datum+2.27,z,0.594,0.14,0.594);
		}
		box(oak,walkX,datum+2.43,z,3.72,0.18,0.19);
	}
	for(const side of [-1,1]) {
		const x=walkX+side*1.39;
		box(oak,x,datum+2.61,head-pierPitch/2,0.18,0.18,3.42);
		plantedBorder(house,1.96,(along,across)=>
			new T.Vector3(-x+across*0.55,datum,head-0.37-along),underplant);
	}
	for(let j=0;j<levels.length;j++) {
		const z=head-j*pierPitch/5;
		const base=ground(walkX,z)-0.35;
		box(facing,walkX,(base+datum)/2,z,3.45,datum-base,0.54);
		for(const side of [-1,1]) box(stepStone,walkX+side*0.42,datum+0.026,z,0.833,0.052,0.532);
		box(oak,walkX,datum+2.759,z,3.5,0.118,0.085);
	}
	for(const z of [head+0.46,head-pierPitch-0.46]) {
		const base=ground(walkX,z);
		box(stepStone,walkX,base-0.07+(datum-base)*0.25,z,1.68,0.18+(datum-base)*0.5,0.376);
	}
	// Set flags up to the gravel spur, following the fall of the lawn.
	for(let j=0;j<4;j++) {
		const z=head-pierPitch-0.885-0.464*j;
		const level=Math.max(...[-0.68,0.68].flatMap(dx=>[-0.24,0.24].map(dz=>ground(walkX+dx,z+dz))));
		for(const side of [-1,1]) box(stepStone,walkX+side*0.336,level-0.108,z,0.659,0.284,0.451);
	}
	// Larger islands soften the ends of the herbaceous borders.
	for(const side of [-1,1]) {
		for(const [mid,north,spread] of [[8.66,1.37,1.2],[16.3,-2.24,1.01],[5.1,35.46,0.69]] as const) {
			plantedBorder(house,2*spread,(along,across)=>{
				const x=axis+side*(mid+along-spread);
				const n=north+across+0.19*Math.sin(4*along);
				return new T.Vector3(-x,ground(x,n),n);
			},underplant);
		}
	}
	// Two lower courses turn the exposed end of the west terrace into
	// broad steps, with mixed planting outside the walking line.
	for(let i=0;i<2;i++) {
		const n=hallDepth-6.85-0.2-0.4*i;
		box(facing,-1.7,-0.93-0.075*i,n,3.39,0.75-0.15*i,0.4);
		box(stone,-1.7,-0.516-0.15*i,n,3.42,0.078,0.41);
	}
	for(const n of [8.3,9.1,9.7,11.4,12,12.7,13.3,17.8,18.35]) {
		const x=-3.86-0.45*random();
		tuft(x,ground(x,n),n,0.38+random()*0.32,0.31+random()*0.48,0.56);
	}
	// Shrubs at the inside bends of the garden wall, leaving the
	// central wicket and the walk from the terrace unobstructed.
	for(const [x,n,w,h] of [[3.8,-0.46,0.74,0.68],[5.25,-0.58,0.65,0.53],[6.17,-0.74,0.61,0.38],
		[25.4,-4.2,0.84,0.65],[26.3,-3.71,1.31,1.05],[27.65,-3.66,0.96,0.78],[33,-2.25,1.02,0.65]] as const) {
		clippedYew(x,ground(x,n)+0.37*h,n,w,h,true,true);
	}
	// End the west terrace with a row of coping stones.
	for(let i=0;i<6;i++) box(stepStone,-0.28-i*0.56,-0.425,hallDepth+6.98,0.55,0.14,0.26);
	// A gravelled terrace runs below the library and drawing room. Keep
	// the sightline between the two clipped pairs open across the valley.
	const terraceBed=Math.min(footing,ground(-3.44,hallDepth+7.11)-0.2,ground(-3.44,hallDepth-6.85)-0.2);
	box(facing,-1.72,(terraceBed-0.455)/2,hallDepth+0.11,3.44,-0.455-terraceBed,13.92);
	for(let i=0;i<17;i++) box(stone,-3.34,-0.39,hallDepth+(i-8)*0.805,0.32,0.14,0.8);
	box(stone,-1.59,-0.43,hallDepth,3.18,0.07,13.7);
	for(const east of [0.6,7.85]) {
		for(const n of [gableFront+4.2,gableFront+8.1]) {
			part(new T.CylinderGeometry(0.09,0.12,2.2,8),oak,east,-1,n);
			clippedYew(east,0.12,n,0.78,1.43,true);
		}
	}
	// A low coping encloses the court without obscuring the library windows.
	// Continue the footings below the fall of the approach at the west end.
	const wallTop=0.36, pierTop=0.7;
	for(const side of [-1,1]){
		const x=axis+side*16;
		box(facing,axis+side*9.3,(wallTop+footing)/2,34.6,13.4,wallTop-footing,0.44);
		box(stone,axis+side*9.3,0.38,34.6,13.4,0.09,0.58);
		box(stone,x,(wallTop+footing)/2,32,0.44,wallTop-footing,5.16);
		box(stone,x,0.38,32,0.58,0.09,5.2);
		box(stone,x,(pierTop+footing)/2,34.6,0.7,pierTop-footing,0.7);
		box(stone,x,0.73,34.6,0.87,0.13,0.87);
	}

	// A pair of stone gateposts with weathered caps and ball finials.
	for(const side of [-1,1]) {
		const pier=axis+side*2.21;
		const trailer=part(wallIvy(vineGrowth,-side,1),ivy,pier+side*0.26,-0.63,35.04);
		trailer.scale.set(0.24,side<0 ? 0.33 : 0.25,0.62);
		// Recessed mortar core and projecting dressed stones.
		const grade=Math.min(...[-0.51,0.51].flatMap(dx=>[-0.51,0.51].map(dz=>ground(pier+dx,34.6+dz))));
		const bed=Math.min(footing,grade-0.35);
		const plinthTop=-0.65;
		box(facing,pier,(plinthTop+bed)/2,34.6,1.01,plinthTop-bed,1.01);
		box(stone,pier,plinthTop+0.045,34.6,0.94,0.09,0.94);
		box(revealStone,pier,0.32,34.6,0.832,1.78,0.832);
		for(let i=0;i<6;i++) {
			const split=(i%2 ? 0.08 : -0.08)*side;
			const y=1.21-(i+0.5)*0.31;
			for(const edge of [-1,1]) {
				const width=0.43-edge*split;
				box(stone,pier+split+edge*width/2,y,34.6,width-0.009,0.298,0.86+0.006*Math.sin(i*8+edge));
			}
		}
		box(iron,pier,1.206,34.6,0.924,0.016,0.924);
		box(stone,pier,1.18,34.6,0.904,0.042,0.904);
		box(stone,pier,1.28,34.6,1,0.14,1);
		part(new T.CylinderGeometry(0.19,0.68,0.34,4),stone,pier,1.51,34.6).rotation.y=Math.PI/4;
		part(new T.CylinderGeometry(0.135,0.19,0.075,24),stone,pier,1.7,34.6);
		part(new T.CylinderGeometry(0.143,0.15,0.028,24),iron,pier,1.74,34.6);
		part(new T.SphereGeometry(0.24,24,16),stone,pier,1.955,34.6);
		part(hedge,clipped,axis+side*9.13,-0.62,33.88);
		// Broad clumps suit the beds. On clipped yew use short overlapping
		// pairs of sprays rooted directly on the undulating hedge shoulder.
		const spray=borderLeaves.clone();
		for(const name of ['position','color']) {
			const attr=spray.getAttribute(name);
			spray.setAttribute(name,new T.Float32BufferAttribute(attr.array.slice(0,6*4*3*3),3));
		}
		spray.computeVertexNormals();
		for(let j=0;j<110;j++) {
			const x=axis+side*(2.78+j*0.116+0.06*random());
			const u=x-axis-side*9.13;
			const y=1.17+0.131*Math.cos(u*2.4)+0.026*Math.sin(u*4)+0.038*Math.cos(u*0.94);
			const leaves=part(spray,shoots,x,y,34.04+0.16*Math.cos(j*2.4));
			leaves.rotation.y=random()*6.28;
			leaves.rotation.z=0.54*(random()-0.5);
			leaves.scale.set(0.16,0.064+0.069*random(),0.18);
		}
	}

	// Keep each bay cullable. A single instance bound spanning both wings
	// would submit the whole north front even when looking south.
	joinBoxFaces(house.children.filter(part=>!glazingBay.has(part)),unit);
	const bays = new Map<string,T.Group>();
	for (const mesh of [...house.children]) {
		if(mesh===cap) continue;
		const key = glazingBay.get(mesh) ?? Math.floor(mesh.position.y/storey) + "/" + Math.floor(-mesh.position.x/10) + '/' + Math.floor(mesh.position.z/10);
		let bay = bays.get(key);
		if (!bay) {
			bay = new T.Group();
			house.add(bay);
			bays.set(key,bay);
		}
		bay.add(mesh);
	}
	const glazingLayers:{fixed:T.Group; moving:T.Group; leaves:ElevationCasement[]; bounds:T.Box3}[]=[];
	for (const bay of bays.values()) {
		const fixed=new T.Group(), moving=new T.Group(), leaves=new Set<ElevationCasement>(), bounds=new T.Box3();
		for(const part of [...bay.children]) {
			const leaf=casements.get(part);
			if(leaf) { moving.add(part); leaves.add(leaf); bounds.expandByPoint(part.position); }
			else if(closedGlazing.has(part)) fixed.add(part);
		}
		if(fixed.children.length || moving.children.length) {
			batchElevationCasements(moving,casements);
			batchRigidParts(fixed);
			bay.add(fixed,moving);
			moving.visible=false;
			glazingLayers.push({fixed,moving,leaves:[...leaves],bounds});
		}
		batchRigidParts(bay);
	}
	const interior=buildHousePartitions(house, lime, oak, walnut, windows,bake ? group=>installPartitions(group,bake) : undefined,bathroomPlate);
	const sightlines:ChamberPartitions=interior.userData.chamberPartitions;
	const rigidParts=[...interior.children,...Array.from(bays.values()).flatMap(bay=>bay.children)];
	sightlines.installExterior(exteriorPartitions,rigidParts,interior);
	joinRigidBays(house,bays.values());
	interior.add(...windowDressings);
	if(bake) interior.userData.chamberPartitions.visibility=bake.visibility;
	const localEye=new T.Vector3(), lastEye=new T.Vector3(Infinity,Infinity,Infinity);
	function showCasements(open:boolean,eye?:T.Vector3) {
		if(eye) {
			house.worldToLocal(localEye.copy(eye));
			if(localEye.distanceToSquared(lastEye)<0.04) return;
			lastEye.copy(localEye);
		} else lastEye.set(Infinity,Infinity,Infinity);
		for(const {fixed,moving,leaves,bounds} of glazingLayers) {
			const inReach=open && (!eye || bounds.distanceToPoint(localEye)<(moving.visible ? 3.6 : 3.1));
			moving.visible=inReach || leaves.some(leaf=>leaf.ajar);
			fixed.visible=!moving.visible;
		}
	}
	const doorstepGeometry=new T.BufferGeometry();
	doorstepGeometry.setAttribute('position',new T.Float32BufferAttribute(thresholdVertices,3));
	const doorsteps=new T.Mesh(doorstepGeometry,stone);
	doorsteps.visible=false;
	house.add(doorsteps);
	return Object.assign(interior,{flueMouths,doorsteps,rainGlazing:{house,panes:rainPanes},windows,curtainOpenings,curtainLighting,showCasements,setOccupied(open:boolean) {
		interior.visible=open;
		// The distant closed glazing is sufficient from the study. Preserve
		// the real aperture if a visitor has left any light in this bay open.
		showCasements(open);
	}});
}
