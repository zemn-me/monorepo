import { hallBayPlanes } from '../client/country-house-plan.js';
import { electricFittings } from '../client/period-bulbs.js';
import { tableLampPower } from '../client/house-lighting.js';
import { DataUtils, Vector3 } from 'three';

// Fixed directions are only a construction check for an obstructed emitter.
const directions=Array.from({length:32},(_,i)=>{
	const y=1-2*(i+0.5)/32;
	const radius=Math.sqrt(1-y*y), angle=i*Math.PI*(3-Math.sqrt(5));
	return new Vector3(radius*Math.cos(angle),y,radius*Math.sin(angle));
});

// Adaptive sampling is per receiver. The ceiling bounds independent paths,
// never the number of reflections along one path. Test the standard error
// of independently randomized batch means separately for each light switch.
const batchSize=8, maxSamples=4096, noiseThreshold=.01;
export function adaptiveReceiver(channels) {
	const batch=new Float64Array(channels), mean=new Float64Array(channels), m2=new Float64Array(channels);
	return function estimate(sample) {
		mean.fill(0);
		m2.fill(0);
		for(let count=1;count<=maxSamples/batchSize;count++) {
			batch.fill(0);
			for(let i=0;i<batchSize;i++) sample(batch,i,batchSize);
			let converged=count>=8;
			for(let k=0;k<channels;k++) {
				const value=batch[k]/batchSize,delta=value-mean[k];
				mean[k]+=delta/count;
				m2[k]+=delta*(value-mean[k]);
				const tolerance=noiseThreshold*Math.sqrt(Math.max(.0001,mean[k]));
				if(m2[k]>count*(count-1)*tolerance*tolerance) converged=false;
			}
			if(converged) break;
		}
		return mean;
	};
}

export function bakeRandom() {
	let seed=0;
	return ()=>{
		seed=(Math.imul(1664525,seed)+1013904223)>>>0;
		return (seed+.5)/4294967296;
	};
}

// The installed room and garden fittings all serve receivers beyond their
// housing. Fail the bake early if a filament is buried in solid geometry.
export function checkEmitterClearance(tracer,lamps) {
	for(const lamp of lamps) {
		const clear=directions.some(direction=>
			(!lamp.direction || lamp.direction.dot(direction)>lamp.outer) &&
			!tracer.surface(lamp.centre,direction,.45));
		if(!clear) throw Error('No clear emission path from light '+lamp.id+' at '+lamp.centre.toArray());
	}
}

function visible(tracer,start,end) {
	tracer.ray.origin.copy(start);
	tracer.ray.direction.subVectors(end,start);
	const distance=tracer.ray.direction.length();
	if (distance<=0.002) return true;
	tracer.ray.direction.divideScalar(distance);
	return !tracer.blocked((distance-0.001)**2,end);
}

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

export function diffusePath(tracer,firstHit,lamps,random,returns) {
	let hit=firstHit, throughput=1, radiance=0;
	const delta=new Vector3();
	for(let depth=0;hit;depth++) {
		// Cosine sampling cancels the Lambertian cosine/pi against its PDF.
		throughput*=hit.albedo;
		if(throughput===0) break;
		const origin=hit.point.clone().addScaledVector(hit.normal,.004);
		for(const [index,lamp] of lamps.entries()) {
			const {centre,kind,power}=lamp;
			delta.subVectors(centre,origin);
			const squared=delta.lengthSq();
			if(squared<1e-10) continue;
			delta.multiplyScalar(1/Math.sqrt(squared));
			const cosine=delta.dot(hit.normal);
			if(cosine<=0 || !visible(tracer,origin,centre)) continue;
			let emission=1;
			if(lamp.direction) {
				const angle=-delta.dot(lamp.direction);
				if(angle<=lamp.outer) continue;
				const t=Math.min(1,(angle-lamp.outer)/Math.max(1e-8,lamp.inner-lamp.outer));
				emission=t*t*(3-2*t);
			}
			const intensity=kind===6 || kind===3 ? tableLampPower(-delta.y) : power;
			const near=kind===6 || kind===0 ? .14 : kind===2 || kind===1 ? .094 : .87;
			const value=throughput*cosine*intensity*emission/(near+squared);
			radiance+=value;
			if(returns) returns[index]+=value;
		}
		// After four reflections, sample the remaining tail without bias.
		// A surviving path carries the energy of the paths that terminated.
		if(depth>=3) {
			const survival=Math.min(.95,throughput);
			if(random()>=survival) break;
			throughput/=survival;
		}
		hit=tracer.surface(origin,cosineHemisphere(hit.normal,random(),random()),Infinity);
	}
	return radiance;
}

