import { lampMapSize, lampRange, patchSize } from './lightmap-codec.js';
import { sphereTransfer } from './sphere-transfer.js';
import { lampRadius, sphereIrradianceGLSL } from './luminous-sphere.js';
import { atticBeds, bedsidePattern, bedsidePatterns, nightstandTop } from './bedside-lamps.js';
import { caustics, reed } from './reed-optics.js';
import { estateLamps } from './estate-lanterns.js';
import { electricFittings } from './period-bulbs.js';
import { Box3, Vector3, DataTexture, FloatType, LinearFilter, RGBAFormat } from 'three';
import { occupiedFloors, floorBase, loft, secondFloor, pantryScreen, wallPlate, washroomPlans, attic, backStair, bath, tower, hallAperture, type HouseWindow, toStudy, studySite, hallChimney, hallBay, hallBayArch, hallBayGlazingInset, hallBayPlanes, hallWidth, openCourt, yardStore, passage, libraryScreen, libraryPartition, readingTable, wingWidth, courtLevel, drawingTeaTable, westStack, axis, gardenFront, firstFloor, groundFloor, houseOrigin, storey } from './country-house-plan.js';

// The lamp positions drive both the visible pendants and the pool of
// light below each one. Repeated runs share a single lighting calculation.
export function pendantRun(name:string,width:number,depth:number) {
	if(name==='Study' || openCourt(name)) return;
	const ceiling=secondFloor.rooms.some(([room])=>room===name) ? loft.height : yardStore(name) ? 2.93-courtLevel : name==='Hall' ? wallPlate-.18 : name==='Stair' ? 5.71 :
		name==='Stair gallery' || name==='Book passage' ? 2.53 :
		name==='Landing' ? 2.59 : name==='Back stair' ? 4.89 :
		firstFloor.rooms.some(([room,west])=>room===name && west>=hallWidth) ? 2.645 :
		['Guest room','Dressing room','East bedroom','Nursery','Night nursery','Bedroom lobby','Bedroom washroom'].includes(name) ? 2.59 : 2.95;
	if(name==='Kitchen') return {ceiling,height:2.16,x:5,z:3.15,count:2,along:true,span:3.42};
	const along=width>=depth;
	const span=along ? width : depth;
	const count=Math.max(1,Math.round(span/5.1));
	const x=name==='Back stair' ? backStair.east-backStair.west-1.61 : name==='Hall' ? width-2.17 : width/2;
	const z=name==='Back stair' ? 1.71 : name==='Hall' ? 4.04 : name==='Landing' ? 2.84 : depth/2;
	const height=ceiling-(name==='Back stair' ? 0.19 : name==='Hall' ? .43 : name==='Stair' ? 0.46 : ceiling<2.75 ? 0.18 : 0.52);
	return {ceiling,height,x,z,count:name==='Hall' || name==='Back stair' ? 1 : count,along,span};
}

// Centres of the two opal globes, relative to the dressing mirror backing.
export const mirrorLamps=[-.33,.33].map(x=>({x,y:1.75,z:-.21}));
export const dressingMirrorInset=.37;

export const hearthLamp={span:1.27,height:1.6,projection:0.09};
export const hearthMount={inset:0.67,diningCentre:5.9,westScale:0.67,westHeight:0.97};
// The lantern hangs high against the third tier of windows in the gallery
// photograph. Its light and the table underneath share one survey axis.
export const bayTable={east:axis,north:gardenFront-1,span:2.16,depth:1.12,top:.76,
	chairAlong:.58,chairAcross:.81,endChair:1.38};
export const bayDrop={east:bayTable.east,north:bayTable.north,height:3.78};
export const bayBulbs=[-1,1].map(side=>({
	east:bayDrop.east+side*.103,height:bayDrop.height+.108,north:bayDrop.north,
}));
const bayBracketWall=hallBayArch.orielFace+hallBayArch.depth+.011;
export const bayBrackets=[-1,1].map(side=>{
	// The stone stair screen projects past the west arch jamb.
	const back=bayBracketWall+(side<0 ? .31 : 0);
	return {east:axis+side*(3+hallBayArch.intrados)/2,back,north:back+.24,height:1.93};
});
export const dresserCentre=3.32;
export const dresserLights=[-0.96,0.96] as const;

// Dimensions of the linen frustum, measured from the filament to each rim.
export const tableShade={height:.28,diameter:.41,topRatio:.31,bottomRatio:.5,centre:1.235};
const rimCosine=(ratio:number)=>tableShade.height/2/Math.hypot(tableShade.height/2,tableShade.diameter*ratio);
const upperRim=rimCosine(tableShade.topRatio),lowerRim=rimCosine(tableShade.bottomRatio);
// Through the linen the catalogue transmission applies. A ray through an
// open rim sees the bare bulb. Blend over the finite width of the filament.
const rimBlur=.045;
export function tableLampPower(upwardCosine:number) {
	const rim=upwardCosine>0 ? upperRim : lowerRim;
	const t=Math.min(1,Math.max(0,(Math.abs(upwardCosine)-rim+rimBlur)/(2*rimBlur)));
	const {intensity,transmission}=electricFittings.table;
	return intensity*(1+(1/transmission-1)*t*t*(3-2*t));
}

export function tableLamps(name:string,width:number,depth:number):readonly (readonly [number,number])[] {
	const bed=atticBeds.get(name);
	if(bed) return [-1,1].map(side=>[bed.x+side*(bed.width/2+.34),depth-.51] as const);
	switch(name) {
		case 'Drawing room':return [[width/2+1.56,westStack.north+1.65],[2.1,3.11]];
		case 'Hall':return [[.49,3.88],[width-.92,5.39]];
		case 'Library':return [[width/2,readingTable+0.395]];
		case 'Book passage':return [[1.16,depth/2-0.68]];
		case 'Corridor':return [[26.2-wingWidth,0.65]];
		case 'Pantry lobby':return [[33.91-pantryScreen,0.65]];
		case 'Landing':return [[28.9,0.65],[33.91,0.65]];
		case 'Nursery':return [1.282,3.118,4.982,6.818].map(x=>[x,depth-1.44] as const);
		case 'Guest room':
		case 'East bedroom':return [[width/2-1.32-.16,depth-1.55+.15],[width/2+1.32,depth-1.55]];
		default:return [];
	}
}

// Guarded lamps beside the ladder and the top stair. Positions denote
// the centre of the glass, in survey coordinates.
export const roofLamps=[
	{east:tower.east-1.30,north:tower.north+2.04,height:attic.floor+1.26,angle:-Math.PI*0.82},
	{east:tower.east-attic.width/2+0.13,north:attic.north-0.82,height:attic.floor+1.26,angle:-Math.PI/2},
] as const;
export const backStairLight=[backStair.east-backStair.west-0.36,2.81,4.02] as const;
// Globe centres relative to the stair room. The lower bracket sits on
// the fixed partition beside the first flight, clear of the boot press.
export const stairLights=[
	[.32,2.91,4.88,'west'],
	[2.64,4.58,passage-gardenFront-.33,'north'],
	[.32,2.415,2.65,'west'],
] as const;
export function stairBracketReach(x:number,z:number,wall:'west'|'north') {
	const plasterFace=.07;
	return (wall==='west' ? x : passage-gardenFront-z)-plasterFace;
}

