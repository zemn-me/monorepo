import { hallBayPlanes } from '../client/country-house-plan.js';
import { electricFittings } from '../client/period-bulbs.js';
import { roofLamps, tableLampPower } from '../client/house-lighting.js';
import { DataUtils, Vector3 } from 'three';

// Deterministic equal-area samples of incoming surface radiance. The field
// is isotropic. Direct light keeps its full-resolution normal and shadow.
const directions=Array.from({length:32},(_,i)=>{
	const y=1-2*(i+0.5)/32;
	const radius=Math.sqrt(1-y*y), angle=i*Math.PI*(3-Math.sqrt(5));
	return new Vector3(radius*Math.cos(angle),y,radius*Math.sin(angle));
});

function visible(tracer,start,end) {
	tracer.ray.origin.copy(start);
	tracer.ray.direction.subVectors(end,start);
	const distance=tracer.ray.direction.length();
	if (distance<=0.002) return true;
	tracer.ray.direction.divideScalar(distance);
	return !tracer.blocked((distance-0.001)**2);
}

// Cycles' default maximum is four diffuse reflections (twelve total for
// paths mixing diffuse, glossy and transmission events). Each probe samples
// incident light; the shader still evaluates the receiving surface itself.
const diffuseBounces=4;

function cosineHemisphere(normal,u,v) {
	const tangent=new Vector3();
	if(Math.abs(normal.y)<.9) tangent.set(0,1,0);
	else tangent.set(0,0,1);
	tangent.cross(normal).normalize();
	const bitangent=new Vector3().crossVectors(normal,tangent);
	const radius=Math.sqrt(u), angle=2*Math.PI*v;
	return tangent.multiplyScalar(radius*Math.cos(angle))
		.addScaledVector(bitangent,radius*Math.sin(angle))
		.addScaledVector(normal,Math.sqrt(1-u));
}

export function diffusePath(tracer,firstHit,lamps,random,maxBounces=diffuseBounces) {
	let hit=firstHit, throughput=1, radiance=0;
	const delta=new Vector3();
	for(let depth=0;hit && depth<maxBounces;depth++) {
		// Cosine sampling cancels the Lambertian cosine/pi against its PDF.
		throughput*=hit.albedo;
		if(throughput===0) break;
		const origin=hit.point.clone().addScaledVector(hit.normal,.004);
		for(const {centre,kind,power} of lamps) {
			delta.subVectors(centre,origin);
			const squared=delta.lengthSq();
			if(squared<1e-10) continue;
			delta.multiplyScalar(1/Math.sqrt(squared));
			const cosine=delta.dot(hit.normal);
			if(cosine<=0 || !visible(tracer,origin,centre)) continue;
			const intensity=kind===6 ? tableLampPower(-delta.y) : power;
			const near=kind===6 || kind===0 ? .14 : kind===2 || kind===1 ? .094 : .87;
			radiance+=throughput*cosine*intensity/(near+squared);
		}
		if(depth+1<maxBounces) hit=tracer.surface(origin,cosineHemisphere(hit.normal,random(),random()),Infinity);
	}
	return radiance;
}

export function bakeRoomReturn(tracer,grid,rooms,windows,fixtures) {
	const field=new Int32Array(grid.width*grid.height*grid.depth);
	const at=new Vector3();
	let seed=0;
	function random() {
		seed=(Math.imul(1664525,seed)+1013904223)>>>0;
		return (seed+.5)/4294967296;
	}
	// Every surface can reflect any fixed fitting it can see, including
	// fittings across room boundaries. Switched lights retain their depth maps.
	const lamps=roofLamps.map(p=>({centre:new Vector3(p.east,p.height,p.north),kind:2,power:electricFittings.bracket.intensity}));
	for(const room of rooms) {
		lamps.push({centre:new Vector3().fromArray(room,8),kind:4,power:room[6]});
		for(let i=room[14];i<room[15];i++) {
			const kind=fixtures[4*i+3];
			if(kind===3) continue;
			const power=kind===4 ? room[6] : kind===5 ? electricFittings.basin.intensity :
				kind===7 ? electricFittings.opal.intensity : kind===1 || kind===2 ? electricFittings.bracket.intensity :
				electricFittings.table.intensity;
			lamps.push({centre:new Vector3().fromArray(fixtures,4*i),kind,power});
		}
	}
	const opening=new Vector3();
	for (let z=0;z<grid.depth;z++) for (let y=0;y<grid.height;y++) for (let x=0;x<grid.width;x++) {
		at.set(x+0.5+grid.west,y+0.5+grid.bottom,z+0.5+grid.south);
		const room=rooms.find(([w,s,e,n,b,t,,hall])=>at.y>=b && at.y<t && at.x>=w && at.x<e && at.z<n &&
			(at.z>=s || hall===1 && hallBayPlanes.every(p=>p.east*at.x+p.north*at.z>=p.offset)));
		let reflected=0, visibleArea=0, totalArea=0;
		for (const direction of directions) {
			const hit=tracer.surface(at,direction,Infinity);
			if (!hit) {
				if(!room && direction.y>0) visibleArea++;
				continue;
			}
			reflected+=diffusePath(tracer,hit,lamps,random);
		}
		if(!room) totalArea=directions.length/2;
		for(let i=room?.[12] ?? 0;i<(room?.[13] ?? 0);i++) {
			const k=8*i, area=windows[k+3];
			for(const offset of [-0.25,0.25]) {
				opening.fromArray(windows,k);
				if(windows[k+6]) opening.x+=offset*windows[k+4];
				else opening.z+=offset*windows[k+4];
				if(visible(tracer,at,opening)) visibleArea+=area/2;
			}
			totalArea+=area;
		}
		const sky=totalArea ? visibleArea/totalArea : 0;
		const bounce=reflected/directions.length;
		field[x+grid.width*(y+grid.height*z)]=(1<<23)|(Math.round(127*sky)<<16)|DataUtils.toHalfFloat(bounce);
	}
	return Buffer.from(field.buffer);
}