// The same ordered positions drive direct visibility and indirect transport.
export function diffuseFittings({sources,rooms,fixtureData,primaryOffset,extraOffset},estateCount) {
	return sources.map((source,i)=>{
		let kind,power;
		if(i<estateCount) {kind=8; power=electricFittings.lantern.intensity;}
		else if(i<primaryOffset) {kind=2; power=electricFittings.bracket.intensity;}
		else if(i<extraOffset) {kind=4; power=rooms[i-primaryOffset][6];}
		else {
			const fixture=i-extraOffset;
			kind=fixtureData[4*fixture+3];
			const room=rooms.find(r=>fixture>=r[14] && fixture<r[15]);
			const powers=[electricFittings.table.intensity,electricFittings.bracket.intensity,
				electricFittings.bracket.intensity,electricFittings.table.intensity,room[6],
				electricFittings.basin.intensity,electricFittings.table.intensity,electricFittings.lanternBulb.intensity];
			power=powers[kind];
		}
		if(!(power>0)) throw Error('Missing diffuse fitting at '+source);
		return {centre:new Vector3(...source),kind,power,id:i};
	});
}

export function bakeRoomReturn(tracer,grid,rooms,windows,lamps) {
	const field=new Int32Array(grid.width*grid.height*grid.depth);
	const coefficients=lamps.map(()=>[]);
	const previous=new Uint32Array(lamps.length);
	const estimate=adaptiveReceiver(lamps.length+1), aperture=adaptiveReceiver(1);
	const at=new Vector3(), direction=new Vector3(), random=bakeRandom();
	const opening=new Vector3();
	for (let z=0;z<grid.depth;z++) for (let y=0;y<grid.height;y++) for (let x=0;x<grid.width;x++) {
		at.set(x+0.5+grid.west,y+0.5+grid.bottom,z+0.5+grid.south);
		const room=rooms.find(([w,s,e,n,b,t,,hall])=>at.y>=b && at.y<t && at.x>=w && at.x<e && at.z<n &&
			(at.z>=s || hall===1 && hallBayPlanes.every(p=>p.east*at.x+p.north*at.z>=p.offset)));
		const returns=estimate((batch,i,n)=>{
			const vertical=1-2*(i+random())/n,angle=2*Math.PI*random();
			const radius=Math.sqrt(1-vertical*vertical);
			direction.set(radius*Math.cos(angle),vertical,radius*Math.sin(angle));
			const hit=tracer.surface(at,direction,Infinity);
			if(hit) diffusePath(tracer,hit,lamps,random,batch);
			else if(!room && vertical>0) batch[lamps.length]+=2;
		});
		let visibleArea=room ? 0 : returns[lamps.length],totalArea=room ? 0 : 1;
		for(let i=room?.[12] ?? 0;i<(room?.[13] ?? 0);i++) {
			const k=8*i, area=windows[k+3];
			const [fraction]=aperture((batch,j,n)=>{
				opening.fromArray(windows,k);
				const horizontal=((j+random())/n-.5)*windows[k+4];
				opening[windows[k+6] ? 'x' : 'z']+=horizontal;
				opening.y+=(random()-.5)*windows[k+5];
				if(visible(tracer,at,opening)) batch[0]++;
			});
			visibleArea+=fraction*area;
			totalArea+=area;
		}
		const sky=totalArea ? visibleArea/totalArea : 0;
		const cell=x+grid.width*(y+grid.height*z);
		let nominal=0;
		for(let i=0;i<lamps.length;i++) {
			const half=DataUtils.toHalfFloat(returns[i]);
			if(!half) continue;
			nominal+=DataUtils.fromHalfFloat(half);
			let stride=cell-previous[i];
			while(stride>65535) {coefficients[i].push(0xffff0000); stride-=65535;}
			coefficients[i].push((stride<<16)|half);
			previous[i]=cell;
		}
		field[cell]=(1<<23)|(Math.round(127*sky)<<16)|DataUtils.toHalfFloat(nominal);
	}
	const chunks=[Buffer.from(field.buffer)];
	let words=0;
	for(const [i,lamp] of lamps.entries()) {
		const location=lamp.source?.toArray().map(x=>Math.round(x*1000)) ?? [0,0,0];
		const header=new Int32Array([lamp.id,...location,coefficients[i].length]);
		const values=Int32Array.from(coefficients[i]);
		chunks.push(Buffer.from(header.buffer),Buffer.from(values.buffer));
		words+=header.length+values.length;
	}
	chunks.push(Buffer.from(new Int32Array([words,0x44524631]).buffer));
	return Buffer.concat(chunks);
}