// Feed Three's area-light BRDF from the window belonging to the surface.
function chamberApertures(windows:ReadonlyMap<string,HouseWindow[]>, roomSources:readonly number[], rooms:readonly number[][]) {
	// Two apertures per quarter-metre cell.
	// Each storey occupies one block of rows.
	const cols=256,rows=128;
	// Store aperture indices in the floor plan. Adjacent cells reuse the
	// same full-precision window transform from the end of the texture.
	const cells=new Float32Array(cols*rows*occupiedFloors.length*4);
	const apertures:number[]=[];
	const spans=new Map<HouseWindow,number[]>();
	for(const [floor,plan] of occupiedFloors.entries()) for(const [room,w,s,e,n] of plan.rooms) {
		const slots=[...(windows.get(room) ?? [])];
		if(room==='Hall') slots.push(hallAperture);
		slots.sort((a,b)=>b[3]-a[3]);
		for(const [slot,window] of slots.slice(0,2).entries()) {
			const [east,y,north,area,width,along,sign]=window;
			const records=spans.get(window) ?? [];
			records.push((cells.length+apertures.length+4)/4);
			spans.set(window,records);
			const location=toStudy(houseOrigin.x+north,houseOrigin.z+east);
			const index=apertures.length/8+1;
			apertures.push(location.x,y-storey,location.z,area/width/2,along ? sign*width/2 : 0,0,along ? 0 : sign*width/2,1);
			for(let level=floor;level<=(room==='Hall' ? 1 : floor);level++)
				for(let row=Math.max(0,Math.round((room==='Hall' ? gardenFront-3 : s)*4));row<Math.min(rows,Math.round(n*4));row++)
					for(let col=Math.max(0,Math.round(w*4));col<Math.min(cols,Math.round(e*4));col++) {
						if(row<Math.round(s*4) && Math.abs((col+0.5)/4-axis)>3) continue;
						cells[4*((row+level*rows)*cols+col)+slot]=index;
					}
		}
	}
	// Store the candidate range as well as the windows. On a boundary
	// the shader tests the candidates against their exact plan dimensions.
	let maxCandidates=0;
	for(const [index,room] of rooms.entries()) {
		const [west,south,east,north,bottom,top,,hall]=room;
		for(let floor=0;floor<occupiedFloors.length;floor++) {
			if((floor>0 && top!<=floorBase(floor)) || bottom!>=floorBase(floor+1)) continue;
			const firstRow=Math.max(0,Math.floor(4*(hall===1 ? gardenFront-3 : south!)));
			for(let row=firstRow;row<Math.min(rows,Math.ceil(4*north!));row++)
				for(let col=Math.max(0,Math.floor(4*west!));col<Math.min(cols,Math.ceil(4*east!));col++){
					const cell=4*((row+floor*rows)*cols+col);
					if(!cells[cell+2]) cells[cell+2]=index+1;
					cells[cell+3]=index+1;
					maxCandidates=Math.max(maxCandidates,index+2-cells[cell+2]!);
				}
		}
	}
	const sourceRow=rows*occupiedFloors.length+Math.ceil(apertures.length/(cols*4));
	const height=sourceRow+Math.ceil(roomSources.length/(cols*4));
	const data=new Float32Array(cols*height*4);
	data.set(cells);
	data.set(apertures,cells.length);
	data.set(roomSources,sourceRow*cols*4);
	const texture=new DataTexture(data,cols,height,RGBAFormat,FloatType);
	texture.needsUpdate=true;
	return {texture,sourceRow,maxCandidates,spans};
}

// Plan-space segment from a receiver to a light. Only the two solid
// returns obstruct it; the central doorway and space above stay open.
const screenShadow = `
float libraryTransmission(vec3 p,vec3 delta,float limit,float spread) {
	float across=${(passage+libraryScreen).toFixed(3)}-p.z;
	if(abs(delta.z)<.00001) return 1.;
	float t=across/delta.z;
	if(t<=0. || t>=limit) return 1.;
	vec3 hit=p+t*delta;
	float side=abs(hit.x-${wingWidth/2});
	float edge=min(min(side-${libraryPartition.halfPassage},${wingWidth/2}-side),${libraryPartition.height}-hit.y);
	float blur=max(.004,t*spread);
	return 1.-smoothstep(-blur,blur,edge);
}
`;
export const locateAperture=`#if NUM_RECT_AREA_LIGHTS > 0
	void locateAperture(inout RectAreaLight source,int slot,vec3 position,vec3 worldNormal){
		vec3 world=cameraPosition+(vec4(position,0.)*viewMatrix).xyz;
		vec3 p=vec3(${studySite.z-houseOrigin.z}-world.x,world.y+${storey},world.z+(${studySite.x-houseOrigin.x}));
		// Sample on the room side of a boundary. At the upper floor the
		// interpolated world Y can round to either side of the storey.
		p+=0.012*vec3(-worldNormal.x,worldNormal.y,worldNormal.z);
		ivec2 cell=ivec2(floor(p.xz*4.));
		if(any(lessThan(cell,ivec2(0))) || any(greaterThanEqual(cell,ivec2(256,128)))) {source.color=vec3(0.);return;}
		cell.y+=(p.y>=${attic.floor} ? 256 : p.y>=${storey} ? 128 : 0);
		int index=int(texelFetch(houseApertures,cell,0)[slot])-1;
		if(index<0){source.color=vec3(0.);return;}
		ivec2 uv=ivec2((index*2)%256,${128*occupiedFloors.length}+index/128);
		vec4 origin=texelFetch(houseApertures,uv,0),span=texelFetch(houseApertures,uv+ivec2(1,0),0);
		source.position=(viewMatrix*vec4(origin.xyz,1.)).xyz;
		source.halfWidth=mat3(viewMatrix)*span.xyz*max(span.w,.0001);
		source.color*=roomExposure;
		if(inLibrary) {
			vec3 delta=origin.xyz-world;
			source.color*=libraryTransmission(p,vec3(-delta.x,delta.y,delta.z),1.,max(length(span.xyz)*span.w,origin.w));
		}
		if(span.w<=0.) source.color=vec3(0.);
		source.halfHeight=mat3(viewMatrix)*vec3(0.,origin.w,0.);
	}
	#endif\n`;

// Equal azimuth sectors on three elevation rings, closed by a zenith sample.
// Survey X is the reverse of the study's X. Each weight integrates a band
// of uniform sky radiance over its solid angle.
const elevations = [10, 40, 70, 90];
export const skyDirections = elevations.flatMap((degrees, ring) => {
	const elevation = degrees * Math.PI / 180;
	const count = degrees === 90 ? 1 : 8;
	const lower = ring ? (degrees + elevations[ring-1]!) / 2 : 0;
	const upper = degrees === 90 ? 90 : (degrees + elevations[ring+1]!) / 2;
	const weight = 2 * (Math.sin(upper*Math.PI/180) - Math.sin(lower*Math.PI/180)) / count;
	return Array.from({length:count}, (_,sector) => {
		const bearing = 2*Math.PI*sector/count;
		return {sun:[Math.cos(elevation)*Math.cos(bearing),Math.sin(elevation),Math.cos(elevation)*Math.sin(bearing)],
			weight, id:-3-ring*8-sector};
	});
});

export function beamWeights(x:number, y:number, z:number, weights:Float64Array) {
	weights.fill(0);
	if(y<=0) return;
	const degrees=Math.asin(Math.min(1,y))*180/Math.PI;
	const sector=(Math.atan2(z,x)*4/Math.PI+8)%8;
	const index=Math.floor(sector), fraction=sector-index;
	const ring=degrees<40 ? 0 : degrees<70 ? 1 : 2;
	const blend=Math.max(0,(degrees-elevations[ring]!)/(elevations[ring+1]!-elevations[ring]!));
	for(const level of [ring,ring+1]) {
		const strength=level===ring ? 1-blend : blend;
		if(level===3) weights[24]=strength;
		else {
			weights[level*8+index]=strength*(1-fraction);
			weights[level*8+(index+1)%8]=strength*fraction;
		}
	}
}

export const diffuseGrid={west:-12,south:-12,bottom:-4,width:80,depth:52,
	height:Math.max(16,Math.ceil(tower.deck+tower.radius+5))};
// Wall receivers are sampled in two dimensions at 12.5 mm pitch. The same
// plan places each lightmap in the baker and in the fragment shader.
export const stairWallScale=80;
const stairWallInset=.07;
export const stairWalls=groundFloor.rooms.filter(([name])=>name==='Stair' || name==='Back stair')
	.flatMap(([room,w,s,e,n])=>[0,1,2,3].map(side=>{
		const alongZ=side<2, sign=side%2===0 ? 1 : -1;
		const line=[w,e,s,n][side]!+sign*stairWallInset;
		const start=alongZ ? s : w;
		return {room,alongZ,sign,line,start,width:Math.ceil(((alongZ ? n : e)-start)*stairWallScale),
			height:Math.ceil(6.1*stairWallScale)};
	}));
// Centre horizontal charts on each table fitting in the survey frame.
// One monochrome unit-light pass per chart, coloured and switched at runtime.
export const tableScale = 4 * stairWallScale;
export const tableChartWidth = 2 * tableScale;
export const tableChartHeight = Math.round(1.2 * tableScale);
export const tableCharts = occupiedFloors.flatMap((floor, level) =>
	floor.rooms.flatMap(([name,w,s,e,n]) =>
		tableLamps(name,e-w,n-s).map(([x,z]) => ({
			centre: [w+x, floorBase(level)+nightstandTop+.003, s+z],
			width: tableChartWidth, height: tableChartHeight, scale:tableScale,
		}))));
