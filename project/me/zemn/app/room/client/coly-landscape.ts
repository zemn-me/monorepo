import { trackX } from './train-motion.js';
import * as T from 'three';
import { houseOrigin, hallWidth, serviceEnd } from './country-house-plan.js';
import { fromEstate } from './estate-site.js';
import { laidThorn } from './laid-thorn.js';
import { groundMeshSurface } from './garden-path.js';
import { seededRandom } from '#root/ts/math/random/seeded.js';

import { banks, coverData, coverHalfSpan, coverWidth, ranges, relief } from '#root/project/me/zemn/app/room/terrain/farway-relief.js';

const distances = [48,57,66,76,86,98,111,124,138];
const landCover = Uint8Array.from(atob(coverData), c=>c.charCodeAt(0));
function convertRange(range:number,from:number[],to:number[]) {
	let i=0;
	while(i<from.length-2 && range>from[i+1]!) i++;
	if(range<from[0]!) return range*to[0]!/from[0]!;
	return T.MathUtils.lerp(to[i]!,to[i+1]!, (range-from[i]!)/(from[i+1]!-from[i]!));
}

// Undo the scene's distance compression before sampling either survey layer.
function surveyPoint(x:number,z:number) {
	const range=Math.hypot(x,z), scale=range ? convertRange(range,distances,ranges)/range : 0;
	const u=0.5-x*scale/(2*coverHalfSpan[0]), v=0.5+z*scale/(2*coverHalfSpan[1]);
	return {range,u,v,edgeWeight:T.MathUtils.smoothstep(Math.min(u,1-u,v,1-v),0,0.04)};
}

function woodCover(point:ReturnType<typeof surveyPoint>) {
	if(point.edgeWeight===0) return 0;
	const u=T.MathUtils.clamp(point.u*coverWidth-0.5,0,coverWidth-1.001);
	const v=T.MathUtils.clamp((1-point.v)*coverWidth-0.5,0,coverWidth-1.001);
	let wood=0;
	for(let row=Math.floor(v);row<=Math.ceil(v);row++) for(let col=Math.floor(u);col<=Math.ceil(u);col++) {
		const sample=landCover[row*coverWidth+col]!, w=(1-Math.abs(row-v))*(1-Math.abs(col-u));
		wood+=sample*w/7;
	}
	return wood;
}

// The south and west meadows meet at one corner (35, -19). Each has its own
// bank circuit. The cartway cuts through the south meadow’s orchard edge.
// Coordinates are metres in the fictional holding.
type Boundary = readonly (readonly [number,number])[];
const orchardEdge:Boundary=[[-28,-39],[-21,-41],[-16,-43],[-12,-44],[-5,-44],[4,-41],[15,-39],[24,-34],[33,-25],[35,-19]];
const westEdge:Boundary=[[35,-19],[38,-11],[38,-2],[34,7],[32,16],[34,26],[38,32]];
const ridgeEdge:Boundary=[[38,32],[48,34],[57,29],[65,17],[67,7],[63,-1],[67,-10],[65,-23],[56,-29],[47,-27],[35,-19]];
const combeEdge:Boundary=[[35,-19],[43,-31],[40,-41],[31,-49],[17,-56],[2,-57],[-11,-61],[-22,-57],[-29,-48],[-28,-39]];

function fieldBoundary(points:Boundary) {
	const curve=new T.SplineCurve(points.map(([x,z])=>new T.Vector2(x,z)));
	return curve.getSpacedPoints(Math.ceil(curve.getLength()/1.45));
}
const lowerBank=fieldBoundary(orchardEdge), returnBank=fieldBoundary(westEdge);
const upperBank=fieldBoundary(ridgeEdge), combeBank=fieldBoundary(combeEdge);
// A laid boundary divides the west pasture into a mowing field and aftermath grazing.
const westJunction=returnBank.findIndex(p=>p.y>=-2), ridgeJunction=upperBank.findIndex(p=>p.y<=-23);
const west=returnBank[westJunction]!, ridge=upperBank[ridgeJunction]!;
const mowingBank=fieldBoundary([[west.x,west.y],[44,-3],[47,-6],[53,-9],[58,-13],[ridge.x,ridge.y]]);
// The western RPA parcel centres suggest a boundary behind the cattle,
// from (322,6) west/north metres to (296,57) and (307,89). Connect its
// course to the existing mowing bank and the ridge. A stock lane runs
// against its lower side, entering the upper pasture through a short gap.
const laneStartIndex=mowingBank.findIndex(p=>p.x>=52);
const laneEndIndex=upperBank.findIndex(p=>p.x>=62);
const laneStart=mowingBank[laneStartIndex]!,laneEnd=upperBank[laneEndIndex]!;
const stockLane=fieldBoundary([[laneStart.x,laneStart.y],[56.7,-5.7],[59.8,1.1],
	[58.6,6.8],[57.5,11.1],[57.3,16.6],[60.9,21.1],[laneEnd.x,laneEnd.y]]);
const upperHayfield=stockLane.concat(upperBank.slice(laneEndIndex+1,ridgeJunction+1),
	mowingBank.slice(laneStartIndex+1,-1).reverse());
