import { lampRadius } from './luminous-sphere.js';
import type { RugFootprint } from './room-dimensions.js';
import { doorway } from './doorway.js';
import { circuitSwitch } from './light-switch.js';
import { houseLampSocket } from './house-lamp-socket.js';
import { atticBeds, bedsideLamp, bedsidePattern, nightstandTop } from './bedside-lamps.js';
import { soundsLike } from './contact-material.js';
import type { houseGrates } from './grate-fire.js';
import { caseDrawer, slideOnRunners } from './case-drawer.js';
import { cutHellebores } from './cut-hellebores.js';
import { drawerChest, folioStand, linenPress } from './house-casework.js';
import { roseHanging, drawingRoomWorsted, foldedTowel, towelling, foldedTravellingRug, featherPillow, gatheredBolster, buttonedBack, counterpane, stuffedCushion, paintLandscape } from './house-textiles.js';
import { bayBrackets, bayBulbs, bayDrop, bayTable, stairBracketReach, stairLights, hearthLamp, hearthMount, pendantCentres, pendantRun, tableShade, tableLamps } from './house-lighting.js';
import { fitServiceRoom, pantryLabels, wood, type Finish } from './service-rooms.js';
import { paintHouseCarpet, runner, type HouseCarpet } from './house-carpets.js';
import * as T from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { occupiedFloors, floorBase, eastWing, mainStair, balconyRunner, stairBalconyHeight, hallBay, hallDepth, wallPlate, type HouseWindow, drawingTeaTable, annualCases, annualRun, passage, openCourt, yardStore, hallChimney, libraryScreen, libraryPartition, displayRack, readingTable, libraryCase, westStack, courtLevel, storey, studyDoor, studyWidth, wingWidth } from './country-house-plan.js';

// Measured by ../lighting/bake-diffusers.py in Cycles, bottom to top.
// Both shapes have unit height in object space, before instance scaling.
function diffuser(kind:'linen'|'opal') {
	const cloth=kind==='linen';
	const profile=cloth ? [0.3181, 0.3349, 0.3614, 0.3899, 0.4202, 0.4527, 0.4868, 0.5243, 0.5644, 0.6043, 0.6468, 0.6898, 0.7345, 0.7795, 0.8221, 0.8631, 0.9003, 0.9333, 0.9603, 0.9822, 0.9941, 0.999, 0.9968, 0.985, 0.9644, 0.9383, 0.906, 0.8694, 0.8292, 0.7862, 0.7408, 0.6951, 0.6631] : [0.9891, 0.9379, 0.8797, 0.8372, 0.8059, 0.7797, 0.7607, 0.7463, 0.7356, 0.7254, 0.7192, 0.7132, 0.7098, 0.7071, 0.7063, 0.7043, 0.7045, 0.7043, 0.7063, 0.7071, 0.7098, 0.7132, 0.7192, 0.7254, 0.7356, 0.7463, 0.7607, 0.7797, 0.8059, 0.8372, 0.8797, 0.9379, 0.9891];
	const material=new T.MeshStandardMaterial({
		emissive:cloth ? 0xffc27c : 0xffdaaa, roughness:cloth ? .94 : .31,
		side:cloth ? T.DoubleSide : T.FrontSide,
	});
	material.userData.lampHousing=true;
	material.userData.optics=kind;
	material.customProgramCacheKey=()=>'diffuser-'+kind;
	material.onBeforeCompile=shader=>{
		shader.vertexShader='varying vec3 diffuserOffset; varying vec3 shellPoint;\n'+
			shader.vertexShader.replace('#include <begin_vertex>',`
				#include <begin_vertex>
				shellPoint=position;
				vec3 offsetToCentre=-position;
				#ifdef USE_INSTANCING
					offsetToCentre=mat3(instanceMatrix)*offsetToCentre;
				#endif
				diffuserOffset=(mat3(modelMatrix)*offsetToCentre)*vec3(-1.,1.,1.);
			`);
		shader.fragmentShader='#define HOUSE_DIFFUSER 1\n varying vec3 diffuserOffset; varying vec3 shellPoint;\n'+
			shader.fragmentShader.replace('#include <opaque_fragment>',`
				float h=clamp(shellPoint.y+.5,0.,1.);
				float edge=min(h,1.-h);
				const float samples[33]=float[33](${profile.map(v=>v.toFixed(4)).join(',')});
				int lo=min(31,int(h*32.));
				float glow=mix(samples[lo],samples[lo+1],h*32.-float(lo));
				float facing=abs(dot(normal,normalize(vViewPosition)));
				${cloth ? `
					// Antialias the weave and the stitched ribs as they recede.
					float angle=atan(shellPoint.z,shellPoint.x);
					vec2 thread=vec2(angle*900.,h*1380.);
					vec2 weave=sin(thread)*(1.-smoothstep(vec2(.7),vec2(3.),fwidth(thread)));
					float seam=1.-smoothstep(.003,.045+fwidth(angle)*12.,1.-cos(12.*angle));
					seam*=1.-smoothstep(.025,.12,fwidth(angle));
					float binding=mix(.38,1.,smoothstep(.012,.029,edge));
					float fibre=binding*(1.+.042*(weave.x+weave.y)-.15*seam);
					outgoingLight=fibre*(.52*(outgoingLight-totalEmissiveRadiance)
						+emissive*glow*mix(.52,1.45,sqrt(facing)));
				` : `
					// Retain the room reflections on polished milk glass.
					float rim=mix(.46,1.,smoothstep(0.,.17,facing));
					outgoingLight=.48*(reflectedLight.directDiffuse+reflectedLight.indirectDiffuse)
						+reflectedLight.directSpecular+reflectedLight.indirectSpecular
						+emissive*glow*rim*1.7;
				`}
				#include <opaque_fragment>
			`);
	};
	return material;
}

const walnut=wood(0x57301f), oak=wood(0x926043), ebony=wood(0x321c17), brass=0xd5ab61;
const brassFinish:Finish={surface:'gilt',colour:brass};
const claret=0x922e31, moss=0x485e46, blue=0x28495a, linen=0xffedcf;

// Sweep the section from the pot to the pouring lip and back inside.
// The lip sits on the pouring pivot so the stream stays attached as it tips.
function pouringSpout() {
	const section=[[0.039,0],[0.034,0.018],[0.024,0.056],[0.016,0.129],
		[0.019,0.153],[0.016,0.154],[0.013,0.13],[0.021,0.056],[0.03,0.018],[0.035,0]];
	const spout=new T.LatheGeometry(section.map(([r,h])=>new T.Vector2(r,h)),24);
	const vertices=spout.getAttribute('position');
	for(let i=0;i<vertices.count;i++) {
		const t=vertices.getY(i)/0.154;
		vertices.setZ(i,vertices.getZ(i)+0.014*Math.sin(2*Math.PI*t));
	}
	spout.computeVertexNormals();
	return spout.translate(0,-0.154,0).rotateX(-0.83);
}

function chinaHandle(span:number,reach:number,radius:number) {
	const path=new T.CatmullRomCurve3([
		new T.Vector3(0,span*0.36,-radius),new T.Vector3(0,span*0.48,reach*0.65),
		new T.Vector3(0,span*0.2,reach),new T.Vector3(0,-span*0.25,reach*0.86),
		new T.Vector3(0,-span*0.45,-radius)
	]);
	return new T.TubeGeometry(path,20,radius,8);
}

// Shared by fitted furniture and swinging joinery. Grain follows each
// board's construction axes and stays registered when a door turns.
export function joineryFinish(grain?:T.Texture, uprightField=false) {
	const timber=new T.MeshStandardMaterial({roughness:0.34,map:grain ?? null});
	timber.userData.finish='wood';
	timber.userData.grainModulation=true;
	timber.customProgramCacheKey=()=>uprightField ? 'upright-panel' : 'fitted-furniture';
	timber.onBeforeCompile=shader=>{
		const uv='varying vec3 joinery; varying vec2 board;\n';
		shader.vertexShader=uv+shader.vertexShader.replace('#include <begin_vertex>',`
			#include <begin_vertex>
			joinery=position;
			// Measure grain in metres and run it along the longest axis.
			#ifdef USE_INSTANCING
				mat4 plank=instanceMatrix;
			#else
				mat4 plank=modelMatrix;
			#endif
			vec3 span=vec3(length(plank[0].xyz),length(plank[1].xyz),length(plank[2].xyz));
			vec3 timber=position*span;
			float phase=dot(plank[3].xyz,vec3(7.13,1.87,4.59));
			if(${uprightField ? 'true' : 'span.y>max(span.x,span.z)'}) board=vec2(timber.y,timber.z+timber.x);
			else if(span.x>span.z) board=vec2(timber.x,timber.y+timber.z);
			else board=vec2(timber.z,timber.x+timber.y);
			board+=vec2(sin(phase),cos(phase));
		`);
		shader.fragmentShader=uv+shader.fragmentShader.replace('#include <map_fragment>', `
			#ifdef USE_MAP
				vec3 sampleWood=texture2D(map,board*vec2(0.64,1.17)).rgb;
				float value=dot(sampleWood,vec3(0.3,0.59,0.11));
				diffuseColor.rgb*=0.52+1.06*value/(value+0.16);
			#endif
		`).replace('#include <color_fragment>', `
			#include <color_fragment>
			vec2 grain=board;
			float curl=length((grain-vec2(0.15,0.09))*vec2(1.5,5.));
			float bend=sin(grain.x*4.+grain.y*17.)+0.31*sin(9.*grain.x+grain.y*33.);
			float rings=grain.y*284.+4.7*bend+2.4*sin(grain.y*86.+bend)+5.*exp(-curl*curl)*sin(5.*curl);
			float fade=1.-smoothstep(0.5,3.,fwidth(rings));
			float wear=sin(grain.x*57.+grain.y*11.)*sin(grain.y*17.+grain.x*6.);
			float figure=sin(rings)+0.5*sin(3.*rings+sin(18.*grain.x));
			vec3 extent=abs(joinery);
			float second=max(min(extent.x,extent.y),min(extent.z,max(extent.x,extent.y)));
			float bevel=smoothstep(0.473,0.5,second);
			diffuseColor.rgb+=vec3(.055,.029,.011)*bevel;
			diffuseColor.rgb*=1.+0.091*fade*figure+0.048*wear+0.051*sin(0.19*rings)-0.1*bevel;
		`);
	};
	return timber;
}

// The moulding runs into mitres at the corners. A quirk separates its bead
// from the sloping shoulder of the floating panel. Z is in metres; X and Y
// are scaled to the clear opening between the rails and stiles.
function fieldedPanel() {
	const points:number[]=[];
	let previous:T.Vector3[]=[];
	for(const [inset,z] of [[0,.027],[.006,.029],[.013,.031],[.022,.029],
		[.031,.024],[.038,.016],[.046,.016],[.050,.018],[.096,.025],[.101,.026]] as const) {
		const r=.5-inset;
		const ring=[[-r,-r],[r,-r],[r,r],[-r,r]].map(([x,y])=>new T.Vector3(x,y,z));
		for(let edge=0;edge<previous.length;edge++) {
			const next=(edge+1)%4;
			for(const v of [previous[edge]!,previous[next]!,ring[next]!,previous[edge]!,ring[next]!,ring[edge]!])
				points.push(v.x,v.y,v.z);
		}
		previous=ring;
	}
	for(const i of [0,1,2,0,2,3]) points.push(...previous[i]!.toArray());
	const geometry=new T.BufferGeometry();
	geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
	geometry.scale(1,1,1/.06);
	geometry.computeVertexNormals();
	return geometry;
}

