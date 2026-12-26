import { hallBayPlanes } from '../client/country-house-plan.js';
import { lampRadius } from '../client/luminous-sphere.js';
import { electricFittings } from '../client/period-bulbs.js';
import { Vector3 } from 'three';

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
		const radii=[lampRadius.table,lampRadius.bracket,lampRadius.bracket,lampRadius.table,
			lampRadius.pendant,lampRadius.basin,lampRadius.table,lampRadius.bayBulb,lampRadius.lantern];
		const radius=kind===4 && i>=primaryOffset && i<extraOffset && rooms[i-primaryOffset][7]===1 ?
			lampRadius.hall : radii[kind];
		return {centre:new Vector3(...source),kind,power,radius,colour:kind===8 ? [1,.54,.23] : kind===2 || kind===1 ? [1,.56,.21] : kind===0 || kind===3 || kind===6 ? [1,.61,.28] : [1,.65,.35],id:i};
	});
}

export function bakeRoomReturn(tracer,grid,rooms,windows,lamps,cyclesReturns) {
	const field=new Int32Array(grid.width*grid.height*grid.depth);
	const aperture=adaptiveReceiver(1);
	const at=new Vector3(), direction=new Vector3(), random=bakeRandom();
	const opening=new Vector3();
	for (let z=0;z<grid.depth;z++) for (let y=0;y<grid.height;y++) for (let x=0;x<grid.width;x++) {
		at.set(x+0.5+grid.west,y+0.5+grid.bottom,z+0.5+grid.south);
		const room=rooms.find(([w,s,e,n,b,t,,hall])=>at.y>=b && at.y<t && at.x>=w && at.x<e && at.z<n &&
			(at.z>=s || hall===1 && hallBayPlanes.every(p=>p.east*at.x+p.north*at.z>=p.offset)));
		let visibleArea=0,totalArea=room ? 0 : 1;
		if(!room) visibleArea=aperture((batch,i,n)=>{
			const y=(i+random())/n,angle=2*Math.PI*random(),radius=Math.sqrt(1-y*y);
			tracer.ray.set(at,direction.set(radius*Math.cos(angle),y,radius*Math.sin(angle)));
			if(!tracer.blocked(Infinity)) batch[0]++;
		})[0];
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
		field[cell]=(1<<23)|(Math.round(127*sky)<<16);
	}
	return packLightGroups(field,lamps,cyclesReturns);
}

export function packLightGroups(field,lamps,cyclesReturns) {
	const coefficients=lamps.map(()=>[]);
	const raw=new Uint32Array(cyclesReturns.buffer,cyclesReturns.byteOffset,cyclesReturns.length);
	for(let cell=0;cell<field.length;cell++) {
		for(let i=0;i<lamps.length;i++) {
			const offset=3*(i*field.length+cell);
			const red=cyclesReturns[offset],green=cyclesReturns[offset+1],blue=cyclesReturns[offset+2];
			if(!(red || green || blue)) continue;
			coefficients[i].push(cell,raw[offset],raw[offset+1],raw[offset+2]);
		}
	}
	const chunks=[Buffer.from(field.buffer,field.byteOffset,field.byteLength)];
	let words=0;
	for(const [i,lamp] of lamps.entries()) {
		const location=lamp.source?.toArray().map(x=>Math.round(x*1000)) ?? [0,0,0];
		const header=new Int32Array([lamp.id,...location,coefficients[i].length]);
		const values=Int32Array.from(coefficients[i]);
		chunks.push(Buffer.from(header.buffer),Buffer.from(values.buffer));
		words+=header.length+values.length;
	}
	chunks.push(Buffer.from(new Int32Array([words,0x44524633]).buffer));
	return Buffer.concat(chunks);
}