const laneChainage=[0];
for(let i=1;i<stockLane.length;i++)
	laneChainage.push(laneChainage[i-1]!+stockLane[i]!.distanceTo(stockLane[i-1]!));
const laneGap=stockLane.findIndex(p=>p.y>=9);
export const stockGate=[stockLane[laneGap-1]!,stockLane[laneGap+1]!] as const;
const laneBanks:BankPoint[][]=[stockLane.slice(0,laneGap),stockLane.slice(laneGap+1)].map(run=>
	run.map(p=>({x:p.x,z:p.y,scale:0.38})));
export function stockLaneSurvey(x:number,z:number) {
	if(x<47 || x>68 || z< -15 || z>29) return [0,0];
	let nearest=Infinity, signed=0, chainage=0;
	for(let i=1;i<stockLane.length;i++) {
		const a=stockLane[i-1]!,b=stockLane[i]!,dx=b.x-a.x,dz=b.y-a.y;
		const len=laneChainage[i]!-laneChainage[i-1]!;
		const t=T.MathUtils.clamp(((x-a.x)*dx+(z-a.y)*dz)/(len*len),0,1);
		const ox=x-a.x-t*dx,oz=z-a.y-t*dz, distance=ox*ox+oz*oz;
		if(distance>=nearest) continue;
		nearest=distance;
		signed=Math.sign(dx*oz-dz*ox)*Math.sqrt(distance);
		chainage=laneChainage[i-1]!+t*len;
	}
	return [signed,nearest<16 ? Math.min(chainage,laneChainage[laneChainage.length-1]!-chainage) : 0];
}
// A low laid hedge turns around the orchard paddock before joining the
// older grazing bank at either end. The parcel narrows toward the house.
const southTie=returnBank.findIndex(p=>p.y>=-11), northTie=returnBank.findIndex(p=>p.y>=15);
const startTie=returnBank[southTie]!, endTie=returnBank[northTie]!;
const paddockBank=fieldBoundary([[startTie.x,startTie.y],[27,-13],[20,-9],[19.8,-6],[21,-3],
	[25,1],[27,6],[28,10],[endTie.x,endTie.y]]);
const orchardPaddock=paddockBank.concat(returnBank.slice(southTie,northTie+1).reverse());
const mowingField=mowingBank.concat(upperBank.slice(ridgeJunction),returnBank.slice(0,westJunction+1));
const meadows=[returnBank.concat(upperBank), lowerBank.concat(combeBank)];
// North of the orchard, the registered parcels descend into the wooded
// side valley. Reserve only the working holding and its adjoining meadows.
const holding=lowerBank.concat(returnBank,fieldBoundary([[38,32],[19,27],[3,26],[-23,24],[-29,4],[-28,-39]]));
function insideField(x:number,z:number,rim:T.Vector2[]) {
	let inside=false;
	for(let i=0,j=rim.length-1;i<rim.length;j=i++) {
		const a=rim[i]!, b=rim[j]!;
		if((a.y>z)!==(b.y>z) && x<(b.x-a.x)*(z-a.y)/(b.y-a.y)+a.x) inside=!inside;
	}
	return inside;
}

function workingField(x:number,z:number) {
	return insideField(x,z,holding) || meadows.some(rim=>insideField(x,z,rim));
}

export function valleyScale(x:number,z:number) {
	const range=Math.hypot(x,z);
	return range/convertRange(range,distances,ranges);
}

export function woodlandShade(x:number,z:number) {
	const point=surveyPoint(x,z), range=point.range;
	if(range<44 || range>=outerSurveyRadius || workingField(x,z)) return 1;
	return 1-0.28*woodCover(point)*point.edgeWeight*T.MathUtils.smoothstep(range,44,52)
		*(1-T.MathUtils.smoothstep(range,outerSurveyRadius-5,outerSurveyRadius));
}

export function fieldSurvey(x:number,z:number) {
	const {range,u,v,edgeWeight}=surveyPoint(x,z);
	const ley=insideField(x,z,orchardPaddock) ? 0.12 : insideField(x,z,mowingField) ? 0.35 : insideField(x,z,upperHayfield) ? 0.75 : insideField(x,z,meadows[0]!) ? 1 : insideField(x,z,meadows[1]!) ? 0.55 : 0;
	return [u,v,T.MathUtils.smoothstep(range,33,52)*edgeWeight,ley];
}

type BankPoint = {x:number; z:number; scale:number; closeThorn?:boolean; sink?:number};
// The surveyed field boundary predates the house. Leave space for a
// loaded cart to turn outside the kitchen yard, including the ditch.
function officeClearance(x:number,z:number) {
	const point=fromEstate(x,z);
	const east=point.z-houseOrigin.z,north=point.x-houseOrigin.x;
	return Math.max(hallWidth-4-east,east-serviceEnd-4,6-north,north-38);
}