// Place furniture in metres from the south-west corner of each chamber.
// Each room shares a small set of instanced shapes, culled with the room.
export function furnishHouse(parent:T.Group,grates:ReturnType<typeof houseGrates>,coverings:RugFootprint[],grain?:T.Texture,windows?:ReadonlyMap<string,HouseWindow[]>) {
	const field=fieldedPanel();
	const box=new T.BoxGeometry(), oval=new T.SphereGeometry(0.5,12,8);
	const fan=new T.RingGeometry(0.21,1,4,1,0,Math.PI/16-0.005).rotateX(-Math.PI/2);
	const billet=new T.CylinderGeometry(0.47,0.5,1,11,5);
	const bark=billet.getAttribute('position');
	for(let i=0;i<bark.count;i++) {
		const theta=Math.atan2(bark.getX(i),bark.getZ(i));
		const r=1+0.074*Math.sin(5*theta+0.84*bark.getY(i))+0.05*Math.cos(3*theta);
		bark.setXYZ(i,bark.getX(i)*r,bark.getY(i),bark.getZ(i)*r);
	}
	billet.computeVertexNormals();
	const rim=new T.TorusGeometry(0.48,0.024,6,32).rotateX(-Math.PI/2);
	// The radial section runs up from the foot, over the lip and
	// back into the well. The two blue lines follow the sloping rim.
	function porcelain(profile:number[][],bands:number[]) {
		const section=profile.map(([r,h])=>new T.Vector2(r,h));
		const shape=new T.LatheGeometry(section,48);
		const colours=new T.BufferAttribute(new Float32Array(shape.getAttribute('position').count*3),3);
		for(let i=0;i<colours.count;i++) {
			const sample=i%section.length;
			const colour=new T.Color(bands.includes(sample) ? blue : linen);
			if(profile===dishSection && sample>=11) colour.multiplyScalar(sample===12 ? 0.59 : 0.79);
			colours.setXYZ(i,colour.r,colour.g,colour.b);
		}
		return shape.setAttribute('color',colours);
	}
	const dishSection=[[0,0.05],[0.25,0],[0.28,0.016],[0.35,0.32],[0.5,0.86],[0.497,1],
		[0.487,0.984],[0.466,0.94],[0.445,0.868],[0.43,0.813],[0.412,0.749],[0.394,0.677],[0.32,0.29],[0,0.25]];
	const plate=porcelain(dishSection,[7,10]);
	// Keep the cobalt fillets local to the foot and lip. Interpolating
	// across the whole bowl makes a dark band look like baked lighting.
	const cup=porcelain([[0,0],[0.29,0],[0.313,0.035],[0.329,0.059],[0.36,0.118],
		[0.41,0.26],[0.45,0.43],[0.495,0.92],[0.5,0.966],[0.49,1],
		[0.456,0.98],[0.41,0.451],[0.33,0.178],[0,0.109]],[2,8]);
	const handle=chinaHandle(0.054,0.034,0.004);
	const hallBowl=porcelain([[0,0],[0.21,0],[0.22,0.07],[0.20,0.12],[0.35,0.32],
		[0.47,0.65],[0.5,0.92],[0.496,1],[0.474,0.974],[0.449,0.69],[0.32,0.34],[0,0.16]],[2,7]);
	const hellebores=cutHellebores();
	const bowlWater=new T.CircleGeometry(0.103,48).rotateX(-Math.PI/2);
	const waterSurface=new T.MeshPhysicalMaterial({color:0xbbc3ac,roughness:0.09,metalness:0,ior:1.333,
		transparent:true,opacity:0.24,depthWrite:false});
	const foliage=new T.MeshStandardMaterial({vertexColors:true,roughness:0.72,side:T.DoubleSide});
	const china=new T.MeshStandardMaterial({roughness:0.22,vertexColors:true});
	china.userData.finish='ceramic';
	waterSurface.userData.optics='water';
	foliage.userData.finish='foliage';
	const pad=stuffedCushion(),quilt=counterpane(),turnedQuilt=counterpane(2.4);
	const botanical=new Set<T.Material>();
	const roseLinen=new T.MeshStandardMaterial({color:0xffffff,roughness:.96});
	const photographs=new Map<T.MeshStandardMaterial,number>();
	const prints=new Map<T.BufferGeometry,T.MeshStandardMaterial>();
	// Inset the face boundaries and round the corners of prominent rails.
	const eased=new T.BoxGeometry(1,1,1,3,3,3);
	const vertices=eased.getAttribute('position'),normals=eased.getAttribute('normal');
	for(let i=0;i<vertices.count;i++) {
		const v=new T.Vector3().fromBufferAttribute(vertices,i);
		for(const axis of ['x','y','z'] as const) if(Math.abs(v[axis])<0.49) v[axis]=0.459*Math.sign(v[axis]);
		const core=v.clone().clampScalar(-0.459,0.459);
		const normal=v.sub(core).normalize();
		const point=normal.clone().multiplyScalar(0.041).add(core);
		vertices.setXYZ(i,point.x,point.y,point.z);
		normals.setXYZ(i,normal.x,normal.y,normal.z);
	}
	// A pierced oak splat joins the two back rails. Sweep the waist out to
	// the tenons so the light through the back describes the joinery.
	const splatOutline=new T.Shape();
	splatOutline.moveTo(-0.047,-0.25);
	splatOutline.bezierCurveTo(-0.064,-0.18,-0.022,-0.14,-0.025,-0.065);
	splatOutline.bezierCurveTo(-0.026,0.04,-0.081,0.10,-0.059,0.167);
	splatOutline.quadraticCurveTo(-0.038,0.208,-0.051,0.25);
	splatOutline.lineTo(0.051,0.25);
	splatOutline.quadraticCurveTo(0.038,0.208,0.059,0.167);
	splatOutline.bezierCurveTo(0.081,0.10,0.026,0.04,0.025,-0.065);
	splatOutline.bezierCurveTo(0.022,-0.14,0.064,-0.18,0.047,-0.25);
	splatOutline.closePath();
	const piercing=new T.Path();
	piercing.moveTo(0,0.061);
	piercing.quadraticCurveTo(0.033,0.113,0,0.164);
	piercing.quadraticCurveTo(-0.033,0.113,0,0.061);
	splatOutline.holes.push(piercing);
	const chairSplat=new T.ExtrudeGeometry(splatOutline,{depth:0.018,curveSegments:8,
		bevelEnabled:true,bevelSegments:2,bevelSize:0.0013,bevelThickness:0.0013})
		.translate(0,0,-0.009).rotateY(Math.PI/2).scale(1/0.018,2,1/0.14);
	const roundTop=new T.CylinderGeometry(0.5,0.5,1,64);
	const turned=new T.CylinderGeometry(0.5,0.5,1,12);
	// The collar loop carries the weight. Folds fan out from that single
	// point and gather again where a sleeve lies against the skirt.
	const coat=new T.LatheGeometry([[0,-0.5],[0.44,-0.49],[0.47,-0.44],[0.44,-0.28],
		[0.4,-0.06],[0.34,0.16],[0.28,0.29],[0.18,0.40],[0.075,0.48],[0.04,0.5],
		[0,0.5]].map(([r,y])=>new T.Vector2(r,y)),48);
	const sleeve=new T.CylinderGeometry(0.35,0.41,1,20,18);
	for(const cloth of [coat,sleeve]) {
		const positions=cloth.getAttribute('position');
		for(let i=0;i<positions.count;i++) {
			const x=positions.getX(i),y=positions.getY(i),z=positions.getZ(i);
			const angle=Math.atan2(x,z);
			const fold=Math.sin(6*angle+1.2*y)+0.45*Math.sin(11*angle-2.3*y);
			positions.setXYZ(i,x*(1+0.14*fold)+0.11*(0.5-y)**2,
				y+0.033*(0.5-y)*Math.sin(3*angle+2*y),z*(1+0.42*fold));
		}
		cloth.computeVertexNormals();
	}
	// The luminous shade model already integrates both brass binding rings.
	// Treating them as separate blockers casts the point filament's outline
	// over the light distributed through the linen.
	const shadeBinding=rim.clone();
	const shade=new T.CylinderGeometry(tableShade.topRatio,tableShade.bottomRatio,1,64,1,true);
	const ceramicLamp=new T.SphereGeometry(0.5,40,24);
	const lampBase=new T.CylinderGeometry(0.5,0.5,1,48);
	const bolster=gatheredBolster(), pillow=featherPillow();
	// The underside follows the outer curve of the voussoirs. Bury
	// the ends inside the uprights so the fireback cannot show through.
	const infill=new T.Shape();
	infill.moveTo(-2.16,3.02);
	for(let j=-24;j<=24;j++) {
		const x=j*0.09;
		infill.lineTo(x,Math.sqrt(5.704**2-x*x)-2.87);
	}
	infill.lineTo(2.16,3.02);
	infill.closePath();
	const spandrel=new T.ExtrudeGeometry(infill,{depth:0.855,bevelEnabled:false});
	const smokeHood=new T.CylinderGeometry(.17,.5,1,4,1,true,Math.PI/4);
	const canopy=new T.CylinderGeometry(0.17,0.5,1,4,1,false,Math.PI/4);
	const globe=new T.SphereGeometry(0.5,16,10);
	const calls=['Drawing room','Library','Hall','Dining room','Guest room','East bedroom'];
	const plaques=new T.MeshStandardMaterial();
	const carpets=new Map<string,{design:HouseCarpet; aspect:number; wool:T.MeshStandardMaterial}>();
	// Diffuse contact under furniture, independent of the garden sun map.
	const contact=new T.PlaneGeometry(),penumbra=new T.PlaneGeometry(),furnitureShade=new T.PlaneGeometry(),openFrameShade=new T.PlaneGeometry();
	const shadeFloor=new T.MeshBasicMaterial({color:0x110705,transparent:true,depthWrite:false});
	shadeFloor.customProgramCacheKey=()=>'furniture-contact';
	function footprintProgram(falloff:string):typeof shadeFloor.onBeforeCompile {
		return shader=>{
			const uv='varying vec2 footprint;\n';
			shader.vertexShader=uv+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nfootprint=uv*2.-1.;');
			shader.fragmentShader=uv+shader.fragmentShader.replace('#include <color_fragment>',
				'#include <color_fragment>\n diffuseColor.a*='+falloff+';');
		};
	}
	shadeFloor.onBeforeCompile=footprintProgram('0.76*exp(-4.2*dot(footprint,footprint))*(1.-smoothstep(0.72,1.,length(footprint)))');
	const footprintShade=shadeFloor.clone();
	footprintShade.customProgramCacheKey=()=>'soft-furniture-footprint';
	footprintShade.onBeforeCompile=footprintProgram('0.64*(1.-smoothstep(.34,1.,length(pow(abs(footprint),vec2(3.)))))');
	// The open sides of a spindle chair admit light under the seat.
	const openFrameOcclusion=shadeFloor.clone();
	openFrameOcclusion.customProgramCacheKey=()=>'open-frame-occlusion';
	openFrameOcclusion.onBeforeCompile=footprintProgram('0.34*(1.-smoothstep(.08,1.,length(footprint)))');
	const canopyLid=new T.SphereGeometry(0.5,32,12,0,2*Math.PI,0,Math.PI/2);
	const crystal=new T.LatheGeometry([[0,0],[0.033,0.003],[0.027,0.006],[0.004,0.012],[0.004,0.073],[0.029,0.089],[0.038,0.114],[0.035,0.154],[0.033,0.154],[0.036,0.114],[0.026,0.091],[0,0.081]].map(([r,h])=>new T.Vector2(r,h)),40);
	const glass=new T.MeshPhysicalMaterial({color:0xffffff,transparent:true,opacity:0.12,depthWrite:false,roughness:0.065,ior:1.51});
	const diffuseShadow=shadeFloor.clone();
	diffuseShadow.opacity=0.39;
	diffuseShadow.onBeforeCompile=shadeFloor.onBeforeCompile;
	diffuseShadow.customProgramCacheKey=shadeFloor.customProgramCacheKey;
	const towel=foldedTowel();
	// A thin clear bowl transmits the room behind it. Its edge presents
	// both glass walls at a grazing angle and catches a stronger reflection.
	glass.userData.optics='glass';
	glass.customProgramCacheKey=()=>'thin-stemware';
	glass.onBeforeCompile=shader=>{
		shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
			float grazing=pow(1.-abs(dot(normal,normalize(vViewPosition))),4.);
			diffuseColor.a=mix(opacity,0.82,grazing);
			#include <opaque_fragment>
		`);
	};
	const towelCloth=towelling();
	const plain=new T.MeshStandardMaterial({roughness:0.66});
	const copper=new T.MeshStandardMaterial({metalness:0.77,roughness:0.32,side:T.DoubleSide});
	copper.customProgramCacheKey=()=>'burnished-copper';
	copper.onBeforeCompile=shader=>{
		const surface='varying vec3 sheetPosition;\n';
		shader.vertexShader=surface+shader.vertexShader.replace('#include <begin_vertex>',
			'#include <begin_vertex>\nsheetPosition=(instanceMatrix*vec4(position,1.)).xyz;');
		shader.fragmentShader=surface+shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
			#include <roughnessmap_fragment>
			vec2 sheet=vec2(sheetPosition.x+sheetPosition.z,sheetPosition.y);
			float scale=1.-smoothstep(.006,.019,length(fwidth(sheet)));
			float waviness=sin(52.*sheet.x+sin(27.*sheet.y))*sin(41.*sheet.y+2.*sin(33.*sheet.x));
			float oxide=.5+.5*sin(7.*sheet.x+2.*sin(8.*sheet.y));
			roughnessFactor=clamp(roughnessFactor+.16*oxide+.065*waviness*scale,.22,.65);
			diffuseColor.rgb*=1.-.15*oxide;
		`).replace('#include <normal_fragment_maps>',`
			#include <normal_fragment_maps>
			vec3 tangentX=dFdx(-vViewPosition), tangentY=dFdy(-vViewPosition);
			vec3 across=cross(tangentY,normal), upSheet=cross(normal,tangentX);
			float area=dot(tangentX,across);
			float relief=.00075*waviness*scale;
			normal=normalize(abs(area)*normal-sign(area)*(dFdx(relief)*across+dFdy(relief)*upSheet)+normal*1.e-12);
		`);
	};
	const bread=new T.MeshStandardMaterial();
	bread.customProgramCacheKey=()=>'floured-crust';
	bread.onBeforeCompile=shader=>{
		shader.vertexShader='varying vec3 crust;\n'+shader.vertexShader.replace('#include <begin_vertex>',
			'#include <begin_vertex>\ncrust=position;');
		shader.fragmentShader='varying vec3 crust;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
			#include <color_fragment>
			float flour=fract(52.982*fract(dot(floor(109.*crust),vec3(0.1031,0.11369,0.13787))));
			float slash=crust.z+0.27*crust.x+0.19*crust.x*crust.x;
			float seam=slash-0.204*floor(slash/0.204+0.5);
			float cut=(1.-smoothstep(0.012,0.053,abs(seam)))*smoothstep(0.05,0.24,crust.y)*(1.-smoothstep(.24,.31,abs(slash)));
			float browning=0.84+0.21*sin(12.*crust.z+3.*sin(8.*crust.x))+0.14*flour;
			diffuseColor.rgb=mix(diffuseColor.rgb*browning,vec3(.64,.356,.134)*(0.74+0.35*flour),cut);
			diffuseColor.rgb+=vec3(.09,.075,.056)*smoothstep(.28,.43,crust.y)*flour;
		`);
	};
	const timber=joineryFinish(grain), panelTimber=joineryFinish(grain,true);
	// Opaque eggshell paint buries the oak figure; grazing light picks out
	// the planed shoulders, as it does on the study's painted wainscot.
	const eggshell=new T.MeshStandardMaterial({roughness:.52});
	const paintedDado=new Map<string,Finish>([
		['Guest room',wood(0x9faaa0)],['Nursery',wood(0xb7ae92)],['Drawing room',wood(0x9ca08a)],
	]);
	const seatPad=pad.clone(),clubBack=buttonedBack(6),setteeBack=buttonedBack(12);
	// The cloth is cut from a flat bolt. The spherical construction UVs
	// converge at the crown and turn the woven pattern into rings.
	const seatPositions=seatPad.getAttribute('position');
	const seatUV=seatPad.getAttribute('uv');
	for(let i=0;i<seatPositions.count;i++) {
		seatUV.setXY(i,seatPositions.getX(i)+0.5,seatPositions.getZ(i)+0.5);
	}
	const worsted=drawingRoomWorsted();
	const ticking=new T.MeshPhysicalMaterial({roughness:0.63,sheen:0.36,sheenColor:0xcab4a2,sheenRoughness:0.61,side:T.DoubleSide});
	ticking.customProgramCacheKey=()=>'upholstery-threads';
	ticking.onBeforeCompile=shader=>{
		const varying='varying vec2 stitch;\n';
		shader.vertexShader=varying+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nstitch=uv;');
		shader.fragmentShader=varying+shader.fragmentShader.replace('#include <color_fragment>',`
			#include <color_fragment>
			vec2 yarn=stitch*vec2(195.,118.);
			vec2 weave=(1.-smoothstep(vec2(.1),vec2(.55),fwidth(yarn)))*sin(yarn*6.283);
			float ribs=sin(87.96*stitch.x+0.27*sin(11.*stitch.y));
			float piping=1.-smoothstep(0.002,0.013,abs(abs(stitch.y-.5)-.37));
			float nap=pow(1.-abs(dot(normalize(vNormal),normalize(vViewPosition))),2.);
			float lozenge=sin(stitch.x*62.83+stitch.y*43.98)*sin(stitch.x*62.83-stitch.y*43.98);
			diffuseColor.rgb*=0.89+0.23*nap+0.13*lozenge+0.058*ribs+0.13*(weave.x+weave.y);
			diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.48,0.31,0.12),piping*0.49);
		`);
	};
	// One geometry per surface and primitive, shared across all rooms.
	const stone=new T.MeshStandardMaterial({roughness:0.86});
	stone.userData.finish='stone';
	stone.customProgramCacheKey=()=>'tooled-limestone';
	stone.onBeforeCompile=shader=>{
		const input='varying vec3 blockFace; varying vec3 blockLocal;\n';
		shader.vertexShader=input+shader.vertexShader.replace('#include <begin_vertex>',`
			#include <begin_vertex>
			blockFace=(instanceMatrix*vec4(position,1.)).xyz;
			blockLocal=position;
		`);
		shader.fragmentShader=input+shader.fragmentShader.replace('#include <color_fragment>',`
			#include <color_fragment>
			vec3 face=abs(blockLocal);
			float edge=max(min(face.x,face.y),min(max(face.x,face.y),face.z));
			float tooling=sin(137.*blockFace.y+3.2*sin(blockFace.x*11.+blockFace.z*7.));
			float inclusion=fract(52.982*fract(dot(floor(235.*blockFace),vec3(0.1031,0.11369,0.13787))));
			float grain=1.-smoothstep(0.003,0.016,length(fwidth(blockFace)));
			diffuseColor.rgb*=0.97+grain*(0.088*(inclusion-0.5)+0.014*tooling)
				+0.019*sin(7.*blockFace.y+3.*sin(dot(blockFace.xz,vec2(4.,6.))))
				-0.19*smoothstep(0.453,0.5,edge);
		`);
	};
	const glaze=new T.MeshStandardMaterial({roughness:0.23});
	glaze.userData.finish='ceramic';
	glaze.customProgramCacheKey=()=>'fired-enamel';
	const gilt=new T.MeshStandardMaterial({metalness:0.83,roughness:0.26});
	const casting=new T.MeshStandardMaterial({roughness:0.64,metalness:0.52});
	casting.customProgramCacheKey=()=>'blackleaded-range-iron';
	casting.onBeforeCompile=shader=>{
		shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
			#include <roughnessmap_fragment>
			vec3 point=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
			float grit=fract(52.982*fract(dot(floor(point*581.),vec3(.1031,.11369,.13787))));
			float nearIron=1.-smoothstep(.001,.006,length(fwidth(point)));
			float polish=.5+.5*sin(29.*point.x+17.*point.z+2.*sin(19.*point.y));
			roughnessFactor=clamp(.51+.14*polish+.16*(grit-.5)*nearIron,.37,.79);
			diffuseColor.rgb*=.96+.12*polish+.34*(grit-.5)*nearIron;
		`);
	};
	// The outdoor trough collects mineral deposits and damp staining near its foot.
	const toolStone=stone.onBeforeCompile.bind(stone);
	const weatheredStone=stone.clone();
	weatheredStone.customProgramCacheKey=()=>'weathered-yard-stone';
	weatheredStone.onBeforeCompile=(shader,renderer)=>{
		toolStone(shader,renderer);
		shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
			#include <roughnessmap_fragment>
			vec3 p=blockFace;
			float vein=sin(15.*p.x+7.*p.z+2.6*sin(12.*p.z+3.*p.y)+1.8*sin(8.*p.x-9.*p.y));
			float fleck=sin(71.*p.x+43.*p.z+34.*p.y+2.*sin(dot(p,vec3(17.,31.,47.))));
			float damp=1.-smoothstep(.15,.42,p.y+.035*vein);
			diffuseColor.rgb*=vec3(.94,.96,.91)+.095*vein+.047*fleck-damp*vec3(.24,.21,.22);
			roughnessFactor-=.17*damp;
		`);
	};
	const surfaces={fabric:ticking,timber,copper,bread,stone,weatheredStone,glaze,gilt,casting};
	const socketFinishes={
		dark:new T.MeshStandardMaterial({color:0x48291b,roughness:.47}),
		brass:new T.MeshStandardMaterial({color:0xc09b59,metalness:.8,roughness:.31}),
		black:new T.MeshStandardMaterial({color:0x211b17,roughness:.66}),
	};

	// Match the silhouette of the walnut turning at every distance. The
	// finer section adds fillets and a bead at the foot and shoulder.
	const turningSection=[[0.44,-0.5],[0.49,-0.477],[0.37,-0.418],[0.243,-0.35],[0.32,-0.18],[0.43,0.09],[0.48,0.16],[0.446,0.201],[0.34,0.23],[0.39,0.26],[0.312,0.307],[0.47,0.39],[0.43,0.5]];
	function spindle(section:number[][],segments:number) {
		return new T.LatheGeometry(section.map(([r,h])=>new T.Vector2(r,h)),segments);
	}
	const turnings=spindle(turningSection,16);
	const fineTurning=spindle([...turningSection,
		[0.484,-0.495],[0.497,-0.488],[0.485,-0.469],[0.427,-0.452],
		[0.398,-0.445],[0.398,-0.438],[0.426,-0.432],[0.425,-0.427],
		[0.272,-0.385],[0.249,-0.369],[0.25,-0.326],[0.27,-0.29],
		[0.46,0.12],[0.478,0.149],[0.48,0.174],[0.402,0.214],
		[0.344,0.238],[0.382,0.245],[0.401,0.254],[0.325,0.289],
		[0.322,0.322],[0.446,0.366],[0.474,0.382],[0.465,0.412]
	].sort((a,b)=>a[1]!-b[1]!),40);
	const distantTurning=spindle(turningSection,8);
	const travellingRug=foldedTravellingRug();
	const woolFinish=ticking.clone();
	woolFinish.vertexColors=true;
	woolFinish.onBeforeCompile=ticking.onBeforeCompile;
	woolFinish.customProgramCacheKey=ticking.customProgramCacheKey;
	for (const fabric of [ticking,worsted,towelCloth,woolFinish,roseLinen]) soundsLike(fabric,'fabric');
	soundsLike(timber,'wood');
	soundsLike(panelTimber,'wood');
	soundsLike(eggshell,'wood');
	const glow=diffuser('opal');
	const defaults=new Map<T.BufferGeometry,T.Material>([
		[travellingRug,woolFinish],[bowlWater,waterSurface],[hallBowl,china],[hellebores,foliage],[plate,china],[cup,china],[crystal,glass],[towel,towelCloth],
		[openFrameShade,openFrameOcclusion],[furnitureShade,footprintShade],[penumbra,diffuseShadow],[contact,shadeFloor],[globe,glow],
	]);
	const labels=pantryLabels();
	for(const face of labels.faces) defaults.set(face,labels.paper);
	for(const fabric of [coat,sleeve,clubBack,setteeBack,seatPad,pillow,bolster,pad,quilt,turnedQuilt]) defaults.set(fabric,ticking);
	for(const [level,plan] of occupiedFloors.entries()) {
		for(const [name,w,s,e,n] of plan.rooms) {
			if(name==='Study' || level && (name==='Stair' || name==='Lavatory')) continue;
			const width=e-w, depth=n-s;
			const room=new T.Group();
			room.name=name+' furnishings';
			room.userData.furnishedChamber=name;
			room.userData.absorptionArea=0;
			room.position.set(-w,openCourt(name) || yardStore(name) ? courtLevel : floorBase(level),s);
			const wallPaint=paintedDado.get(name);
			// Instance order changes during spatial batching. Keep the piece with
			// its transform until the final draw order is known.
			type Piece={label:string};
			let owner:Piece|undefined;
			let serial=0;
			function buildPiece(label:string,build:()=>void) {
				const previous=owner;
				owner={label:label+' '+(++serial)};
				try { build(); } finally { owner=previous; }
			}
			function piece<Args extends unknown[]>(label:string,build:(...args:Args)=>void) {
				return (...args:Args)=>buildPiece(label,()=>build(...args));
			}
			let batches=new Map<T.BufferGeometry,Map<T.Material,{matrix:T.Matrix4;colour:number;owner:Piece|undefined}[]>>();
			const pose=new T.Object3D();
			// Orient a complete fitting, including its hardware, in wall coordinates.
			let placement:T.Matrix4|undefined;
			function against(x:number,z:number,yaw:number,build:()=>void) {
				placement=new T.Matrix4().makeRotationY(yaw).setPosition(-x,0,z);
				build();
				placement=undefined;
			}
			function mirror(x:number,y:number,z:number) {
				const glass=new Reflector(new T.PlaneGeometry(0.65,0.78),{
					textureWidth:1,textureHeight:1,color:0xe5e1d6,multisample:4,clipBias:0.002,
				});
				glass.name='Silvered looking glass';
				glass.rotation.y=Math.PI;
				glass.position.set(-x,y,z);
				if(placement) glass.applyMatrix4(placement);
				const reflect=glass.onBeforeRender.bind(glass);
				const eye=new T.Vector3(),centre=new T.Vector3(),pixels=new T.Vector2();
				const croppedEye=new T.PerspectiveCamera(),corner=new T.Vector4(),clip=new T.Matrix4(),crop=new T.Matrix4();
				const angles=[[-0.325,-0.39],[0.325,-0.39],[0.325,0.39],[-0.325,0.39]] as const;
				glass.onBeforeRender=(renderer,scene,camera,geometry,material,group)=>{
					if(camera.getWorldPosition(eye).distanceToSquared(glass.getWorldPosition(centre))>49) return;
					// Skip reflection captures made by another mirror or a cube probe.
					if(renderer.getRenderTarget() && !renderer.xr.isPresenting) return;
					// Reflector mirrors the supplied off-axis projection. Restrict that
					// projection to the visible silver, at the original pixel density.
					if(!(camera instanceof T.PerspectiveCamera) || renderer.xr.isPresenting) {
						renderer.getDrawingBufferSize(pixels);
						const scale=Math.min(1,2048/Math.max(pixels.x,pixels.y));
						glass.getRenderTarget().setSize(Math.max(1,Math.round(pixels.x*scale)),Math.max(1,Math.round(pixels.y*scale)));
						reflect(renderer,scene,camera,geometry,material,group);
						return;
					}
					clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(glass.matrixWorld);
					let left=1,right=-1,bottom=1,top=-1;
					for(const [x,y] of angles) {
						corner.set(x,y,0,1).applyMatrix4(clip);
						if(corner.w<=camera.near) {left=bottom=-1; right=top=1; break;}
						left=Math.min(left,corner.x/corner.w);right=Math.max(right,corner.x/corner.w);
						bottom=Math.min(bottom,corner.y/corner.w);top=Math.max(top,corner.y/corner.w);
					}
					left=Math.max(-1,left);right=Math.min(1,right);bottom=Math.max(-1,bottom);top=Math.min(1,top);
					const w=right-left,h=top-bottom;
					if(w<=0 || h<=0) return;
					renderer.getDrawingBufferSize(pixels);
					const scale=Math.min(1,2048/Math.max(pixels.x,pixels.y));
					const target=glass.getRenderTarget();
					// Grow in blocks so a small head movement never reallocates the target.
					target.setSize(Math.max(target.width,64*Math.ceil(pixels.x*scale*w/128)),
						Math.max(target.height,64*Math.ceil(pixels.y*scale*h/128)));
					croppedEye.copy(camera,false);
					crop.set(2/w,0,0,-(right+left)/w,0,2/h,0,-(top+bottom)/h,0,0,1,0,0,0,0,1);
					croppedEye.projectionMatrix.premultiply(crop);
					croppedEye.projectionMatrixInverse.copy(croppedEye.projectionMatrix).invert();
					reflect(renderer,scene,croppedEye,geometry,material,group);
				};
				(glass.material as T.ShaderMaterial).addEventListener('dispose',()=>glass.getRenderTarget().dispose());
				room.add(glass);
			}
			function part(finish:Finish,x:number,y:number,z:number,a:number,b:number,c:number,shape:T.BufferGeometry=box,angle=0,tilt=0,pitch=0) {
				const colour=typeof finish==='number' ? finish : finish.colour;
				const selected=typeof finish==='number' ? (prints.get(shape) ?? defaults.get(shape) ?? plain) : surfaces[finish.surface];
				const woodFinish=finish===wallPaint ? eggshell : shape===field ? panelTimber : selected;
				const material=name==='Drawing room' && (selected===ticking || (shape===oval && finish===moss)) ? worsted : woodFinish;
				// Approximate exposed area of each fitting from its oriented dimensions.
				const wooden=material===timber || material===panelTimber || material===eggshell;
				if(wooden || material===ticking || material===worsted || material===towelCloth || material===woolFinish)
					room.userData.absorptionArea+=(wooden ? .06 : .48)*(a*b+b*c+c*a);
				pose.position.set(-x,y,z);
				pose.scale.set(a,b,c);
				pose.rotation.set(pitch,angle,tilt,'YXZ');
				pose.updateMatrix();
				if(placement) pose.matrix.premultiply(placement);
				let materials=batches.get(shape);
				if(!materials) batches.set(shape,materials=new Map());
				let batch=materials.get(material);
				if(!batch) materials.set(material,batch=[]);
				batch.push({matrix:pose.matrix.clone(),colour,owner});
			}
			function emit(group:T.Group) {
				// Keep only rigid geometry inside the bound. Moving fittings
				// sit alongside it or carry their own bound on the hinge.
				const rigid=new T.Group();
				rigid.matrixAutoUpdate=false;
				for(const [shape,materials] of batches) for(const [finish,allItems] of materials) {
					// A single room-sized bound kept every chair and place setting
					// in the draw when just one corner of a table was in view.
					// Partition dense shapes spatially before the visibility pass.
					const clusters=new Map<string,typeof allItems>();
					const cluster=allItems.length>=8 && shape!==seatPad &&
						(shape.index?.count ?? shape.getAttribute('position').count)>=180;
					for(const item of allItems) {
						const m=item.matrix.elements;
						const key=cluster ? [m[12],m[13],m[14]].map(n=>Math.floor(n/1.5)).join('/') : '';
						const members=clusters.get(key);
						if(members) members.push(item);
						else clusters.set(key,[item]);
					}
					for(const items of clusters.values()) {
					const mesh=new T.InstancedMesh(shape,finish,items.length);
					if(items.some(item=>item.owner)) mesh.userData.furnitureOwners=items.map(item=>item.owner);
					const tint=new T.Color();
					items.forEach(({matrix,colour},i)=>{
						mesh.setMatrixAt(i,matrix);
						mesh.setColorAt(i,tint.setHex(colour));
					});
					if(shape===shadeBinding) mesh.userData.lampHousing=true;
					if(shape===seatPad) mesh.name='Seat cushions';
					mesh.receiveShadow=true;
					mesh.matrixAutoUpdate=false;
					if(shape!==turnings || finish!==timber) {
						rigid.add(mesh);
						continue;
					}
					// Keep the room's legs in one instanced draw. Distance to
					// the enclosing sphere accounts for its furthest table.
					mesh.computeBoundingSphere();
					const {center,radius}=mesh.boundingSphere!;
					const detail=new T.LOD();
					detail.name='Turned furniture legs';
					detail.position.copy(center);
					for(const [geometry,distance] of [[fineTurning,0],[shape,radius+2.5],[distantTurning,radius+6]] as const) {
						const level=new T.InstancedMesh(geometry,finish,items.length);
						level.instanceMatrix=mesh.instanceMatrix;
						level.userData.furnitureOwners=mesh.userData.furnitureOwners;
						level.instanceColor=mesh.instanceColor;
						level.position.copy(center).negate();
						level.updateMatrix();
						level.matrixAutoUpdate=false;
						level.receiveShadow=true;
						level.visible=geometry===distantTurning;
						detail.addLevel(level,distance,0.1);
					}
					detail.updateMatrix();
					detail.matrixAutoUpdate=false;
					rigid.add(detail);
					}
				}
				if(rigid.children.length>=6) {
					// A chair seen through a door need not submit all the china,
					// upholstery and joinery on the opposite side of its room.
					const members=rigid.children.map(part=>({part,box:new T.Box3().setFromObject(part)}));
					const assemble=(group:T.Group,items:typeof members)=>{
						const bounds=new T.Box3();
						for(const item of items) bounds.union(item.box);
						group.userData.rigidFurnishingBounds=bounds;
						group.matrixAutoUpdate=false;
						if(items.length>12) {
							const size=bounds.getSize(new T.Vector3());
							const axis=size.x>size.z && size.x>size.y ? 'x' : size.z>size.y ? 'z' : 'y';
							items.sort((a,b)=>a.box.min[axis]+a.box.max[axis]-b.box.min[axis]-b.box.max[axis]);
							const middle=items.length>>1;
							for(const half of [items.slice(0,middle),items.slice(middle)]) {
								const branch=new T.Group();
								group.add(branch);
								assemble(branch,half);
							}
						} else for(const {part} of items) if(part.parent!==group) group.add(part);
					};
					assemble(rigid,members);
					let placed=false;
					const parentPose=new T.Matrix4();
					rigid.updateMatrixWorld=function() {
						if(placed && this.parent && parentPose.equals(this.parent.matrixWorld) && !this.matrixWorldNeedsUpdate) return;
						T.Object3D.prototype.updateMatrixWorld.call(this,true);
						if(this.parent) { parentPose.copy(this.parent.matrixWorld);placed=true; }
					};
					rigid.addEventListener('childadded',()=>{rigid.updateMatrixWorld=T.Object3D.prototype.updateMatrixWorld;});
					group.add(rigid);
				} else if(rigid.children.length) group.add(...rigid.children.slice());
			}
			// Keep moving parts in their own local batches about a hinge or axle.
			function fitting(label:string,x:number,y:number,z:number,build:()=>void) {
				const group=new T.Group(), fixed=batches, previous=placement;
				group.name=label;
				const pivot=new T.Matrix4().makeTranslation(-x,y,z);
				placement=pivot.clone().invert();
				if(previous) pivot.premultiply(previous);
				pivot.decompose(group.position,group.quaternion,group.scale);
				batches=new Map();
				// Moving parts can foul their own cabinet during travel.
				if(owner) buildPiece(label,build);
				else build();
				emit(group);
				room.add(group);
				batches=fixed;
				placement=previous;
				return group;
			}
			function inglenook(formal:boolean) {
				// Broad segmental stone arch above a recessed brick fireback.
				const sandstone:Finish={surface:'stone',colour:formal ? 0xe8d5ae : 0xa99175};
				part(0x463630,0,1.46,0.19,4.51,2.92,0.16);
				for(let row=0;row<27;row++) for(let j=0;j<17;j++) {
					const u=(j-8+0.5*(row%2))*0.255;
					const kiln=Math.sin(17.3*row+31.7*j)*417.85;
					const brick=[0x914b36,0x99543c,0x9e583e,0x874933][Math.floor((kiln-Math.floor(kiln))*4)]!;
					const y=0.073+row*0.102;
					// The back behind the basket is blackened; soot narrows towards the throat.
					const soot=Math.exp(-((u/(0.59+0.13*y))**2)-((y-0.64)/0.94)**2);
					const tone=new T.Color(brick).multiplyScalar(1-0.76*soot);
					part({surface:'stone',colour:tone.getHex()},u,y,0.065,0.245,0.093,0.048,eased);
				}
				part(0x48403b,0,0.051,-0.49,4.68,0.099,1.19);
				for(const side of [-1,1]) {
					part(0x766451,side*2.22,1.47,-0.36,0.297,2.94,1.01);
					for(let j=0;j<10;j++) part(sandstone,side*2.22,0.147+j*0.294,-0.36,0.32,0.288,1.04);
					// Settle built into the jamb, with a fielded apron and a
					// piped horsehair squab. The brick hearth is 100 mm high.
					const seat=side*1.666;
					part(0xffffff,seat,0.103,-0.432,1.43,1.34,1,contact,0,0,-Math.PI/2);
					part(oak,seat,0.263,-0.372,0.764,0.326,0.69);
					part(walnut,seat,0.263,-0.728,0.646,0.226,0.041,eased);
					part(oak,seat,0.263,-0.753,0.594,0.173,0.024,eased);
					part(walnut,seat,0.437,-0.398,0.782,0.064,0.763,eased);
					part(walnut,seat,0.874,-0.028,0.783,0.87,0.091,eased);
					part(oak,seat,1.307,-0.041,0.786,0.069,0.144,eased);
					const wool=formal ? claret : moss;
					part(wool,seat,0.531,-0.433,0.761,0.144,0.684,pad);
					part(wool,seat,0.9,-0.134,0.758,0.677,0.18,pad,0,0,0.094);
					for(const y of [0.503,0.557])
						part(wool,seat,y,-0.77,0.014,0.703,0.014,turned,0,Math.PI/2);
					for(const direction of [-1,1]) {
						const u=seat+direction*0.367;
						part(oak,u,0.862,-0.143,0.047,0.826,0.158,eased);
						for(let j=0;j<8;j++) part(brassFinish,u,0.572+0.092*j,-0.225,0.016,0.016,0.013,oval);
					}
					for(let j=-1;j<=1;j++) for(const y of [0.798,1.039])
						part(wool,seat+j*0.187,y,-0.228,0.034,0.034,0.028,oval);
					part(brassFinish,side*hearthLamp.span,hearthLamp.height-0.19,-0.03,0.084,0.21,0.21,turned);
					const at=side*hearthLamp.span;
					part(brassFinish,at,hearthLamp.height-0.178,-hearthLamp.projection/2,0.031,hearthLamp.projection,0.031,turned,0,0,Math.PI/2);
					part(brassFinish,at,hearthLamp.height-0.132,-hearthLamp.projection,0.098,0.118,0.098,oval);
					part(brassFinish,at,hearthLamp.height-0.089,-hearthLamp.projection,0.136,0.024,0.136,turned);
					part(linen,at,hearthLamp.height,-hearthLamp.projection,0.14,0.24,0.14,roomGlobe);
					part(oak,side*2.19,2.18,-0.41,0.48,0.112,1.19);
				}
				if(!formal) {
					// Panelled chimney breast and a deep bressummer over the west settle.
					for(const side of [-1,1]) {
						part(oak,side*2.064,1.433,-0.925,0.082,1.49,0.129,eased);
						for(const y of [0.762,2.068]) part(walnut,side*2.064,y,-0.927,0.167,0.086,0.178,eased);
					}
					part(oak,0,2.599,-0.82,4.18,0.812,0.19);
					for(let j=-3;j<=3;j++) {
						part(oak,j*.586,2.61,-.897,.514,.634,.06,field,Math.PI);
					}
					for(const h of [2.22,2.974]) part(oak,0,h,-0.937,4.49,0.093,0.194,eased);
					}
				if(formal) for(const side of [-1,1]) {
					for(let i=0;i<8;i++) {
						part(sandstone,side*2.17,0.14+0.278*i,-1.083,0.392,0.271,0.171,eased);
					}
					// Return the staggered courses along the jambs, with clipped closers.
					part(0x564136,side*2.011,1.094,-0.479,0.062,2.188,1.014);
					for(let row=0;row<21;row++) for(let j=0;j<=4;j++) {
						const start=0.255*(j-0.5*(row%2));
						const low=Math.max(0,start),high=Math.min(1.02,start+0.245);
						if(high<=low) continue;
						const colour=[0x854733,0x9c5038,0x753927,0x955039][(row*7+j*3+row*j)%4]!;
						part({surface:'stone',colour},side*1.963,0.073+0.102*row,0.033-(low+high)/2,0.043,0.092,high-low,eased);
					}
					for(const h of [0.18,2.18]) part(sandstone,side*2.17,h,-1.08,0.539,0.142,0.32,eased);
				}
				if(formal) for(let j=-10;j<=10;j++) {
					const a=j*0.038;
					part(j===0 ? 0xd3bd9b : sandstone,5.6*Math.sin(a),5.6*Math.cos(a)-2.87,-0.88,
						0.211,j===0 ? 0.51 : 0.39,0.32,box,0,a);
				}
				part(walnut,0,2.21,-0.63,4.12,0.16,0.33);
				if(formal) part(sandstone,0,0,-0.958,1,1,1,spandrel);
				// A four-sided cone rotated by 45 degrees has a square
				// section with sides equal to the scaled diameter divided by √2.
				const hoodWidth=1.88/Math.SQRT2,hoodDepth=1.06/Math.SQRT2;
				function collar(finish:Finish,y:number,h:number,width:number,depth:number) {
					const lip=.025;
					for(const side of [-1,1]) {
						part(finish,side*(width-lip)/2,y,-.33,lip,h,depth);
						part(finish,0,y,-.33+side*(depth-lip)/2,width-2*lip,h,lip);
					}
				}
				collar(0x302c27,2.246,1.164,hoodWidth*.34,hoodDepth*.34);
				part({surface:'copper',colour:formal ? 0xae6039 : 0x574035},0,1.21,-0.33,1.88,0.91,1.06,smokeHood);
				{
					// Rivets along the vertical lap join the two beaten front sheets.
					for(let j=0;j<9;j++) {
						const t=(j+0.5)/9;
						part({surface:'copper',colour:0x7c452b},0,0.755+0.91*t,-0.333-hoodDepth*(0.5-0.33*t),
							0.023,0.024,0.014,oval);
					}
					for(let i=-5;i<=5;i++) part(brassFinish,0.117*i,0.739,-0.726,0.022,0.022,0.021,oval);
					collar(brassFinish,0.776,0.019,hoodWidth+0.012,hoodDepth+0.012);
				}
				part(0xffffff,0,0.104,-0.43,2.42,1.28,1,contact,0,0,-Math.PI/2);
				collar(0x2a211c,0.736,0.059,hoodWidth+0.034,hoodDepth+0.034);
				part(0xffffff,0,0.102,-0.451,2.39,1.179,1,contact,0,0,-Math.PI/2);
				part(ebony,0,0.206,-0.38,1.22,0.19,0.67);
				for(let j=-5;j<=5;j++) part(0x342e29,0.1*j,0.36,-0.714,0.029,0.26,0.03);
				grates.fit(formal?'Dining room':'Drawing room',room,0,.47,-.39,.94,.40,.32,placement);
				for(let j=0;j<3;j++) part(0x503125,0,0.352+j*0.11,-0.39,0.128,1.02-j*0.13,0.124,turned,0,Math.PI/2);
			}
			function rug(x:number,z:number,a:number,b:number,design:HouseCarpet,base=0,thickness=.018) {
				room.userData.absorptionArea+=.34*a*b;
				const aspect=Math.max(a,b)/Math.min(a,b);
				const key=design+'-'+aspect;
				let carpet=carpets.get(key);
				if(!carpet) {
					const wool=soundsLike(new T.MeshStandardMaterial({roughness:.95,color:0x785442}),'fabric');
					wool.userData.swatch='rug-'+design;
					carpet={design,aspect,wool};
					carpets.set(key,carpet);
				}
				const {wool}=carpet;
				const mat=new T.Mesh(box,wool);
				mat.name=name+' floor rug';
				mat.scale.set(Math.max(a,b),thickness,Math.min(a,b));
				mat.rotation.y=a<b ? Math.PI/2 : 0;
				mat.position.set(-x,base+.001+thickness/2,z);
				mat.receiveShadow=true;
				room.add(mat);
				coverings.push({x:w+x,z:s+z,width:a,depth:b,elevation:room.position.y+base});
			}
			// The closest window sets the direction of the penumbra at each
			// support. Keep the core tight even in rooms with diffuse light.
			function footShadow(x:number,z:number,y:number,size:number) {
				part(0xffffff,x,y,z,size,size,1,contact,0,0,-Math.PI/2);
				const sources=windows?.get(name);
				if(!sources?.length) return;
				const point=new T.Vector3(-x,y,z);
				if(placement) point.applyMatrix4(placement);
				let nearest=Infinity,dx=0,dz=0;
				for(const [east,,north] of sources) {
					const u=point.x+east!-w,v=point.z+s-north!;
					const length=Math.hypot(u,v);
					if(length<nearest) {nearest=length;dx=u;dz=v;}
				}
				const dir=new T.Vector3(dx,0,dz).normalize();
				if(placement) dir.transformDirection(placement.clone().invert());
				// Bound the full rotated quad inside the room, even when a
				// table sits hard against a partition.
				const clearance=Math.min(-point.x,width+point.x,point.z,depth-point.z);
				const extent=Math.min(size,clearance/2.2);
				if(extent<0.018) return;
				const reach=extent*0.61;
				part(0xffffff,x-dir.x*reach,y+0.0005,z+dir.z*reach,extent*2.98,extent*0.92,1,penumbra,
					Math.atan2(-dir.z,dir.x),0,-Math.PI/2);
			}
			function legs(x:number,z:number,a:number,b:number,h:number) {
				const spread=name==='Hall' || name==='Dining room' || name==='Drawing room' ? 1.62 : 1.43;
				const furnished=name==='Drawing room' || name==='East bedroom';
				part(0xffffff,x,0.027,z,a*spread,b*spread,1,name==='Nursery' ? openFrameShade : furnished ? furnitureShade : penumbra,0,0,-Math.PI/2);
				for(const i of [-1,1]) for(const j of [-1,1]) {
					const u=x+i*(a/2-0.07),v=z+j*(b/2-0.07);
					footShadow(u,v,0.023,0.191);
					part(0xffffff,u,0.022,v,0.41,0.41,1,penumbra,0,0,-Math.PI/2);
					part(walnut,u,h/2,v,0.082,h,0.082,turnings);
					for(const ratio of [0.71,0.755,0.92]) part(brassFinish,u,h*ratio,v,0.074,0.008,0.074,turned);
					part(oak,u,h*0.77,v,0.084,0.115,0.084,oval);
					part(brassFinish,u,0.044,v,0.07,0.048,0.07,turned);
				}
			}
			function placeSetting(x:number,z:number,side:number,serveTea:boolean) {
				const metal=0xa7a79f;
				const fork=z-side*0.18,knife=z+side*0.18;
				part(0xffffff,x,0.762,z,0.394,0.394,1,contact,0,0,-Math.PI/2);
				part(0xffffff,x+(serveTea ? -0.082 : side*0.043),0.763,z+0.022,0.518,0.448,1,penumbra,0,0,-Math.PI/2);
				part(0xffffff,x,0.762,z,0.267,0.026,0.267,plate);
				for(const v of [fork,knife]) {
					part(0xffffff,x-0.009,0.762,v,0.374,0.072,1,contact,0,0,-Math.PI/2);
					part(metal,x+side*0.025,0.768,v,0.134,0.008,0.013,oval);
					part(v===fork ? metal : 0xe3d4b6,x+side*0.071,0.769,v,0.093,0.013,0.024,oval);
				}
				part(metal,x-side*0.043,0.769,fork,0.037,0.006,0.027,oval);
				for(let k=0;k<4;k++) part(metal,x-side*0.078,0.771,fork+0.006*(k-1.5),0.052,0.004,0.003);
				part(0xc6c8ca,x-side*0.063,0.77,knife,0.116,0.004,0.021);
				part(metal,x-side*0.013,0.77,knife,0.012,0.009,0.022);
				if(!serveTea) {
					const stem=x-side*0.189;
					part(0xffffff,stem,0.762,knife,0.075,0.075,1,penumbra,0,0,-Math.PI/2);
					part(0xffffff,stem,0.763,knife,1,1,1,crystal);
					part(0xe7f2ef,stem,0.917,knife,0.072,0.061,0.072,rim);
					part(linen,x,0.787,z,0.141,0.025,0.087,pad,0.07*side);
					part(brassFinish,x,0.797,z,0.061,0.127,0.056,rim,0,Math.PI/2);
				}
				if(serveTea) {
					const u=x-side*(0.128+0.026*Math.sin(z*8)),v=z+side*0.282;
					part(0xffffff,u,0.762,v,0.224,0.224,1,contact,0,0,-Math.PI/2);
					part(0xffffff,u-0.091,0.763,v+0.015,0.41,0.26,1,penumbra,0,0,-Math.PI/2);
					part(0xffffff,u,0.762,v,0.152,0.016,0.152,plate);
					part(0xffffff,u,0.767,v,0.106,0.081,0.106,cup);
					part({surface:'glaze',colour:linen},u,0.811,v+side*0.047,1,1,1,handle,side<0 ? Math.PI : 0);
				}
			}
			const table=piece('Table',function(x:number,z:number,a:number,b:number) {
				legs(x,z,a,b,0.72);
				part(walnut,x,0.66,z,a-0.12,0.12,b-0.12);
				part(ebony,x,0.722,z,a,0.04,b,eased);
				for(const side of [-1,1]){
					part(wood(0xc49459),x+side*(a/2-0.056),0.635,z,0.013,0.009,b-0.154);
					part(wood(0xc49459),x,0.635,z+side*(b/2-0.056),a-0.154,0.009,0.013);
					part(brassFinish,x+side*(a/2-0.025),0.761,z,0.004,0.002,b-0.05);
					part(brassFinish,x,0.761,z+side*(b/2-0.025),a-0.05,0.002,0.004);
				}
				part(oak,x,0.751,z,a-0.02,0.018,b-0.02,eased);
			});
			const seat=piece('Seat',function(x:number,z:number,side:number,tone:number,length:number=0.54) {
				const plush=length>0.6, a=plush ? 0.86 : 0.52;
				legs(x,z,a,length,0.37);
				part(walnut,x,0.34,z,a,0.1,length);
				const cushions=plush ? Math.max(1,Math.round(length/0.82)) : 1;
				for(let i=0;i<cushions;i++) part(tone,x,0.43,z+length*((i+0.5)/cushions-0.5),
					a,0.155,length/cushions-0.006,seatPad,side===1 ? 0 : Math.PI);
				const back=x+side*(a/2-0.035);
				if(name==='Drawing room' && !plush) {
					// Open walnut backs expose the window between the splats, as on
					// the Standen drawing-room armchair (NT 1213946.1).
					for(const end of [-1,1]) {
						const rail=z+end*(length/2-.023);
						part(walnut,back,.704,rail,.043,.757,.046,eased);
						part(walnut,x-side*.153,.512,rail,.036,.27,.039,turnings);
						part(oak,x+side*.021,.644,rail,.45,.039,.059,eased);
					}
					for(const h of [.535,1.02]) part(oak,back,h,z,.048,.062,length,eased);
					for(const offset of [-.139,0,.139])
						part(walnut,back,.778,z+offset,.023,.428,.102,chairSplat);
					return;
				}
				if(name==='Dining room') {
					const frame=wood(0x613921), polishedRail=wood(0x785037);
					for(const edge of [-1,1]) part(frame,back,0.756,z+edge*0.221,0.054,0.77,0.05,eased);
					for(const at of [0.524,1.036,1.112]) part(polishedRail,back,at,z,0.053,0.052,0.46,eased);
					part(frame,back,0.78,z,0.018,0.5,0.14,chairSplat);
					for(const edge of [-1,1]) part(frame,back,0.78,z+edge*0.148,0.023,0.50,0.028,eased);
					for(const edge of [-1,1]) {
						part(walnut,back,1.15,z+edge*0.221,0.061,0.084,0.061,turned);
						part(frame,back,1.204,z+edge*0.221,0.066,0.072,0.066,oval);
						part(ebony,back+side*0.028,1.037,z+edge*0.217,0.009,0.012,0.012,oval);
					}
					return;
				}
				if(name==='Nursery') {
					// Open beech spindle backs keep the village visible across the table.
					const beech=wood(0x966b43);
					for(const end of [-1,1]) {
						part(beech,back,0.675,z+end*0.235,0.044,0.67,0.044,turnings);
						part(beech,x,0.215,z+end*0.196,0.386,0.028,0.028,eased);
						part(beech,x,0.363,z+end*0.255,0.497,0.048,0.029,eased);
					}
					for(let i=-2;i<=2;i++) part(beech,back,0.725,z+i*0.076,0.022,0.459,0.022,turnings);
					part(beech,back,0.975,z,0.067,0.084,0.53,eased);
					part(beech,back,0.515,z,0.051,0.055,0.477,eased);
					return;
				}
				if(!plush) {
					part(walnut,back,0.7,z,0.09,0.7,length,eased);
					for(const edge of [-1,1]) {
						part(oak,back+side*0.048,0.71,z+edge*(length/2-0.035),0.027,0.692,0.042,eased);
						part(oak,back+side*0.046,0.744+edge*0.271,z,0.024,0.041,length-0.089,eased);
					}
					part(walnut,back+side*0.043,0.744,z,0.021,0.477,length-0.124,eased);
					part(tone,back-side*0.047,0.76,z,0.065,0.62,length*0.95,pad);
					return;
				}
				const columns=length>1.5 ? 12 : 6;
				part(tone,back-side*0.073,0.739,z,0.344,0.681,length,
					columns===12 ? setteeBack : clubBack,side>0 ? 0 : Math.PI);
				part(walnut,x-side*0.405,0.302,z,0.074,0.055,length-0.012,eased);
				for(let j=0;j<columns*2;j++)
					part(brassFinish,x-side*0.434,0.343,z+length*((j+0.5)/(2*columns)-0.5),0.014,0.016,0.016,oval);
				for(const edge of [-1,1]) {
					const along=z+edge*(length/2-0.09);
					part(tone,x,0.535,along,a,0.441,0.221,pad);
					part(tone,x,0.741,along,0.943,0.241,0.281,oval,0,side*-0.088);
					part(tone,x-side*0.392,0.579,along,0.139,0.414,0.211,pad);
					for(let k=0;k<=12;k++) {
						const angle=Math.PI*k/12;
						part(brassFinish,x-side*0.459,0.655+0.092*Math.sin(angle),along+0.081*Math.cos(angle),0.013,0.013,0.013,oval);
					}
					if(length>1.5 || edge<0)
						part(edge<0 ? 0xa97932 : moss,x+side*0.13,0.659,z+edge*(length/2-0.364),0.253,0.478,0.441,pad,edge*0.085,side*0.34,edge*0.143);
				}
			});
			function lamp(x:number,z:number,index:number) {
				let housing:T.MeshStandardMaterial;
				const socket=houseLampSocket(room,name,index,width,depth,x,z,socketFinishes,on=>{
					housing.emissiveIntensity=on ? 1 : 0;
					parent.userData.setLampPower?.(name+index,on);
				});
				const pattern=bedsidePattern(name);
				if(pattern) {
					const model=bedsideLamp(pattern);
					model.traverse(part=>{
						if(part instanceof T.Mesh && part.material.userData.lampHousing) {
							housing=part.material.clone();
							part.material=housing;
						}
					});
					model.name=name+' bedside lamp';
					model.position.set(-x,nightstandTop,z);
					room.add(model);
					return;
				}
				part(0xffffff,x,0.762,z,0.417,0.417,1,contact,0,0,-Math.PI/2);
				part(brassFinish,x,0.78,z,0.24,0.04,0.24,lampBase);
				part({surface:'glaze',colour:blue},x,0.924,z,0.225,0.268,0.225,ceramicLamp);
				for(const [y,size,ring] of [[0.808,0.117,rim],[1.047,0.098,rim],
					[1.096,0.411,shadeBinding],[1.375,0.253,shadeBinding]] as const)
					part(brassFinish,x,y,z,size,0.167,size,ring);
				part(brassFinish,x,1.09,z,0.035,0.24,0.035,turned);
				housing=diffuser('linen');
				housing.color.setHex(linen);
				const lampShade=new T.Mesh(shade,housing);
				lampShade.scale.set(tableShade.diameter,tableShade.height,tableShade.diameter);
				lampShade.position.set(-x,tableShade.centre,z);
				if(name==='Book passage') {
					const control=new T.Group();
					control.name='Passage reading light';
					control.userData.operate=socket.userData.operate;
					control.add(lampShade);
					room.add(control);
				} else room.add(lampShade);
				part(brassFinish,x,1.39,z,0.04,0.045,0.04,oval);
			}
			function rosette(x:number,y:number,z:number,tone:number,phase:number) {
				for(let k=0;k<8;k++) {
					const a=phase+k*Math.PI/4;
					const inner=k%2===0,reach=inner ? 0.011 : 0.021;
					part(tone,x+reach*Math.cos(a),y+(inner ? 0.008 : 0),z+reach*Math.sin(a),
						0.044,0.012,0.031,oval,a,inner ? -0.97 : -0.46);
				}
				part(0xd6a344,x,y+0.017,z,0.021,0.014,0.021,oval);
			}
			function flowers(x:number,z:number,h=0.76) {
				const tall=name==='Hall' || name==='Guest room';
				if(name==='Dining room' || name==='East bedroom') {
					part(brassFinish,x,h+0.032,z,0.18,0.064,0.18,turned);
					part(blue,x,h+0.078,z,0.391,0.113,0.391,oval);
					for(let j=0;j<8;j++) {
						const a=2.4*j, r=j===7 ? 0 : 0.123;
						const u=x+r*Math.sin(a),v=z+r*Math.cos(a);
						part(moss,u,h+0.136,v,0.125,0.037,0.067,oval,a,0.23);
						rosette(u,h+0.158,v,j%3 ? claret : linen,a);
					}
					return;
				}
				const bloom=name==='Library' ? 0xfdd368 : name==='Guest room' ? 0xbc91c7 : name==='Kitchen' ? 0xe3d9ae : claret;
				part(0xffffff,x,h+0.002,z,0.31,0.31,1,contact,0,0,-Math.PI/2);
				part(blue,x,h+0.028,z,0.18,0.056,0.18,turned);
				part(tall ? moss : linen,x,h+0.15,z,tall ? 0.16 : 0.24,0.3,tall ? 0.16 : 0.24,tall ? turned : oval);
				part(blue,x,h+0.28,z,0.108,0.08,0.108,turned);
				for(let i=0;i<(tall ? 21 : 12);i++) {
					const angle=i*2.4+x, reach=0.042*Math.sqrt(i), rise=(tall ? 0.47 : 0.26)-0.009*i+Math.sin(i*8+x)*0.056;
					const u=Math.cos(angle)*reach,v=Math.sin(angle)*reach;
					part(moss,x+u/2,h+0.29+rise/2,z+v/2,0.018,Math.hypot(rise,reach),0.018,box,angle,Math.atan2(reach,rise));
					rosette(x+u,h+0.29+rise,z+v,i%3 ? bloom : linen,angle);
					part(moss,x+u*0.81,h+0.26+rise*0.73,z+v*0.8,0.103,0.021,0.053,oval,angle,-0.44);
				}
			}
			const bench={part,fitting,turned,oval,pad,rim,plate};
			const press=piece('Linen press',function(x:number,z:number,a:number,h:number=1.16,side:number=1) {
				part(0xffffff,x,0.024,z,a*1.15,0.79,1,contact,0,0,-Math.PI/2);
				linenPress(bench,x,z,a,h,side,name==='Dining room'||name==='Library');
				part(oak,x,h,z,a+0.08,0.06,0.51,eased);
			});
			const bed=piece('Bed',function(x:number,z:number,a:number) {
				const footInset=name==='East bedroom' ? .03 : 0;
				legs(x,z+footInset/2,a,2.1-footInset,0.32);
				for(const side of [-1,1]) {
					footShadow(x+side*a/2,z+1.04,0.012,0.38);
					for(const end of [-1,1]) {
						const u=x+side*(a/2-0.07),v=z+end*0.98;
						part(0xffffff,u,0.024,v,0.39,0.36,1,contact,0,0,-Math.PI/2);
						part(0xffffff,u,0.016,v,0.55,0.56,1,penumbra,0,0,-Math.PI/2);
					}
				}
				part(0xffffff,x,0.021,z,a*1.51,3.18,1,penumbra,0,0,-Math.PI/2);
				part(walnut,x,0.36,z+footInset/2,a,0.22,2.1-footInset);
				part(oak,x,0.71,z+1.04,a+0.08,1.02,0.09);
				part(walnut,x,1.218,z+1.04,a+0.114,0.062,0.119,eased);
				if(name==='East bedroom') {
					part(blue,x,1.026,z+0.98,a-0.135,0.297,0.063,pad);
					for(let j=-3;j<=3;j++) part(brassFinish,x+j*0.193,1.045,z+0.951,0.022,0.022,0.019,oval);
				} else for(const side of [-1,1]) {
					part(walnut,x+side*a*0.229,1.023,z+0.989,a*0.421,0.309,0.026,eased);
					part(oak,x+side*a*0.229,1.023,z+0.973,a*0.38,0.257,0.014,eased);
				}
				part({surface:'fabric',colour:linen},x,0.575,z,a,0.23,2);
				const colour=name==='East bedroom' ? blue : name==='Nursery' ? (x<4 ? claret : blue) : moss;
				const thrownBack=name==='East bedroom' || (name==='Nursery' && x<4);
				part(colour,x,0.726,z-0.26+footInset,a*1.245,1,1.91,thrownBack ? turnedQuilt : quilt);
				if(thrownBack && name==='Nursery') {
					// A folded wool coverlet and a jointed bear against the pillow.
					part(moss,x,0.779,z-0.64,a+0.072,0.098,0.357,pad,-0.052);
					for(const edge of [-1,1]) {
						part(linen,x,0.828,z-0.64+edge*0.109,a-0.09,0.012,0.015,pad,-0.052);
						part(0x996537,x+edge*0.071,1.069,z+0.479,0.067,0.078,0.051,oval);
						part(0x956238,x+edge*0.074,0.809,z+0.373,0.085,0.107,0.171,oval);
						part(0xb27b45,x+edge*0.104,0.888,z+0.448,0.064,0.156,0.071,oval,0,edge*0.36);
						part(0x221810,x+edge*0.033,1.029,z+0.408,0.016,0.016,0.016,oval);
					}
					part(0xb47b48,x,0.876,z+0.486,0.179,0.202,0.156,oval);
					part(0xbf874c,x,1.009,z+0.481,0.185,0.164,0.162,oval);
					part(0xe8b777,x,0.982,z+0.409,0.103,0.069,0.064,oval);
					part(0x382620,x,0.997,z+0.379,0.035,0.022,0.019,oval);
				}
				const fold=name==='Guest room' ? 0.091 : thrownBack ? -0.071 : 0;
				part(name==='Nursery' ? 0xe6c199 : linen,x,0.759,z+0.37,a+0.068,0.087,0.28,pad,fold);
				if(name==='Nursery' && !thrownBack) {
					// A second child has left a toy sailing boat on the counterpane.
					part(walnut,x+0.11,0.787,z-0.192,0.274,0.091,0.124,oval);
					part(oak,x+0.11,0.918,z-0.192,0.011,0.241,0.011,turned);
					const sail=new T.Shape();
					sail.moveTo(0,0);sail.lineTo(0.112,0);sail.lineTo(0,0.181);sail.closePath();
					const canvas=new T.ShapeGeometry(sail);
					part(linen,x+0.11,0.839,z-0.192,1,1,1,canvas);
					const reverse=canvas.clone();
					reverse.setIndex([0,2,1]);
					reverse.computeVertexNormals();
					part(linen,x+0.11,0.839,z-0.192,1,1,1,reverse);
				}
				for(const side of [-1,1]) {
					part(linen,x+side*a*0.235,0.759,z+0.71+side*0.021,a*0.46,0.19+side*0.012,0.5,pillow,side*0.081,0,0.17+side*0.053);
					part(walnut,x+side*a/2,0.67,z+1.04,0.088,1.34,0.088,turned);
					part(brassFinish,x+side*a/2,1.37,z+1.04,0.105,0.105,0.105,oval);
				}
			});
			function panelling(span:number,cap=.72) {
				const finish=wallPaint ?? wood(name==='Dining room' ? 0x775944 : 0x85664c);
				const stile=.068, bottom=.165, top=cap-.082;
				const bays=Math.max(1,Math.round(span/(level===1 ? .46 : .56)));
				const pitch=(span-stile)/bays,opening=pitch-stile;
				// The lower rail lands on the plinth; coincident end grain flickers at a reveal.
				const plinth=.104;
				part(finish,0,(bottom+plinth)/2,0,span,bottom-plinth,.054);
				part(finish,0,(top+cap)/2,0,span,cap-top,.054);
				for(let i=0;i<=bays;i++) {
					const x=(stile-span)/2+i*pitch;
					part(finish,x,(bottom+top)/2,0,stile,top-bottom,.054);
					if(i<bays) part(finish,x+pitch/2,(bottom+top)/2,0,opening,top-bottom,.06,field);
				}
				part(finish,0,plinth/2,.006,span,plinth,.073);
				part(finish,0,.109,.007,span,.013,.077,eased);
				part(finish,0,cap-.019,.006,span,.018,.074,eased);
				part(finish,0,cap-.005,.012,span,.018,.088,eased);
			}
			if(name==='Library'||name==='Drawing room') {
				if(name==='Drawing room') {
					against(width/2,0.355,0,()=>panelling(width-0.78));
					against(width-0.131,8.54,Math.PI/2,()=>panelling(3.96));
					against(width-0.356,2.27,Math.PI/2,()=>panelling(3.78));
				}
				against(0.359,depth/2,-Math.PI/2,()=>panelling(depth-0.42));
				if(name==='Library') {
					against(width/2,0.108,0,()=>panelling(width-0.65));
					against(width-0.121,7.3,Math.PI/2,()=>panelling(5.95));
					against(width/2,depth-0.361,Math.PI,()=>panelling(width-0.8));
				}
			}
			// A shallow timber dado follows the long wall of the gallery.
			if(name==='Stair gallery') {
				against(.094,depth/2,-Math.PI/2,()=>panelling(depth-.62,.836));
			}
			if(name==='Book passage') {
				for(const side of [-1,1]) for(const [start,end] of [[0.31,side<0 ? studyDoor-doorway.casingWidth/2 : 3.21],[studyDoor+doorway.casingWidth/2,studyWidth-0.07]] as const) {
					if(side>0 && start>3.21) continue;
					const z=side<0 ? 0.097 : depth-0.097;
					against((start+end)/2,z,side<0 ? 0 : Math.PI,()=>panelling(end-start,.82));
				}
			}
			for(const [index,[x,z]] of tableLamps(name,width,depth).entries()) lamp(x,z,index);
			const call=calls.indexOf(name);
			if(call>=0) {
				const x=name==='Hall' ? 1.02 : 0.69;
				part(brassFinish,x,2.43,depth-0.18,0.12,0.12,0.105,turned,0,0,Math.PI/2);
				part(claret,x,1.89,depth-0.24,0.042,1.11,0.033);
				const pull=new T.Mesh(oval,new T.MeshStandardMaterial({color:brass,metalness:0.62,roughness:0.29}));
				pull.position.set(-x,1.31,depth-0.24);
				pull.scale.set(0.084,0.186,0.084);
				pull.name=name+' bell pull';
				pull.userData.call=call;
				room.add(pull);
			}
			if(name==='Passage') {
				const labels=new T.Mesh(new T.PlaneGeometry(2.1,0.08),plaques);
				labels.rotation.y=Math.PI;
				labels.position.set(-6.995,1.68,depth-0.16);
				room.add(labels);
			}
			// Pair each print with a moulded frame, ruled slip and rail wire.
			function landscape(x:number,z:number,yaw:number,size:number,y=1.63,photograph?:number) {
				const paper=new T.PlaneGeometry();
				const ink=new T.MeshStandardMaterial();
				prints.set(paper,ink);
				if(photograph!==undefined) photographs.set(ink,photograph);
				if(name==='Dressing room' || name==='East bedroom' || (name==='Nursery' && size<1.18)) botanical.add(ink);
				against(x,z,yaw,()=>{
					for(const edge of [-1,1]) {
						part(brassFinish,edge*0.155*size,(y+2.47)/2,0,0.004,Math.hypot(size*0.31,2.47-y),0.004,turned,0,edge*-Math.atan2(size*0.31,2.47-y));
					}
					part(ebony,0,y,-0.035,size,size*0.74,0.054);
					part(oak,0,y,-0.068,size-0.03,size*0.74-0.03,0.023);
					part(brassFinish,0,y,-0.084,size-0.076,size*0.74-0.076,0.013);
					part(linen,0,y,-0.094,size-0.094,size*0.74-0.094,0.011);
					part(0xffffff,0,y,-0.103,size*0.79,size*0.493,1,paper,Math.PI);
				});
			}
			// The south partition is uninterrupted. Leave the mirror wall and east window clear.
			if(name==='Dressing room') landscape(width/2,0.115,Math.PI,0.71,1.67);
			if(name==='Drawing room') {
				landscape(2.02,depth-0.104,0,1.74,1.71,1);
				// An embroidered linen hanging faces the inglenook. A brass rod
				// passes through five loops, supported by two wall brackets.
				against(width-.126,8.27,-Math.PI/2,()=>{
					const panel=new T.PlaneGeometry();
					prints.set(panel,roseLinen);
					part(0xffffff,0,1.72,-.062,1.58,1.04,1,panel,Math.PI);
					for(let i=-2;i<=2;i++) part(0xb2a785,i*.356,2.273,-.062,.06,.069,.009);
					part(brassFinish,0,2.304,-.06,.023,1.71,.023,turned,0,Math.PI/2);
					for(const side of [-1,1]) {
						part(brassFinish,side*.81,2.304,-.032,.021,.021,.062);
						part(brassFinish,side*.864,2.304,-.06,.045,.045,.045,oval);
					}
				});
			}
			if(name==='Library') landscape(width-1.67,0.114,Math.PI,1.48,1.59);
			if(name==='Guest room' || name==='East bedroom') {
				against(width/2,depth-0.36,Math.PI,()=>panelling(width-0.81));
				against(name==='Guest room' ? 0.36 : width-0.36,depth/2,name==='Guest room' ? -Math.PI/2 : Math.PI/2,
					()=>panelling(depth-0.79));
			}
			if(name==='Guest room') landscape(3.37,0.115,Math.PI,1.13,1.63,2);
			if(name==='Guest room' || name==='East bedroom') {
				// Moulded picture rails stop short of the returns at the corners.
				for(const height of [2.451,2.479]) part(oak,width/2,height,depth-0.341,width-0.73,0.024,0.066,eased);
				for(const side of [-1,1]) {
					const at=width/2+side*1.32;
					part(0xffffff,at,0.022,depth-1.55,1.06,0.965,1,penumbra,0,0,-Math.PI/2);
				}
			}
			if(name==='East bedroom') landscape(width-1.54,0.123,Math.PI,1.31,1.76);
			if(name==='Dining room') for(const z of [8.08,9.71]) landscape(0.108,z,Math.PI/2,1.31,1.67);
			if(name==='Nursery') {
				against(width/2,0.36,0,()=>panelling(width-0.77));
				against(width-0.36,depth/2,Math.PI/2,()=>panelling(depth-0.8));
			}
			if(name==='Nursery') landscape(0.115,6.18,Math.PI/2,1.15,1.4);
			if(name==='Book passage') for(const x of [1.13,2.55]) landscape(x,depth-0.116,0,1.1);
			if(name==='Landing') {
				for(const [i,x] of [1.17,2.46,6.42].entries()) landscape(x,depth-0.123,0,i===2 ? 1.53 : 1.04,1.59,i);
				landscape(1.75,0.151,Math.PI,1.42,1.61,2);
			}
			if(name==='Hall') {
				const balcony=hallChimney.east-w;
				for(const [i,x] of [balcony/2,(balcony+width)/2].entries())
					landscape(x,depth-.21,0,1.41,3.72,i);
			}
			if(name==='Landing') for(const x of [(mainStair.balconyEast+hallChimney.east)/2,(hallChimney.east+eastWing)/2]) landscape(x,0.162,Math.PI,1.28);
			if(name==='Corridor') landscape(18-w,0.11,Math.PI,1.31,1.72,0);
			const lights=pendantRun(name,width,depth);
			const roomGlobe=lights ? globe.clone() : globe;
			if(lights) {
				const opal=diffuser('opal');
				defaults.set(roomGlobe,opal);
				// Surveyed openings on this room's perimeter. Leave clearance for
				// the architrave and keep the plate on the room-facing wall.
				const door=plan.doors.find(([x,z])=>
					name==='Landing' ? x===5 && z===hallDepth :
					name==='Kitchen' ? x===46 && z===13.4 : false) ?? plan.doors.find(([x,z])=>
					((x===w || x===e) && z>s+.65 && z<n-.65) ||
					((z===s || z===n) && x>w+.65 && x<e-.65));
				const [dx,dz]=door ?? [w+width/2,s];
				const side=dx===w || dx===e;
				const yaw=side ? (dx===w ? -Math.PI/2 : Math.PI/2) : (dz===s ? 0 : Math.PI);
				const along=side ? dz-s : dx-w, span=side ? depth : width;
				const next=along+(yardStore(name) ? .86 : name!=='Landing' && along+.89<span ? .78 : -.78);
				const face=yardStore(name) ? .30 : name==='Hall' ? .208 : .071;
				const pos:[number,number,number]=side ? [w-dx+face*Math.sin(yaw),1.23,next] :
					[-next,1.23,dz-s+face*Math.cos(yaw)];
				if(name==='Porch') {
					const beside:[number,number,number]=[pos[0]+.13*Math.cos(yaw),pos[1],pos[2]-.13*Math.sin(yaw)];
					circuitSwitch(socketFinishes,room,beside,yaw,'estate','Garden lantern switch',
						on=>parent.userData.setEstatePower?.(on));
				}
				const key=level+'/'+name;
				circuitSwitch(socketFinishes,room,pos,yaw,key,name+' light switch',on=>{
					opal.emissiveIntensity=on ? 1 : 0;
					parent.userData.setRoomPower?.(key,on);
				});
			}
			if(lights) for(const {x,z} of pendantCentres(name,lights)) {
				const {height:y,ceiling}=lights;
				const size=2*(name==='Hall' ? lampRadius.hall : lampRadius.pendant);
				if(name==='Kitchen') {
					part(0x194537,x,y+0.138,z,0.54,0.224,0.54,canopy);
					part(linen,x,y+0.025,z,0.54,0.019,0.54,canopy);
				}
				part(brassFinish,x,ceiling-0.03,z,0.19,0.064,0.19,turned);
				const capCentre=y+0.29*size;
				part(ebony,x,(ceiling+capCentre)/2,z,0.021,ceiling-capCentre,0.021,turned);
				part(brassFinish,x,capCentre,z,size*0.68,0.087,size*0.68,turned);
				part(linen,x,y,z,size,size*0.72,size,roomGlobe);
				part(brassFinish,x,y-0.34*size,z,0.06,0.065,0.06,turned);
			}
			switch(name) {
				case 'West attic bedroom':
				case 'Middle attic bedroom':
				case 'East attic bedroom': {
					const east=name==='East attic bedroom', middle=name==='Middle attic bedroom';
					// Keep a clear lane from each latch to the foot of the bed.
					const bedstead=atticBeds.get(name)!;
					bed(bedstead.x,depth-1.24,bedstead.width);
					for(const [x,z] of tableLamps(name,width,depth)) table(x,z,.44,.50);
					rug(east ? 2.51 : width-.99,1.12,east ? 3.6 : 1.4,1.59,
						east ? 'garden' : middle ? 'roseRunner' : 'blossom',0,.009);
					if(!middle) against(width-.40,.74,Math.PI/2,()=>press(0,0,1.10,1.1));
					if(east) {
						table(5.43,.52,1.42,.72);
						against(5.43,1.24,Math.PI/2,()=>seat(0,0,1,moss));
						against(1.3,.12,Math.PI,()=>mirror(0,1.42,0));
					}
					break;
				}
				case 'West attic landing':
				case 'East attic landing':
					rug(width/2,depth/2,width-.46,.75,'roseRunner');
					landscape(width/2,depth-.108,0,1.16,1.49);
					break;
				case 'Stair':
					rug(balconyRunner.east-w,balconyRunner.north-s,balconyRunner.width,balconyRunner.length,
						'roseRunner',stairBalconyHeight,balconyRunner.thickness);
					for(const [x,y,z,wall] of stairLights) {
						const reach=stairBracketReach(x,z,wall);
						const dx=wall==='west' ? -reach : 0, dz=wall==='north' ? reach : 0;
						part(brassFinish,x+dx/2,y-.19,z+dz/2,
							wall==='west' ? reach : .023,.022,wall==='north' ? reach : .023);
						part(brassFinish,x+dx,y-.19,z+dz,
							wall==='west' ? .034 : .107,.22,wall==='north' ? .034 : .107,oval);
						part(brassFinish,x,y-0.148,z,0.036,0.139,0.036,turned);
						part(brassFinish,x,y-0.089,z,0.131,0.044,0.131,turned);
						part(linen,x,y,z,0.193,0.206,0.193,roomGlobe);
					}
					break;
				case 'Library': {
					const x=width/2,z=readingTable;
					rug(x,z,3.64,3.43,'garden');
					table(x,z,2.18,1.22);
					// Stringing inside the moulded edge, paired inkstands and
					// an engraved brass scale alongside each writing slope.
					for(const side of [-1,1]) {
						part(oak,x,0.732,z+side*0.609,2.17,0.015,0.018,eased);
						part(brassFinish,x,0.761,z+side*0.557,2.07,0.002,0.004);
						part(brassFinish,x+side*1.035,0.761,z,0.004,0.002,1.114);
						const u=x+side*0.269,v=z+side*0.309;
						part(0xffffff,u,0.763,v,0.216,0.357,1,contact,0,0,-Math.PI/2);
						part(ebony,u,0.78,v,0.133,0.039,0.245,eased);
						part(brassFinish,u,0.802,v,0.125,0.008,0.232,eased);
						for(const d of [-1,1]) {
							part(blue,u,0.835,v+d*0.052,0.073,0.066,0.073,eased);
							part(brassFinish,u,0.878,v+d*0.052,0.064,0.022,0.064,turned);
							part(brassFinish,u,0.895,v+d*0.052,0.022,0.016,0.022,oval);
						}
						const scale=x+side*0.44;
						part(brassFinish,scale,0.773,z,0.034,0.006,0.31);
						for(let tick=0;tick<=30;tick++) part(ebony,scale,0.777,z-0.15+tick*0.01,tick%5 ? 0.009 : 0.023,0.001,0.001);
					}
					for(const side of [-1,1]) {
						seat(x+side*1.43,z,side,blue);
						part(moss,x+side*0.696,0.765,z,0.649,0.009,0.88);
						const stationery=fitting('Library correspondence',x,0,z,()=>{
							part(linen,x+side*0.671,0.771,z,0.301,0.003,0.41,box,side*0.12);
							part(linen,x+side*0.655,0.774,z,0.301,0.003,0.41);
							if(side<0) {
								part(0x934125,x-0.55,0.777,z,0.027,0.002,0.027,turned);
								part(0xcba255,x-0.55,0.779,z,0.014,0.002,0.014,turned);
							}
							part(ebony,x+side*0.819,0.778,z+0.235,0.016,0.206,0.016,turned,0,Math.PI/2);
							part(brassFinish,x+side*0.908,0.78,z+0.235,0.018,0.032,0.018,turned,0,Math.PI/2);
						});
						for(const item of stationery.children) item.userData.writeLetter=true;
					}
					const {east,sill,clearWidth,pitch,levels}=libraryCase;
					function shelves(east:number,clearWidth:number,levels:number) {
	const height=pitch*levels;
						press(east,0.37,clearWidth+0.174,sill-0.03);
						for(const side of [-1,1]) {
							const upright=east+side*(clearWidth/2+0.039);
							part(oak,upright,sill+height/2,0.342,0.078,height,0.478);
							part(walnut,upright,sill+height/2,0.583,0.08,height,0.054,eased);
						}
						for(let j=1;j<levels;j++)
							part(oak,east,sill+j*pitch-0.016,0.37,clearWidth,0.032,0.44,eased);
						part(walnut,east,sill+height/2,0.13,clearWidth,height,0.049);
						part(oak,east,sill+height+0.041,0.355,clearWidth+0.252,0.082,0.553,eased);
						part(walnut,east,sill+height-0.024,0.368,clearWidth+0.218,0.048,0.532);
					}
					shelves(east,clearWidth,levels);
					for(const bay of annualCases) {
						against(bay.east,bay.north-passage,bay.yaw,()=>shelves(0,annualRun.width,bay.levels));
					}
					const u=width-1.62;
					buildPiece('Drawer chest',()=>drawerChest(bench,u,0.435,2.32,0.88,5,true));
					rug(x,2.15,3.28,2.41,'hearth');
					against(0.93,2.27,Math.PI/2,()=>seat(0,0,1,moss));
					table(1.59,2.91,0.61,0.62);
					flowers(1.59,2.91);
					// The short returns just inside the library separate the
					// reading table from the book press and map drawers.
					for(const side of [-1,1]) {
						const rack=x+side*displayRack.offset;
						const {bottom,span,depth:projection}=displayRack;
						part(oak,rack,bottom-0.023,libraryScreen,span,0.046,projection*2,eased);
						for(const face of [-1,1]) {
							part(walnut,rack,bottom+0.009,libraryScreen+face*(projection-0.008),span,0.025,0.016);
							part(brassFinish,rack,bottom+0.026,libraryScreen+face*(projection-0.008),span,0.009,0.012);
							for(const edge of [-1,1]) {
								const end=rack+edge*(span/2-0.032);
								part(oak,end,bottom+0.156,libraryScreen+face*0.195,0.048,0.316,0.31);
								part(walnut,end,bottom-0.123,libraryScreen+face*0.199,0.056,0.294,0.056,box,0,0,face*0.689);
							}
						}
						const panelWidth=x-libraryPartition.halfPassage;
						const end=x+side*libraryPartition.halfPassage, centre=end+side*panelWidth/2;
						part(oak,centre,libraryPartition.height/2,libraryScreen,panelWidth,libraryPartition.height,libraryPartition.thickness);
						for(let i=0;i<5;i++) {
							const u=end+side*(0.295+0.57*i);
							for(const face of [-1,1]) {
								part(walnut,u,0.56,libraryScreen+face*0.08,0.506,0.83,0.028);
								part(oak,u,0.56,libraryScreen+face*0.096,0.445,0.767,0.012);
							}
						}
						part(walnut,centre,1.093,libraryScreen,panelWidth,0.085,0.228,eased);
						part(oak,end,1.482,libraryScreen,0.156,2.964,0.156);
						for(const h of [0.124,1.12,2.42,2.61]) part(walnut,end,h,libraryScreen,0.205,0.083,0.205,eased);
					}
					part(walnut,x,2.66,libraryScreen,width-0.184,0.146,0.184);
					// A tiled register grate under the forecourt stack.
					const back=depth-0.36;
					part(ebony,x,0.039,back-0.414,2.02,0.078,0.837);
					part(oak,x,1.494,back,1.895,2.962,0.26);
					part(walnut,x,2.132,back-0.152,1.754,1.438,0.068);
					landscape(x,back-0.199,0,1.29,2.021);
					part(ebony,x,0.675,back-0.187,1.447,1.245,0.128);
					for(const side of [-1,1]) {
						const jamb=x+side*0.807;
						part(walnut,jamb,0.664,back-0.239,0.219,1.238,0.217);
						for(const h of [0.157,1.162,1.239]) part(oak,jamb,h,back-0.25,0.257,0.064,0.281,eased);
						for(let j=0;j<6;j++) {
							const u=x+side*0.58,y=0.18+j*0.183;
							part(0x315454,u,y,back-0.262,0.178,0.178,0.029);
							part(0xb5a87a,u,y,back-0.28,0.093,0.093,0.012,box,0,Math.PI/4);
							part(0x47625a,u,y,back-0.288,0.059,0.059,0.011,box,0,Math.PI/4);
						}
					}
					part(walnut,x,1.314,back-0.221,2.024,0.102,0.492,eased);
					part(oak,x,1.375,back-0.229,2.086,0.044,0.524,eased);
					grates.fit('Library',room,x,.31,back-.375,.85,.36,.18);
					// Fireclay back, splayed cheeks, ash drawer and a bank of cold coal.
					for(let row=0;row<8;row++) for(let column=-2;column<=2;column++) {
						const u=column*0.162+(row%2 ? 0.038 : -0.038);
						part(row<4 ? 0x533b31 : 0x794b36,x+u,0.149+0.081*row,back-0.258,0.156,0.076,0.026);
					}
					for(const side of [-1,1]) {
						part(0x695249,x+side*0.427,0.451,back-0.366,0.046,0.702,0.236,box,side*0.32);
						part(brassFinish,x+side*0.474,0.506,back-0.501,0.066,0.079,0.066,oval);
					}
					const tray=fitting('Ash drawer',x,0.126,back-0.393,()=>{
						part(0x43413e,x,0.126,back-0.515,0.706,0.081,0.017,eased);
						part(0x343332,x,0.091,back-0.393,0.702,0.011,0.238);
						for(const hand of [-1,1]) part(0x43413e,x+hand*0.345,0.126,back-0.393,0.012,0.065,0.23);
						part(0x43413e,x,0.126,back-0.28,0.691,0.065,0.012);
						part(brassFinish,x,0.126,back-0.535,0.179,0.018,0.038,eased);
					});
					slideOnRunners(tray,0.702,0.238,-0.195);
					for(let i=0;i<21;i++) {
						part(i%3 ? 0x403936 : 0x262422,x+0.112*(i%7-3),0.269+0.068*Math.floor(i/7),
							back-0.375+0.038*Math.sin(i*4),0.139,0.106,0.141,billet,i*3.6,i*1.7);
					}
					part(0x26221d,x,0.927,back-0.317,1.09,0.328,0.27,smokeHood);
					for(let j=0;j<4;j++) part(0x302b25,x,0.189+j*0.079,back-0.501,0.981,0.038,0.038);
					for(const side of [-1,1]) part(brassFinish,x+side*0.474,0.278,back-0.501,0.042,0.432,0.042,turned);
					break;
				}
				case 'Drawing room': {
					// The west wing has a shorter stretch of masonry between
					// casements. Keep the full depth of the hearth and narrow its span.
					const x=width/2,z=westStack.north;
					against(hearthMount.inset,z,Math.PI/2,()=>{
						placement!.scale(new T.Vector3(hearthMount.westScale,hearthMount.westHeight,1));
						inglenook(false);
					});
					rug(x,z,4.6,4.7,'bouquet');
					// A visitor can take tea within arm's reach of the settee.
					table(drawingTeaTable.east-w,drawingTeaTable.north-s,drawingTeaTable.width,drawingTeaTable.depth);
					const teaX=x+.81,teaZ=z-.41;
					part(0xffffff,teaX,.763,teaZ,.157,.016,.157,plate);
					part(0xffffff,teaX,.77,teaZ,.094,.074,.094,cup);
					part(0x502d16,teaX,.837,teaZ,.081,.003,.081,turned);
					part({surface:'glaze',colour:linen},teaX,.809,teaZ+.043,1,1,1,handle);
					seat(x+1.56,z,1,moss,2.23);
					against(x-.94,z-1.05,-1.98,()=>seat(0,0,1,0x835046));
					// The owner's elbow chair shares the lamp with the end of the
					// settee. Its open back and oblique aspect keep the west view.
					const lampX=x+1.56,lampZ=z+1.65;
					against(lampX-.20,lampZ+.69,.43,()=>seat(0,0,1,0x596c61));
					table(lampX,lampZ,.82,.73);
					// Revolving photograph mount on a brass spindle. Three actual
					// archive proofs share the gallery's caption and date source.
					const standX=lampX-.252,standZ=lampZ+.18;
					part(walnut,standX,.774,standZ,.218,.027,.218,roundTop);
					part(brassFinish,standX,.8,standZ,.034,.058,.034,turned);
					const spindle=fitting('Revolving photograph stand',standX,.81,standZ,()=>{
						for(let face=0;face<3;face++) {
							const yaw=face*2*Math.PI/3;
							const radius=.077;
							const sx=Math.sin(yaw),sz=Math.cos(yaw);
							const paper=new T.PlaneGeometry();
							const ink=new T.MeshStandardMaterial();
							prints.set(paper,ink);
							photographs.set(ink,face);
							part(walnut,standX-sx*radius,.914,standZ+sz*radius,.263,.182,.009,eased,yaw);
							part(0xffffff,standX-sx*(radius+.005),.914,standZ+sz*(radius+.005),.247,.154,1,paper,yaw);
						}
						const cap=new T.CylinderGeometry(.152,.152,1,3,1,false,Math.PI/3);
						for(const y of [.819,1.009]) part(walnut,standX,y,standZ,1,.009,1,cap);
						part(brassFinish,standX,.944,standZ,.022,.267,.022,turned);
						part(walnut,standX,1.05,standZ,.055,.04,.055,oval);
					});
					let targetAngle=0;
					spindle.userData.operate=()=>{
						targetAngle+=2*Math.PI/3;
						return (dt:number)=>{
							spindle.rotation.y=T.MathUtils.damp(spindle.rotation.y,targetAngle,12,dt);
							if(targetAngle-spindle.rotation.y>.001) return true;
							spindle.rotation.y=targetAngle;
							return false;
						};
					};
					press(2,depth-0.48,2.37,1,-1);
					rug(2.1,2.47,2.7,2.55,'garden');
					against(2.1,2.47,0,()=>{
						// A deeper top leaves a lamp shelf beyond the active board.
						table(0,.18,1.14,1.50);
						const board=fitting('Draughts',0,0,0,()=>{
							part(ebony,0,0.773,0,0.63,0.026,0.63);
							part(oak,0,.786,0,.584,.002,.584);
							for(let i=0;i<8;i++) for(let j=0;j<8;j++) if((i+j)%2)
								part(linen,(i-3.5)*0.073,0.788,(j-3.5)*0.073,0.073,0.004,0.073);
						});
						setDraughts(board);
						for(const side of [-1,1]) seat(side*0.96,0,side,claret);
					});
					break;
				}
				case 'Hall': {
					grates.fit('Hall',room,hallChimney.east-w,.26,hallChimney.north-1.94+.42-s,1.04,.49,.30);
					const dropX=bayDrop.east-w,dropZ=bayDrop.north-s,bulb=bayDrop.height;
					const ceiling=wallPlate-.18, crown=bulb+.39;
					part(brassFinish,dropX,ceiling-.024,dropZ,.125,.046,.125,turned);
					part(ebony,dropX,(ceiling+crown)/2,dropZ,.009,ceiling-crown,.009,turned);
					part(brassFinish,dropX,crown-.018,dropZ,.063,.073,.063,turned);
					// Glazed brass hall lantern. Thin ribs carry the cage and
					// arch inwards above it to a common suspension crown.
					const radius=.208;
					const lanternGlass=new T.CylinderGeometry(radius,radius,.52,8,1,true);
					defaults.set(lanternGlass,glass);
					part(0xffffff,dropX,bulb,dropZ,1,1,1,lanternGlass);
					for(let side=0;side<8;side++) {
						const theta=side*Math.PI/4, x=Math.sin(theta), z=Math.cos(theta);
						part(brassFinish,dropX+radius*x,bulb,dropZ+radius*z,.012,.54,.012,turned);
						part(brassFinish,dropX+.117*x,bulb+.318,dropZ+.117*z,.012,.208,.012,
							turned,-theta,0,-.99);
					}
					for(const y of [bulb-.27,bulb-.247,bulb+.26])
						part(brassFinish,dropX,y,dropZ,.425,.32,.425,rim);
					part(brassFinish,dropX,bulb+.12,dropZ,.022,.44,.022,turned);
					for(const side of [-1,1]) {
						part(brassFinish,dropX+side*.054,bulb-.053,dropZ,.124,.018,.020);
						part(linen,dropX+side*.103,bulb+.024,dropZ,.035,.119,.035,turned);
					}
					for(const filament of bayBulbs) part(linen,filament.east-w,filament.height,filament.north-s,.042,.061,.042,roomGlobe);
					for(const fitting of bayBrackets) {
						const x=fitting.east-w,z=fitting.north-s,back=fitting.back-s,y=fitting.height;
						part(brassFinish,x,y-.17,back,.12,.215,.035,oval);
						part(brassFinish,x,y-.17,(back+z)/2,.028,.028,z-back);
						part(brassFinish,x,y-.12,z,.052,.13,.052,turned);
						part(brassFinish,x,y-.081,z,.113,.035,.113,turned);
						part(linen,x,y,z,.183,.18,.183,roomGlobe);
					}
					// Lay the long edge parallel to the hearth, keeping the bay approach clear.
					rug(5,2.47,5.66,3.4,'ushak');
					// Six open-back chairs around the oval table leave the bay
					// readable from the upper landing as in the reference photograph.
					const cx=bayTable.east-w,cz=bayTable.north-s;
					const woodwork=wood(0x956b43);
					buildPiece('Bay table',()=>{
						part(0xffffff,cx,.014,cz,bayTable.span,bayTable.depth,1,penumbra,0,0,-Math.PI/2);
						part(woodwork,cx,.709,cz,bayTable.span-.045,.055,bayTable.depth-.045,roundTop);
						part(oak,cx,bayTable.top-.018,cz,bayTable.span,.036,bayTable.depth,roundTop);
						for(const side of [-1,1]) {
							const trestle=cx+side*.59;
							part(woodwork,trestle,.376,cz,.134,.65,.134,turnings);
							part(woodwork,trestle,.118,cz,.104,.095,.80,eased);
							for(const end of [-1,1]) {
								part(oak,trestle,.066,cz+end*.335,.129,.102,.14,oval);
								footShadow(trestle,cz+end*.335,.018,.18);
							}
						}
						part(woodwork,cx,.27,cz,1.18,.048,.056,eased);
					});
					const diningChair=piece('Bay chair',function(x:number,z:number,yaw:number) {
						against(cx+x,cz+z,yaw,()=>{
							for(const side of [-1,1]) {
								part(woodwork,side*.18,.231,-.166,.046,.46,.043,turned,0,side*.055);
								part(woodwork,side*.186,.439,.173,.045,.876,.047,turned,0,side*.041,.09);
								part(woodwork,side*.18,.403,0,.031,.054,.385,eased);
								part(woodwork,side*.18,.208,0,.022,.023,.34,turned,0,0,Math.PI/2);
							}
							part(woodwork,0,.424,0,.416,.052,.416,eased);
							part(0xc1a274,0,.458,-.006,.394,.041,.391,seatPad);
							for(const offset of [-.106,0,.106])
								part(woodwork,offset,.652,.19,.043,.389,.019,eased,0,-offset*.27,.09);
							part(woodwork,0,.853,.212,.421,.078,.032,eased);
						});
					});
					for(const side of [-1,1]) {
						for(const end of [-1,1]) diningChair(end*bayTable.chairAlong,side*bayTable.chairAcross,side<0 ? Math.PI : 0);
						diningChair(side*bayTable.endChair,0,-side*Math.PI/2);
					}
					// Short cast-iron columns under the three outer pairs of lights.
					// The two headers connect the sections and the feet meet the floor.
					for(let facet=1;facet<=3;facet++) {
						const [a,b]=hallBay[facet]!, [d,e]=hallBay[facet+1]!;
						const yaw=Math.atan2(e-b,d-a), inset=.349;
						against(cx+(a+d)/2-Math.sin(yaw)*inset,(b+e)/2+Math.cos(yaw)*inset,yaw,()=>{
							const cast:Finish={surface:'casting',colour:0x3c3529};
							for(const y of [.132,.557]) part(cast,0,y,0,.055,.76,.055,turned,0,Math.PI/2);
							for(let rib=-5;rib<=5;rib++){
								const x=rib*.065;
								for(const side of [-1,1]) part(cast,x,.352,side*.029,.038,.46,.042,eased);
								for(const y of [.141,.556]) part(cast,x,y,0,.046,.067,.108,oval);
							}
							for(const side of [-1,1]) {
								part(cast,side*.26,.071,0,.054,.142,.063,eased);
								part(brassFinish,side*.381,.126,0,.038,.046,.045,turned);
								part(cast,side*.394,.0625,0,.021,.125,.021,turned);
							}
						});
					}
					const tableTop=bayTable.top;
					part(0xffffff,cx,tableTop+0.001,cz,0.133,0.133,1,contact,0,0,-Math.PI/2);
					part(0xffffff,cx,tableTop,cz,0.235,0.067,0.235,hallBowl);
					part({surface:'glaze',colour:0x50583e},cx,tableTop+0.025,cz,0.079,0.031,0.079,oval);
					part(0xffffff,cx,tableTop+0.043,cz,1,1,1,bowlWater);
					part(0xffffff,cx,tableTop,cz,1,1,1,hellebores);
					// The hall console stands against the solid screen apron between
					// the two doorways. A visitor can walk through either opening.
					against(.49,3.42,-Math.PI/2,()=>{
						buildPiece('Hall console',()=>{
							for(const end of [-1,1]) for(const side of [-1,1])
								part(walnut,end*.716,.312,side*.169,.055,.624,.055,turnings);
							part(walnut,0,.64,-.21,1.54,.14,.021);
							for(const end of [-1,1]) part(walnut,end*.762,.64,0,.028,.14,.438);
							part(oak,0,.7355,0,1.59,.049,.469,eased);
							for(const side of [-1,1])
								caseDrawer(bench,'Hall console drawer',side*.338,.637,.222,.656,.14,.399,1);
						});
						// A visitor's correspondence folio lies closed on the top.
						part(walnut,.25,.781,0,.43,.042,.29,eased);
						part(claret,.25,.808,0,.421,.012,.282,eased);
					});
					// Leave the hearth apron bare and keep the settee inside the
					// panelled return. There is room for irons at the left jamb.
					const wallSeat=width-0.79;
					rug(width-2.17,4.04,3.36,3.87,'hearth');
					seat(wallSeat,4.01,1,moss,1.84);
					table(width-2.18,4.01,0.81,1.28);
					table(width-0.92,5.39,0.66,0.64);
					flowers(width-2.18,4.01);
					seat(width-3.42,4.04,-1,claret,1.09);
					const toolStand=hallChimney.east-w-1.65;
					part(ebony,toolStand,0.064,5.68,0.263,0.109,0.263,turned);
					part(brassFinish,toolStand,0.473,5.68,0.032,0.851,0.032,turned);
					part(brassFinish,toolStand,0.88,5.68,0.313,0.024,0.032);
					for(const x of [toolStand-.111,toolStand+.111]) {
						part(ebony,x,0.524,5.66,0.021,0.733,0.021,turned);
						part(brassFinish,x,0.895,5.66,0.057,0.119,0.057,turned);
					}
					part(ebony,toolStand-.111,0.192,5.66,0.133,0.157,0.035);
					part(ebony,toolStand+.141,0.207,5.66,0.083,0.021,0.021);
					break;
				}
				case 'Dining room':
				case 'Servants’ hall': {
					const formal=name==='Dining room',x=width/2,z=depth/2+(formal ? 0 : .35);
					const places=formal ? 5 : 3;
					if(!formal) {
						// Protect the plaster behind the chairs with a chair rail
						// and matchboard lining, stopping below the window sill.
						for(const edge of [-1,1]) {
							const u=edge<0 ? 0.113 : width-0.365;
							for(let j=0;j<24;j++) part(oak,u,0.436,0.201+j*0.161,0.043,0.778,0.16,eased);
							part(walnut,u,0.843,2.05,0.105,0.066,3.86,eased);
							part(oak,u,0.889,2.05,0.126,0.027,3.86,eased);
						}
					}
					if(formal) {
						rug(x,z,4.52,6.2,'lotus');
						against(width/2,0.355,0,()=>panelling(width-0.78));
						against(0.356,2.27,-Math.PI/2,()=>panelling(3.78));
						against(0.11,9.18,-Math.PI/2,()=>panelling(5.12));
						against(width-hearthMount.inset,hearthMount.diningCentre,-Math.PI/2,()=>inglenook(true));
						press(width-2.19,depth-0.49,2.46,1.05,-1);
						const buffet=width-2.19;
						part(0xffffff,buffet,0.021,depth-0.594,3.31,1.076,1,penumbra,0,0,-Math.PI/2);
						for(const offset of [-0.694,0.77])
							part(0xffffff,buffet+offset,1.082,depth-0.49,0.574,0.46,1,contact,0,0,-Math.PI/2);
						part(0xffffff,buffet-0.225,1.106,depth-0.49,0.298,0.311,1,contact,0,0,-Math.PI/2);
						for(let j=0;j<3;j++) {
							const u=buffet+0.126*j,v=depth-0.503+0.047*Math.sin(j*4);
							part(0xffffff,u,1.106,v,0.159,0.179,1,contact,0,0,-Math.PI/2);
							part(0xe6f6ff,u,1.258,v,0.068,0.054,0.068,rim);
						}
						part(0xb9afa2,buffet,1.093,depth-0.49,0.763,0.022,0.357,eased);
						for(let j=0;j<5;j++) part(0xffffff,buffet-0.694,1.081+j*0.016,depth-0.49,0.294,0.029,0.294,plate);
						for(let j=0;j<3;j++) part(0xffffff,buffet+0.126*j,1.104,depth-0.503+0.047*Math.sin(j*4),1,1,1,crystal);
						part({surface:'glaze',colour:0x233e31},buffet-0.225,1.206,depth-0.49,0.145,0.204,0.145,oval);
						part({surface:'glaze',colour:0x233e31},buffet-0.225,1.324,depth-0.49,0.047,0.147,0.047,turned);
						part(brassFinish,buffet-0.225,1.402,depth-0.49,0.051,0.022,0.051,turned);
						for(let j=0;j<3;j++) part(linen,buffet+0.77,1.11+j*0.052,depth-0.49,0.31,0.064,0.278,pad,j*0.074);
						for(const side of [-1,1]) {
							const at=z+side*1.29;
							part(0xffffff,x,0.762,at,0.61,0.51,1,contact,0,0,-Math.PI/2);
							part(0xffffff,x,0.764,at,0.409,0.045,0.338,plate);
							for(let j=0;j<7;j++) {
								const theta=j*Math.PI/3;
								part(side<0 ? 0xd3a560 : moss,x+(j ? Math.sin(theta)*0.089 : 0),0.819,at+(j ? Math.cos(theta)*0.074 : 0),0.082,0.059,0.064,oval,theta);
							}
							const cover=fitting('Entrée dish',x,0.805,at+0.155,()=>{
								part({surface:'copper',colour:0xd2b089},x,0.804,at,0.383,0.198,0.31,canopyLid);
								part(brassFinish,x,0.916,at,0.049,0.049,0.049,oval);
								part(brassFinish,x,0.807,at,0.391,0.39,0.32,rim);
							});
							let lifted=false;
							cover.userData.operate=()=>{
								lifted=!lifted;
								const goal=lifted ? 1.51 : 0;
								return (dt:number)=>{
									cover.rotation.x+=T.MathUtils.clamp(goal-cover.rotation.x,-4*dt,4*dt);
									return Math.abs(goal-cover.rotation.x)>0.0001;
								};
							};
						}
						flowers(x,z);
					}
					table(x,z,1.32,places*0.86);
					if(!formal) {
						// Breakfast service on a common tray.
						part(walnut,x,0.779,z,0.408,0.038,0.782,eased);
						for(const offset of [-0.21,0,0.21]) {
							part(0xffffff,x-0.092,0.762,z+offset,0.805,0.687,1,contact,0,0,-Math.PI/2);
						}
						part(0xffffff,x-0.048,0.8,z,0.386,0.444,1,contact,0,0,-Math.PI/2);
						part(0xffffff,x,0.802,z,0.259,0.259,1,contact,0,0,-Math.PI/2);
						const pot=fitting('Breakfast teapot',x,0.985,z-0.202,()=>{
							part({surface:'glaze',colour:linen},x,0.914,z,0.224,0.226,0.224,new T.SphereGeometry(0.5,36,20));
							part(blue,x,0.815,z,0.149,0.034,0.149,turned);
							part(blue,x,1.013,z,0.141,0.031,0.141,oval);
							part(linen,x,1.043,z,0.039,0.038,0.039,oval);
							part({surface:'glaze',colour:linen},x,0.916,z+0.091,1,1,1,chinaHandle(0.145,0.082,0.009));
							part({surface:'glaze',colour:linen},x,0.985,z-0.202,1,1,1,pouringSpout());
						});
						const resting=pot.position.clone();
						const tea=fitting('Breakfast tea',x,0.815,z-0.293,()=>{
							part(0x753206,x,0.815,z-0.293,0.122,0.004,0.122,turned);
						});
						const stream=fitting('Tea stream',x,0.987,z-0.293,()=>{
							part(0x8a3d0d,x,0.987,z-0.293,0.009,1,0.009,turned);
						});
						stream.visible=false;
						tea.visible=false;
						let pouring=false;
						pot.userData.operate=()=>{
							if(pouring || tea.visible) return;
							pouring=true;
							let elapsed=0;
							return (dt:number)=>{
								elapsed+=dt;
								const step=(a:number,b:number)=>T.MathUtils.smoothstep(elapsed,a,b);
								const lift=step(0,0.38)-step(2.03,2.41);
								const tip=step(0.5,0.94)-step(1.57,2.01);
								pot.position.y=resting.y+0.163*lift;
								pot.position.z=resting.z-0.091*(step(0.26,0.55)-step(1.94,2.22));
								pot.rotation.x=-0.94*tip;
								const fill=step(0.87,1.71);
								tea.visible=fill>0;
								tea.position.y=0.815+0.079*fill;
								tea.scale.x=tea.scale.z=0.71+0.29*fill;
								stream.visible=tip>0.89;
								stream.position.y=(tea.position.y+pot.position.y)/2;
								stream.scale.y=pot.position.y-tea.position.y;
								pouring=elapsed<2.41;
								return pouring;
							};
						};
						for(const side of [-1,1]) {
							part(0xffffff,x,0.8,z+side*0.293,0.254,0.183,1,contact,0,0,-Math.PI/2);
							part(0xffffff,x,0.801,z+side*0.293,0.143,0.114,0.143,cup);
							if(side===1) part(linen,x,0.889,z+0.293,0.113,0.018,0.113,turned);
						}
					}
					for(let i=0;i<places;i++) for(const side of [-1,1]) {
						const at=z+0.86*(i-(places-1)/2)+(formal ? 0 : 0.036*Math.sin(i*17+side));
						seat(x+side*0.99,at,side,formal ? claret : moss);
						const u=x+side*0.43;
						placeSetting(u,at,side,!formal);
					}
					break;
				}
				case 'Book passage':
					buildPiece('Folio stand',()=>folioStand(bench,2.57,depth-0.39));
					// A jar of cut flowers stands on a saucer over the oak stool.
					part(0xffffff,0.397,0.922,2.62,0.246,0.019,0.246,plate);
					flowers(0.397,2.62,0.94);
					rug(width/2,depth/2,width-1.35,1.43,'mossRunner');
					table(1.16,depth/2,0.69,1.96);
					seat(1.84,depth/2,1,moss);
					part(moss,1.16,0.765,depth/2,0.49,0.009,0.68);
					part(linen,1.19,0.775,depth/2,0.3,0.007,0.23,box,0.13);
					break;
				case 'Stair gallery':
					against(width/2-.16,1.02,-Math.PI/2,()=>seat(0,0,1,moss));
					rug(width/2,depth/2,.68,depth-1.2,'roseRunner');
					for(let i=0;i<4;i++) {
						const z=1.37+i*1.84;
						// Pressed specimens in gilt slips on the library partition.
						part(ebony,0.11,1.57,z,0.078,0.88,0.61);
						part(brassFinish,0.15,1.57,z,0.018,0.81,0.54);
						part(linen,0.16,1.57,z,0.008,0.78,0.51);
						part(moss,0.17,1.54,z,0.008,0.51,0.007);
						for(let j=0;j<10;j++) {
							const side=j%2 ? 1 : -1;
							const reach=0.14-0.006*j;
							part(i%2 ? moss : 0x795331,0.175,1.36+j*0.044,z+side*reach/2,0.012,0.045,reach*1.48,oval,0,0,side*-0.69);
						}
					}
					break;
				case 'Pantry lobby':
					table(33.91-w,.65,1.46,.59);
					break;
				case 'Corridor':
				case 'Landing':
					if(name==='Landing') {
						// The oak back of the double-height hall faces the landing.
						const west=mainStair.balconyEast+.07,east=eastWing-.07,panels=Math.round((east-west)/.82);
						for(let i=0;i<=panels;i++) {
							const x=west+(east-west)*i/panels;
							if(Math.abs(x-hallChimney.east)>.6) part(oak,x,1.27,.093,.07,2.54,.06);
						}
						for(const [a,b] of [[mainStair.balconyEast+.04,hallChimney.east-0.55],[hallChimney.east+0.55,eastWing-.04]] as const)
							for(const y of [0.09,0.83,2.39,2.49]) part(walnut,(a+b)/2,y,0.106,b-a,0.077,0.078);
						rug(6.3,2,10.6,1.48,'roseRunner');
						rug(32,2,6.4,1.48,'roseRunner');
					}
					if(name==='Corridor') {
						// A trestle table below the landscape holds the entrance folio.
						against(18-w,.44,0,()=>{
							part(oak,0,.775,0,1.34,.052,.56,eased);
							// Cross the legs along the long edge of the top. Include
							// the rotated foot width in the floor-to-apron height.
							const height=.775-.052/2,angle=.90,legWidth=.078;
							const length=(height-legWidth*Math.sin(angle))/Math.cos(angle);
							for(const z of [-.19,.19]) for(const hand of [-1,1])
								part(walnut,0,height/2,z,legWidth,length,.068,eased,0,hand*angle);
							part(oak,0,.374,0,.095,.093,.465,eased);
							part(claret,.17,.819,.015,.39,.036,.28,eased,-.09);
						});
						// Framed fern studies above the pair of hall chairs.
						for(const x of [16.42-w,19.58-w]) {
							part(walnut,x,1.62,depth-0.127,0.84,1.04,0.082);
							part(brassFinish,x,1.62,depth-0.179,0.773,0.97,0.024);
							part(linen,x,1.62,depth-0.197,0.74,0.93,0.013);
							part(moss,x,1.62,depth-0.209,0.009,0.65,0.009);
							for(let j=0;j<15;j++) {
								const side=j%2 ? 1 : -1;
								const size=0.23*Math.sin((j+1)*0.187);
								part(x%2 ? moss : 0x57301f,x+side*size*0.42,1.36+j*0.039,depth-0.215,
									size,0.043,0.007,oval,0,-side*0.45);
							}
						}
						for(const x of [16.42-w,19.58-w]) against(x,depth-0.52,Math.PI/2,()=>seat(0,0,1,blue));
					}
					if(level) {
						against(1.68,0.69,-Math.PI/2,()=>seat(0,0,1,claret,1.97));
						buildPiece('Folio stand',()=>folioStand(bench,6.43,depth-0.41));
					}
					for(const x of (level ? [28.9,33.91] : [26.2-w])) {
						table(x,0.65,1.46,0.59);

					}
					break;
				case 'Bedroom lobby':
				case 'Service lobby':
				case 'Stair lobby':
				case 'Back landing':
				case 'East service lobby':
				case 'East stair landing':
				case 'Servants’ passage':
					// Keep these narrow circulation spaces clear of furniture.
					break;
				case 'First service bedroom':
				case 'Second service bedroom':
				case 'Third service bedroom':
				case 'Fourth service bedroom':
				case 'End service bedroom': {
					// Keep the window and the passage door clear. The end
					// room has a thicker outside wall behind the press.
					const inset=name==='End service bedroom' ? .67 : .43;
					against(name==='Second service bedroom' ? 1.78 : 1.28,2.68,Math.PI/2,()=>bed(0,0,.92));
					table(.62,1.60,.74,.57);
					against(width-inset,1.42,Math.PI/2,()=>press(0,0,1.15));
					break;
				}
				case 'Night nursery':
					bed(1.04,1.45,.92);
					table(width-.78,1.1,.74,.57);
					press(width-.98,depth-1.12,1.10);
					break;
				case 'Nursery': {
					press(1.92,0.88,2.56,0.55);
					for(let j=0;j<9;j++) {
						const i=j%4;
						const u=1.19+i*0.25,h=0.665+0.17*Math.floor(j/4);
						part([blue,claret,brass,moss][i]!,u,h,0.89,0.165,0.17,0.165,eased);
						// Ivory pips turn the stacked wooden cubes into counting blocks.
						for(let pip=0;pip<=i;pip++) {
							part(linen,u+((pip%2)-0.5)*0.055,h+(Math.floor(pip/2)-0.5)*0.055,0.974,0.023,0.023,0.004,oval);
						}
					}
					// Open rack at child height, with spare rolling stock and
					// sleepers to extend the railway on the play rug.
					against(0.66,5.39,Math.PI/2,()=>{
						for(const y of [0.093,0.369,0.654]) part(oak,0,y,0,1.91,0.043,0.456,eased);
						for(const side of [-1,1]) part(walnut,side*0.923,0.36,0,0.058,0.7,0.451,eased);
						for(let j=-2;j<=2;j++) {
							const u=0.342*j;
							part(j%2 ? moss : claret,u,0.51,0,0.303,0.125,0.154,eased);
							part(oak,u,0.578,0,0.324,0.037,0.176,eased);
							for(const side of [-1,1]) {
								part(ebony,u+0.098*side,0.447,-0.079,0.109,0.032,0.109,turned,0,0,Math.PI/2);
								part(linen,u+0.071*side,0.525,-0.08,0.086,0.053,0.009);
							}
							for(let k=0;k<=3;k++) part(oak,u,0.135+0.042*k,0,0.31,0.04,0.216,eased,0.061*Math.sin(j+k));
						}
					});
					// A pull-along engine and tender on the play rug.
					const engine=fitting('Nursery locomotive',3.76,0,2.76,()=>{
						for(let j=0;j<2;j++) {
							const u=3.76+j*0.43;
							part(0xffffff,u,0.021,2.76,0.596,0.419,1,contact,0,0,-Math.PI/2);
							part(claret,u,0.129,2.76,0.412,0.064,0.214,eased);
							for(const axle of [-1,1]) part(brassFinish,u+axle*0.13,0.09,2.76,0.048,0.27,0.048,turned,0,0,Math.PI/2);
							for(const edge of [-1,1]) for(const axle of [-1,1])
								part(ebony,u+axle*0.13,0.09,2.76+edge*0.115,0.14,0.034,0.14,turned,0,0,Math.PI/2);
							part(j ? oak : blue,u+0.084,0.25,2.76,j ? 0.24 : 0.17,0.18,0.195,eased);
						}
						part(moss,3.664,0.219,2.76,0.15,0.252,0.15,turned,0,Math.PI/2);
						part(ebony,3.605,0.323,2.76,0.069,0.121,0.069,turned);
						part(claret,3.844,0.351,2.76,0.201,0.027,0.235,eased);
						for(const side of [-1,1]) {
							part(brassFinish,3.844,0.278,2.76+side*0.098,0.094,0.075,0.009,eased);
							part(ebony,3.844,0.278,2.76+side*0.103,0.078,0.061,0.005,eased);
						}
						for(let j=0;j<7;j++) part(ebony,4.21+j*0.021,0.34,2.76+0.042*Math.cos(j*4),0.064,0.052,0.072,oval);
						part(brassFinish,3.975,0.12,2.76,0.104,0.017,0.028);
						part(brassFinish,3.605,0.363,2.76,0.087,0.023,0.087,turned);
					});
					let forward=false;
					engine.userData.operate=()=>{
						forward=!forward;
						const goal=forward ? -2.42 : -3.76;
						return (dt:number)=>{
							engine.position.x+=T.MathUtils.clamp(goal-engine.position.x,-dt*0.81,dt*0.81);
							return Math.abs(goal-engine.position.x)>0.0001;
						};
					};
					for(const x of [2.2,5.9]) {
						bed(x,depth-1.84,1.04);
						const nightstand=x+(x<4 ? -0.918 : 0.918);
						for(const offset of [-.918,.918]) table(x+offset,depth-1.44,.64,.58);
						// Painted stacking rings beside the bear and a spare sailboat by the blue bed.
						const toy=nightstand+0.211;
						if(x<4) {
							part(oak,toy,0.855,depth-1.59,0.017,0.19,0.017,turned);
							for(let i=0;i<4;i++) {
								const size=0.137-0.021*i;
								part([blue,moss,brass,claret][i]!,toy,0.779+0.036*i,depth-1.59,size,0.035,size,turned);
							}
						} else {
							part(moss,toy,0.795,depth-1.59,0.131,0.067,0.187,pad);
							part(oak,toy,0.888,depth-1.59,0.009,0.155,0.009,turned);
							part(linen,toy,0.89,depth-1.636,0.007,0.118,0.084,box,0.12);
						}
						if(x<4) {
							// A sampler of stars worked on a midnight blue ground.
							part(oak,x,1.865,depth-0.143,0.91,0.731,0.085,eased);
							part(blue,x,1.865,depth-0.195,0.818,0.64,0.024);
							for(let j=0;j<18;j++) {
								const u=x+0.342*Math.sin(7*j),h=1.86+0.245*Math.sin(31*j);
								for(const a of [0,Math.PI/3,-Math.PI/3])
									part(linen,u,h,depth-0.212,0.057,0.008,0.006,oval,0,a);
							}
							part(moss,x-0.28,0.87,depth-1.21,0.332,0.347,0.134,pad,0.22,0.19,-0.13);
						} else {
							landscape(x,depth-0.117,0,0.95,1.73);
							part(linen,x,0.766,depth-1.56,1.087,0.079,0.298,pad,0.045);
							for(const hand of [-1,1])
								part(blue,x+hand*0.32,0.809,depth-1.575,0.022,0.008,0.255,pad,0.045);
						}
					}
					// A shared wash table with a ewer, basin and folded towels.
					table(4.07,depth-1.58,1.18,0.69);
					part(0xffffff,4.21,0.762,depth-1.58,0.68,0.68,1,contact,0,0,-Math.PI/2);
					part(0xffffff,4.21,0.763,depth-1.58,0.43,0.113,0.43,plate);
					part(blue,3.711,0.905,depth-1.58,0.207,0.29,0.207,oval);
					part(linen,3.711,1.043,depth-1.58,0.102,0.101,0.102,turned);
					part(blue,3.711,1.097,depth-1.58,0.121,0.019,0.121,turned);
					part(blue,3.811,0.976,depth-1.58,0.108,0.166,0.027,rim,0,0,Math.PI/2);
					for(let i=0;i<2;i++) part(linen,4.485,0.796+i*0.06,depth-1.59,0.221,0.067,0.402,pad,i*0.05);
					rug(4,3.82,4,4,'flatweave');
					table(4,3.82,1.32,0.86);
					// A village under construction beside the pull-along locomotive.
					for(const [x,z,tone] of [[3.71,4.00,linen],[4.06,4.00,brass],[4.25,3.68,linen]] as const) {
						part(0xffffff,x,0.762,z,0.35,0.245,1,contact,0,0,-Math.PI/2);
						const cottage=fitting('Village cottage',x,0.76,z,()=>{
							part(tone,x,0.835,z,0.219,0.15,0.139);
						for(const side of [-1,1]) {
							part(claret,x+side*0.063,0.951,z,0.152,0.033,0.19,box,0,side*0.56);
							part(blue,x+side*0.069,0.849,z-0.071,0.031,0.043,0.009);
						}
						part(moss,x,0.802,z-0.071,0.047,0.084,0.009);
						});
						// Set the houses facing one another or facing the train.
						let across=false;
						cottage.userData.operate=()=>{
							across=!across;
							const target=across ? (x<4 ? -1 : 1)*Math.PI/2 : 0;
							return (dt:number)=>{
								cottage.rotation.y+=T.MathUtils.clamp(target-cottage.rotation.y,-dt*3,dt*3);
								cottage.position.y=0.76+0.068*Math.abs(Math.sin(2*cottage.rotation.y));
								return Math.abs(cottage.rotation.y-target)>0.0001;
							};
						};
					}
					for(let j=0;j<4;j++) part(j%2 ? brass : moss,3.58+0.14*j,0.813,
						3.635+0.065*Math.sin(j*7),0.103,0.106,0.109,box,0.18*j);
					for(const side of [-1,1]) seat(4+side,3.82,side,blue);
					break;
				}
				case 'East bedroom':
				case 'Guest room':
					if(name==='Guest room') {
						// A visitor can sit by the corner windows to take off boots.
						against(1.29,depth-1.67,0.54,()=>seat(0,0,-1,moss,0.92));
						part(0xffffff,1.29,0.023,depth-1.67,1.56,1.66,1,contact,0,0,-Math.PI/2);
						press(1.54,0.43,1.76,2.1);
						table(width-1.21,1.3,1.46,0.78);
						flowers(width-1.58,1.3);
						landscape(width-1.21,0.144,Math.PI,1.37,1.72);
						against(width-1.21,1.99,Math.PI/2,()=>seat(0,0,1,moss));
					} else {
						buildPiece('Drawer chest',()=>drawerChest(bench,width-1.54,0.43,1.76,0.92,4));
						// The east bedroom chest carries a tray and twin candlesticks.
						for(const x of [width-2.13,width-.95]) {
							part(brassFinish,x,0.976,0.43,0.13,0.052,0.13,turned);
							part(brassFinish,x,1.071,0.43,0.041,0.148,0.041,turned);
							part(linen,x,1.238,0.43,0.052,0.193,0.052,turned);
							part(ebony,x,1.342,0.43,0.007,0.022,0.007,turned);
						}
						part(oak,width-1.54,0.978,0.43,0.63,0.056,0.308);
						seat(width-1.14,2.04,1,claret,1.28);
					}
					// Keep the head posts clear of the 1.02 m chimney projection.
					bed(width/2,depth-(name==='East bedroom' ? 2.14 : 2.16),1.65);
					// Turned-down travelling rug at the foot and an embroidered bolster.
					const wool=name==='Guest room' ? claret : moss;
					part(wool,width/2,0.759,depth-2.89,1,1,1,travellingRug,0.012);
					part(name==='Guest room' ? moss : blue,width/2,0.844,depth-2.065,0.25,1.23,0.25,bolster,0,Math.PI/2);
					landscape(name==='Guest room' ? wingWidth/2 : width-wingWidth/2,depth-1.023,0,1.27,1.94);
					if(name==='Guest room') {
						// A visiting case, strapped and buckled at the foot of the bed.
						const x=width/2,z=depth-3.69;
						part(0x57301f,x,0.158,z,0.87,0.316,0.46,pad);
						for(const side of [-1,1]) {
							part(oak,x+side*0.291,0.318,z,0.052,0.012,0.448);
							part(oak,x+side*0.291,0.16,z-0.231,0.052,0.31,0.014);
							part(brassFinish,x+side*0.291,0.18,z-0.241,0.071,0.056,0.013);
							part(brassFinish,x+side*0.098,0.172,z-0.25,0.028,0.027,0.053);
						}
						part(ebony,x,0.172,z-0.274,0.21,0.029,0.027);
						// A traveller’s felt hat and contrasting silk band.
						part(0x8d7860,x,0.343,z,0.374,0.031,0.333,oval);
						part(0x8d7860,x,0.406,z,0.216,0.155,0.195,pad);
						part(0x442938,x,0.381,z,0.218,0.031,0.198,turned);

					}
					if(name==='East bedroom') rug(width/2,depth/2-.35,3.92,2.6,'garden');
					else rug(width/2,depth-3.28,3.92,3.3,'blossom');
					for(const side of [-1,1]) {
						const x=width/2+1.32*side;
						table(x,depth-1.55,0.63,0.56);
						if(side<0) {
							const bedside=depth-1.55-.09;
							const note=fitting('Bedside correspondence',x,0,bedside,()=>{
								part(linen,x-0.076,0.764,bedside,0.216,0.006,0.235,box,0.07);
								part(name==='Guest room' ? claret : moss,x-0.076,0.768,bedside+0.102,0.026,0.002,0.026,turned);
								part(ebony,x+0.047,0.769,bedside,0.012,0.143,0.012,turned,0,0,Math.PI/2);
								part(brassFinish,x+0.047,0.769,bedside+0.057,0.014,0.023,0.014,turned,0,0,Math.PI/2);
							});
							for(const item of note.children) item.userData.writeLetter=true;
							if(name==='Guest room') {
								part(oak,x+0.164,0.784,bedside+0.149,0.212,0.047,0.159,eased);
								part(ebony,x+0.164,0.813,bedside+0.149,0.221,0.013,0.166,eased);
								part(brassFinish,x+0.164,0.794,bedside+0.067,0.038,0.028,0.006);
							} else {
								for(const lens of [-1,1]) {
									part(brassFinish,x+0.141+lens*0.033,0.767,bedside+0.15,0.055,0.089,0.055,rim);
									part(ebony,x+0.141+lens*0.058,0.768,bedside+0.09,0.004,0.004,0.118);
								}
								part(brassFinish,x+0.141,0.767,bedside+0.15,0.017,0.004,0.004);
							}
							const at=x+0.19;
							part(brassFinish,at,0.774,depth-1.698,0.129,0.028,0.129,turned);
							part(name==='Guest room' ? linen : blue,at,0.864,depth-1.698,0.092,0.164,0.092,turned);
							part(brassFinish,at,0.95,depth-1.698,0.097,0.014,0.097,turned);
						}
					}
					break;
				default:
					fitServiceRoom(name,width,depth,{footShadow,fitting,plate,cup,part,table,seat,press,flowers,turned,oval,against,mirror,towel,globe:roomGlobe,labels:labels.faces,coat,sleeve,contact,penumbra,fan,pad,billet,rim});
			}
			emit(room);
			if(room.children.length) parent.add(room);
		}
	}
	// Paint each design once, only if a visitor actually enters the house.
	// Reuse the study's decoded photographs. Print toned
	// impressions on paper only when the house is first explored.
	type Photograph={texture:T.Texture;caption:string;date?:{iso:string;basis:string}};
	function photogravure({texture,caption,date}:Photograph) {
		const canvas=document.createElement('canvas');
		canvas.width=1280;
		canvas.height=800;
		const c=canvas.getContext('2d');
		if(!c) return;
		c.fillStyle='#f6efdc';
		c.fillRect(0,0,1280,800);
		const image=texture.image as HTMLImageElement;
		const scale=Math.min(1240/image.width,696/image.height);
		const w=scale*image.width,h=scale*image.height;
		c.filter='grayscale(1) sepia(0.26)';
		c.drawImage(image,640-w/2,358-h/2,w,h);
		c.filter='none';
		c.font='34px Georgia, serif';
		c.textAlign='center';
		c.fillStyle='#302821';
		c.fillText(date ? caption+'   ·   '+date.basis+' '+date.iso.slice(0,4) : caption,640,764);
		const map=new T.CanvasTexture(canvas);
		map.colorSpace=T.SRGBColorSpace;
		map.anisotropy=4;
		return map;
	}
	return async function weaveCarpets(gallery:readonly Photograph[], signal:AbortSignal, upload:(texture:T.Texture)=>void) {
		if(typeof document==='undefined') return;
		let slice=performance.now();
		const pause=async()=>{
			signal.throwIfAborted();
			if(performance.now()-slice<5) return;
			await new Promise<void>(resolve=>setTimeout(resolve,0));
			signal.throwIfAborted();
			slice=performance.now();
		};
		labels.paint();
		const impressions=new Map<Photograph,T.Texture>();
		let seed=1;
		for(const ink of prints.values()) {
			if(!ink.map) {
				if(ink===roseLinen) { ink.map=roseHanging(); ink.needsUpdate=true; if(ink.map) upload(ink.map); await pause(); continue; }
				const index=photographs.get(ink);
				const photo=index===undefined ? undefined : gallery[index];
				if(photo) {
					ink.map=impressions.get(photo) ?? photogravure(photo) ?? null;
					if(ink.map) impressions.set(photo,ink.map);
				} else ink.map=paintLandscape(seed,botanical.has(ink)) ?? null;
				ink.needsUpdate=true;
			}
			seed++;
			if(ink.map) upload(ink.map);
			await pause();
		}
		if(!plaques.map) {
			const face=document.createElement('canvas');
			face.width=calls.length*256;
			face.height=64;
			const ink=face.getContext('2d');
			if(ink) {
				ink.fillStyle='#241308';
				ink.textAlign='center';
				ink.font='bold 22px Georgia, serif';
				calls.forEach((name,i)=>ink.fillText(name,128+i*256,40,157));
				plaques.map=new T.CanvasTexture(face);
				plaques.alphaTest=0.35;
				plaques.needsUpdate=true;
				upload(plaques.map);
			}
		}
		// Each worker owns a single in-flight canvas. Claim jobs synchronously
		// before awaiting the image so no two workers paint the same carpet.
		const jobs=[...carpets.values()].filter(({wool})=>!wool.map);
		if(!jobs.length) return;
		const concurrency=typeof OffscreenCanvas==='undefined' ? 1 :
			Math.min(3, jobs.length, Math.max(1,(navigator.hardwareConcurrency || 2)-1));
		async function weaveNext() {
			let worker:Worker|undefined;
			try {
				if(typeof OffscreenCanvas!=='undefined') {
					const {openStoneWorker}=await import('./open-stone-worker.js');
					worker=await openStoneWorker('House rugs',signal);
				}
			} catch(error) { console.warn('Using local rug canvas',error); }
			try {
				while(jobs.length) {
					const {design,aspect,wool}=jobs.shift()!;
					signal.throwIfAborted();
					const canvas=document.createElement('canvas');
					const repeat=runner(design) ? Math.max(1,Math.round(aspect)) : 1;
					canvas.width=runner(design) ? 512 : 1024;
					canvas.height=Math.round(canvas.width*repeat/aspect);
					const c=canvas.getContext('2d');
					if(!c) continue;
					if(worker) {
						try {
							const active=worker;
							const image=await new Promise<ImageData>((resolve,reject)=>{
								const abort=()=>reject(signal.reason);
								active.onmessage=e=>{signal.removeEventListener('abort',abort);resolve(e.data);};
								active.onerror=e=>{signal.removeEventListener('abort',abort);reject(Error(e.message));};
								signal.addEventListener('abort',abort,{once:true});
								active.postMessage({design,width:canvas.width,height:canvas.height});
							});
							c.putImageData(image,0,0);
						} catch(error) {
							signal.throwIfAborted();
							worker.terminate();
							worker=undefined;
							console.warn('Using local rug canvas',error);
						}
					}
					if(!worker) paintHouseCarpet(design,c);
					wool.color.setHex(0xffffff);
					wool.map=new T.CanvasTexture(canvas);
					if(repeat>1) {
						wool.map.wrapS=T.RepeatWrapping;
						wool.map.repeat.x=repeat;
					}
					wool.map.colorSpace=T.SRGBColorSpace;
					wool.map.anisotropy=4;
					wool.needsUpdate=true;
					upload(wool.map);
					await pause();
				}
			} finally {worker?.terminate();}
		}
		await Promise.all(Array.from({length:concurrency},weaveNext));
	};
}

// A physical board for two players. Tap a man, then its destination.
// Players choose their own capture sequence. A tap on the rim resets a finished game.
function setDraughts(board:T.Group) {
	const men=new Map<number,T.Mesh>();
	const counter=new T.LatheGeometry([
		[0,-.011],[.027,-.011],[.029,-.009],[.029,-.004],[.027,0],[.029,.003],
		[.029,.008],[.027,.011],[.022,.011],[.021,.008],[.018,.008],[.017,.011],[0,.011],
	].map(([r,h])=>new T.Vector2(r,h)),32);
	const sides=[claret,0xedbf7f].map(color=>new T.MeshStandardMaterial({color,roughness:0.48}));
	const square=(i:number)=>(i-3.5)*0.073;
	let selected:T.Mesh|undefined;
	function place(man:T.Mesh,key:number) {
		men.set(key,man);
		man.position.set(-square(key>>3),0.787+0.011*man.scale.y,square(key%8));
	}
	function reset() {
		const pool=[...board.children.filter(o=>o.name==='Draughts man')] as T.Mesh[];
		men.clear();
		selected=undefined;
		for(let i=0;i<8;i++) for(let j=0;j<8;j++) {
			if((i+j)%2 || (i===3 || i===4)) continue;
			const man=pool.pop() ?? new T.Mesh(counter,sides[i<4 ? 0 : 1]);
			man.visible=true;
			man.scale.y=1;
			man.material=sides[i<4 ? 0 : 1]!;
			man.name='Draughts man';
			board.add(man);
			place(man,i*8+j);
		}
	}
	reset();
	board.userData.operate=(point:T.Vector3)=>{
		const local=board.worldToLocal(point.clone());
		const i=Math.floor(4-local.x/0.073),j=Math.floor(4+local.z/0.073);
		if(i<0 || j<0 || i>7 || j>7) {
			if(new Set([...men.values()].map(m=>m.material)).size===1) reset();
			return;
		}
		const key=i*8+j,man=men.get(key);
		if(selected) selected.position.y=0.787+0.011*selected.scale.y;
		if(man) {
			selected=selected===man ? undefined : man;
			if(selected) selected.position.y+=0.028;
			return;
		}
		if(!selected) return;
		const moving=selected;
		selected=undefined;
		const start=[...men.keys()].find(k=>men.get(k)===moving)!;
		const dx=i-(start>>3),dz=j-start%8;
		if(Math.abs(dx)!==Math.abs(dz) || Math.abs(dx)>2) return;
		const red=moving.material===sides[0];
		if(moving.scale.y===1 && (dx>0)!==red) return;
		if(Math.abs(dx)===2) {
			const over=(start+key)/2,victim=men.get(over);
			if(!victim || victim.material===moving.material) return;
			victim.visible=false;
			men.delete(over);
		}
		if(i===(red ? 7 : 0)) {
			moving.scale.y=2;
		}
		men.delete(start);
		place(moving,key);
	};
}
