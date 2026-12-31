import { differentialField, entryVersion, expandLightmap, groupLightmapBytes, lightmapVersion, patchSize, sampleShadow, trianglePair } from '../client/lightmap-codec.js';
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


// Bound each source separately, including isolated lamps at night. The sum
// of these bounds also bounds any nonnegative combination of switch powers.
function accurate(reference,value) {
	return (reference===0)===(value===0) && Math.abs(reference-value)<=.005*reference+1e-8;
}

// Project each plane independently. Tiles overlap by a row and column of
// vertices. A transition from a coarse tile to a fine one is checked on both
// sides against the same reference, so the shadow cannot jump across a seam.
export function encodeSurface(raw,start,width,height,stride,inverseDepth=false) {
	const values=new Float32Array(raw.buffer,raw.byteOffset,raw.length);
	const columns=Math.ceil(width/patchSize),rows=Math.ceil(height/patchSize);
	const mesh=new Array(2*rows*columns);
	// Continue the penumbra's slope one vertex into full shadow. Clipping
	// this signed plane at zero defines a line inside the triangle. Limit
	// the extrapolation to half the edge and require agreement along all
	// lit neighbours. No light is introduced at any occluded sample.
	const signed=new Float32Array(width*height);
	const directions=[1,-1,width,-width];
	for(let i=0;i<signed.length;i++) {
		const value=values[start+i*stride];
		signed[i]=value;
		const x=i%width;
		if(value || x<2 || x>=width-2 || i<2*width || i>=signed.length-2*width) continue;
		let extension=Infinity;
		for(const d of directions) {
			const near=values[start+(i+d)*stride];
			if(!near) continue;
			const far=values[start+(i+2*d)*stride];
			extension=Math.min(extension,near,far-2*near);
		}
		if(extension>0 && extension<Infinity) signed[i]=-extension;
	}
	const sample=(x,y)=>signed[Math.min(y,height-1)*width+Math.min(x,width-1)];
	// Round the triangle vertices before fitting. Preserve the exponent,
	// including very dim bounced light, and leave 8 explicit fraction bits.
	// The error budget is checked against the original at every sample.
	const compact=signed.slice();
	const bits=new Uint32Array(compact.buffer);
	for(let i=0;i<bits.length;i++) {
		// Keep signed contour crossings and straight radiance ramps exact. Rounding a
		// pair of endpoints independently would move their zero crossing.
		const v=signed[i];
		if(v<=0 || directions.some(d=>signed[i+d]<0)) continue;
		if(!inverseDepth && [1,width].some(d=>Math.abs(signed[i-d]+signed[i+d]-2*v)<=v*1e-7)) continue;
		bits[i]=(bits[i]+0x4000)&0xffff8000;
	}
	const vertex=(x,y)=>compact[Math.min(y,height-1)*width+Math.min(x,width-1)];
	function fits(x,y,step) {
		for(let j=y;j<y+patchSize;j+=step) for(let i=x;i<x+patchSize;i+=step) {
			const a=vertex(i,j),b=vertex(i+step,j),c=vertex(i,j+step),d=vertex(i+step,j+step);
			for(let dy=0;dy<=step;dy++) for(let dx=0;dx<=step;dx++) {
				const v=sample(i+dx,j+dy);
				if(v<0 || !accurate(v,trianglePair(a,b,c,d,dx/step,dy/step))) return false;
			}
		}
		return true;
	}
	for(let y=0;y<height;y+=patchSize) for(let x=0;x<width;x+=patchSize) {
		let step=patchSize;
		while(step>1 && !fits(x,y,step)) step/=2;
		const tile=2*(y/patchSize*columns+x/patchSize);
		mesh[tile]=mesh.length;
		mesh[tile+1]=step;
		for(let j=0;j<=patchSize;j+=step) for(let i=0;i<=patchSize;i+=step)
			mesh.push(vertex(x+i,y+j));
	}
	const plane=Float32Array.from(mesh);
	for(let y=0;y<height;y++) for(let x=0;x<width;x++)
		if(!accurate(Math.max(0,sample(x,y)),sampleShadow(plane,0,width,x,y)))
			throw Error('Shadow reconstruction outside tolerance at '+x+', '+y);
	return new Int32Array(plane.buffer);
}