// The shared projected shadows precede the optional Cycles surface detail.
export function surfaceOffset(atlas:Int32Array) {
	const end=atlas.length-diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth;
	const length=atlas[end-2]!;
	if(atlas[end-1]!==-202616 || !(length>0 && length+2<end))
		throw Error('Invalid lighting atlas');
	return end-2-length;
}

// Adjacent probes on the same slice can use the GPU's bilinear filter.
const sliceColumns=Math.floor(1024/diffuseGrid.width);
export const diffuseSliceRows=Math.ceil(diffuseGrid.depth/sliceColumns)*diffuseGrid.height;
export function diffuseTexel(cell:number,firstRow:number) {
	const x=cell%diffuseGrid.width,yz=Math.floor(cell/diffuseGrid.width);
	const y=yz%diffuseGrid.height,z=Math.floor(yz/diffuseGrid.height);
	return x+(z%sliceColumns)*diffuseGrid.width+
		1024*(firstRow+y+Math.floor(z/sliceColumns)*diffuseGrid.height);
}

// A page has at most 32,768 key/value pairs. Two pairs per RGBA
// texel require 16 rows, plus three for the address directory.
export const receiverRows=19;
export function diffuseTransportShader(packedRow:number,installed:boolean,filtered=false,streamed=false) {
	return `
	uniform highp sampler2D houseApertures;
	${streamed ? `uniform vec3 receiverMin,receiverMax;
	uniform highp ivec4 receiverLamps;
	` : ''}
	float receiverRadiance(int lamp,vec3 surface,vec3 normal){
		${streamed ? `if((receiverLamps[(lamp>>5)&3] & (1<<(lamp&31)))==0) return -1.;
		if(any(lessThan(surface,receiverMin)) || any(greaterThan(surface,receiverMax))) return -1.;
		ivec3 grid=ivec3(floor(surface*80.+.0005));
		ivec3 cell=ivec3(floor(vec3(grid)/80.));
		ivec3 local=grid-80*cell;
		vec3 a=abs(normal);
		int axis=a.x>=max(a.y,a.z)?0:(a.y>=a.z?1:2);
		int face=axis*2+(normal[axis]<0.?1:0);
		int key=local.x+80*(local.y+80*(local.z+80*face));
		int bucket=(cell.x*73+cell.y*157+cell.z*307+lamp*53)&511;
		int header=textureSize(houseApertures,0).y-2;
		for(int i=0;i<512;i++){
			int col=2*((bucket+i)&511);
			ivec4 record=ivec4(texelFetch(houseApertures,ivec2(col,header),0));
			if(record.w==0) break;
			if(record.w!=lamp+1 || any(notEqual(record.xyz,cell))) continue;
			ivec4 page=ivec4(texelFetch(houseApertures,ivec2(col+1,header),0));
			if(key<page.x || key>page.y) continue;
			// A curved face can cross a voxel corner without its sample
			// landing there. Search one step along the face normal only.
			int stepKey=axis==0?1:(axis==1?80:6400);
			int first=fract(surface[axis]*80.)<.5 ? -1 : 1;
			for(int j=0;j<3;j++){
				int offset=j==0 ? 0 : (j==1 ? first : -first);
				if(local[axis]+offset<0 || local[axis]+offset>=80) continue;
				int wanted=key+offset*stepKey;
				// indexReceiverPage packs the starting sample and count for each block.
				int block=wanted>>8;
				int base=page.z+((page.w+2047)>>11);
				vec4 ranges=texelFetch(houseApertures,ivec2((block>>2)&1023,base+(block>>12)),0);
				int span=int(ranges[block&3]);
				int lo=span>>9,hi=lo+(span&511);
				while(lo<hi){
					int mid=((lo+hi)>>2)<<1;
					vec4 pair=texelFetch(houseApertures,ivec2((mid>>1)&1023,page.z+(mid>>11)),0);
					if(pair.x==float(wanted)) return pair.y;
					if(mid+1<page.w && pair.z==float(wanted)) return pair.w;
					if(pair.x<float(wanted)) lo=mid+2;
					else hi=mid;
				}
			}
			break;
		}` : ''}
		return -1.;
	}
	float shadowRecord(int i){
		return texelFetch(houseApertures,ivec2((i/4)%1024,${packedRow}+i/4096),0)[i%4];
	}
	// The tail stores aperture exposure and the current sum of all baked
	// diffuse paths. Both vary slowly enough for metre-spaced probes.
	// Radiance and inverse depth use the same adaptive triangle layout.
	vec3 shadowTriangle(int base,int width,vec2 uv,out vec3 weights,out vec2 corner,out vec2 edge,out float spacing){
		const int side=${patchSize};
		ivec2 tile=ivec2(uv)/side;
		int k=base+2*(tile.y*((width+side-1)/side)+tile.x);
		spacing=shadowRecord(k+1);
		vec2 local=(uv-vec2(tile*side))/spacing;
		int pitch=side/int(spacing)+1;
		int first=base+int(shadowRecord(k))+int(local.x)+pitch*int(local.y);
		vec2 f=fract(local);
		corner=uv-f*spacing;
		edge=f.x>=f.y ? vec2(spacing,0.) : vec2(0.,spacing);
		weights=vec3(1.-max(f.x,f.y),abs(f.x-f.y),min(f.x,f.y));
		return vec3(shadowRecord(first),shadowRecord(first+(f.x>=f.y ? 1 : pitch)),shadowRecord(first+pitch+1));
	}
	vec3 lampRay(vec2 pixel){
		vec2 uv=(pixel+.5)*(2./${lampMapSize}.)-1.;
		vec3 ray=vec3(uv,1.-abs(uv.x)-abs(uv.y));
		if(ray.z<0.) ray.xy=(1.-abs(uv.yx))*sign(uv);
		return ray;
	}
	${streamed ? `float surfaceVisibility(int row,ivec2 pixel,float distanceToLamp){
		int k=clamp(pixel.y,0,1023)*2048+(pixel.x&2047);
		float packedSample=texelFetch(houseApertures,ivec2((k/4)%1024,row+k/4096),0)[k%4];
		vec2 hit=unpackHalf2x16(floatBitsToUint(packedSample));
		// No hit, or a moving object in front of the baked receiver.
		if(hit.y<=0. || hit.y>distanceToLamp+.025+.004*distanceToLamp) return 1.;
		// Occluded points cannot inherit the light on the foreground blocker.
		return hit.y<distanceToLamp-.025-.004*distanceToLamp ? 0. : hit.x;
	}` : ''}
	float fixtureVisibility(int lamp,vec3 ray,vec3 normal){
		${installed ? `float distanceToLamp=length(ray);
		if(distanceToLamp<.035) return 1.;
		${streamed ? `int row=int(texelFetch(houseApertures,ivec2(lamp/4,textureSize(houseApertures,0).y-1),0)[lamp%4]);
		if(row>0){
			// Cycles panorama, longitude zero along X, north pole along Z.
			float longitude=dot(ray.xy,ray.xy)>0. ? atan(ray.y,ray.x) : 0.;
			vec2 st=vec2(.5-longitude/6.28318530718,.5+asin(clamp(ray.z/distanceToLamp,-1.,1.))/3.14159265359);
			vec2 at=st*vec2(2048.,1024.)-.5;
			ivec2 pixel=ivec2(floor(at));
			vec2 t=fract(at);
			// Compare before filtering to preserve thin blockers.
			return mix(mix(surfaceVisibility(row,pixel,distanceToLamp),
				surfaceVisibility(row,pixel+ivec2(1,0),distanceToLamp),t.x),
				mix(surfaceVisibility(row,pixel+ivec2(0,1),distanceToLamp),
				surfaceVisibility(row,pixel+ivec2(1),distanceToLamp),t.x),t.y);
		}` : ''}

		vec3 oct=ray/dot(abs(ray),vec3(1.));
		vec2 dir=oct.z>=0. ? oct.xy : (1.-abs(oct.yx))*mix(vec2(-1.),vec2(1.),greaterThanEqual(oct.xy,vec2(0.)));
		vec2 uv=clamp((dir*.5+.5)*${lampMapSize}.-.5,vec2(0.),vec2(${lampMapSize-1}.));
		vec3 w;
		vec2 corner,edge;
		float spacing;
		int base=int(shadowRecord(lamp));
		if(base==0) return 0.;
		vec3 inv=shadowTriangle(base,${lampMapSize},uv,w,corner,edge,spacing);
		// Coarsening certifies an affine blocker across the entire tile.
		// Reconstruct it first to avoid smearing a hard edge over a large tile.
		float bias=.006+.005*distanceToLamp;
		if(spacing>1.){
			float depth=length(lampRay(uv))/dot(inv,w);
			return step(min(distanceToLamp-bias,${lampRange*.995}),depth);
		}
		// Compare the plane through the receiver to each blocker before
		// interpolation, so silhouettes never blend two unrelated depths.
		vec3 a=lampRay(corner),b=lampRay(corner+edge),c=lampRay(corner+spacing);
		vec3 depths=vec3(length(a),length(b),length(c))/inv;
		float plane=dot(ray,normal);
		vec3 projected=(normal*mat3(a,b,c))*sign(plane)/inv;
		vec3 gap=mix(depths-distanceToLamp,projected-abs(plane),greaterThan(projected,vec3(0.)));
		vec3 lit=max(step(vec3(${lampRange*.995}),depths),step(vec3(-bias),gap));
		// Snap floating-point residue at exact sample centres.
		float visibility=dot(w,lit);
		return visibility<.0001 ? 0. : visibility>.9999 ? 1. : visibility;` : 'return 1.;'}
	}
	vec4 roomTransport(vec3 p){
		${installed ? `vec3 local=p-vec3(${diffuseGrid.west}.,${diffuseGrid.bottom}.,${diffuseGrid.south}.);
		if(any(lessThan(local,vec3(0.))) || any(greaterThanEqual(local,vec3(${diffuseGrid.width}.,${diffuseGrid.height}.,${diffuseGrid.depth}.)))) return vec4(0.,0.,0.,1.);
		vec3 at=clamp(local-.5,vec3(0.),vec3(${diffuseGrid.width-1}.,${diffuseGrid.height-1}.,${diffuseGrid.depth-1}.));
		${filtered ? `vec2 xy=at.xy+.5;
		int z=int(floor(at.z)),next=min(z+1,${diffuseGrid.depth-1});
		ivec2 tile=ivec2(${diffuseGrid.width},${diffuseGrid.height});
		vec2 size=vec2(textureSize(houseApertures,0)),origin=vec2(0.,${packedRow-diffuseSliceRows}.);
		vec2 uv0=(origin+xy+vec2(ivec2(z%${sliceColumns},z/${sliceColumns})*tile))/size;
		vec2 uv1=(origin+xy+vec2(ivec2(next%${sliceColumns},next/${sliceColumns})*tile))/size;
		return mix(textureLod(houseApertures,uv0,0.),textureLod(houseApertures,uv1,0.),fract(at.z));` : `ivec3 a=ivec3(floor(at)),b=min(a+1,ivec3(${diffuseGrid.width-1},${diffuseGrid.height-1},${diffuseGrid.depth-1}));
		vec3 f=fract(at);
		vec4 result=vec4(0.);
		for(int i=0;i<8;i++){
			bvec3 high=notEqual(ivec3(i)&ivec3(1,2,4),ivec3(0));
			ivec3 cell=min(a+ivec3(i&1,(i>>1)&1,(i>>2)&1),b);
			vec3 w=mix(1.-f,f,high);
			ivec2 texel=ivec2(cell.x+(cell.z%${sliceColumns})*${diffuseGrid.width},
				${packedRow-diffuseSliceRows}+cell.y+(cell.z/${sliceColumns})*${diffuseGrid.height});
			result+=w.x*w.y*w.z*texelFetch(houseApertures,texel,0);
		}
		return result;`}` : 'return vec4(0.,0.,0.,1.);'}
	}
	`;
}

