import * as T from 'three';
import { soundsLike } from './contact-material.js';

export const bedsidePatterns = {
	bensonTripod: {room:'Guest room', filament:.39},
	biachLamp: {room:'East bedroom', filament:.475},
	fairyLight: {room:'Nursery', filament:.078},
} as const;
export type BedsidePattern = keyof typeof bedsidePatterns;
export const bedsideKinds = Object.keys(bedsidePatterns) as BedsidePattern[];
export const nightstandTop = .76;
// Headboard centres measured from the west partition. Keep the lamp
// pair, supporting tables, sockets and lighting bake on the same axes.
export const atticBeds=new Map<string,{x:number;width:number;pattern:BedsidePattern}>([
	['West attic bedroom',{x:1.36,width:1.29,pattern:'bensonTripod'}],
	['Middle attic bedroom',{x:1.17,width:.98,pattern:'fairyLight'}],
	['East attic bedroom',{x:3.1,width:1.29,pattern:'biachLamp'}],
]);
export function bedsidePattern(room:string) {
	const bed=atticBeds.get(room);
	if(bed) return bed.pattern;
	return bedsideKinds.find(kind=>bedsidePatterns[kind].room===room);
}

// All dimensions are metres above the top of the bedside table. Reuse
// these same meshes for both matching lamps and the catalogue engravings.
const patterns = new Map<BedsidePattern,T.Group>();
export function bedsideLamp(kind:BedsidePattern) {
	const existing=patterns.get(kind);
	if(existing) return existing.clone();
	const lamp=new T.Group();
	lamp.name=bedsidePatterns[kind].room+' bedside lamp';
	const metal=soundsLike(new T.MeshStandardMaterial({
		color:kind==='biachLamp' ? 0xc4c2b8 : 0xb69151,metalness:.78,roughness:.32,
	}),'metal');
	const fairy=kind==='fairyLight';
	const shade=soundsLike(new T.MeshStandardMaterial({color:fairy ? 0xeed69c : 0xefe1c7,
		emissive:fairy ? 0x806439 : 0x84683c,roughness:fairy ? .22 : .83,side:T.DoubleSide}),
		fairy ? 'glass' : 'fabric');
	shade.userData.lampHousing=true;
	shade.userData.optics=fairy ? 'amber' : 'linen';
	function turned(material:T.Material, profile:number[][], folds=0) {
		const geo=new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),folds ? 120 : 48);
		if(folds) {
			const p=geo.getAttribute('position');
			for(let i=0;i<p.count;i++) {
				const x=p.getX(i),z=p.getZ(i),angle=Math.atan2(x,z);
				const ripple=Math.cos(angle*folds);
				const scale=1+.022*ripple;
				p.setXYZ(i,x*scale,p.getY(i)+.002*ripple,z*scale);
			}
			geo.computeVertexNormals();
		}
		lamp.add(new T.Mesh(geo,material));
	}
	if(fairy) {
		turned(shade,[[.002,0],[.059,0],[.08,.018],[.08,.024],[.061,.029],
			[.059,.058],[.055,.084],[.045,.106],[.027,.126],[.012,.135],[.009,.135]]);
	} else if(kind==='biachLamp') {
		turned(metal,[[.002,0],[.092,0],[.089,.019],[.077,.042],[.055,.058],[.013,.067],[.009,.419]]);
		for(let i=0;i<4;i++) {
			const rod=new T.Mesh(new T.CylinderGeometry(.0025,.0025,.388,8),metal);
			rod.position.set(.049*Math.cos(i*Math.PI/2),.248,.049*Math.sin(i*Math.PI/2));
			lamp.add(rod);
		}
		turned(shade,[[.12,.405],[.118,.43],[.096,.55],[.092,.564]],20);
		turned(metal,[[.094,.561],[.093,.566],[.002,.571]]);
	} else {
		turned(metal,[[.034,.042],[.028,.061],[.012,.081],[.009,.235],[.018,.25],[.013,.28],[.012,.38]]);
		for(let i=0;i<3;i++) {
			const leg=new T.Group();
			const curve=new T.CatmullRomCurve3([[.012,.18],[.03,.13],[.077,.093],[.082,.034],[.099,.009]].map(([x,y])=>new T.Vector3(x,y,0)));
			leg.add(new T.Mesh(new T.TubeGeometry(curve,18,.005,8,false),metal));
			const foot=new T.Mesh(new T.SphereGeometry(1,16,8),metal);
			foot.position.set(.098,.005,0);foot.scale.set(.017,.005,.013);
			leg.add(foot);leg.rotation.y=i*2*Math.PI/3;lamp.add(leg);
		}
		turned(shade,[[.159,.312],[.158,.319],[.085,.495],[.084,.50]]);
	}
	patterns.set(kind,lamp);
	return lamp.clone();
}
