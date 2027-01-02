import type { Object3D } from 'three';
import { occupiedFloors, floorBase, loft, axis, attic, bath, courtLevel, gardenFront, hallBayPlanes, houseOrigin, openCourt, storey, studySite, tower, washroomPlans, yardStore } from './country-house-plan.js';
import { studyResponse } from './diffuse-response.js';

type Point = {x:number;y:number;z:number};
export interface AcousticDecay {rt60:number;onset:number;energy:number}
export type ChamberDecays = Record<string,AcousticDecay>;
export type WallLoss = (source:Point,listener:Point)=>number;
const chambers=occupiedFloors.flatMap((plan,level)=>plan.rooms.filter(([name])=>!openCourt(name)).map(([name,w,s,e,n])=>{
	const base=yardStore(name) ? courtLevel : floorBase(level);
	return {key:level+'/'+name,w,s,e,n,base,height:level===2 ? loft.height : level===1 ? attic.floor-storey : name==='Hall' ? 2*storey : storey};
}));
const bathroom=washroomPlans.bathroom;
chambers.push({key:'Bathroom',w:bath.west,s:bath.south,e:bath.east,n:bath.north,base:bathroom.floorHeight,height:bathroom.height});

export function chamberAt(point:Point) {
	const east=studySite.z-houseOrigin.z-point.x,north=studySite.x-houseOrigin.x+point.z,y=point.y+storey;
	if(y>=tower.deck && y<=tower.deck+tower.radius+1 && Math.hypot(east-tower.east,north-tower.north)<=tower.radius) return 'Observatory';
	if(y>=0 && y<2*storey && north<gardenFront && Math.abs(east-axis)<3 && hallBayPlanes.every(p=>east*p.east+north*p.north>=p.offset)) return '0/Hall';
	for(const c of chambers) if(y>=c.base-.02 && y<c.base+c.height-.02 && east>=c.w && east<=c.e && north>=c.s && north<=c.n) return c.key;
	if(y>=attic.floor && y<attic.floor+attic.headroom) {
		const corridor=Math.abs(east-axis)<=attic.width/2 && north>=tower.north && north<=bath.south;
		const flight=Math.abs(north-attic.north)<=attic.width/2 && east>=axis && east<=axis+attic.width/2+attic.going*attic.rises;
		if(corridor || flight) return 'Roof walk';
	}
	return undefined;
}

// Mid-band Sabine estimate. Textile and joinery absorption is added as
// equivalent open-window area (square metres) during furniture assembly.
export function chamberDecay(w:number,d:number,h:number,furniture:number,hardFloor:boolean):AcousticDecay {
	const floor=w*d,walls=2*(w+d)*h,area=2*floor+walls,volume=floor*h;
	const absorption=(hardFloor ? .035 : .10)*floor+.08*floor+.09*walls+furniture;
	return {rt60:.161*volume/absorption,onset:8*volume/(343*area),energy:Math.min(.55,.10*Math.sqrt(area/absorption))};
}

export function bakeChamberDecays(fabric?:Object3D):ChamberDecays {
	const absorption=new Map<string,number>();
	for(const room of fabric?.children ?? []) if(room.userData.furnishedChamber) {
		const key=Math.max(0,Math.round(room.position.y/storey))+'/'+room.userData.furnishedChamber;
		absorption.set(key,room.userData.absorptionArea ?? 0);
	}
	const result:ChamberDecays={};
	for(const c of chambers) {
		const hard=/Hall$|Bathroom|en suite|Lavatory|WC|Scullery/.test(c.key);
		result[c.key]=chamberDecay(c.e-c.w,c.n-c.s,c.height,absorption.get(c.key) ?? 0,hard);
	}
	result['1/Study']=studyResponse;
	result.Observatory=chamberDecay(tower.radius*1.77,tower.radius*1.77,tower.radius,0,true);
	result['Roof walk']=chamberDecay(bath.south-tower.north,attic.width,attic.headroom,0,false);
	return result;
}