const hedgeBanks:BankPoint[][]=[];
for (const [x,z,u,v] of banks) {
	const dx=u-x, dz=v-z, len=Math.hypot(dx,dz);
	const count=Math.max(2,Math.ceil(len/19));
	const bow=Math.min(6,0.045*len)*Math.sin(x*0.037+z*0.09);
	let run:BankPoint[]=[];
	for(let i=0;i<=count;i++) {
		const t=i/count, bend=bow*Math.sin(Math.PI*t);
		const px=x+t*dx-dz/len*bend, pz=z+t*dz+dx/len*bend, range=Math.hypot(px,pz);
		const scale=convertRange(range,ranges,distances)/range;
		const xx=px*scale, zz=pz*scale;
		// The working orchard, cartway and meadows occupy the foreground.
		if(range<130 || range>1250 || officeClearance(xx,zz)<1.5 || workingField(xx,zz) || woodCover(surveyPoint(xx,zz))>0.68) {
			if(run.length>1) hedgeBanks.push(run);
			run=[];
		} else {
			const taper=T.MathUtils.smoothstep(officeClearance(xx,zz),1.3,9);
			run.push({x:xx,z:zz,scale:scale*(0.12+0.88*taper)});
		}
	}
	if(run.length>1) hedgeBanks.push(run);
}

// Run the exposed ends of the eastern field banks down into the sod.
// Use distance along the bank so even a sparsely sampled end tapers.
for(const run of hedgeBanks) {
	for(const direction of [1,-1]) {
		const end=direction===1 ? 0 : run.length-1;
		const tip=run[end]!;
		if(fromEstate(tip.x,tip.z).z-houseOrigin.z<hallWidth || officeClearance(tip.x,tip.z)>12) continue;
		let distance=0;
		for(let i=end;run[i] && distance<8;i+=direction) {
			const p=run[i]!;
			const strength=T.MathUtils.smoothstep(distance,0,8);
			p.scale*=0.18+0.82*strength;
			p.sink=0.48*(1-strength);
			const next=run[i+direction];
			if(next) distance+=Math.hypot(next.x-p.x,next.z-p.z);
		}
	}
}

// Cut the orchard bank at the two ends of the gate returns.
const firstOmitted=lowerBank.findIndex(p=>p.x>-15), firstAfter=lowerBank.findIndex(p=>p.x>=-10);
const left=lowerBank[firstOmitted-1]!, right=lowerBank[firstAfter]!;
// The gate is set across the existing cartway. Its returns take up the
// unequal remaining distances to the two bank ends.
const crossingX=-13;
export const meadowGate={left,right,centre:left.clone().lerp(right,(crossingX-left.x)/(right.x-left.x))};
const meadowBanks:BankPoint[][]=[lowerBank.slice(0,firstOmitted),
	lowerBank.slice(firstAfter).concat(returnBank.slice(1)),upperBank,combeBank,mowingBank,paddockBank].map(rim=>
	rim.map(point=>({x:point.x,z:point.y,closeThorn:rim===paddockBank || returnBank.includes(point),
		scale:rim===paddockBank ? 0.44+0.14*T.MathUtils.smoothstep(Math.abs(point.y),3,13)
			: T.MathUtils.lerp(0.97,0.54,T.MathUtils.smoothstep(point.length(),32,74))})));

// A laid hedge shelters a narrow strip of uncut sward. Index its actual
// bank course so the verge follows bends, junctions and the gap for the gate.
const vergeCells = new Map<number, {a: BankPoint; b: BankPoint}[]>();
const cellKey = (x: number, z: number) => 1000 * Math.floor(x / 8) + Math.floor(z / 8);
for (const bank of [...meadowBanks,...hedgeBanks,...laneBanks]) {
	for (let i = 1; i < bank.length; i++) {
		const a = bank[i-1]!, b = bank[i]!;
		const reach = 4 * Math.max(a.scale,b.scale);
		for (let col = Math.floor((Math.min(a.x,b.x)-reach)/8); col <= Math.floor((Math.max(a.x,b.x)+reach)/8); col++)
			for (let row = Math.floor((Math.min(a.z,b.z)-reach)/8); row <= Math.floor((Math.max(a.z,b.z)+reach)/8); row++) {
				const key = 1000*col+row, cell = vergeCells.get(key) ?? [];
				cell.push({a,b});
				vergeCells.set(key,cell);
			}
	}
}
export function bankShelter(x: number, z: number) {
	let shelter = 0;
	for (const {a,b} of vergeCells.get(cellKey(x,z)) ?? []) {
		const dx=b.x-a.x, dz=b.z-a.z, length=dx*dx+dz*dz;
		const along=length ? T.MathUtils.clamp(((x-a.x)*dx+(z-a.z)*dz)/length,0,1) : 0;
		const span=4*T.MathUtils.lerp(a.scale,b.scale,along);
		const distance=Math.hypot(x-a.x-dx*along,z-a.z-dz*along);
		shelter=Math.max(shelter,1-T.MathUtils.smoothstep(distance,0,span));
	}
	return shelter;
}

