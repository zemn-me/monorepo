import { type HouseBake } from './partition-bake.js';
import { generateStone, heights } from './stone-pixels.js';
import { onEstate, fromEstate, siteYaw } from './estate-site.js';
import { surveyGLSL, studySite, studyYaw, studyWidth, gableFront, tower, terraceWindow, libraryPoint, axis, gardenPeakRise, roofProfile, gardenFront, houseOrigin, storey, wallPlate, hallDepth, wingWidth } from './country-house-plan.js';
import { buildCountryHouse, gritNoise } from './country-house.js';
import * as T from 'three';
import { batchRigidParts } from './rigid-parts.js';
import { flue, masonryDepth, shell, studyWindows, windowHead, windowSill } from './room-dimensions.js';

// The garden steps descend from the flagged terrace into the orchard.
const doorX = -3.57, doorZ = -6.51;
export const wingServiceWallX = studyWidth/2-wingWidth;
export const serviceLineZ = 3.6-(studySite.x-houseOrigin.x);
const landingDepth = 0.92;
const tread = 0.31;
const risers = 4;
export const footOfSteps = new T.Vector2(
	doorX + landingDepth + tread * (risers - 1),
	doorZ
);

// Keep horizontal beds level across corners and across the separate
// meshes above and below each opening, including instanced wall panels.
function coursed(map: T.Texture, width: number, height: number, brick=false, terrace=false) {
	const finish = new T.MeshStandardMaterial({map,roughness:brick ? 0.83 : 0.9});
	finish.userData.stoneRelief=!brick;
	finish.userData.masonry=true;
	finish.customProgramCacheKey = () => 'masonry-' + width + '-' + height + '-' + terrace;
	finish.onBeforeCompile = shader => {
		shader.vertexShader = 'varying vec3 coursePoint;\n'+shader.vertexShader.replace('#include <uv_vertex>', `
			#include <uv_vertex>
			vec4 stonePoint = vec4(position, 1.0);
			#ifdef USE_INSTANCING
				stonePoint = instanceMatrix * stonePoint;
			#endif
			vec3 site = (modelMatrix * stonePoint).xyz;
			site=${surveyGLSL("site")};
			coursePoint=site;
			// The two gate piers were laid separately from the main walls.
			if(site.x>${hallDepth+houseOrigin.x+17} && site.z>${axis+houseOrigin.z}) site.z+=2.76;
			// Shift bonded lengths independently on the service and court walls.
			if(site.x>13.) site.z+=floor(site.z*0.24)*1.83;
			// Map an oblique pier along its own horizontal tangent. Adding
			// world X and Z collapses to zero on a 45 degree return.
			vec3 face=normal;
			#ifdef USE_INSTANCING
				face=mat3(instanceMatrix)*face;
			#endif
			vec3 outward=normalize(mat3(modelMatrix)*face);
			outward=vec3(outward.z,outward.y,-outward.x);
			vec2 tangent=vec2(-outward.z,outward.x);
			float distanceAlong=length(tangent)>0.5 ? dot(site.xz,normalize(tangent)) : site.x+site.z;
			vMapUv=vec2(distanceAlong/${width},site.y/${height});
		`);
		shader.fragmentShader=(terrace ? '#define TERRACE_MASONRY\n' : '')+gritNoise+'varying vec3 coursePoint;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
			#include <map_fragment>
			// Alternate quarry runs vertically without changing the scale
			// of the blocks. Each texture repeat starts on a mortar bed.
			${brick ? "" : `vec2 bedUv=vMapUv;
			// Distort the beds in world space so adjoining faces share
			// their course heights at every return.
			bedUv.y+=0.014*(gritNoise(coursePoint*1.37)-0.5)+0.007*(gritNoise(coursePoint*6.5)-0.5);
			// Offset courses independently on parallel elevations. The wall plane
			// stays constant across the panels between adjacent openings.
			#ifdef TERRACE_MASONRY
			// Wrap one bond round the right angle between stair and landing.
			vec2 run=mat2(${Math.cos(siteYaw)},${Math.sin(siteYaw)},${-Math.sin(siteYaw)},${Math.cos(siteYaw)})*coursePoint.xz;
			bedUv.x=(run.x-run.y)/${width};
			float plane=0.;
			#elif defined(ROUND_MASONRY)
			float plane=0.;
			#else
			float plane=floor(4.*dot(coursePoint.xz,vec2(exteriorNormal.z,-exteriorNormal.x))+0.5);
			#endif
			// Reopen the bond every five courses. The cuts must coincide
			// with generated mortar beds, including on the curved drum.
			vec3 cuts=step(vec3(${courseCuts.join(',')}),vec3(fract(bedUv.y)));
			float lift=4.*floor(bedUv.y)+dot(cuts,vec3(1.));
			#if !defined(ROUND_MASONRY) && !defined(TERRACE_MASONRY)
			float stretch=gritHash(vec3(plane,lift,2.86));
			bedUv.x*=mix(0.87,1.15,stretch)*sign(stretch-0.5);
			#endif
			bedUv.x+=gritHash(vec3(lift,plane,3.71));
			bedUv.x+=0.007*(gritNoise(coursePoint*0.43)-0.5);
			vec4 rock=textureGrad(map,bedUv,dFdx(vMapUv),dFdy(vMapUv));
			diffuseColor.a=opacity;
			diffuseColor.rgb=mix(diffuseColor.rgb,rock.rgb,0.92);
			// Reconstruct the surface gradient in world space. The alpha
			// channel encodes a centimetre of relief above the mortar.
			vec3 worldPoint=vec3(-coursePoint.z,coursePoint.y,coursePoint.x);
			vec3 dx=dFdx(worldPoint),dy=dFdy(worldPoint);
			vec3 rx=cross(dy,exteriorNormal),ry=cross(exteriorNormal,dx);
			float area=dot(dx,rx);
			float depth=textureGrad(map,bedUv,1.7*dFdx(vMapUv),1.7*dFdy(vMapUv)).a;
			vec3 relief=0.009*sign(area)*(rx*dFdx(depth)+ry*dFdy(depth))/max(abs(area),0.0000001);
			relief/=1.+1.85*length(relief);
			float recess=1.-smoothstep(0.03,0.43,rock.a);
			diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.43,0.36,0.27),0.18)*(1.-0.21*recess);`}
			// Skylight is occluded at the foot of the wall and beneath the eaves.
			// The approach falls away to the west. Measure damp above
			// the sloping ground rather than the level hall floor.
			float courseHeight=coursePoint.y;
			float approach=coursePoint.x-(${hallDepth+houseOrigin.x});
			float west=${axis+houseOrigin.z}-coursePoint.z;
			courseHeight+=smoothstep(14.,18.,approach)*smoothstep(0.,9.,west)*1.15;
			// Weather the beds differently along each run of wall.

			// Wind-driven rain leaves uneven runs of pale wash and dark
			// mineral deposits across courses, independent of the stone map.
			float runnel=gritNoise(coursePoint*vec3(2.87,0.32,2.87));
			float mineralWash=gritNoise(coursePoint*vec3(0.43,0.28,0.43)+vec3(7.2,3.3,4.1));
			float stain=0.056*(gritNoise(coursePoint*0.77)-0.5);
			diffuseColor.rgb*=vec3(1.0)+vec3(0.67,0.72,0.79)*stain + vec3(0.09,0.11,0.12)*(gritNoise(coursePoint*vec3(0.31,0.16,0.31))-0.5);
			// Vary the mineral colour on the scale of individual wall runs.
			diffuseColor.rgb*=mix(vec3(0.92,0.92,0.88),vec3(1.04,1.04,1.02),smoothstep(0.2,0.74,mineralWash*0.72+0.28*runnel));
			float quarry=gritNoise(coursePoint*vec3(0.194,0.21,0.194)+vec3(2.7,0.,1.3));
			diffuseColor.rgb*=mix(vec3(0.69,0.76,0.85),vec3(1.21,1.12,0.99),smoothstep(0.22,0.78,quarry));
			float grain=texture2D(map,mat2(0.23,0.18,-0.18,0.23)*vMapUv+0.12).r;
			float bloom=texture2D(map,mat2(0.54,-0.38,0.38,0.54)*vMapUv).g;
			float moss=smoothstep(0.27,0.41,bloom+0.4*grain+0.04*stain);
			diffuseColor.rgb*=mix(vec3(0.92,0.93,0.88),vec3(1.02),moss);
			float damp=(1.0-smoothstep(-0.64,0.19,courseHeight+grain))*(0.31+0.27*bloom);
			diffuseColor.rgb*=mix(vec3(1.0),vec3(0.35,0.44,0.26),damp)*(0.91+0.23*grain);
			// The garden and building transforms cancel in library world space.
			float east=abs(coursePoint.z-${axis+houseOrigin.z});
			float north=coursePoint.x-(${hallDepth+houseOrigin.x});
			float cheek=abs(east-${axis-wingWidth/2});
			// Alternate headers and stretchers down the wing corners.
			if(cheek>3.51 && cheek<4.2 && courseHeight>0. && courseHeight<${wallPlate} && ${brick ? "false" : "true"}) {
				float end=min(abs(north+${hallDepth}.),abs(north-${gableFront-hallDepth}));
				float across=abs(cheek-${wingWidth/2});
				float row=courseHeight/0.297;
				float reach=mix(0.34,0.59,mod(floor(row)+step(across,end),2.));
				float run=max(across,end);
				if(run<reach) {
					float joint=min(reach-run,0.297*min(fract(row),1.-fract(row)));
					float colour=gritHash(vec3(floor(row),floor(east),floor(north)));
					diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.49,0.41,0.31)*(0.84+0.27*colour),0.68)
						*mix(0.58,1.,smoothstep(0.001,0.013,joint));
				}
			}
			float wingRise=${roofProfile.wing}*max(0.0,1.0-cheek/${wingWidth/2});
			float porchRise=max(0.0,${roofProfile.porch}-east*${roofProfile.porchPitch});
			float soffit=${wallPlate}+max(wingRise,porchRise*step(2.9,north))-courseHeight;
			// The cross-gable rakes stop at the springing of the bay.
			if(north<${gardenFront-hallDepth+0.1} && east>=3.0 && east<${axis-wingWidth}) {
				float rake=abs(east-${(axis-wingWidth+3)/2})*${roofProfile.gardenPitch};
				soffit=${wallPlate+gardenPeakRise}-rake-courseHeight;
			}
			if(east<3.0 && north<${gardenFront-hallDepth+0.1}) soffit=4.0;
			float exposure=gritNoise(coursePoint*vec3(1.13,0.47,1.13));
			float sheltered=1.0-smoothstep(0.055,0.41+0.55*exposure,abs(soffit));
			sheltered*=0.39+0.79*exposure;
			float wash=gritNoise(coursePoint*vec3(4.9,0.63,4.9));
			// Shade the returns behind trained ivy and trap dirt against the
			// eaves. Use the front corners as plant origins.
			float root=length(vec2(east-${(axis-wingWidth+0.32).toFixed(3)},north+${hallDepth}.));
			float canopy=(1.-smoothstep(0.55,2.03,root+0.39*wash))*(1.-smoothstep(2.,4.3,courseHeight));
			diffuseColor.rgb*=mix(vec3(1.),vec3(0.48,0.55,0.38),canopy);
			diffuseColor.rgb*=1.-0.26*sheltered*smoothstep(0.26,0.71,mineralWash);
			float streak=${brick ? "0.12" : "1.0"}*smoothstep(0.47,0.78,wash)*(0.74*sheltered+0.06*smoothstep(0.38,0.75,grain));
			// Limit run-off to the two ends of projecting sills on the
			// wing fronts. There are no attic lights on the north gables.
			float underSill=0.;
			if(abs(north+${hallDepth}.)<0.18 || abs(north-${gableFront-hallDepth})<0.18) {
				float level=courseHeight>5.7 ? 6.59 : courseHeight>2.7 ? 4.04 : 0.77;
				float distanceToEnd=abs(cheek-(level>5.7 ? 0.67 : level>2.7 ? 1.18 : 1.82));
				if(north>0.) distanceToEnd=level>5.7 ? 9. : abs(abs(cheek-${wingWidth/2-1.65})-0.88);
				float drop=level-courseHeight;
				underSill=step(0.,drop)*(1.-smoothstep(0.,0.31,distanceToEnd))*(1.-smoothstep(0.12,1.19,drop));
			}
			if(abs(north+${hallDepth-gardenFront})<0.19 && east>3. && east<${axis-wingWidth}) {
				float drop=(courseHeight>2.7 ? 4.04 : 0.77)-courseHeight;
				float end=abs(abs(east-6.2)-1.18);
				if(coursePoint.z>${axis+houseOrigin.z}) end=min(abs(abs(east-4.7)-1.14),abs(abs(east-7.8)-1.14));
				underSill=step(0.,drop)*(1.-smoothstep(0.,0.32,end))*(1.-smoothstep(0.09,1.04,drop));
			}
			underSill*=smoothstep(0.23,0.81,0.57*exposure+0.43*quarry);
			diffuseColor.rgb*=1.-0.49*streak-0.56*underSill*smoothstep(0.31,0.76,wash);
			// Ferruginous runoff collects in hollows beside the sill ends and at grade.
			float seep=max(underSill*(0.7+0.8*runnel),max(sheltered*(0.57+1.23*exposure),1.-smoothstep(0.,0.61,courseHeight)));
			diffuseColor.rgb*=mix(vec3(1.),vec3(0.83,0.68,0.51),clamp(seep*wash*(1.-grain),0.,1.));
			if(courseHeight>6. && ${brick ? "false" : "true"}) {
				// Water tracks the rakes and vertical arrises. The centre stays dry.
				float edgeWet=1.-smoothstep(0.05,0.95, min(abs(soffit),abs(cheek-${wingWidth/2})));
				float erosion=gritNoise(coursePoint*vec3(0.63,0.47,0.63));
				diffuseColor.rgb*=1.-edgeWet*(0.09+0.34*wash)*smoothstep(0.23,0.57,exposure);
				diffuseColor.rgb*=mix(vec3(0.88,0.88,0.86),vec3(1.04),smoothstep(0.22,0.69,erosion));
			}
			if(north<16. && courseHeight<8.) {
				float mineral=0.62*gritNoise(coursePoint*1.4)+0.38*gritNoise(coursePoint*5.7);
				diffuseColor.rgb*=mix(vec3(0.95,0.95,0.93),vec3(1.045,1.035,1.03),smoothstep(0.24,0.74,mineral));
			}
			float gateMoss=0.;
			if(north>16.) {
				float spores=0.51*gritNoise(coursePoint*2.6)+0.31*gritNoise(coursePoint*8.)+0.18*gritNoise(coursePoint*24.);
				float moisture=gritNoise(coursePoint*vec3(0.38,0.8,0.38)+vec3(3.4,0.21,2.7));
				gateMoss=smoothstep(0.54,0.86,spores-0.085*courseHeight+0.39*(moisture-0.5));
			}
			diffuseColor.rgb*=mix(vec3(1.),vec3(0.43,0.51,0.25),gateMoss);

			float corner=length(vec2(min(abs(east-2.5),abs(east-${axis-wingWidth})),north));
			float gardenReturn=length(vec2(east-${axis-wingWidth},north+${hallDepth-gardenFront}));
			float shelteredFoot=1.-smoothstep(0.,1.1,min(corner,gardenReturn));
			float moisture=gritNoise(coursePoint*0.22+vec3(3.1,8.3,0.5));
			if(coursePoint.z>${houseOrigin.z+axis*2} && courseHeight<1.4) {
				float splashWear=1.-smoothstep(-0.45,0.7+0.6*runnel,courseHeight);
				diffuseColor.rgb*=mix(vec3(1.),vec3(0.62,0.64,0.51),splashWear*exposure);
			}
			float splash=-0.58+0.63*moisture+0.65*shelteredFoot;
			diffuseColor.rgb*=mix(vec3(1.12,1.09,1.05),vec3(0.81,0.84,0.82),smoothstep(0.2,0.79,moisture));
			float creeping=smoothstep(0.38,0.75,exposure+0.12*grain)*smoothstep(0.33,0.65,moisture)*(1.-smoothstep(splash,splash+0.32,courseHeight));
			diffuseColor.rgb*=mix(vec3(1.),vec3(0.54,0.69,0.42),creeping);
			float returnShade=mix(0.26,1.0,smoothstep(0.0,2.18,min(corner,gardenReturn)));
			float eave=1.-smoothstep(0.0,0.18+0.41*exposure,abs(soffit));
			float pipeEnd=min(abs(north+${hallDepth-0.46}),abs(north-${gableFront-hallDepth-0.46}));
			float pipeSplash=1.-smoothstep(0.12,1.18,length(vec2(east-${axis.toFixed(3)},pipeEnd)));
			float grade=courseHeight+0.69*(moisture-0.5)+0.38*(exposure-0.5)-0.48*pipeSplash;
			float footing=1.-smoothstep(-0.47,0.43,grade);
			if(east<3.1 && north<${gardenFront-hallDepth} && courseHeight<0.81) {
				float drip=1.-smoothstep(0.55,0.8,courseHeight);
				diffuseColor.rgb*=mix(0.55,1.,drip)*(0.83+0.23*exposure);
			}
			returnShade*=(1.-0.27*eave)*(1.-(0.31+0.28*pipeSplash)*footing);
			float arch=length(vec2(east,max(0.0,courseHeight-1.68)));
			float reveal=(1.0-smoothstep(1.08,1.31,arch))*smoothstep(2.5,2.9,north)*(1.-smoothstep(3.3,4.,north));
			diffuseColor.rgb*=returnShade*(1.0-0.49*sheltered)*(1.0-0.59*reveal)
				*mix(0.69,1.0,smoothstep(-1.2,0.58,grade));
		`);
	};
	return finish;
}

// Soft Hythe sandstone in irregular lengths and twenty unequal courses.
// https://historicengland.org.uk/listing/the-list/list-entry/1027209
// One complete circuit keeps horizontal scale consistent between the drum and walls.
const stoneRun=2*Math.PI*tower.radius;
const stoneWidth=Math.round(stoneRun*160);
let stonePixels:Uint8Array<ArrayBuffer> | undefined;
const courseCuts=[5,10,15].map(i=>heights.slice(0,i).reduce((sum,h)=>sum+h,0)/512);
export async function prepareHouseStone(signal:AbortSignal) {
	try {
		await loadStonePixels(signal);
	} catch(error) {
		signal.throwIfAborted();
		// The synchronous builder also supports environments without module workers.
		console.warn('Generating masonry locally because the worker failed',error);
	}
}

async function loadStonePixels(signal:AbortSignal) {
	if(stonePixels) return;
	const { openStoneWorker, releaseStoneWorker }=await import('./open-stone-worker.js');
	signal.throwIfAborted();
	const worker=await openStoneWorker(undefined,signal);
	try {
		await new Promise<void>((resolve,reject)=>{
			const abort=()=>reject(signal.reason);
			if(signal.aborted) return abort();
			signal.addEventListener('abort',abort,{once:true});
			worker.onmessage=(event:MessageEvent<Uint8Array<ArrayBuffer>>)=>{
				signal.removeEventListener('abort',abort);
				stonePixels=event.data;
				resolve();
			};
			worker.onerror=event=>{
				signal.removeEventListener('abort',abort);
				reject(new Error(event.message));
			};
			worker.postMessage(stoneWidth);
		});
	} catch(error) {
		worker.terminate();
		throw error;
	}
	releaseStoneWorker(signal,worker);
}

function hytheStone() {
	stonePixels??=generateStone(stoneWidth);
	const map=new T.DataTexture(stonePixels,stoneWidth,512);
	map.colorSpace=T.SRGBColorSpace;
	map.wrapS=map.wrapT=T.RepeatWrapping;
	map.generateMipmaps=true;
	map.minFilter=T.LinearMipmapLinearFilter;
	map.magFilter=T.LinearFilter;
	map.needsUpdate=true;
	return coursed(map,stoneRun,2.72);
}

export function buildGardenEntrance(garden: T.Group, grade: number, building=garden, ground?:(east:number,north:number)=>number, walnut?:T.Texture,bake?:HouseBake,wallPaper?:T.Texture,bathroomPlate?:T.Texture) {
	const wing = new T.Group();
	wing.name = 'Library masonry';
	building.add(wing);
	const stone = new T.MeshStandardMaterial({ color: 0xb5aa93 });
	const joinery = new T.MeshStandardMaterial({ color: 0x3f5149, roughness:0.42 });
	const slate = new T.MeshStandardMaterial({ color: 0xffffff });
	const unit = new T.BoxGeometry();
	// Mottled gritstone with pale quartz flecks. The path and tread use
	// different aggregate scales so the masonry remains legible at the sash.
	const grit = new Uint8Array(128 * 128 * 4);
	for (let y = 0; y < 128; y++)
		for (let x = 0; x < 128; x++) {
			const grain = Math.sin(x * 39.37 + y * 17.41) * 43758.5453;
			const v =
				184 +
				33 * (grain - Math.floor(grain)) +
				10 * Math.sin(x * 0.147 + 2 * Math.sin(y * 0.098)) +
				7 * Math.cos((x + y) * 0.245);
			grit.set([v, v, v, 255], (128 * y + x) * 4);
		}
	const gritstone = new T.DataTexture(grit, 128, 128);
	gritstone.wrapS = gritstone.wrapT = T.RepeatWrapping;
	gritstone.minFilter = T.LinearMipmapLinearFilter;
	gritstone.magFilter = T.LinearFilter;
	gritstone.generateMipmaps = true;
	gritstone.needsUpdate = true;
	stone.map = gritstone;
	// Continuous weathering across cap stones, with staggered flag joints
	// only on broad upward-facing surfaces below the thresholds.
	stone.customProgramCacheKey=()=> 'exposed-dressings';
	stone.onBeforeCompile=shader=>{
		shader.vertexShader='varying vec3 ashlar;\n'+shader.vertexShader.replace('#include <begin_vertex>', `
			#include <begin_vertex>
			vec4 pt=vec4(position,1.);
			#ifdef USE_INSTANCING
				pt=instanceMatrix*pt;
			#endif
			ashlar=(modelMatrix*pt).xyz;
			ashlar=${surveyGLSL("ashlar")};
		`);
		shader.fragmentShader=`
			varying vec3 ashlar;
			${gritNoise}
		`+shader.fragmentShader.replace('#include <map_fragment>', `
			vec2 p=ashlar.xz+vec2(0.26,0.83)*ashlar.y;
			// Use continuous site coordinates for the cap blocks as well as
			// the piers so each face has its own inclusions.
			diffuseColor.rgb*=texture2D(map,p*0.23).rgb;
			// Dressed jambs take taller stones than rubble infill.
			vec2 bayOffset=abs(ashlar.zx-vec2(${(axis+houseOrigin.z).toFixed(3)},${(gardenFront+houseOrigin.x).toFixed(3)}));
			if(bayOffset.x<3.2 && bayOffset.y<3.3 && ashlar.y>0.8 && ashlar.y<5.46) {
				float bed=fract((ashlar.y-0.8)/0.39);
				float seam=min(bed,1.-bed);
				float wear=gritHash(vec3(floor(bayOffset+0.5),floor((ashlar.y-0.8)/0.39)));
				vec2 cut=vec2(ashlar.x+0.69*ashlar.z,ashlar.y)+wear;
				diffuseColor.rgb=diffuse*texture2D(map,cut*0.68).rgb;
				diffuseColor.rgb*=mix(vec3(0.63,0.54,0.42),vec3(0.86,0.79,0.67),smoothstep(0.18,0.81,wear))
					*mix(0.43,1.,smoothstep(0.008,0.061,seam));
			}
			float fleck=texture2D(map,p*0.12).r;
			float wash=texture2D(map,p*0.032).r;
			diffuseColor.rgb*=clamp(1.2*fleck+1.3*wash-0.90,0.66,1.18);
			if(ashlar.x>13.) {
				float pits=0.55*gritNoise(ashlar*13.)+0.30*gritNoise(ashlar*32.)+0.15*gritNoise(ashlar*74.);
				float joint=min(abs(ashlar.y-1.35),min(abs(ashlar.y-1.74),abs(ashlar.y-0.36)));
				float shelter=1.-smoothstep(0.,0.085,joint);
				float seep=gritNoise(ashlar*vec3(0.46,0.71,0.46));
				float runoff=smoothstep(0.47,0.76,seep)*(0.26+0.74*shelter);
				diffuseColor.rgb*=mix(0.51,1.,smoothstep(-0.84,0.51,ashlar.y))*(1.-0.34*runoff-0.24*shelter);
				float patina=smoothstep(0.63,0.84,pits+0.13*shelter+0.21*(gritNoise(ashlar*2.3)-0.5));
				diffuseColor.rgb*=mix(vec3(0.81+0.32*pits),vec3(0.46,0.51,0.31),patina);
			}
			if(ashlar.y<0.01 && inverseTransformDirection(normalize(vNormal),viewMatrix).y>0.95) {
				vec2 course=ashlar.xz/vec2(0.83,0.55);
				course.x+=0.5*mod(floor(course.y),2.);
				vec2 edge=abs(fract(course)-0.5);
				float gap=0.5-max(edge.x,edge.y);
				float stepEdge=abs(ashlar.x-(${doorX}));
				if(abs(ashlar.z-(${doorZ}))<4. && stepEdge<2.) {
					float worn=gritNoise(ashlar*2.7);
					diffuseColor.rgb*=mix(0.67,1.,smoothstep(0.,0.075,gap+0.025*worn));
					diffuseColor.rgb*=mix(0.68+0.39*worn,1.,smoothstep(0.,1.8,stepEdge));
				}
				float footprint=max(fwidth(course.x),fwidth(course.y));
				float closeDetail=1.-smoothstep(0.036,0.13,footprint);
				vec2 site=ashlar.zx-vec2(${houseOrigin.z},${houseOrigin.x});
				if(site.x>=36. && site.y>=19.) {
					float jamb=min(site.x-36.,min(abs(site.y-28.),abs(site.y-(site.x<41. ? 19. : 20.))));
					if(site.y<26.) jamb=min(jamb,abs(site.x-50.));
					diffuseColor.rgb*=mix(0.51,1.,smoothstep(0.,0.57,jamb));
				}
				float tint=fract(583.*sin(dot(floor(course),vec2(12.4,55.7))));
				float growing=gritNoise(ashlar*1.45);
				float rim=gritNoise(ashlar*vec3(14.,0.3,14.));
				diffuseColor.rgb*=mix(vec3(0.76,0.75,0.66),vec3(1.),smoothstep(-0.06,0.09,gap+0.068*(rim-0.61)));
				float wear=gap+0.025*(rim-0.5);
				diffuseColor.rgb*=1.-0.34*closeDetail*(1.-smoothstep(0.003,0.025,wear));
				float dirt=(1.-smoothstep(0.0,0.15,gap))*smoothstep(0.23,0.74,growing);
				diffuseColor.rgb*=mix(vec3(0.87+0.21*growing),vec3(0.74,0.77,0.63),dirt);
				diffuseColor.rgb*=(0.61+0.34*tint)*mix(0.81,1.,smoothstep(-0.33*fwidth(gap),0.018+0.62*fwidth(gap),gap));
			}
		`);
	};
	const pixels = new Uint8Array(256 * 128 * 4);
	for (let y = 0; y < 128; y++) {
		const course = Math.floor(y / 32);
		for (let x = 0; x < 256; x++) {
			const offset = (x + (course % 2) * 32) % 256;
			const mortar = y % 32 < 3 || offset % 64 < 3;
			const variation =
				9 * Math.sin(course * 141 + Math.floor(offset / 64) * 7.3) +
				5 * Math.sin(x * 117 + y * 59);
			const i = (x + y * 256) * 4;
			pixels[i] = (mortar ? 159 : 153) + variation;
			pixels[i + 1] = (mortar ? 148 : 98) + variation;
			pixels[i + 2] = (mortar ? 129 : 75) + variation;
			pixels[i + 3] = 255;
		}
	}
	const brickwork = new T.DataTexture(pixels, 256, 128);
	brickwork.generateMipmaps = true;
	brickwork.minFilter = T.LinearMipmapLinearFilter;
	brickwork.magFilter = T.LinearFilter;
	brickwork.needsUpdate = true;
	brickwork.colorSpace = T.SRGBColorSpace;
	brickwork.wrapS = brickwork.wrapT = T.RepeatWrapping;
	const brick = coursed(brickwork,0.88,0.3,true);

	// Half-lapped clay tiles, with narrow bed joints and a darker exposed tail.
	// Sixteen courses share the same pitch. Vary firing by tile and
	// broad patches of weathering independently of the staggered bond.
	const slates = new Uint8Array(512 * 256 * 4);
	for (let y = 0; y < 256; y++) {
		const row = Math.floor(y / 16);
		for (let x = 0; x < 512; x++) {
			const stagger = (x + 16 * (row % 2)) % 512;
			const joint = stagger % 32 === 0 || y % 16 === 0;
			const firing=Math.sin(83*row+53*Math.floor(stagger/32))*971;
			const stain=Math.sin(x*Math.PI/256+Math.sin(y*Math.PI/128))*Math.cos(y*Math.PI/64);
			const lap=y%16;
			const grain=Math.sin(43*x+79*y)*179;
			const tone = joint ? 33 : 71 + 24*(firing-Math.floor(firing)) + 2*stain+1.5*Math.sin(0.4*row+0.03*x)
				+ 9*(grain-Math.floor(grain)) + (lap<=2 ? 19 : 0) - 58*Math.exp((lap-16)*0.36);
			slates.set([tone * 1.34, tone * 0.94, tone * 0.76, 255], 4 * (y * 512 + x));
		}
	}
	const slateMap = new T.DataTexture(slates, 512, 256);
	slateMap.wrapS = slateMap.wrapT = T.RepeatWrapping;
	slateMap.anisotropy = 8;
	slateMap.generateMipmaps = true;
	slateMap.minFilter = T.LinearMipmapLinearFilter;
	slateMap.magFilter = T.LinearFilter;
	slateMap.colorSpace = T.SRGBColorSpace;
	slateMap.needsUpdate = true;
	slate.map = slateMap;

	function block(
		material: T.Material,
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		d: number
	) {
		const part = new T.Mesh(unit, material);
		part.position.set(x, y, z);
		part.scale.set(w, h, d);
		part.castShadow = part.receiveShadow = true;
		wing.add(part);
		return part;
	}
	const north = shell.north + masonryDepth;
	const corner = shell.east-masonryDepth;
	const outerRight = shell.west + masonryDepth;
	const outerSouth = shell.south - masonryDepth;
	// Brick backs onto the plaster shell; exposed jambs show the entire reveal.
	const facing = hytheStone();
	const skin = masonryDepth - 0.14, front = outerSouth + skin / 2;
	const breast = windowSill - 0.028, head = windowHead + 0.027, plate = wallPlate-storey;
	for (const window of studyWindows) {
		const frontWall = window.wall === 'south';
		const centre = frontWall ? window.x : window.z;
		const left = frontWall ? corner : front + skin / 2;
		const right = frontWall ? outerRight : north;
		function facade(start: number, end: number, low: number, high: number) {
			const mid = (start + end) / 2, span = end - start;
			block(facing, frontWall ? mid : outerRight - skin / 2, (low + high) / 2,
				frontWall ? front : mid, frontWall ? span : skin, high - low, frontWall ? skin : span);
		}
		facade(left, right, 0, breast);
		facade(left, centre - (window.width + 0.06) / 2, breast, head);
		facade(centre + (window.width + 0.06) / 2, right, breast, head);
		facade(left, right, head, plate);
		// Dressed jambs stand proud of the outer skin and stop at the
		// reveal, clear of the opening casements.
		for(const side of [-1,1]) {
			const along=centre+side*(window.width/2+0.094);
			const face=masonryDepth+0.038;
			block(stone,frontWall ? along : window.x+face,(head+breast)/2,
				frontWall ? window.z-face : along,frontWall ? 0.128 : 0.082,
				head-breast,frontWall ? 0.082 : 0.128);
		}
		for (const [y, projection, width, height, tilt] of [
			[windowSill - 0.094, 0.151, window.width + 0.39, 0.126, 0.034],
			[windowHead + 0.124, 0.112, window.width + 0.37, 0.19, 0],
		] as const) {
			const depth = masonryDepth + projection - 0.11;
			const outset = 0.11 + depth / 2;
			const stonework = block(stone, window.x + (frontWall ? 0 : outset), y,
				window.z - (frontWall ? outset : 0), frontWall ? width : depth, height,
				frontWall ? depth : width);
			if (frontWall) stonework.rotation.x = -tilt;
			else stonework.rotation.z = -tilt;
		}
	}
	const flags = stone.clone();
	flags.onBeforeCompile=stone.onBeforeCompile;
	flags.customProgramCacheKey=stone.customProgramCacheKey;
	flags.vertexColors=true;
	const iron = new T.MeshStandardMaterial({roughness:0.44,metalness:0.56,color: 0x454b44});
	const collars = new T.MeshStandardMaterial({color: 0x646557});
	// The exposed chase and condenser share the service wall's outdoor light.
	const serviceX = wingServiceWallX - 0.055, condenserZ = serviceLineZ + 0.28;
	const grille = new T.Mesh(new T.CircleGeometry(0.22, 48), iron);
	grille.name = 'Service garden condenser grille';
	grille.position.set(wingServiceWallX - 0.411, 0.64, condenserZ - 0.095);
	grille.rotation.y = -Math.PI / 2;
	wing.add(grille);
	const boxes: { matrix: T.Matrix4; colour: T.Color }[] = [];
	const piece = new T.Object3D();
	function casing(colour: number, x: number, y: number, z: number, w: number, h: number, d: number) {
		piece.position.set(x, y, z);
		piece.scale.set(w, h, d);
		piece.updateMatrix();
		boxes.push({ matrix: piece.matrix.clone(), colour: new T.Color(colour) });
	}
	casing(0x6f6354, wingServiceWallX - 0.0275, 2.18, serviceLineZ, 0.055, 0.044, 0.044);
	casing(0x6f6354, serviceX, 1.44, serviceLineZ, 0.044, 1.48, 0.044);
	casing(0x6f6354, serviceX - 0.0925, 0.70, serviceLineZ, 0.185, 0.044, 0.044);
	casing(0xd7d3c5, wingServiceWallX - 0.255, 0.64, condenserZ, 0.31, 0.56, 0.79);
	for (const offset of [-0.25, 0.25]) {
		casing(0x676964, wingServiceWallX - 0.22, 0.337, condenserZ + offset, 0.44, 0.046, 0.042);
		casing(0x676964, wingServiceWallX - 0.02, 0.43, condenserZ + offset, 0.04, 0.23, 0.042);
	}
	for (let i = -7; i <= 7; i++) {
		const dy = i * 0.028;
		casing(0x676964, grille.position.x - 0.004, grille.position.y + dy, grille.position.z,
			0.01, 0.009, 2 * Math.sqrt(0.22 ** 2 - dy ** 2));
	}
	const condenser = new T.InstancedMesh(unit, new T.MeshStandardMaterial(), boxes.length);
	boxes.forEach(({ matrix, colour }, i) => {
		condenser.setMatrixAt(i, matrix);
		condenser.setColorAt(i, colour);
	});
	condenser.castShadow = condenser.receiveShadow = true;
	wing.add(condenser);
	const stackHalfWidth = 0.315, stackHalfDepth = 0.27;
	// The chimney stack rises above the north-wall fireplace.
	const flaunching = 10.22-storey;
	const shaftTop=shell.ceiling+0.12;
	const stackHeight = flaunching - shaftTop, stackY = shaftTop + stackHeight / 2;
	for (const side of [-1, 1]) {
		const cheek = stackHalfWidth - flue.halfWidth, face = stackHalfDepth - flue.halfDepth;
		block(brick, flue.x + side * (flue.halfWidth + cheek / 2), stackY, flue.z,
			cheek, stackHeight, 2 * stackHalfDepth);
		block(brick, flue.x, stackY, flue.z + side * (flue.halfDepth + face / 2),
			2 * flue.halfWidth, stackHeight, face);
	}
	const crown = new T.Shape();
	crown.moveTo(-0.355, -0.31);
	crown.lineTo(0.355, -0.31);
	crown.lineTo(0.355, 0.31);
	crown.lineTo(-0.355, 0.31);
	crown.closePath();
	const bore = new T.Path();
	bore.absarc(0, 0, 0.085, 0, 2 * Math.PI, true);
	crown.holes.push(bore);
	const cap = new T.Mesh(new T.ExtrudeGeometry(crown, { depth: 0.11, bevelEnabled: false }), brick);
	cap.rotation.x = -Math.PI / 2;
	cap.position.set(flue.x, flaunching, flue.z);
	cap.castShadow = cap.receiveShadow = true;
	wing.add(cap);
	const pot = new T.Mesh(new T.LatheGeometry([
		new T.Vector2(0.131, -0.185), new T.Vector2(0.105, 0.15),
		new T.Vector2(0.12, 0.16), new T.Vector2(0.12, 0.185),
		new T.Vector2(0.085, 0.185), new T.Vector2(0.085, -0.185),
	], 24),
		new T.MeshStandardMaterial({ color: 0xa66246 }));
	pot.position.set(flue.x, flaunching + 0.11 + 0.185, flue.z);
	pot.castShadow = true;
	wing.add(pot);
	// Cull each facade independently through the study windows. Combining
	// perpendicular walls would give the masonry a bound enclosing the room.
	const elevations = { east: new T.Group(), west: new T.Group(), south: new T.Group(),
		north: new T.Group(), roof: new T.Group() };
	const bounds = new T.Box3();
	for (const part of [...wing.children]) {
		bounds.setFromObject(part);
		const elevation = bounds.max.x < shell.east ? elevations.east
			: bounds.min.x > shell.west ? elevations.west
			: bounds.max.z < shell.south ? elevations.south
			: bounds.min.z > shell.north ? elevations.north
			: bounds.min.y > shell.ceiling ? elevations.roof : undefined;
		elevation?.add(part);
	}
	for (const elevation of Object.values(elevations)) {
		batchRigidParts(elevation);
		wing.add(elevation);
	}
	wing.position.set(studySite.x,storey,studySite.z);
	wing.rotation.y=studyYaw;
	const steps = new T.Group();
	steps.name = 'Garden entrance';
	if(building===garden){
		const origin=fromEstate(0,0);
		steps.rotation.y=siteYaw;
		steps.position.set(origin.x,0,origin.z);
	}
	garden.add(steps);
	const paving: T.Mesh[] = [];
	const terraceStone=coursed(facing.map!,stoneRun,2.72,false,true);
	const mortarTop:number[]=[], mortarFaces:number[]=[];
	const base=-1.1, rise = -grade / risers;
	for (let i = 0; i < risers; i++) {
		const length = i === 0 ? landingDepth : tread;
		const start = i === 0 ? doorX : doorX + landingDepth + (i - 1) * tread;
		const top = -i * rise;
		const bed = top - 0.092;
		steps.add(block(terraceStone, start + length/2, (bed+base)/2, doorZ, length, bed-base, 1.68));
		// Each flag’s eased nose projects beyond its bed joint. Winter
		// damp hangs in the joints while boots hollow the centre of the tread.
		const cuts = [-0.853, i % 2 ? -0.247 : 0.132, 0.853];
		const depth = length + 0.019;
		function flagSurface(x:number,cross:number) {
			const walking=Math.exp(-(((cross+0.10)/0.47)**2));
			const weather=0.5+0.5*Math.sin(8.5*cross+3*i+Math.cos(17*x));
			return {weather,walking,wear:0.0024*weather+walking*0.009*T.MathUtils.smoothstep(x,-depth/2,depth/2)};
		}
		// Point the joint along the entire tread, including the projecting
		// nose. Its recessed mortar follows the worn top of the adjacent flags.
		const first=mortarTop.length/3;
		for(let col=0;col<=12;col++) {
			const x=depth*(col/12-0.5), nose=Math.max(0,0.009-(depth/2-Math.abs(x)));
			for(const side of [-1,1]) {
				const cross=cuts[1]!+side*0.012;
				mortarTop.push(start+depth/2+x,top-0.005-nose-flagSurface(x,cross).wear,doorZ+cross);
			}
			if(col) {
				const k=first+col*2;
				mortarFaces.push(k-2,k-1,k,k,k-1,k+1);
			}
		}
		for (let j = 1; j < cuts.length; j++) {
			const left = cuts[j-1]! + 0.0016, right = cuts[j]! - 0.0016;
			const width = right-left, mid = (left+right)/2;
			const geometry = new T.BoxGeometry(depth, 0.09, width, 12, 4, 18);
			const pos = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
			const normal = geometry.getAttribute('normal'), tint: number[] = [];
			const inner = new T.Vector3(), corner = new T.Vector3();
			for (let k=0; k<pos.count; k++) {
				let x=pos.getX(k), y=pos.getY(k), z=pos.getZ(k);
				inner.set(T.MathUtils.clamp(x, -depth/2+0.011, depth/2-0.011),
					T.MathUtils.clamp(y, -0.034,0.034), T.MathUtils.clamp(z,-width/2+0.011,width/2-0.011));
				corner.set(x,y,z).sub(inner).setLength(0.011).add(inner);
				x=corner.x; y=corner.y; z=corner.z;
				const cross = mid+z;
				const topFace = T.MathUtils.smoothstep(y, 0.014,0.043);
				const {weather,walking,wear}=flagSurface(x,cross);
				pos.setXYZ(k,x,y-topFace*wear,z);
				const end = Math.abs(normal.getX(k)) > 0.5, up = Math.abs(normal.getY(k)) > 0.5;
				uv.setXY(k,(end ? cross : x+start)*1.65+i*0.21,
					(up ? cross : y)*1.65+j*0.23);
				const shade = 0.65 + 0.20*topFace + 0.16*walking*topFace + 0.065*weather;
				tint.push(shade,shade*(0.97+0.03*walking),shade*0.95);
			}
			geometry.setAttribute('color', new T.Float32BufferAttribute(tint,3));
			geometry.computeVertexNormals();
			const flag = new T.Mesh(geometry,flags);
			flag.position.set(start+depth/2,top-0.045,doorZ+mid);
			flag.castShadow=flag.receiveShadow=true;
			steps.add(flag);
			paving.push(flag);
		}
	}
	const joints=new T.BufferGeometry();
	joints.setAttribute('position',new T.Float32BufferAttribute(mortarTop,3));
	joints.setIndex(mortarFaces);
	joints.computeVertexNormals();
	const mortar=new T.Mesh(joints,new T.MeshStandardMaterial({color:0x817d6b}));
	mortar.name='Pointed joints between entrance flags';
	mortar.receiveShadow=true;
	steps.add(mortar);
	paving.push(mortar);
	const lowerX = doorX+landingDepth+(risers-1)*tread-0.12;
	const upperX = doorX+landingDepth-0.12, railZ = doorZ-0.77;
	const high = 0.86, low = high-(risers-1)*rise;
	const rails = new T.Group();
	steps.add(rails);
	function roundIron(x:number, y:number, radius:number, length:number, material:T.Material) {
		const post = new T.Mesh(new T.CylinderGeometry(radius,radius,length,16),material);
		post.position.set(x,y,railZ);
		post.castShadow=post.receiveShadow=true;
		rails.add(post);
	}
	for (const i of [0,risers-1]) {
		const x = upperX + i*tread, ground = -i*rise;
		roundIron(x,ground+0.426,0.018,0.85,iron);
		roundIron(x,ground+0.005,0.039,0.014,collars);
		roundIron(x,ground+0.022,0.027,0.022,iron);
		roundIron(x,ground+0.817,0.024,0.021,collars);
	}
	// A smith bends the ends back towards the stair. The horizontal grip
	// extends over the landing before it returns, leaving no sharp cut end.
	const bends = [[upperX-0.26,high-0.058],[upperX-0.268,high-0.027],
		[upperX-0.243,high],[upperX-0.18,high+0.004],[upperX-0.03,high+0.004],
		[upperX+0.025,high-0.012],[lowerX-0.037,low+0.022],[lowerX+0.012,low],
		[lowerX+0.069,low-0.002],[lowerX+0.093,low-0.024],[lowerX+0.085,low-0.052]];
	const handrail = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(
		bends.map(([x,y])=>new T.Vector3(x,y,railZ))),64,0.022,12,false),iron);
	iron.shadowSide=T.DoubleSide;
	handrail.castShadow=handrail.receiveShadow=true;
	rails.add(handrail);
	batchRigidParts(rails);
	// Keep a level route from the orchard steps around the projecting
	// bay to the east hall window. The steps use garden coordinates and
	// the threshold follows the house axes.
	const terrace=new T.Shape();
	terrace.moveTo(doorX,doorZ-0.90);
	terrace.lineTo(doorX-4.66,doorZ-0.90);
	for(const east of [terraceWindow+1.28,terraceWindow-1.52]) {
		const site=libraryPoint(east,gardenFront-0.02);
		const threshold=onEstate(site.x,site.z);
		terrace.lineTo(threshold.x,threshold.z);
	}
	terrace.lineTo(doorX,doorZ+3.70);
	terrace.closePath();
	// Set the exterior flags 18 mm below the oak threshold where the
	// oblique terrace passes underneath the projecting hall bay.
	for(const [material,depth,top] of [[terraceStone,1.01,-0.09],[stone,0.072,-0.018]] as const) {
		const geometry=new T.ExtrudeGeometry(terrace,{depth,bevelEnabled:false});
		geometry.rotateX(Math.PI/2);
		const slab=new T.Mesh(geometry,material);
		slab.position.y=top;
		slab.receiveShadow=true;
		steps.add(slab);
		paving.push(slab);
	}
	const interior=buildCountryHouse(building, { wallPaper, bathroomPlate, walnut, slate, stone, joinery, iron, facing, brick },ground,bake);
	const studyMouth=new T.Vector3(flue.x,flaunching+.11+.37,flue.z);
	interior.flueMouths.set('Study',studyMouth.applyQuaternion(wing.quaternion).add(wing.position));
	paving.push(interior.doorsteps);
	return {paving,interior};
}