// Pivoted Gram-Schmidt on one row of neighbouring probes. Store independent
// exceptions (e.g. one bright lamp in an alcove) alongside shared patterns.
// Stop when even a perfect higher rank would cost more than the best encoding.
function signedCode(value) {
	return ((value<<1)^(value>>31))&65535;
}

function encodeRow(out,rows,width) {
	const cost=3*width+rows.length;
	const patterns=[];
	let best=Infinity,rank=0;
	for(;;) {
		let size=patterns.length*cost,pivot,norm=0;
		for(const row of rows) {
			let energy=0;
			for(const x of row.samples) {
				let exception=false;
				for(let k=x*3;k<x*3+3;k++) {
					const error=row.residual[k];
					energy+=error*error;
					if(!accurate(row.original[k],Math.max(0,Math.fround(row.original[k]-error)))) exception=true;
				}
				if(exception || !patterns.length) size+=1;
			}
			if(energy>norm) {norm=energy;pivot=row;}
		}
		if(size<best) {best=size;rank=patterns.length;}
		if(!pivot || patterns.length===rows.length || (patterns.length+1)*cost>=best) break;
		const scale=1/Math.sqrt(norm);
		const pattern=Float32Array.from(pivot.residual,v=>v*scale);
		patterns.push(pattern);
		for(const row of rows) {
			let weight=0;
			for(let k=0;k<pattern.length;k++) weight+=row.residual[k]*pattern[k];
			weight=Math.fround(weight);
			row.weights.push(weight);
			for(let k=0;k<pattern.length;k++) row.residual[k]-=weight*pattern[k];
		}
	}
	out.push(width,rows.length,rank);
	for(let i=0;i<rank;i++) out.push(...new Int32Array(patterns[i].buffer));
	for(const row of rows) {
		out.push(row.index,row.samples.length,...new Int32Array(Float32Array.from(row.weights.slice(0,rank)).buffer));
		// Consecutive probes share much of their colour. Store changes in
		// green and the other two channels relative to it, without losing
		// any of the original exponent or fraction bits.
		let lastX=0,green=0;
		const bits=new Int32Array(row.original.buffer);
		for(const x of row.samples) {
			let independent=!rank;
			for(let k=x*3;k<x*3+3 && !independent;k++) {
				let value=0;
				for(let r=0;r<rank;r++) value+=row.weights[r]*patterns[r][k];
				independent=!accurate(row.original[k],Math.max(0,Math.fround(value)));
			}
			out.push(2*(x-lastX)+Number(independent));
			lastX=x;
			if(independent) {
				// A float with eight exponent bits and seven fraction bits
				// rounds within 1/256 relative error even in very dark rooms.
				const r=(bits[3*x]+0x8000)>>>16;
				const g=(bits[3*x+1]+0x8000)>>>16;
				const b=(bits[3*x+2]+0x8000)>>>16;
				out[out.length-1]|=signedCode(r-g)<<16;
				out.push(signedCode(g-green)|(signedCode(b-g)<<16));
				green=g;
			}
		}
	}
}