// Near the working orchard, mature coppice grows directly out of the bank.
export function nearBankStools() {
	const distant=hedgeBanks.flatMap(run=>run.filter((p,i)=>p.scale>0.16 && i%3===0)
		.map(p=>({...p,size:p.scale*3.6})));
	// Coppicing leaves stretches of low regrowth between groups of older stools.
	const random = seededRandom(59364);
	const close = meadowBanks.flatMap(run => {
		const stools = [];
		let age = random();
		for (let i = 0; i < run.length;) {
			const p = run[i]!;
			if (random() < 0.16) age = random();
			stools.push({...p, size: p.scale * (0.47 + 1.08 * age) * (0.84 + 0.29 * random())});
			i += 1 + Math.floor(random() * (age < 0.38 ? 5 : 3));
		}
		return stools;
	});
	return [...distant,...close];
}
export const outerSurveyRadius = distances[distances.length-1]!;

// Keep the elevation angles seen from the study while fitting the distant
// folds into its stereo far plane. The working garden keeps its local grade.
export function valleyHeight(x:number,z:number,localGrade:number) {
	const range=Math.hypot(x,z);
	// West of the working lawn, the first survey ring is below the eye.
	// Ease into that descent across the pasture instead of lifting a lip
	// at the holding boundary which would conceal the valley floor.
	const join=T.MathUtils.lerp(40,16,T.MathUtils.smoothstep(x/Math.max(1,range),0.66,0.95));
	if (range<=join) return localGrade;
	const count=relief[0]!.length;
	const bearing=T.MathUtils.euclideanModulo(Math.atan2(x,-z)*count/(2*Math.PI),count);
	const first=Math.floor(bearing), fraction=bearing-first;
	function slope(row:number) {
		const angles=relief[row]!;
		return T.MathUtils.lerp(angles[first]!,angles[(first+1)%count]!,fraction);
	}
	let row=0;
	while(row+1<distances.length && distances[row+1]!<range) row++;
	const next=Math.min(row+1,distances.length-1);
	const angle=row===next ? slope(row) : T.MathUtils.lerp(slope(row),slope(next),
		T.MathUtils.smoothstep(range,distances[row]!,distances[next]!));
	const terrain=1.62+range*Math.tan(T.MathUtils.degToRad(angle/10));
	return T.MathUtils.lerp(localGrade,terrain,T.MathUtils.smoothstep(range,join,distances[0]!));
}