// Only the receiving room's shader reads its fixed lamps. Bound that
// domain, including the projecting hall bay, in the viewer's coordinates.
// Leave sources shared across rooms (fire, sky and exterior lamps) unbounded.
export function lampDomains(rooms:readonly number[][],primary:number,extra:number) {
	const bounds=new Map<number,Box3>();
	for(const [index,r] of rooms.entries()) {
		const low=toStudy(houseOrigin.x+r[1]!-(r[7]===1 ? 3 : 0),houseOrigin.z+r[2]!);
		const high=toStudy(houseOrigin.x+r[3]!,houseOrigin.z+r[0]!);
		const box=new Box3(new Vector3(low.x,r[4]!-storey,low.z),
			new Vector3(high.x,r[5]!-storey,high.z)).expandByScalar(.5);
		bounds.set(primary+index,box);
		for(let i=r[14]!;i<r[15]!;i++) bounds.set(extra+i,box);
	}
	return bounds;
}

export function chamberLight(windows:ReadonlyMap<string,HouseWindow[]>,depths?:Int32Array,filtered=false,maxHeight=0) {
	const f=(value:number)=>value.toFixed(4);
	const [ladderLamp,passageLamp]=roofLamps.map(({east,height,north})=>
		`vec3(${f(east)},${f(height)},${f(north)})`);
	const rooms:number[][]=[];
	const windowRecords=new Map<HouseWindow,{record:number;room:number;weight:number}[]>();
	const fractions=new Map<HouseWindow,number>();
	const roomClear:number[]=[];
	const windowData:number[]=[];
	const fixtureData:number[]=[];
	const lampFixtures=new Map<string,number>();

	const roomCircuits=new Map<string,{index:number;fixedEnd:number}>();
	let hallBeam='0.';
	for(const [level,plan] of occupiedFloors.entries()) for(const [name,w,s,e,n] of plan.rooms) {
		// Both fitted washrooms are appended from their inset plans below.
		if(level && (name==='Stair' || name==='Lavatory')) continue;
		const run=pendantRun(name,e-w,n-s);
		if(!run) continue;
		const {x,z,height,span,along,count}=run;
		const baseHeight=yardStore(name) ? courtLevel : floorBase(level);
		const high=level===2 ? attic.floor+loft.height : name==='Hall' || name==='Stair' || name==='Back stair' ? 6.1 : floorBase(level+1);
		const pitch=span/count;
		const firstOffset=(pitch-span)/2;
		// Distance to plaster returns controls diffuse occlusion. Tall rooms
		// and stairwells share a continuous volume across both storeys.
		const firstEast=w+x+(along ? firstOffset : 0), firstNorth=s+z+(along ? 0 : firstOffset);
		// The five-sided bay projects three metres beyond the façade.
		const hall=name==='Hall';
		const sources=hall ? [hallAperture,...(windows.get(name) ?? [])] : windows.get(name) ?? [];
		// Project the principal tabletop into the sun patch. Keep diffuse
		// shadows underneath when the window is out of direct sunlight.
		const table=name==='Library' ? [(w+e)/2,s+readingTable,2.18,1.22] :
			name==='Dining room' ? [(w+e)/2,(n+s)/2,1.32,4.3] :
			name==='Drawing room' ? [drawingTeaTable.east,drawingTeaTable.north,drawingTeaTable.width,drawingTeaTable.depth] :
			name==='Kitchen' ? [w+5,s+3.15,3.42,1.07] : undefined;
		const firstWindow=windowData.length/8;
		const totalArea=sources.reduce((sum,window)=>sum+window[3],0);
		roomClear.push(1);
		for(const window of sources) {
			const [east,h,north,area,width,alongX,sign]=window;
			const entries=windowRecords.get(window) ?? [];
			entries.push({record:windowData.length/4,room:rooms.length,weight:area/totalArea});
			windowRecords.set(window,entries);
			windowData.push(east,h,north,area,width,area/width,alongX ? 1 : 0,sign);
		}
		// Resolve the five projecting lights separately for direct sunlight.
		const facets=(ray:string)=>hall ? hallBay.slice(1).map(([x,z],i)=>{
			const [a,b]=hallBay[i]!;
			const width=Math.hypot(x-a,z-b);
			const normal=hallBayPlanes[i]!;
			const centreX=axis+(a+x)/2+normal.east*hallBayGlazingInset;
			const centreZ=gardenFront+(b+z)/2+normal.north*hallBayGlazingInset;
			return `bayLight(vec3(${f(centreX)},3.14,${f(centreZ)})-p,${ray},vec2(${f((x-a)/width)},${f((z-b)/width)}),${f(width*0.5-0.16)})`;
		}) : [];
		if(hall) hallBeam=facets('sun').join('+') || '0.';
		const firstFixture=fixtureData.length/4;
		for(let i=1;i<count;i++) fixtureData.push(firstEast+(along ? i*pitch : 0),
			baseHeight+height,firstNorth+(along ? 0 : i*pitch),4);
		if(name==='Lavatory') for(const lamp of mirrorLamps)
			fixtureData.push(e-.48+.35+lamp.z,baseHeight+lamp.y,(s+n)/2-lamp.x,5);
		if(name==='Dressing room') {
			for(const lamp of mirrorLamps)
				fixtureData.push((w+e)/2+lamp.x,baseHeight+lamp.y,n-dressingMirrorInset+lamp.z,5);
		}
		if(hall) {
			for(const bulb of bayBulbs) fixtureData.push(bulb.east,bulb.height,bulb.north,7);
			for(const {east,height,north} of bayBrackets) fixtureData.push(east,height,north,2);
		}
		if(name==='Kitchen') for(const dx of dresserLights)
			fixtureData.push(e-0.42,1.634,s+dresserCentre-dx,0);
		if(name==='Stair' || name==='Back stair') for(const [u,y,v] of name==='Stair' ? stairLights : [backStairLight])
			fixtureData.push(w+u,y,s+v,1);
		if(name==='Drawing room' || name==='Dining room') for(const side of [-1,1]) {
			const west=name==='Drawing room';
			fixtureData.push(west ? w+hearthMount.inset+hearthLamp.projection : e-hearthMount.inset-hearthLamp.projection,
				hearthLamp.height*(west ? hearthMount.westHeight : 1),
				s+(west ? westStack.north : hearthMount.diningCentre)+side*hearthLamp.span*(west ? hearthMount.westScale : 1),2);
		}
		roomCircuits.set(level+'/'+name,{index:rooms.length,fixedEnd:fixtureData.length/4});
		const bedside=bedsidePattern(name);
		for(const [index,[u,v]] of tableLamps(name,e-w,n-s).entries()) {
			lampFixtures.set(name+index,fixtureData.length/4);
			fixtureData.push(w+u,baseHeight+(bedside ? nightstandTop+bedsidePatterns[bedside].filament : tableShade.centre),s+v,bedside==='fairyLight' ? 5 : name==='Book passage' ? 3 : 6);
		}
		rooms.push([w,s,e,n,baseHeight,high,(name==='Hall' || name==='Stair' ? electricFittings.hall : electricFittings.opal).intensity,hall ? 1 : name==='Back stair' ? -3 : name==='Dining room' ? -1 : name==='Drawing room' || name==='East bedroom' ? -2 : 0,
			firstEast,baseHeight+height,firstNorth,1,
			firstWindow,windowData.length/8,firstFixture,fixtureData.length/4,
			...(table ? [table[0]!,table[1]!,table[2]!/2,table[3]!/2] : [0,0,0,0])]);
	}
	for(const {plan,height,floorHeight,pendant,brackets,window} of [washroomPlans.lavatory,washroomPlans.bathroom]) {
		const mid=(plan.south+plan.north)/2;
		const first=fixtureData.length/4;
		const firstWindow=windowData.length/8;
		const opening=windows.get(plan===washroomPlans.bathroom.plan ? 'Bath Room' : 'Lavatory')
			?.find(([,y])=>Math.abs(y-(window.sill+window.head)/2)<.001);
		roomClear.push(opening ? 1 : 0);
		if(opening) {
			const [east,y,north,area,width,along,sign]=opening;
			windowRecords.set(opening,[{record:windowData.length/4,room:rooms.length,weight:1}]);
			windowData.push(east,y,north,area,width,area/width,along,sign);
		}
		for(const [x,y,z] of brackets) fixtureData.push(axis-x,floorHeight+y,mid+z,5);
		roomCircuits.set(plan===washroomPlans.bathroom.plan ? '2/Bath Room' : '1/Lavatory',
			{index:rooms.length,fixedEnd:fixtureData.length/4});
		rooms.push([plan.west,plan.south,plan.east,plan.north,floorHeight-.04,floorHeight+height+.04,
			electricFittings.opal.intensity,-4,axis-pendant[0],floorHeight+pendant[1],mid+pendant[2],opening ? 1 : 0,
			firstWindow,windowData.length/8,first,fixtureData.length/4,0,0,0,0]);
	}
	const roofOffset=estateLamps.length;
	const primaryOffset=roofOffset+roofLamps.length;
	const extraOffset=primaryOffset+rooms.length;
	const sources=[
		...estateLamps.map(p=>[p.z-houseOrigin.z,p.y,p.x-houseOrigin.x]),
		...roofLamps.map(p=>[p.east,p.height,p.north]),
		...rooms.map(room=>room.slice(8,11)),
	];
	for(let i=0;i<fixtureData.length;i+=4) sources.push(fixtureData.slice(i,i+3));
	const firstRoom=(windowData.length+fixtureData.length)/4;
	const {texture:layout,sourceRow,maxCandidates,spans}=chamberApertures(windows,[...windowData,...fixtureData,...rooms.flat(),...caustics,...sphereTransfer],rooms);
	const depthRow=layout.image.height+(depths ? diffuseSliceRows : 0);
	const meshBase=depths ? surfaceOffset(depths) : 0;
	let texture=layout;
	if(depths) {
		const width=1024, base=depthRow+Math.ceil(depths.length/(width*4));
		const receiverSlots=Math.max(0,Math.min(128,Math.floor((maxHeight-base-2)/(receiverRows*2))));
		const slots=Math.max(0,Math.min(6,Math.floor((maxHeight-base-2-receiverRows*receiverSlots)/512)));
		const height=base+((slots || receiverSlots) ? 2+512*slots+receiverRows*receiverSlots : 0);
		const packed=new Float32Array(width*height*4);
		const stride=layout.image.width*4;
		for(let row=0;row<layout.image.height;row++)
			packed.set(layout.image.data!.subarray(row*stride,(row+1)*stride),row*width*4);
		const offset=width*depthRow*4;
		packed.set(new Float32Array(depths.buffer,depths.byteOffset,depths.length),offset);
		texture=new DataTexture(packed,width,height,RGBAFormat,FloatType);
		texture.userData={depthRow,meshBase,slots,base,receiverSlots,lampDomains:lampDomains(rooms,primaryOffset,extraOffset),receiverBase:base+512*slots,
			receiverLamps:new Int32Array(4),receiverMin:new Float32Array(3).fill(1e6),receiverMax:new Float32Array(3).fill(-1e6)};
		if(filtered) texture.magFilter=texture.minFilter=LinearFilter;
		texture.needsUpdate=true;
		layout.dispose();
	}
	const wallLookups=depths ? stairWalls.map((wall,chart)=>{
		const room=groundFloor.rooms.find(([name])=>name===wall.room)!;
		const index=rooms.findIndex(r=>r[0]===room[1] && r[1]===room[2] && r[4]===0);
		const axis=wall.alongZ ? 'x' : 'z',run=wall.alongZ ? 'z' : 'x';
		return `if(record==${firstRoom+5*index} && n.${axis}*${f(wall.sign)}>.99 &&
			abs(surface.${axis}-(${f(wall.line)}))<.015){
			offset=${4*chart};
			size=ivec2(${wall.width},${wall.height});
			metres=vec2(surface.${run}-(${f(wall.start)}),surface.y);
		}`;
	}).join(' else ') : '';
	const libraryIndex=rooms.findIndex(r=>r[0]===0 && r[1]===passage && r[4]===0);
	const tableOffsets=depths ? [...lampFixtures.values()].map((fixture,index)=>
		`if(index==${fixture}) return ${4*stairWalls.length+index};`
	).join('\n') : '';
	const evaluateRoom=`
			vec4 transport=roomTransport(p);
			wallLight=stairWallLight(record,p-n*.022,n);
			float principalDirect=power>0. ? receiverRadiance(${primaryOffset}+(record-${firstRoom})/5,surface,face) : -1.;
			if(principalDirect>=0.) wallLight.x=principalDirect*shadingRatio(d,face,n);
			// A sphere entirely behind the tangent plane cannot contribute
			// diffuse or specular light. Preserve the grazing band and any
			// separately baked wall/receiver radiance.
			float principalVisibility=power>0. && dot(d,n)>=-${f(lampRadius.hall)} ? fixtureVisibility(${primaryOffset}+(record-${firstRoom})/5,-d,n) : 0.;
			addHighlight(d,power*principalVisibility);


			vec2 edge=min(p.xz-roomBounds.xy,roomBounds.zw-p.xz);
			if(isHall) edge.y=min(12.-p.z,p.z-${f(gardenFront-3)});
			float inset=min(edge.x+abs(n.x),edge.y+abs(n.z));
			float contact=min(inset,min(base,top-p.y)+abs(n.y));
			occlusion=mix(0.48,0.67,smoothstep(1.9,2.6,base));
			occlusion=mix(occlusion,1.,smoothstep(0.,0.48,contact));
			bool lit=sun.y>0. && dot(n,sun)>0.;
			roomSkyFraction=pendant.w;
			reededAperture=volume.w==-4.;
			inLibrary=record==${firstRoom+5*libraryIndex};
			for(int i=firstWindow;i<endWindow;i++){
				vec4 aperture=sourceData(2*i), opening=sourceData(2*i+1);
				vec3 delta=aperture.xyz-p;
				float skyVisibility=inLibrary ? libraryTransmission(p,delta,1.,max(opening.x*abs(opening.w),opening.y)*.5) : 1.;
				wash+=skyVisibility*windowLight(delta,n,aperture.w);
				if(n.y>0.55 && aperture.w>0.) wash+=skyVisibility*n.y*skyPatch(delta,opening.x*abs(opening.w),opening.y,opening.z>0.);
				if(lit && !(isHall && i==firstWindow)) {
					bool alongX=opening.z>0.;
					float clear=throughGlass(delta,sun,opening.xy,alongX,opening.w);
					if(inLibrary && clear>0.) clear*=libraryTransmission(p,sun,alongX ? delta.z/sun.z : delta.x/sun.x,.00465);
					if(reededAperture && opening.w>0. && sun.z>.015 && delta.z>0.) {
						vec2 optics=reedTransmission(delta,sun);
						// Three-point quadrature of the fan, evaluated against the
						// actual curtain gap, jambs and leading.
						vec3 offset=vec3(1.73205*optics.y*delta.z,0.,0.);
						clear=optics.x*(4.*clear+throughGlass(delta-offset,sun,opening.xy,true,opening.w)
							+throughGlass(delta+offset,sun,opening.xy,true,opening.w))/6.;
					}
					beam+=clear;
				}
			}
			if(lit && isHall) beam+=${hallBeam};
			if(tableTop.z>0. && base<0.09 && n.y>0.9) {
				vec2 gap=abs(p.xz-tableTop.xy+sun.xz*0.75/max(0.12,sun.y))-tableTop.zw;
				float shadow=1.-smoothstep(-0.06,0.14,max(gap.x,gap.y));
				beam*=1.-shadow;
				// Skylight and electric light have their own paths to the floor.
			}
			wash*=transport.a;
			beam*=transport.a;
			roomExposure=transport.a;
			vec3 light=transport.rgb+(${depths ? 'wallLight.x>=0. ? vec3(1.,.65,.35)*power*3.14159265*wallLight.x : ' : ''}principalVisibility*pool(d,n,isHall ? ${f(lampRadius.hall)} : ${f(lampRadius.pendant)},power));
			for(int i=firstFixture;i<endFixture;i++){
				vec4 fixture=sourceData(${windowData.length/4}+i);

				if(fixture.w<0.) continue;
				vec3 delta=fixture.xyz-p;
				float radiance=receiverRadiance(${extraOffset}+i,surface,face);
				${depths ? `if(fixture.w==0. || fixture.w==3. || fixture.w==5. || fixture.w==6.){
					float fine=tableRadiance(i,p-.022*n,n,fixture.xyz,volume.x);
					if(fine>=0.) radiance=fine;
				}` : ''}
				// Preserve integrated grazing radiance even behind the tangent
				// plane. A projected lookup is needed only for the fallback
				// or a front-facing specular response.
				float cosine=dot(delta,n);
				if(radiance<0. && (fixture.w!=1. && fixture.w!=2. || wallLight.y<0.) &&
					cosine<-${f(Math.max(...Object.values(lampRadius)))}) continue;
				float specularPower=fixture.w==6. || fixture.w==3. ? tableLampPower(delta) : fixture.w==7. ? ${f(electricFittings.lanternBulb.intensity)} : fixture.w==4. ? power : fixture.w==5. ? ${f(electricFittings.basin.intensity)} : fixture.w==2. ? ${f(electricFittings.bracket.intensity)} : 0.;
				bool glossy=specularPower>0. && cosine>0.;
				float visibility=radiance<0. || glossy ? fixtureVisibility(${extraOffset}+i,-delta,n) : 0.;
				if(glossy) addHighlight(delta,specularPower*visibility);
				if(radiance>=0.){
					float intensity=fixture.w==4. ? power :
						fixture.w==7. ? ${f(electricFittings.lanternBulb.intensity)} :
						fixture.w==5. ? ${f(electricFittings.basin.intensity)} :
						(fixture.w==1. || fixture.w==2.) ? ${f(electricFittings.bracket.intensity)} :
						fixture.w==0. ? ${f(electricFittings.table.intensity)}*(.17+.83*smoothstep(.04,.34,abs(delta.y))) : tableLampPower(delta);
					vec3 tint=(fixture.w==1. || fixture.w==2.) ? vec3(1.,.56,.21) :
						(fixture.w==0. || fixture.w==3. || fixture.w==6.) ? vec3(1.,.61,.28) : vec3(1.,.65,.35);
					light+=tint*intensity*3.14159265*radiance*shadingRatio(delta,face,n);
					continue;
				}
				if(fixture.w==4.) {
					light+=visibility*pool(delta,n,${f(lampRadius.pendant)},power);
				} else if(fixture.w==7.) {
					light+=visibility*pool(delta,n,${f(lampRadius.bayBulb)},${f(electricFittings.lanternBulb.intensity)});
				} else if(fixture.w==5.) {
					light+=visibility*pool(delta,n,${f(lampRadius.basin)},${f(electricFittings.basin.intensity)});
				} else if(fixture.w==1. || fixture.w==2.) {
					light+=${depths ? `wallLight.y>=0. ? vec3(1.,.56,.21)*${f(electricFittings.bracket.intensity)}*3.14159265*wallLight[i-firstFixture+1] : ` : ''}visibility*sconce(delta,n);
				} else {
					float power=fixture.w==0. ? ${f(electricFittings.table.intensity)}*(.17+.83*smoothstep(.04,.34,abs(delta.y))) : tableLampPower(delta);
					light+=visibility*taskLight(delta,n,power);
				}
			}
			if(volume.w == -3.) {
				float along=p.z-${f(backStair.south+1.68)};
				float pitchHeight=${f(backStair.loft)}-along*${f(backStair.loft/(backStair.steps*backStair.going))};
				float flight=smoothstep(-.17,.03,along)*(1.-smoothstep(${f((backStair.steps-1)*backStair.going)},${f(backStair.steps*backStair.going)},along));
				float alongWall=1.-smoothstep(.02,.40,abs(p.x-${f(backStair.east-.15)}));
				float stringContact=flight*alongWall*(1.-smoothstep(.025,.42,abs(p.y-pitchHeight)));
				occlusion*=1.-.50*stringContact;
				wash*=1.-.43*stringContact;
			}
			if(volume.w == -1.) {
				float depth=roomBounds.z-${f(hearthMount.inset)}-p.x;
				float across=abs(p.z-roomBounds.y-${f(hearthMount.diningCentre)});
				// The canopy and bressummer screen the sky from the fireback.
				float hood=(1.-smoothstep(.55,.79,across))*(1.-smoothstep(.71,.87,depth))
					*smoothstep(.06,.65,base)*(1.-smoothstep(.735,.752,base));
				float shelf=(1.-smoothstep(1.86,2.10,across))*(1.-smoothstep(.60,.81,depth))
					*smoothstep(1.68,2.12,base)*(1.-smoothstep(2.12,2.18,base));
				hearthShade=1.-.67*max(hood,shelf);
				occlusion*=hearthShade;
			}
			if(isHall){float nearBay=1.-smoothstep(3.6,9.6,p.z);
			// Occlusion in the reveals below the gallery, shelf and hearth.
			vec2 fireplace=p.xz-vec2(${f(hallChimney.east)},${f(hallChimney.north-1.94)});
			float within=1.-smoothstep(1.16,1.54,abs(fireplace.x));
			float recess=within*smoothstep(-0.62,0.04,fireplace.y);
			float crown=smoothstep(2.32,2.95,base)*(1.-step(3.18,base));
			float shelf=smoothstep(1.12,1.56,base)*(1.-step(1.62,base));
			wash*=1.-recess*(0.44*crown+0.38*shelf);
			occlusion*=1.-recess*(0.42*crown+0.36*shelf+0.39*(1.-smoothstep(0.,0.32,base)));
			// The stone cheeks intercept diffuse light on the two returns.
			float reveal=smoothstep(2.32,2.96,abs(p.x-18.))*(1.-smoothstep(4.6,5.12,p.z));
			// The pier and arch soffit see less sky than the open glass.
			float soffit=(1.-smoothstep(.2,.7,abs(p.z-${f(gardenFront)})))*max(-n.y,0.);
			float recessShade=max(reveal,soffit);
			wash*=mix(0.28,.88,nearBay)*(1.-0.67*recessShade);
			occlusion*=1.-0.49*recessShade;
			occlusion*=0.76+0.24*smoothstep(0.,0.6,wash+beam);
			occlusion*=0.62+0.38*nearBay;
			if(base<0.09 && p.z<7. && n.y>0.9) {
				// Stone mullions and the table intercept sunlight entering the bay.
				vec2 feet=p.xz-vec2(${f(bayTable.east)},${f(bayTable.north)});
				vec2 radii=vec2(${f(bayTable.span/2)},${f(bayTable.depth/2)});
				vec2 onTable=feet+sun.xz*${f(bayTable.top)}/max(0.1,sun.y);
				float margin=(length(onTable/radii)-1.)*radii.y;
				beam*=smoothstep(-0.048,0.072,margin);
				// The table also masks a solid angle of skylight directly below it.
				occlusion*=0.54+0.46*smoothstep(.32,1.24,length(feet/radii));
				vec2 seatPair=vec2(${f(bayTable.chairAlong)},${f(bayTable.chairAcross)});
				vec2 endSeat=vec2(${f(bayTable.endChair)},0.);
				vec2 projected=abs(feet+sun.xz*.47/max(.1,sun.y));
				vec2 side=abs(projected-seatPair),end=abs(projected-endSeat);
				beam*=smoothstep(.17,.25,min(max(side.x,side.y),max(end.x,end.y)));
				float underSeat=min(length(abs(feet)-seatPair),length(abs(feet)-endSeat));
				occlusion*=.53+.47*smoothstep(.10,.46,underSeat);
			}
			wash+=0.21*nearBay;
			}
			return max(light,vec3(1.e-8));`;

	const shader=`
	${screenShadow}
	bool inLibrary=false;
	bool reededAperture=false;
	vec3 localHighlights;
	vec3 localNormal,localView,localClearcoat;
	PhysicalMaterial localFinish;
	void addHighlight(vec3 delta,float intensity) {
		if(intensity<=0.) return;
		IncidentLight fixture;
		fixture.direction=normalize(mat3(viewMatrix)*vec3(-delta.x,delta.y,delta.z));
		fixture.color=vec3(1.,0.74,0.48)*intensity/(0.18+dot(delta,delta));
		fixture.visible=true;
		ReflectedLight highlight=ReflectedLight(vec3(0.),vec3(0.),vec3(0.),vec3(0.));
		RE_Direct_Physical(fixture,-vViewPosition,localNormal,localView,localClearcoat,localFinish,highlight);
		localHighlights+=highlight.directSpecular;
	}
	vec4 wallLight;
	${depths ? `
	// Rebaking changes the addresses, but not the shader program.
	uniform highp int houseMeshBase;
	float shadowPlane(int plane,int width,vec2 uv){
		vec3 weights;
		vec2 corner,edge;
		float spacing;
		int offset=int(shadowRecord(houseMeshBase+plane));
		if(offset==0) return -1.;
		vec3 values=shadowTriangle(houseMeshBase+offset,width,uv,weights,corner,edge,spacing);
		return max(0.,dot(values,weights));
	}
	vec4 sampleStairWall(int offset,ivec2 size,vec2 metres){
		vec2 uv=clamp(metres*${stairWallScale}.-.5,vec2(0.),vec2(size-1));
		return vec4(shadowPlane(offset,size.x,uv),shadowPlane(offset+1,size.x,uv),
			shadowPlane(offset+2,size.x,uv),shadowPlane(offset+3,size.x,uv));
	}
	` : ''}
	vec4 stairWallLight(int record,vec3 surface,vec3 n){
		${depths ? `int offset=-1;
		ivec2 size=ivec2(0);
		vec2 metres=vec2(0.);
		${wallLookups}
		if(offset>=0) return sampleStairWall(offset,size,metres);` : ''}
		return vec4(-1.);
	}
	${depths ? `int tableOffset(int index){
		${tableOffsets}
		return -1;
	}
	float tableRadiance(int index,vec3 surface,vec3 n,vec3 lamp,float floorHeight){
		if(n.y<.98 || abs(surface.y-floorHeight-${f(nightstandTop)})>.005) return -1.;
		ivec2 size=ivec2(${tableChartWidth},${tableChartHeight});
		vec2 uv=(surface.xz-lamp.xz)*${tableScale}.+.5*vec2(size)-.5;
		if(any(lessThan(uv,vec2(0.))) || any(greaterThanEqual(uv,vec2(size-1)))) return -1.;
		int offset=tableOffset(index);
		if(offset<0) return -1.;
		return shadowPlane(offset,size.x,uv);
	}` : ''}




	uniform float roofPower;
	bool hallInterior; bool roofInterior; bool furnishedInterior;
	float hearthShade; float roomSkyFraction; float roomExposure;
	vec4 sourceData(int index){return texelFetch(houseApertures,ivec2(index%256,${sourceRow}+index/256),0);}
	vec4 reedRow(int b,int e,int r,float t) {
		int first=${firstRoom+5*rooms.length}+(e*${reed.bearings}+b)*${reed.ranges}+r;
		return mix(sourceData(first),sourceData(first+1),t);
	}
	vec2 reedTransmission(vec3 delta,vec3 sun) {
		float bearing=atan(abs(sun.x),sun.z), elevation=asin(clamp(sun.y,0.,1.));
		vec3 grid=vec3(bearing*${(reed.bearings-1)/(.49*Math.PI)},elevation*${(reed.elevations-1)/(.49*Math.PI)},
			sqrt(clamp(delta.z/${reed.maxDistance},0.,1.))*${reed.ranges-1}.);
		grid=min(grid,vec3(${reed.bearings-1}.,${reed.elevations-1}.,${reed.ranges-1}.));
		ivec3 k=min(ivec3(grid),ivec3(${reed.bearings-2},${reed.elevations-2},${reed.ranges-2}));
		vec3 t=grid-vec3(k);
		vec4 cs=mix(mix(reedRow(k.x,k.y,k.z,t.z),reedRow(k.x+1,k.y,k.z,t.z),t.x),
			mix(reedRow(k.x,k.y+1,k.z,t.z),reedRow(k.x+1,k.y+1,k.z,t.z),t.x),t.y);
		float phase=(delta.z*sun.x/sun.z-delta.x+${washroomPlans.bathroom.window.width/2})/${reed.pitch};
		float visibility=1.-smoothstep(.18,.5,fwidth(phase));
		return vec2(cs.x+visibility*(cos(6.2831853*phase)*cs.y-sign(sun.x)*sin(6.2831853*phase)*cs.z),cs.w);
	}
	float tableLampPower(vec3 toLamp) {
		float up=-toLamp.y*inversesqrt(max(dot(toLamp,toLamp),1.e-8));
		float rim=up>0. ? ${f(upperRim)} : ${f(lowerRim)};
		float opening=smoothstep(rim-${f(rimBlur)},rim+${f(rimBlur)},abs(up));
		return mix(${f(tableLampPower(0))},${f(tableLampPower(1))},opening);
	}
	float bayLight(vec3 d,vec3 sun,vec2 tangent,float halfWidth) {
		vec2 outward=vec2(tangent.y,-tangent.x);
		float incidence=dot(sun.xz,outward);
		if(incidence<0.015) return 0.;
		float t=dot(d.xz,outward)/incidence;
		if(t<=0.) return 0.;
		vec3 hit=t*sun-d;
		float x=abs(dot(tangent,hit.xz));
		float y=abs(hit.y);
		float clear=min(min(x-.063,halfWidth-x),min(2.33-y,abs(mod(y+0.585,1.17)-0.585)-.045));
		float blur=0.019+0.011*t;
		return smoothstep(-blur,blur,clear);
	}
	float throughGlass(vec3 d,vec3 sun,vec2 size,bool alongX,float facing) {
		float incidence=alongX?sun.z:sun.x;
		if(incidence*sign(facing)<0.015) return 0.;
		float t=(alongX?d.z:d.x)/incidence;
		if(t<=0.) return 0.;
		vec3 hit=t*sun-d;
		vec2 uv=vec2(alongX?hit.x:hit.z,hit.y);
		vec2 edge=0.5*vec2(size.x*abs(facing),size.y)-abs(uv);
		float blur=0.009+0.006*t;
		float pitch=size.x/max(1.,floor(size.x/0.62+0.5));
		float bar=abs(mod(uv.x+size.x*0.5+pitch*0.5,pitch)-pitch*0.5);
		float clear=min(min(edge.x,edge.y),min(bar-0.047,abs(uv.y-size.y*0.19)-0.04));
		return smoothstep(-blur,blur,clear);
	}
	float skyPatch(vec3 d,float width,float height,bool alongX) {
		float run=abs(alongX?d.z:d.x),across=abs(alongX?d.x:d.z);
		float spread=0.14+0.23*run;
		float side=1.-smoothstep(0.5*width-spread,0.5*width+spread,across);
		float head=1.-smoothstep(0.12,0.42+spread,abs(run*0.68-d.y)-height*0.5);
		return side*head*1.28/(1.+0.098*run*run);
	}
	float windowLight(vec3 d,vec3 n,float area) {
		float range=dot(d,d);
		float cosine=max(0.,dot(n,d)*inversesqrt(range+0.18));
		return area*(0.29+cosine*3.13)/max(range+area*0.57,.000001);
	}
	${sphereIrradianceGLSL(firstRoom+rooms.length*5+caustics.length/4)}
	vec3 sconce(vec3 d,vec3 n) {
		return vec3(1.,0.56,0.21)*${f(electricFittings.bracket.intensity)}*sphereIrradiance(d,n,${f(lampRadius.bracket)});
	}
	vec3 taskLight(vec3 d,vec3 n,float power) {
		return vec3(1.,0.61,0.28)*power*sphereIrradiance(d,n,${f(lampRadius.table)});
	}
	vec3 pool(vec3 d,vec3 n,float radius,float power) {
		return vec3(1.,0.65,0.35)*power*sphereIrradiance(d,n,radius);
	}
	// Cycles sampled the geometric face. Restore smooth shading on
	// turned wood and ceramic without brightening grazing silhouettes.
	float shadingRatio(vec3 toLamp,vec3 face,vec3 smoothNormal){
		vec3 l=normalize(toLamp);
		float c=dot(face,l);
		return mix(1.,max(0.,dot(smoothNormal,l))/max(c,.1),smoothstep(.1,.35,c));
	}
	vec3 roomLight(vec3 site,vec3 n,vec3 sun,out float beam,out float occlusion,out float wash) {
		inLibrary=false; hearthShade=1.;
		hallInterior=false; roofInterior=false; furnishedInterior=false;

		localHighlights=vec3(0.);
		beam=0.;
		wash=0.; roomSkyFraction=1.; roomExposure=1.;
		occlusion=1.;
		vec3 surface=vec3(site.z - ${f(houseOrigin.z)},site.y,site.x - ${f(houseOrigin.x)});
		vec3 p=surface+n*.022;
		vec3 face=normalize(cross(dFdx(surface),dFdy(surface)));
		if(dot(face,n)<0.) face=-face;
		if(p.y>=${f(attic.floor-0.03)} && p.y<${f(tower.deck-0.04)}) {
			bool drum=length(p.xz-vec2(${f(tower.east)},${f(tower.north)}))<${f(tower.radius-0.10)};
			bool passage=abs(p.x-${f(tower.east)})<${f(attic.width/2+0.04)} && p.z>${f(tower.north)} && p.z<${f(bath.south)} && p.y<${f(attic.floor+attic.headroom+0.04)};
			if(drum || passage) {
				roofInterior=true;
				vec3 d=(drum ? ${ladderLamp} : ${passageLamp})-p;
				float visibility=roofPower*fixtureVisibility(drum ? ${roofOffset} : ${roofOffset+1},-d,n);
				addHighlight(d,visibility*${f(electricFittings.bracket.intensity)});
				occlusion=.68+.32*smoothstep(0.,.4,p.y-${f(attic.floor)}+abs(n.y));
				float direct=receiverRadiance(drum ? ${roofOffset} : ${roofOffset+1},surface,face);
				return roomTransport(p).rgb+(direct>=0. ? roofPower*vec3(1.,.56,.21)*${f(electricFittings.bracket.intensity)}*3.14159265*direct : visibility*sconce(d,n))*(.24+.76*smoothstep(-.15,.19,d.y));
			}
		}
		if(p.x<0. || p.x>64. || p.z<0. || p.z>31. || p.y<${f(courtLevel)} || p.y>${f(washroomPlans.bathroom.floorHeight+washroomPlans.bathroom.height+.04)}) return vec3(0.);
		ivec2 cell=ivec2(floor(p.xz*4.));
		if(any(greaterThanEqual(cell,ivec2(256,128)))) return vec3(0.);
		cell.y+=p.y>=${attic.floor} ? 256 : p.y>=${storey} ? 128 : 0;
		ivec2 candidates=ivec2(texelFetch(houseApertures,cell,0).ba);
		if(candidates.x==0)return vec3(0.);
		vec4 roomBounds,volume;
		int record=-1;
		for(int offset=0;offset<${maxCandidates};offset++) {
			int id=candidates.x-1+offset;
			if(id>=candidates.y) break;
			int k=${firstRoom}+5*id;
			roomBounds=sourceData(k);
			volume=sourceData(k+1);
			bool bay=volume.w>0. && p.z<${f(gardenFront)} && ${hallBayPlanes.map(({east,north,offset})=>
				`dot(p.xz,vec2(${f(east)},${f(north)}))>=${f(offset)}`).join(' && ')};
			if((bay || (all(greaterThanEqual(p.xz,roomBounds.xy)) && all(lessThan(p.xz,roomBounds.zw)))) &&
				p.y>=volume.x && p.y<volume.y){record=k;break;}
		}
		if(record<0)return vec3(0.);

		float base=p.y-volume.x,top=volume.y,power=volume.z;

		bool isHall=volume.w>0.;
		hallInterior=isHall; furnishedInterior=volume.w <= -2.;
		vec4 pendant=sourceData(record+2),tableTop=sourceData(record+4);
		vec3 d=pendant.xyz-p;
		ivec4 ranges=ivec4(sourceData(record+3));
		int firstWindow=ranges.x,endWindow=ranges.y,firstFixture=ranges.z,endFixture=ranges.w;
		${evaluateRoom}
	}`;
	// Both the analytic sun patch and Three's window area lights use the
	// moving gap. Upload only its texels; the large fixture bake is fixed.
	function write(texel:number,value:number,channel=3) {
		const index=4*(Math.floor(texel/256)*texture.image.width+texel%256);
		texture.image.data![index+channel]=value;
		texture.addUpdateRange(index,4);
	}
	const sourcePower=new Float32Array(sources.length).fill(1);
	function setLampPower(key:string,on:boolean) {
		const index=lampFixtures.get(key);
		if(index===undefined) throw new Error('Unknown portable lamp '+key);
		sourcePower[extraOffset+index]=Number(on);
		write(sourceRow*256+windowData.length/4+index,on ? fixtureData[index*4+3]! : -1);
		texture.needsUpdate=true;
	}
	function setRoomPower(key:string,on:boolean) {
		const circuit=roomCircuits.get(key);
		if(!circuit) throw new Error('Unknown room circuit '+key);
		const room=rooms[circuit.index]!;
		write(sourceRow*256+firstRoom+5*circuit.index+1,on ? room[6]! : 0,2);
		sourcePower[primaryOffset+circuit.index]=Number(on);
		for(let i=room[14]!;i<circuit.fixedEnd;i++) sourcePower[extraOffset+i]=Number(on);
		for(let i=room[14]!;i<circuit.fixedEnd;i++)
			write(sourceRow*256+windowData.length/4+i,on ? fixtureData[4*i+3]! : -1);
		texture.needsUpdate=true;
	}
	function setOpening(window:HouseWindow,fraction:number) {
		const previous=fractions.get(window) ?? 1;
		if(fraction===previous) return;
		fractions.set(window,fraction);
		for(const {record,room,weight} of windowRecords.get(window) ?? []) {
			write(sourceRow*256+record,window[3]*fraction);
			write(sourceRow*256+record+1,window[6]*fraction);
			roomClear[room]=roomClear[room]!+(fraction-previous)*weight;
			write(sourceRow*256+firstRoom+5*room+2,Math.min(1,Math.max(0,roomClear[room]!)));
		}
		for(const record of spans.get(window) ?? []) write(record,fraction);
		texture.needsUpdate=true;
	}
	return {shader,texture,depthRow,sourcePower,sources,rooms,lampFixtures,windowData,fixtureData,setOpening,setLampPower,setRoomPower,roomCircuits,primaryOffset,extraOffset, roomDataOffset: 4*(sourceRow*texture.image.width+firstRoom)};
}