export function compressLighting(raw,charts,cells,width) {
	const end=raw.length-2,groups=end-raw[end],field=groups-cells-1;
	const prefix=field-charts.reduce((n,c)=>n+c.width*c.height*c.stride,0);
	if(prefix<0 || raw[end+1]!==0x44524633 || raw[field]!==-202614 || cells%width || width>32768)
		throw Error('Invalid Cycles input');
	const offsets=new Float32Array(charts.reduce((n,c)=>n+c.stride,0));
	const planes=[];
	let at=prefix,length=offsets.length;
	for(const {width,height,stride} of charts) {
		for(let k=0;k<stride;k++) {
			offsets[planes.length]=length;
			const plane=encodeSurface(raw,at+k,width,height,stride);
			planes.push(plane);
			length+=plane.length;
		}
		at+=width*height*stride;
	}
	if(length>=2**24) throw Error('Triangle atlas exceeds exact shader addressing');
	const shift=length+1-(field-prefix);
	const chunks=[Int32Array.of(lightmapVersion,raw.length+shift,field+shift),raw.subarray(0,prefix),
		offsets,...planes,Int32Array.of(length)];
	const channels=[];
	for(let p=groups;p<end;) {
		const next=p+5+raw[p+4];
		if(next<p+5 || next>end || raw[p+4]%4) throw Error('Invalid light records');
		channels.push({header:p,offset:p+5,end:next});
		p=next;
	}
	chunks.push(Int32Array.of(cells,channels.length,differentialField),raw.subarray(field+1,groups));
	for(const c of channels) chunks.push(raw.subarray(c.header,c.header+5));
	const floats=new Float32Array(raw.buffer,raw.byteOffset,raw.length);
	for(let cell=0;cell<cells;cell+=width) {
		const rows=[],words=[];
		for(const [index,c] of channels.entries()) {
			if(c.offset===c.end || raw[c.offset]>=cell+width) continue;
			const original=new Float32Array(3*width),samples=[];
			while(c.offset<c.end && raw[c.offset]<cell+width) {
				const x=raw[c.offset]-cell;
				samples.push(x);
				original.set(floats.subarray(c.offset+1,c.offset+4),3*x);
				c.offset+=4;
			}
			rows.push({index,original,samples,residual:Float64Array.from(original),weights:[]});
		}
		encodeRow(words,rows,width);
		chunks.push(Int32Array.from(words));
	}
	const packed=Buffer.concat(chunks.map(c=>Buffer.from(c.buffer,c.byteOffset,c.byteLength)));
	const wire=groupLightmapBytes(new Int32Array(packed.buffer,packed.byteOffset,packed.length/4),3);
	const decoded=expandLightmap(wire);
	const result=new Float32Array(decoded.buffer);
	function verify(i,lighting) {
		const index=i>=field ? i+shift : i;
		if(raw[i]===decoded[index]) return;
		if(!lighting || !accurate(floats[i],result[index]))
			throw Error('Lighting reconstruction outside tolerance at '+i);
	}
	for(let i=0;i<prefix;i++) verify(i,false);
	for(let i=field+1;i<groups;i++) verify(i,false);
	for(const c of channels) {
		for(let i=c.header;i<c.header+5;i++) verify(i,false);
		for(let i=c.header+5;i<c.end;i+=4) {
			verify(i,false);
			for(let k=1;k<=3;k++) verify(i+k,true);
		}
	}
	return Buffer.from(wire.buffer);
}

// Collect the exact study samples from the verified, decoded house bake.
// Keep the surrounding probe cells too, as trilinear filtering crosses walls.
export function entryLighting(packed,{grid,projections},study) {
	const data=expandLightmap(packed);
	const offsets=new Float32Array(data.buffer,data.byteOffset,projections.length);
	const end=data.length-2,groups=end-data[end],cells=grid.width*grid.height*grid.depth;
	const field=groups-cells-1,charts=field-data[field-1]-1;
	const count=data[charts-2],metadata=charts-2-count*4;
	if(offsets[0]!==projections.length || count+data[charts-1]!==offsets.length ||
		data[field]!==-202616 || data[end+1]!==0x44524633) throw Error('Mismatched entry lighting');
	const chunks=[],header=Int32Array.of(entryVersion,0);
	function range(start,words) {
		chunks.push(Int32Array.of(start,words.length),words);
	}
	const directory=new Int32Array(offsets.length);
	range(0,directory);
	const near=([x,y,z],margin)=>x>=-margin && x<=study.width+margin &&
		z>=-margin && z<=study.depth+margin && y>=study.floor-margin && y<=study.ceiling+margin;
	for(const [i,{centre}] of projections.entries()) {
		if(i!==0 && !near(centre,2)) continue;
		directory[i]=data[i];
		range(offsets[i],data.subarray(offsets[i],offsets[i+1]??metadata));
	}
	range(metadata,data.subarray(metadata,charts));
	const tail=Array.from(data.subarray(field-1,groups));
	for(let i=groups;i<end;) {
		const stop=i+5+data[i+4],base=tail.length;
		tail.push(...data.subarray(i,i+5));
		for(let j=i+5;j<stop;j+=4) {
			const cell=data[j],row=Math.floor(cell/grid.width);
			if(near([grid.west+cell%grid.width+.5,grid.bottom+row%grid.height+.5,
				grid.south+Math.floor(row/grid.height)+.5],2))
				tail.push(data[j],data[j+1],data[j+2],data[j+3]);
		}
		tail[base+4]=tail.length-base-5;
		i=stop;
	}
	tail.push(tail.length-(groups-field+1),data[end+1]);
	range(field-1,Int32Array.from(tail));
	header[1]=field-1+tail.length;
	return Buffer.concat([header,...chunks].map(a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength)));
}