export function plantValley(garden:T.Group,ground:(x:number,z:number)=>number,
	footClearance:(a:T.Vector3,b:T.Vector3)=>number, cover:{bare:T.Texture;leaf:T.Texture;thorn:T.Texture}, bankMaterial:T.MeshLambertMaterial) {
	const random=seededRandom(442433549);
	const material=new T.MeshLambertMaterial({map:cover.bare,color:0x71685a,
		vertexColors:true,side:T.DoubleSide,transparent:true,depthWrite:false,forceSinglePass:true,alphaTest:0.012});
	const canopy={value:0},leafAtlas={value:cover.leaf};
	material.customProgramCacheKey=()=>'Coly woodland leaf-out';
	material.onBeforeCompile=shader=>{
		shader.uniforms.canopy=canopy;
		shader.uniforms.leafAtlas=leafAtlas;
		shader.vertexShader='attribute float bankSpray; varying float bareSpray;\n'+shader.vertexShader.replace(
			'#include <begin_vertex>','#include <begin_vertex>\nbareSpray=bankSpray;');
		// At either endpoint the ordinary map is already the right atlas.
		// Only a changing crown requires the second texture lookup.
		shader.fragmentShader='uniform sampler2D leafAtlas; uniform float canopy; varying float bareSpray;\n'
			+shader.fragmentShader.replace('#include <map_fragment>',`
				vec4 spray=texture2D(map,vMapUv);
				if(canopy>0.0 && canopy<1.0) {
					if(bareSpray>0.5) spray.a*=1.0-canopy;
					else spray=mix(spray,texture2D(leafAtlas,vMapUv),canopy);
				}
				// Fade the top corners within each fan to avoid a triangular skyline.
				vec2 edge=(vMapUv-vec2(0.5,0.58))*vec2(1.91,2.33);
				spray.a*=1.-smoothstep(0.71,1.09,length(edge))*smoothstep(0.53,0.82,vMapUv.y);
				diffuseColor*=spray;`);
	};
	const stands=Array.from({length:7},()=>({points:[] as number[],uvs:[] as number[],crownNormals:[] as number[],colours:[] as number[],indices:[] as number[]}));

	function sectorAt(a:number) {
		return Math.floor(T.MathUtils.euclideanModulo(a+1.46,2*Math.PI)*stands.length/(2*Math.PI));
	}
	function crown(x:number,z:number,h:number,r:number,closure=0) {
		const {points,uvs,crownNormals,colours,indices}=stands[sectorAt(Math.atan2(x,-z))]!;
		const rootHeight=groundHeight(x,z);
		// Pollard the trackside stools along the cutting. Retain their roots
		// and seed sequence so the adjoining woodland does not move.
		if(z>-25 && z<33) {
			const bank=trackX(z)-x;
			const trim=T.MathUtils.smoothstep(Math.abs(bank-3.5),4.5,9.5);
			h*=0.12+0.88*trim;
			r*=0.36+0.64*trim;
		}
		const phase=random()*2*Math.PI;
		const lean=(random()-0.5)*r*0.90, aspect=0.61+0.59*random(), tone=0.66+0.32*random();
		// A sheltered group spreads into its neighbours; standards on open
		// banks grow taller and have a more exposed, asymmetric crown.
		const cohort=0.5+0.5*Math.sin(0.19*x+1.6*Math.sin(0.17*z));
		h*=0.76+0.43*cohort;
		r*=0.85+0.46*(1-cohort)+0.22*closure;
		// The crown forks away from a common stool in several azimuths.
		// A curved fan carries a single connected spray, with clear texels
		// around its silhouette. The transparent outline is wholly inside
		// the mesh, including the last twig on the highest bough.
		for(let limb=0;limb<4;limb++) {
			const az=phase+limb*2.4, dx=Math.cos(az), dz=Math.sin(az);
			const start=points.length/3, leader=limb===0;
			const rise=h*(leader ? 1 : 0.52+0.45*random()), reach=r*(leader ? 0.18 : 0.52+0.66*random());
			const droop=(0.025+0.085*random())*(1-0.55*closure);
			for(const [level,span] of [[0,0.26],[0.49,0.94],[1,0.79]] as const) {
				for(const side of [-1,0,1]) {
					const out=reach*(level+0.06*Math.abs(side)*level);
					const width=r*span*side*(1+closure*0.32*level);
					points.push(x+lean*level+dx*out-dz*width,rootHeight+rise*level*(1-droop*Math.abs(side)*level),z+dz*out+dx*width*aspect);
					uvs.push((side+1)/2,level);
					// A spray represents a volume of sunlit leaves. The bent cards
					// carry its silhouette; light falls on the envelope of the crown.
					const lateral=0.83*side, up=0.28+1.40*level*level;
					const nx=dx-dz*lateral, nz=dz+dx*lateral, n=Math.hypot(nx,up,nz);
					crownNormals.push(nx/n,up/n,nz/n);
					const shade=tone*(0.60+0.50*level)*(0.91+0.18*cohort);
					colours.push(shade,shade*(0.91+0.075*level),shade*(0.82+0.12*level));
				}
			}
			for(let j=0;j<2;j++) for(let k=0;k<2;k++) {
				const a=start+3*j+k;
				indices.push(a,a+3,a+1,a+1,a+3,a+4);
			}
		}
	}
	const bankTufts:[number,number,number][]=[];
	const coverRandom=seededRandom(47189);
	const bankRandom=seededRandom(96317);
	const earth:number[]=[], stoneUV:number[]=[], facing:number[]=[], faces:number[]=[];
	const startFoot=new T.Vector3(),endFoot=new T.Vector3();
	function bedFoot(first:number,last:number) {
		const a=3*first,b=3*last;
		const drop=footClearance(startFoot.fromArray(earth,a),endFoot.fromArray(earth,b))+0.008;
		if(drop>0) {
			earth[a+1]=startFoot.y-drop;
			earth[b+1]=endFoot.y-drop;
		}
	}
	for (const run of [...hedgeBanks,...meadowBanks,...laneBanks]) {
		const nearby=meadowBanks.includes(run);
		const first=earth.length/3;
		let along=0;
		for (const [i,p] of run.entries()) {
			const a=run[Math.max(0,i-1)]!, b=run[Math.min(run.length-1,i+1)]!;
			along+=Math.hypot(p.x-a.x,p.z-a.z);
			const dx=b.x-a.x, dz=b.z-a.z, length=Math.hypot(dx,dz);
			const brush=nearby ? 0.20+0.32*bankRandom() : 0.68+0.40*bankRandom();
			const taper=T.MathUtils.smoothstep(Math.min(i,run.length-1-i),0,3);
			const crest=(laneBanks.includes(run) ? 0.13+0.18*taper : nearby ? 0.70 : 0.94)+0.18*bankRandom();
			// A grass foot, earth batter and thorn crest give a Devon hedge
			// its width and irregular profile even when the trees are bare.
			for(const [offset,rise,tint] of [[-2.65,-0.16,0x546139],[-1.35,0.78,0x746b49],
				[-0.65,1.12+brush,0x485139],[0.18,1.26+brush,0x58613a],
				[0.85,1.04+brush,0x52553a],[1.38,0.66,0x726549],[2.35,-0.16,0x616e40]] as const) {
				const xx=p.x-dz/length*offset*p.scale, zz=p.z+dx/length*offset*p.scale;
				const groundY=ground(xx,zz), above=rise*crest*p.scale-(p.scale<0.022 ? 0.059 : 0);
				earth.push(xx,groundY+Math.max(-0.065,above)-(p.sink??0),zz);
				// Patches of revetment show through slumped turf, especially by the cart opening.
				const exposure=nearby ? T.MathUtils.smoothstep(Math.abs(offset),0.7,1.4)
					*T.MathUtils.smoothstep(Math.sin(along*0.23)+0.63*Math.cos(along*0.53)-0.37,0.35,1.0) : 0;
				stoneUV.push(along/2+0.19*Math.sin(along*0.34),(groundY+above)/2+0.16*Math.sin(along*0.22));
				const shade=new T.Color(tint);
				facing.push(0.50+4.8*shade.r,0.50+4.8*shade.g,0.48+4.8*shade.b,exposure*(rise<0 ? 0.34 : 0.70));
			}
			if(nearby) for(let clump=0;clump<5;clump++) {
				const side=coverRandom()<0.5 ? -1 : 1, rail=coverRandom()<0.64 ? 2.1 : 0.7;
				const out=side*(rail+0.54*coverRandom())*p.scale, lane=0.8*(coverRandom()-0.5);
				bankTufts.push([p.x+(dx*lane-dz*out)/length,p.z+(dz*lane+dx*out)/length,(0.14+0.34*coverRandom())*p.scale]);
			}
			// Close the exposed batter at openings and at a junction between courses.
			const row=first+i*7;
			if(i) {
				bedFoot(row-7,row);
				bedFoot(row-1,row+6);
			}
			if(i===0 || i===run.length-1) bedFoot(row,row+6);
			if(i===0 || i===run.length-1) for(const [a,b,c] of
				[[0,1,6],[1,5,6],[1,2,5],[2,4,5],[2,3,4]] as const) {
				if(i===0) faces.push(row+a,row+c,row+b);
				else faces.push(row+a,row+b,row+c);
			}
			if(i) for(let j=0;j<6;j++) {
				const k=first+i*7+j;
				faces.push(k-7,k-6,k,k,k-6,k+1);
			}

		}
	}
	const bankGeometry=new T.BufferGeometry();
	bankGeometry.setAttribute('position',new T.Float32BufferAttribute(earth,3));
	bankGeometry.setAttribute('stoneFacing',new T.Float32BufferAttribute(facing,4));
	bankGeometry.setAttribute('stoneUV',new T.Float32BufferAttribute(stoneUV,2));
	bankGeometry.setIndex(faces);
	bankGeometry.computeVertexNormals();
	const bankMesh=new T.Mesh(bankGeometry,bankMaterial);
	bankMesh.userData.staticLandscape = true;
	bankMesh.name='Devon hedge banks';
	bankMesh.castShadow=bankMesh.receiveShadow=true;
	garden.add(bankMesh);
	const bankAt=groundMeshSurface(bankGeometry);
	function groundHeight(x:number,z:number) {
		return Math.max(ground(x,z),bankAt(x,z).y);
	}
	// Place the oak and ash canopy through the CROME tree clusters. A
	// stratified sample leaves genuine pasture between the wooded combes.
	for (let zz=-outerSurveyRadius;zz<outerSurveyRadius;zz+=2.8) for(let xx=-outerSurveyRadius;xx<outerSurveyRadius;xx+=2.8) {
		const x=xx+2.2*random(), z=zz+2.2*random(), range=Math.hypot(x,z);
		if(range<56 || range>outerSurveyRadius) continue;
		if (workingField(x,z) || officeClearance(x,z)<4) continue;
		const wood=woodCover(surveyPoint(x,z));
		if(wood<0.19 || random()>wood*1.20) continue;
		const scale=valleyScale(x,z);
		// Mature groups rise above younger trees on the adjoining slope.
		const standAge = 0.5 + 0.5*Math.sin(x*0.21 + Math.sin(z*0.26))*Math.cos(z*0.17-x*0.09);
		const tall = (6 + 11*standAge + 6*random()) * scale;
		// A cell in a dense, distant copse represents several overlapping crowns.
		// Fill the sampled wood to its edge while keeping the measured tree height.
		const breadth = Math.min(0.88*tall, Math.max(tall*(0.36+0.32*random()), 1.54*T.MathUtils.smoothstep(wood,0.40,0.90)));
		// At the wet bottom of a fold, neighbouring stools grow into each
		// other. Feather that continuous canopy into the open field edges.
		const closure=T.MathUtils.smoothstep(wood,0.30,0.86);
		crown(x,z,tall,breadth*(1+0.38*closure),closure);
	}
	for(const run of hedgeBanks) {
		for(let i=1;i<run.length;i+=3) {
			if(random()>=0.48) continue;
			const p=run[i]!;
			if(officeClearance(p.x,p.z)<6 || p.scale<0.04) continue;
			const tall=(4.0+7*random())*p.scale;
			crown(p.x,p.z,tall,tall*(0.44+0.14*random()));
		}
	}
	// The thorn is laid along the bank. Neighbouring bushes interlock low
	// on its crest, while the older hazel standards rise through the thicket.
	const treesPerSector=stands.map(stand=>stand.indices.length);
	const woods:{geometry:T.BufferGeometry; treeCount:number}[]=[];
	const thorns=stands.map(()=>({points:[] as number[], colours:[] as number[], uvs:[] as number[], normals:[] as number[], indices:[] as number[]}));
	const closeThorn=laidThorn(garden);
	const thornRandom=seededRandom(84113);
	const thornLeaf=new T.MeshLambertMaterial({map:cover.thorn,vertexColors:true,color:0x637648,side:T.DoubleSide,alphaTest:0.28,alphaToCoverage:true});
	thornLeaf.customProgramCacheKey=()=>'Laid thorn leaf-out';
	thornLeaf.onBeforeCompile=shader=>{
		shader.uniforms.canopy=canopy;
		// A stable threshold per atlas texel lets dense and sparse foliage
		// open in place. The depth-writing mesh remains opaque at rest.
		shader.fragmentShader='uniform float canopy;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
			#include <map_fragment>
			if(canopy<1.0) {
				vec2 cell=floor(vMapUv*vec2(864.0,144.0));
				float threshold=fract(52.9829189*fract(dot(cell,vec2(0.06711056,0.00583715))));
				if(threshold>=canopy) discard;
			}`);
	};
	const thornMeshes:T.Mesh[]=[];
	function growThorn(a:BankPoint,b:BankPoint,ay:number,by:number,scale:number,age:number,nearby:boolean) {
		const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
		if(!len) return;
		const {points,colours,uvs,normals,indices}=thorns[sectorAt(Math.atan2(a.x+b.x,-a.z-b.z))]!;
		const nx=-dz/len,nz=dx/len;
		const station=0.39+0.22*thornRandom(), cross=(thornRandom()-0.5)*0.54*scale;
		const width=scale*(0.70+0.59*age+0.64*thornRandom());
		// Along the stock paddock, the grazed faces of the two recently
		// laid banks carry low thorn regrowth. Older ends stand above it.
		const cutCentre=0.5+0.10*(a.x-17);
		const laid=nearby && a.x<40 ? 1-T.MathUtils.smoothstep(Math.abs(a.z-cutCentre),1.1,3.0) : 0;
		const height=scale*(0.68+1.41*age+0.91*thornRandom()**2)*(1-0.58*laid), tone=0.82+0.41*thornRandom();
		const x=a.x+dx*station+nx*cross,z=a.z+dz*station+nz*cross;
		const y=T.MathUtils.lerp(ay,by,station)-0.31*scale;
		// Each face carries a whole set of arching boughs. Bend it about
		// the stool: a leaf at the front of a bush is at a different depth
		// from one seen over its shoulder, also when viewed along the bank.
		const count=nearby ? 3 : 2;
		if(b.closeThorn) closeThorn.stool(new T.Vector3(x,groundHeight(x,z),z),Math.atan2(dz,dx),len,width,Math.max(0.18,height-0.27*scale));
		const phase=(thornRandom()-0.5)*0.4;
		for(let face=0;face<count;face++) {
			const az=phase+face*Math.PI/count;
			const tangent=Math.cos(az),side=Math.sin(az);
			const halfRun=(0.73*len+0.67*width)*tangent,halfWidth=width*side;
			const extentX=dx/len*halfRun+nx*halfWidth,extentZ=dz/len*halfRun+nz*halfWidth;
			const depth=width*(0.37+0.31*thornRandom());
			const tile=Math.floor(6*thornRandom()), mirror=thornRandom()<0.5;
			const base=points.length/3;
			const lateral=(thornRandom()-0.5)*0.56, stature=face===1 ? 0.58+0.23*thornRandom() : 0.86+0.29*thornRandom();
			if(b.closeThorn) continue;
			for(const level of [0,0.53,1]) for(const edge of [-1,0,1]) {
				const bulge=(1-Math.abs(edge))*Math.sin(level*2.35)*depth;
				const offsetX=extentX*edge+(nx*tangent-dx/len*side)*bulge;
				const offsetZ=extentZ*edge+(nz*tangent-dz/len*side)*bulge;
				points.push(x+offsetX+dx*lateral,y+level*height*stature+(edge*halfRun/len+lateral)*(by-ay),z+offsetZ+dz*lateral);
				// The leaves all around a bough receive skylight, including
				// those carried by a card facing away from the window.
				const vx=offsetX, vz=offsetZ, vy=width*(0.11+0.80*level);
				const length=Math.hypot(vx,vy,vz);
				normals.push(vx/length,vy/length,vz/length);
				const light=tone*(0.77+0.27*level)*(1-0.08*Math.abs(edge));
				colours.push(light*(0.92+0.17*age),light,light*(0.90+0.11*age));
				uvs.push((tile+0.50+(mirror ? -edge : edge)*0.49)/6,0.01+0.98*level);
			}
			for(let j=0;j<2;j++) for(let k=0;k<2;k++) {
				const i=base+3*j+k;
				indices.push(i,i+3,i+1,i+1,i+3,i+4);
			}
		}
	}

	// Lay interlocking thorn sprays along the crest between the scattered
	// standards. Their two sloping faces retain breadth along grazing views.
	for(const run of [...hedgeBanks,...meadowBanks,...laneBanks]) {
		const nearby=meadowBanks.includes(run);
		let age=thornRandom(), vigour=thornRandom();
		for(let i=0;i+1<run.length;i++) {
			// A run of recent coppice lies low between older, bushier lengths.
			if(thornRandom()<0.16) vigour=thornRandom();
			age+=0.33*(vigour-age);
			const a=run[i]!, b=run[i+1]!, x=(a.x+b.x)/2,z=(a.z+b.z)/2;
			const dx=b.x-a.x,dz=b.z-a.z,len=Math.hypot(dx,dz);
			const scale=(a.scale+b.scale)/2, spread=(0.53+0.25*coverRandom())*scale;
			const tall=(1.05+0.84*coverRandom()+0.22*Math.sin(x*0.58+z*0.31))*scale;
			const skew=(coverRandom()-0.5)*0.48, left=0.12+0.22*coverRandom(), right=0.72+0.24*coverRandom();
			const {points,uvs,colours,indices}=stands[sectorAt(Math.atan2(x,-z))]!;
			const ay=groundHeight(a.x,a.z), by=groundHeight(b.x,b.z);
			if((a.sink??0)>0.18 || (b.sink??0)>0.18) continue;
			growThorn(a,b,ay,by,scale,age,nearby);
			if(b.closeThorn) continue;
			const base=points.length/3;
			const y=groundHeight(x,z);
			for(const side of [-1,1]) {
				const sx=side*dz/len*spread,sz=-side*dx/len*spread;
				points.push(a.x+sx,ay-0.13*scale,a.z+sz,b.x+sx,by-0.13*scale,b.z+sz,
					a.x+dx*skew,ay+tall,a.z+dz*skew,x+sx*0.22,y+1.13*tall,z+sz*0.22,b.x+dx*skew,by+0.94*tall,b.z+dz*skew);
				uvs.push(left,0.18,right,0.18,0,0.93,0.5,1,1,0.93);
				for(const shade of [0.53,0.55,0.88,0.99,0.89]) colours.push(shade*0.87,shade,shade*0.73);
				const n=base+(side>0?5:0);
				if(side>0) indices.push(n,n+2,n+3,n,n+3,n+1,n+1,n+3,n+4);
				else indices.push(n,n+3,n+2,n,n+1,n+3,n+1,n+4,n+3);
			}
		}
	}
	closeThorn.finish();
	for(const batch of thorns) {
		if(!batch.indices.length) continue;
		const geometry=new T.BufferGeometry();
		geometry.setAttribute('position',new T.Float32BufferAttribute(batch.points,3));
		geometry.setAttribute('uv',new T.Float32BufferAttribute(batch.uvs,2));
		geometry.setAttribute('color',new T.Float32BufferAttribute(batch.colours,3));
		geometry.setAttribute('normal',new T.Float32BufferAttribute(batch.normals,3));
		geometry.setIndex(batch.indices);
		const thicket=new T.Mesh(geometry,thornLeaf);
		thicket.name='Laid thorn crowns';
		thicket.receiveShadow=true;
		garden.add(thicket);
		thornMeshes.push(thicket);
	}
	for (const [sector,{points,uvs,crownNormals,colours,indices}] of stands.entries()) {
		if (!indices.length) continue;
		const geometry=new T.BufferGeometry();
		geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
		geometry.setAttribute('color',new T.Float32BufferAttribute(colours,3));
		geometry.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
		geometry.setIndex(indices);
		geometry.computeVertexNormals();
		geometry.getAttribute('normal').array.set(crownNormals);
		const spray=new Uint8Array(points.length/3);
		spray.fill(1,crownNormals.length/3);
		geometry.setAttribute('bankSpray',new T.Uint8BufferAttribute(spray,1));
		const wood=new T.Mesh(geometry,material);
		woods.push({geometry,treeCount:treesPerSector[sector]!});
		wood.userData.staticLandscape = true;
		wood.name='Coly Valley woods';
		garden.add(wood);
	}
	const bare=new T.Color(0x71685a), green=new T.Color(0x668052), springGreen=new T.Color(0x92a95e), russet=new T.Color(0x786334);
	const thornGreen=new T.Color(0x637648), newThorn=new T.Color(0x8da25c), oldThorn=new T.Color(0x8f7246);
	let previousCover=-1,previousSpring=-1,previousAutumn=-1;
	function season(w:{spring:number;autumn:number;leafCover:number}) {
		if(previousCover===w.leafCover && previousSpring===w.spring && previousAutumn===w.autumn) return;
		previousCover=canopy.value=w.leafCover; previousSpring=w.spring; previousAutumn=w.autumn;
		const springFraction=w.autumn<1 ? w.spring/(1-w.autumn) : 0;
		material.color.lerpColors(green,springGreen,springFraction).lerp(russet,w.autumn).lerp(bare,1-w.leafCover);
		thornLeaf.color.lerpColors(thornGreen,newThorn,springFraction).lerp(oldThorn,w.autumn);
		material.map=w.leafCover===1 ? cover.leaf : cover.bare;
		// The bare hedge sprays occupy the tail of each sector. Fade them
		// with the tree buds, then omit their triangles at full canopy.
		for(const {geometry,treeCount} of woods) geometry.setDrawRange(0,w.leafCover===1 ? treeCount : Infinity);
		for(const thicket of thornMeshes) thicket.visible=w.leafCover>0;
		closeThorn.season(w);
	}
	return {season,bankMesh,bankTufts,groundHeight,thornFoliage:closeThorn.foliage};
}
