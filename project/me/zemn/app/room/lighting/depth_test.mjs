import { lampMapSize, lampRange, sampleShadow } from '../client/lightmap-codec.js';
import { DataUtils, DirectionalLight, HemisphereLight, BoxGeometry, DataTexture, PointLight, Scene, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { buildCountryHouse } from '../client/country-house.js';
import { fixtureTracer } from './baker/visibility.mjs';
import { compressLighting, packLightGroups, adaptiveReceiver, bakeRoomReturn, checkEmitterClearance } from './diffuse.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beamWeights, skyDirections, tableCharts, tableLampPower, chamberLight, diffuseGrid, diffuseSliceRows, stairWalls, tableShade, surfaceOffset, stairWallScale } from '../client/house-lighting.js';
import { firstFloor, groundFloor, occupiedFloors, floorBase, loft, houseOrigin, studyWidth, studyDepth, studySite, stairApproach, stairBalconyHeight, storey, tower, washroomPlans } from '../client/country-house-plan.js';
import { unpackReceiverPage, completeLightAtlas, copySurfaceRows, indexReceiverPage, streamReceivers, streamSurfaceMaps, bindDiffuseLighting, readDiffuseBake, localLampRecords, orbitSamples } from '../client/baked-local-lights.js';
import { chimneyBreast, shell } from '../client/room-dimensions.js';
import { estateLamps } from '../client/estate-lanterns.js';

// Check partial uploads and every byte, including NaN-like bit patterns.
{
	const target=new Uint8Array(16).fill(42);
	const planes=Uint8Array.of(0,1,2,3,4,5,6,7,8,9,10,11,12,255,254,15);
	copySurfaceRows(target,4,planes,1,3);
	assert.deepEqual([...target],[42,42,42,42,1,5,9,255,2,6,10,254,42,42,42,42]);
}

{
	const out=new Uint8Array(8);
	// Reconstruct across unsigned wrap and the start of a new row.
	copySurfaceRows(out,0,Uint8Array.of(0,1,6,0,1,0,14,0,1,4,6,0,0,0,2,0),1,3,2);
	assert.deepEqual([...out],[127,0,1,0,3,7,3,1]);
}

// Sorted receiver keys can cross both byte boundaries. Preserve a black
// sample and a faint nonzero one independently of its brighter neighbour.
{
	const raw=Uint8Array.of(0,2,3, 0,1,0, 0,0,1, 0,0,128, 0,56,63);
	const pixels=unpackReceiverPage(raw,0,65797);
	assert.deepEqual([...pixels],[0,0,258,2**-15,65797,1]);
	assert.throws(()=>unpackReceiverPage(raw,0,65796));
	assert.throws(()=>unpackReceiverPage(raw.subarray(1),0,65797));
}

// A miss, full shadow, penumbra and unblocked receiver. Uploading part of
// a row must preserve the contour and the distance-dependent depth budget.
{
	const distances=[0,.08,1.25,7,31.5,0];
	const exposure=[0,0,.004,.53,1,0];
	const n=distances.length,packed=new Uint8Array(n*4),out=new Uint8Array(n*4);
	let depth=0,visibility=0;
	for(let i=0;i<n;i++) {
		const d=distances[i]?1+Math.round(800*Math.log1p(.16*distances[i])):0;
		const v=Math.round(50*Math.asin(Math.sqrt(exposure[i]))/Math.PI);
		const zigzag=x=>(x<<1)^(x>>31);
		const dz=zigzag(d-depth),vz=zigzag(v-visibility);
		packed[i]=vz;packed[i+n]=vz>>>8;
		packed[i+2*n]=dz;packed[i+3*n]=dz>>>8;
		depth=d;visibility=v;
	}
	copySurfaceRows(out,0,packed,0,2,n,true);
	copySurfaceRows(out,8,packed,2,n,n,true);
	const values=new Uint16Array(out.buffer);
	for(let i=0;i<n;i++) {
		const v=DataUtils.fromHalfFloat(values[2*i]),d=DataUtils.fromHalfFloat(values[2*i+1]);
		assert.equal(v===0,exposure[i]===0);
		assert.equal(v===1,exposure[i]===1);
		assert.equal(d===0,distances[i]===0);
		assert.ok(Math.abs(v-exposure[i])<=.032);
		assert.ok(Math.abs(d-distances[i])<.4*(.025+.004*distances[i]));
	}
}

// A steady combined output can hide noise in two independently switched
// lamps. Keep sampling until each individual coefficient has settled.
{
	const estimate=adaptiveReceiver(2);
	let steady=0,noisy=0;
	assert.deepEqual(Array.from(estimate(batch=>{steady++;batch[0]++;})),[1,0]);
	const result=estimate((batch,i,n)=>{
		const slot=Math.floor(noisy++/n)%2;
		batch[slot]++;
	});
	assert.ok(noisy>steady);
	assert.ok(Math.abs(result[0]-.5)<.01 && Math.abs(result[1]-.5)<.01);
	assert.deepEqual(Array.from(estimate(()=>{})),[0,0]);
}

// Exercise the encoder, decoder, switch updates and shader-facing float32 values
// together. A native lamp and a fixed fitting have independent power.
// Multi-material partition geometry must also block direct rays.
{
	const wall=new Mesh(new BoxGeometry(.1,3,3),Array.from({length:6},()=>new MeshStandardMaterial()));
	wall.position.set(2,.5,.5);
	const floor=new Mesh(new BoxGeometry(8,.1,8),new MeshStandardMaterial());
	const root=new Group();root.add(wall,floor);
	const lamps=[{id:0,kind:4,power:1,centre:new Vector3(.5,1,.5)},
		{id:-1,kind:9,power:1,source:new Vector3(),centre:new Vector3(.5,1,.5)}];
	const small=bakeRoomReturn(fixtureTracer({scene:root}),{width:1,height:1,depth:1,west:0,bottom:0,south:0},[],[],lamps,new Float32Array([.50012345,.25,.125,.125,.25,.5]));
	const decoded=readDiffuseBake(new Int32Array(small.buffer,small.byteOffset,small.byteLength/4));
	assert.ok(decoded.channels.every(c=>c.radiance && c.values.length===4));
	const proxy=new Mesh(new BoxGeometry(.1,2,2),new MeshStandardMaterial({colorWrite:false}));
	proxy.position.set(1,.5,.5);root.add(proxy);
	const tracer=fixtureTracer({scene:root});
	assert.ok(tracer.surface(new Vector3(.5,.5,.5),new Vector3(1,0,0),3).point.x>1.9,
		'The invisible depth prepass must not act as a white diffuse wall');
	checkEmitterClearance(tracer,lamps);
	const brass=new Mesh(new BoxGeometry(.1,.1,.1),new MeshStandardMaterial());
	brass.position.copy(lamps[0].centre);
	root.add(brass);
	assert.throws(()=>checkEmitterClearance(fixtureTracer({scene:root}),lamps),/No clear emission path/);
	tracer.ray.set(new Vector3(.5,.5,.5),new Vector3(1,0,0));
	assert.ok(tracer.blocked(9),'Multi-material partition must cast a shadow');
	const size=diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth;
	const atlas=new Int32Array(size);atlas[0]=decoded.atlas[0];
	const rows=diffuseSliceRows+Math.ceil(size/4096), pixels=new Float32Array(rows*4096);
	const texture=new DataTexture(pixels,1024,rows);
	const scene=new Scene(),native=new PointLight(0xffffff,0);scene.add(native);
	let power=0;
	const update=bindDiffuseLighting({atlas,channels:decoded.channels},texture,scene,()=>power);
	update(0);
	const energy=()=>pixels[0];
	assert.equal(energy(),0);
	power=1;update(100);const first=energy();assert.deepEqual([...pixels.slice(0,3)],[Math.fround(.50012345),.25,.125].map(v=>Math.fround(Math.PI*v)));
	native.intensity=1;update(200);assert.ok(energy()>first);assert.deepEqual([...pixels.slice(0,3)],[Math.fround(.50012345)+.125,.5,.625].map(v=>Math.fround(Math.PI*v)));
	power=0;native.intensity=0;update(300);assert.equal(energy(),0);
}

// A split shadow with an odd extent exercises triangle, constant and literal
// patches. Proportional lamps should share a basis, even when switched alone.
{
	const width=17,height=11,cells=16;
	const chart=Float32Array.from({length:width*height},(_,i)=>{
		const x=i%width,y=Math.floor(i/width);
		return x<8 ? 0 : x===9 && y===2 ? .9 : x===8 ? .02 : (x+y)*.01;
	});
	const lamps=Array.from({length:32},(_,id)=>({id}));
	const radiance=Float32Array.from({length:cells*3*lamps.length},(_,i)=>
		(1+Math.floor(i/(3*cells)))*(1+i%(3*cells))*.00001);
	const coefficients=packLightGroups(new Int32Array(cells),lamps,radiance);
	const bytes=Buffer.concat([Buffer.from(chart.buffer),Buffer.from(Int32Array.of(-202614).buffer),coefficients]);
	const packed=compressLighting(new Int32Array(bytes.buffer,bytes.byteOffset,bytes.length/4),
		[{width,height,stride:1}],cells,cells);
	const words=new Int32Array(packed.buffer,packed.byteOffset,packed.length/4);
	// This bound excludes the independent two-word encoding for every probe.
	assert.ok(words.length-words[2]<2*cells*lamps.length);
	assert.throws(()=>readDiffuseBake(words.subarray(0,-1)));
	const {atlas,channels}=readDiffuseBake(words);
	const mesh=new Float32Array(atlas.buffer,atlas.byteOffset,atlas.length);
	const sample=(x,y)=>sampleShadow(mesh,mesh[0],width,x,y);
	assert.ok(chart.every((v,i)=>Math.abs(sample(i%width,Math.floor(i/width))-v)<=v*.005));
	assert.ok(Math.abs(sample(12.25,6.5)-.1875)<1e-6);
	assert.equal(sample(3.25,4.125),0);
	// The contour falls between Cycles samples. Simple bilinear filtering
	// would leak light into the first half of this interval.
	assert.equal(sample(7.25,5),0);
	assert.ok(Math.abs(sample(7.75,5)-.01)<1e-6);
	for(const [i,c] of channels.entries()) {
		assert.equal(c.id,i);
		for(let p=0;p<cells;p++) {
			assert.equal(c.values[p*4],p);
			for(let k=0;k<3;k++) {
				const expected=radiance[3*(cells*i+p)+k];
				assert.ok(Math.abs(c.radiance[4*p+k+1]-expected)<=expected*.005);
			}
		}
	}
}

// Directional illumination and the integrated sky must update independently
// of the electric circuit and leave no residual after switching everything off.
{
	const cells=diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth;
	const rows=diffuseSliceRows+Math.ceil(cells/4096),pixels=new Float32Array(rows*4096);
	const texture=new DataTexture(pixels,1024,rows),sun=new DirectionalLight(),sky=new HemisphereLight();
	const channels=[{id:0},...skyDirections].map(({id})=>{
		const radiance=new Float32Array([0,1,1,1]);
		return {id,point:new Vector3(),values:new Int32Array(radiance.buffer),radiance};
	});
	let power=0;
	sun.position.set(0,1,0);
	sun.color.setRGB(1,0,0);
	sky.color.setRGB(0,1,0);
	let transfers=0;
	const renderer={copyTextureToTexture(source,dest,region,offset) {
		assert.equal(dest,texture);
		assert.equal(source.image.data.buffer,pixels.buffer);
		assert.equal(source.image.height,diffuseSliceRows);
		assert.equal(offset.y,0);
		transfers++;
	}};
	const update=bindDiffuseLighting({atlas:new Int32Array(cells),channels},texture,new Scene(),()=>power,sun,sky,renderer);
	update(0);
	assert.deepEqual([...pixels.slice(0,3)],[Math.fround(Math.PI),Math.fround(2*Math.PI),0]);
	sun.visible=false;power=1;update(100);
	assert.deepEqual([...pixels.slice(0,3)],[Math.fround(Math.PI),Math.fround(3*Math.PI),Math.fround(Math.PI)]);
	sky.visible=false;power=0;update(200);
	update(300);
	assert.equal(transfers,2);
	assert.ok(pixels.slice(0,3).every(v=>Math.abs(v)<1e-6));
}

const data=readFileSync(new URL('./fixture-depth.bin',import.meta.url));
const baked=readDiffuseBake(new Int32Array(data.buffer,data.byteOffset,data.length/4));
const atlas=baked.atlas;
// Verify the exact file delivered at startup and every progressively
// published directory pointer against the complete house.
{
	const message=readFileSync(new URL('./study-lighting.protobuf',import.meta.url));
	assert.equal(message[0],10);
	let start=1,size=0;
	do {
		size+=(message[start]&127)*2**(7*(start-1));
	} while(message[start++]>=128);
	assert.equal(size,message.length-start);
	const words=new Int32Array(Uint8Array.from(message.subarray(start)).buffer);
	assert.throws(()=>readDiffuseBake(words.subarray(0,-1)));
	const study=readDiffuseBake(words);
	assert.equal(study.atlas.length,atlas.length);
	assert.equal(study.channels.length,baked.channels.length);
	let samples=0;
	for(const [i,channel] of study.channels.entries()) {
		const full=baked.channels[i];
		assert.equal(channel.id,full.id);
		assert.deepEqual(channel.point,full.point);
		// Reconstruct the required set independently so dropping a cell
		// (or a whole lamp) from the entry pack cannot pass unnoticed.
		const {width,height,west,bottom,south}=diffuseGrid;
		let k=0;
		for(let j=0;j<full.values.length;j+=4) {
			const cell=full.values[j],row=Math.floor(cell/width);
			const x=west+cell%width+.5,y=bottom+row%height+.5,z=south+Math.floor(row/height)+.5;
			if(x< -2 || x>studyWidth+2 || z< -2 || z>studyDepth+2 || y<storey-2 || y>2*storey+2) continue;
			for(let n=0;n<4;n++) assert.equal(channel.values[k+n],full.values[j+n]);
			k+=4;
			samples++;
		}
		assert.equal(k,channel.values.length);
	}
	assert.ok(samples>0);
	const rows=Math.ceil(atlas.length/4096);
	const target=new DataTexture(new Float32Array((rows+2)*4096),1024,rows+2);
	target.userData.depthRow=1;
	const targetWords=new Int32Array(target.image.data.buffer);
	targetWords.set(study.atlas,4096);
	targetWords[4096+atlas.length]=123;
	let cursor=rows+1;
	const renderer={copyTextureToTexture(source,dest,region,offset) {
		assert.equal(dest,target);
		assert.equal(offset.y+source.image.height,cursor);
		assert.ok(source.image.height<=32);
		cursor=offset.y;
	}};
	const step=completeLightAtlas(target,renderer,study.atlas,atlas);
	for(let i=0;i<=rows;i++) if(step()) break;
	assert.equal(cursor,1);
	assert.equal(targetWords[4096+atlas.length],123);
	assert.deepEqual(targetWords.subarray(4096,4096+atlas.length),atlas);
}
const {sources,rooms,fixtureData,primaryOffset,extraOffset,texture,depthRow,shader:houseShader}=chamberLight(new Map(),atlas);
// Moving a chart directory must not invalidate the compiled shader cache.
assert.equal(texture.userData.meshBase,surfaceOffset(atlas));
assert.match(houseShader,/shadowRecord\(houseMeshBase\+plane\)/);
assert.match(houseShader,/shadowTriangle\(houseMeshBase\+offset,/);
// Every direct emitter has a transfer channel, including garden lanterns,
// the Book passage and positions sampled along the moving aperture's orbit.
const fixed=baked.channels.filter(c=>c.id>=0);
assert.deepEqual(fixed.map(c=>c.id),sources.map((_,i)=>i));
for(const c of baked.channels) assert.ok(c.values.length,'No reflected light from source '+c.id+' at '+c.point.toArray());
const native=localLampRecords(atlas);
for(const record of native.records)
	assert.ok(baked.channels.some(c=>c.id<0 && c.point.distanceToSquared(record.point)<1e-8),'Missing native diffuse channel');
assert.equal(native.fixed,sources.length);
// Exercise a non-charted light through the same bounded upload path as
// the browser. Replacing a slot must never expose a half-written panorama.
{
	const target=new DataTexture(new Float32Array(514*4096),1024,514);
	target.userData={base:1,slots:1};
	const maps=Array.from({length:sources.length+native.records.length},(_,i)=>({
		centre:[studySite.z-houseOrigin.z,storey,studySite.x-houseOrigin.x],url:String(i),
	}));
	let powered=0;
	const saved=globalThis.fetch;
	try {
		globalThis.fetch=async url=>new Response(new Float32Array(512*4096).fill(Number(url)+2));
		let copies=0;
		const renderer={copyTextureToTexture(source,dest,region,offset) {
			assert.equal(dest,target);
			assert.equal(source.image.height,16);
			assert.equal(offset.y,1+16*(copies%32));
			assert.equal(source.image.data[0],powered+2);
			copies++;
		}};
		const stream=streamSurfaceMaps(target,maps,atlas,new Scene(),i=>Number(i===powered),new AbortController().signal,undefined,renderer);
		const eye=new Vector3(),header=513*4096;
		for(powered=0;powered<2;powered++) {
			stream(eye,1000*powered);
			await new Promise(resolve=>setTimeout(resolve,0));
			for(let i=0;i<32;i++) {
				stream(eye,1000*powered+i+1);
				assert.equal(target.image.data[header+powered],Number(i===31));
				if(powered) assert.equal(target.image.data[header],0);
			}
			assert.equal(copies,32*(powered+1));
			assert.equal(target.image.data[header-1],powered+2);
		}
		assert.throws(()=>streamSurfaceMaps(target,maps.slice(1),atlas,new Scene(),()=>1,new AbortController().signal));
	} finally {globalThis.fetch=saved;}
}
// Test full groups of 256, the last address, zero radiance, empty
// groups and reuse of a slot that previously had a different directory.
{
	const samples=Float32Array.from({length:65536},(_,i)=>i%2 ? (i>>1)%17 : i>>1);
	samples[65534]=6*80**3-1;
	const data=new Float32Array(19*4096+8).fill(42);
	assert.equal(indexReceiverPage(samples,data,4),19*4096);
	assert.equal(data[3],42);
	assert.equal(data[data.length-4],42);
	const directory=4+16*4096;
	assert.equal(data[directory],256);
	assert.equal(data[directory+128],0);
	assert.equal(data[directory+11999],32767*512+1);
	for(let i=0;i<samples.length;i+=2) {
		const span=data[directory+(samples[i]>>8)];
		assert.ok(span>>9<=i/2 && i/2<(span>>9)+(span&511));
		assert.equal(data[4+i+1],samples[i+1]);
	}
	indexReceiverPage(new Float32Array([0,0]),data,4);
	assert.equal(data[4+4096],1);
	assert.equal(data[4+4096+1],0);
}
// The same file can describe two different receivers. Both directory
// records must survive; switching either lamp must not alter its neighbour.
{
	const target=new DataTexture(new Float32Array(41*4096),1024,41);
	target.userData={receiverBase:1,receiverSlots:2,receiverLamps:new Int32Array(4),receiverMin:new Float32Array(3),receiverMax:new Float32Array(3)};
	const controller=new AbortController(),saved=globalThis.fetch;
	const x=Math.floor(studySite.z-houseOrigin.z),y=Math.floor(storey),z=Math.floor(studySite.x-houseOrigin.x);
	// A distant light contributes to the same cell. Listing it first
	// must not displace the nearby sources when only two slots fit.
	const pages=[2,0,1].map(i=>[x,y,z,i,52,53,'same']);
	const origins=[0,0,20].map(offset=>({centre:[x+offset,y,z],url:'same'}));
	const index=[[Math.floor(x/4),Math.floor(y/4),Math.floor(z/4),'sector']];
	try {
		globalThis.fetch=async url=>new Response(url==='same' ? new Float32Array([52,.125,53,0]) :
			JSON.stringify(url==='root' ? index : pages));
		const update=streamReceivers(target,'root',controller.signal,()=>true,origins);
		for(let i=0;i<8;i++) {
			update(new Vector3(),i*121);
			await new Promise(resolve=>setTimeout(resolve,0));
		}
		for(const lamp of [0,1]) {
			const offset=39*4096+8*((73*x+157*y+307*z+53*lamp)&511);
			const header=target.image.data.slice(offset,offset+8);
			assert.deepEqual([...header.slice(0,6)],[x,y,z,lamp+1,52,53]);
			assert.equal(header[7],2);
			const pairs=target.image.data.slice(header[6]*4096,header[6]*4096+8);
			assert.equal(pairs[pairs.indexOf(52)+1],.125);
			assert.equal(pairs[pairs.indexOf(53)+1],0);
		}
	} finally {
		controller.abort();
		globalThis.fetch=saved;
	}
}
// Verify the actual shader upload, including metadata offsets. Accidentally
// converting integer words to floats here destroys inverse depths.
const start=depthRow*texture.image.width*4;
const planes=texture.image.data.subarray(start,start+native.planes.length);
assert.ok(planes.every((v,i)=>v===native.planes[i]),'Projection changed during GPU upload');
for(const channel of baked.channels.filter(c=>c.id===-1 || c.id===-2))
	assert.ok(native.records.some(r=>r.point.distanceToSquared(channel.point)<1e-8),'Missing native direct projection');
function depthAt(index,x,y) {
	const u=(x+.5)*2/lampMapSize-1,v=(y+.5)*2/lampMapSize-1,z=1-Math.abs(u)-Math.abs(v);
	const length=z<0 ? Math.hypot(1-Math.abs(v),1-Math.abs(u),z) : Math.hypot(u,v,z);
	return length/sampleShadow(planes,planes[index],lampMapSize,x,y);
}
for(let i=0;i<native.fixed+native.records.length;i++) {
	assert.ok(planes[i]>=planes[0] && planes[i]<planes.length && (!i || planes[i]>planes[i-1]));
	let near=Infinity,far=0;
	for(let y=0;y<lampMapSize;y++) for(let x=0;x<lampMapSize;x++) {
		const d=depthAt(i,x,y);
		near=Math.min(near,d);far=Math.max(far,d);
	}
	assert.ok(near>0 && near<lampRange && far>.45 && far<=lampRange*1.006,
		'Invalid angular coverage for lamp '+i+' ('+near+', '+far+')');
}
function blocked(lamp,dx,dy,dz) {
	const length=Math.abs(dx)+Math.abs(dy)+Math.abs(dz);
	let x=dx/length,y=dy/length;
	if(dz<0) [x,y]=[(1-Math.abs(y))*Math.sign(x || 1),(1-Math.abs(x))*Math.sign(y || 1)];
	const pixel=v=>Math.min(lampMapSize-1,Math.floor((v+1)*.5*lampMapSize));
	return depthAt(lamp,pixel(x),pixel(y))+.006<Math.hypot(dx,dy,dz);
}
// Check both sides of the projected silhouettes in the owning room.
for(const [index,[x,y,z]] of sources.entries()) {
	const room=index<primaryOffset ? undefined : index<extraOffset ? rooms[index-primaryOffset] :
		rooms.find(r=>index-extraOffset>=r[14] && index-extraOffset<r[15]);
	const visibility=new Set();
	for(let dy=-4;dy<=4;dy+=.5) for(let dx=-2;dx<=2;dx+=.5) for(let dz=-2;dz<=2;dz+=.5) {
		if(!dx && !dy && !dz) continue;
		const east=x+dx,height=y+dy,north=z+dz;
		if(room && (east<room[0] || east>=room[2] || north<room[1]-(room[7]===1 ? 3 : 0) ||
			north>=room[3] || height<room[4] || height>=room[5])) continue;
		visibility.add(blocked(index,dx,dy,dz));
	}
	assert.equal(visibility.size,2,'Expected both illuminated and shadowed receivers for source '+index);
}
// Each porch bracket projects 39 cm. Check receivers on either side of
// the masonry as well as the clear path from each lamp to the forecourt.
for(const i of [0,1]) {
	assert.equal(blocked(i,0,0,-0.2),false);
	assert.equal(blocked(i,0,0,-0.8),true);
	assert.equal(blocked(i,0,0,3),false);
}
for(const i of [estateLamps.length,estateLamps.length+1]) {
	assert.ok([[0.6,0,0],[-0.6,0,0],[0,0,0.6],[0,0,-0.6]].some(v=>!blocked(i,...v)),
		'The roof lamps should cast beyond their own glass');
}

// The console and settee lamps each cast sideways from their wall into the hall.
const hall=rooms.find(r=>r[7]===1);
const tableSlots=[];
for(let i=hall[14];i<hall[15];i++) if(fixtureData[4*i+3]===6) tableSlots.push(i);
assert.equal(tableSlots.length,2);
for(const [index,i] of tableSlots.entries()) assert.equal(blocked(extraOffset+i,index===0 ? .5 : -.5,0,0),false);
assert.ok(tableLampPower(0)>tableLampPower(1)*.5 && tableLampPower(0)<tableLampPower(1));
assert.equal(tableLampPower(0),tableLampPower(.2));

// The pendant cap shadows the plaster immediately above it. The suspension
// must end at the cap so it cannot block grazing rays inside the opal globe.
for(const name of ['Book passage','Landing']) {
	const [,west,south]=firstFloor.rooms.find(([key])=>key===name);
	const room=rooms.findIndex(r=>r[0]===west && r[1]===south && r[4]===storey);
	assert.ok(room>=0,name);
	const lamp=primaryOffset+room;
	for(const lateral of [.5,1]) assert.equal(blocked(lamp,lateral,.093,0),false,name+' ceiling');
	assert.equal(blocked(lamp,0,.15,0),true,name+' cap');
}

// The main pendant sees the top of the stair flight. A receiver below the
// same treads must be in shadow even though both points are in one chamber.
const [,west,south]=groundFloor.rooms.find(([name])=>name==='Stair');
const stair=rooms.findIndex(room=>room[0]===west && room[1]===south && room[4]===0);
assert.ok(stair>=0);
const [east,height,north]=sources[primaryOffset+stair];
const across=stairApproach-east;
assert.equal(blocked(primaryOffset+stair,across,stairBalconyHeight+.35-height,0),false);
assert.equal(blocked(primaryOffset+stair,across,1.2-height,0),true);

// Light must escape both opal globes and wash across both basins. The
// fixed pipework below the far bracket interrupts its downward light.
const washrooms=rooms.filter(room=>room[7]===-4);
assert.equal(washrooms.length,2);
for(const room of washrooms) {
	const pendant=primaryOffset+rooms.indexOf(room);
	assert.equal(blocked(pendant,0,-0.6,0),false);
	for(let i=room[14];i<room[15];i++) {
		assert.equal(blocked(extraOffset+i,-0.4,0,0),false);
	}
	assert.equal(blocked(extraOffset+room[14]+1,0,-0.3,0),true);
}

// The undercroft is lit by a finite diffuse return. It must not inherit
// the direct ceiling-pendant contribution or the full outdoor sky.
const field=atlas.subarray(-diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth);
assert.ok(field.every(v=>v & (1<<23)),'Unvisited probe in the surveyed house volume');
function sampleRoom(x,y,z) {
	const cell=Math.floor(x)-diffuseGrid.west+diffuseGrid.width*(Math.floor(y)-diffuseGrid.bottom+diffuseGrid.height*(Math.floor(z)-diffuseGrid.south));
	let bounce=0;
	for(const {id,values,radiance} of baked.channels) {
		if(id<=-3) continue; // Night under electric lighting.
		assert.ok(radiance);
		for(let i=0;i<values.length && values[i]<=cell;i+=4) {
			if(values[i]===cell) bounce+=Math.PI*(.2126*radiance[i+1]+.7152*radiance[i+2]+.0722*radiance[i+3]);
		}
	}
	return {bounce,sky:((field[cell]>>>16)&127)/127};
}
// Check the plan independently of the list of rooms that own pendants.
function assertCovered(name,x,y,z) {
	for(const [coordinate,origin,size] of [[x,diffuseGrid.west,diffuseGrid.width],
		[y,diffuseGrid.bottom,diffuseGrid.height],[z,diffuseGrid.south,diffuseGrid.depth]]) {
		assert.ok(coordinate>=origin && coordinate<origin+size,name+' is outside the diffuse bake');
	}
}
const directions=baked.channels.filter(c=>c.id<=-3);
assert.equal(directions.length,skyDirections.length);
const weights=new Float64Array(directions.length);
for(const [index,{sun,id}] of skyDirections.entries()) {
	assert.equal(directions[index].id,id);
	beamWeights(...sun,weights);
	assert.ok(Math.abs(weights[index]-1)<1e-6);
}
beamWeights(0,-1,0,weights);
assert.ok(weights.every(v=>v===0));
beamWeights(1,.5,1,weights);
assert.ok(Math.abs(weights.reduce((a,b)=>a+b)-1)<1e-6);
for(const channel of baked.channels) {
	if(channel.id<=-3) continue;
	const p=channel.point;
	const [x,y,z]=channel.id>=0 ? sources[channel.id] :
		[studySite.z-houseOrigin.z-p.x,p.y+storey,p.z+studySite.x-houseOrigin.x];
	assertCovered('Light source at '+[x,y,z],x,y,z);
}
for(const [level,plan] of occupiedFloors.entries()) {
	for(const [name,w,s,e,n] of plan.rooms) {
		assertCovered(name,w,floorBase(level),s);
		assertCovered(name,e,floorBase(level)+(level===2 ? loft.height : storey),n);
	}
}
assertCovered('Observatory crown',tower.east,tower.deck+tower.radius+1,tower.north);
const bath=washroomPlans.bathroom;
assertCovered('Attic bathroom',bath.plan.east,bath.floorHeight+bath.height,bath.plan.north);
const bulbs=Array.from({length:hall[15]-hall[14]},(_,j)=>hall[14]+j).filter(i=>fixtureData[4*i+3]===7);
assert.equal(bulbs.length,2);
for(const bulb of bulbs) {
	// The socket occludes the vertical ray. Light reaches the table past
	// either side of the socket through the lantern glazing.
	assert.equal(blocked(extraOffset+bulb,0,-1.34,0),true);
	for(const dz of [-1,1]) assert.equal(blocked(extraOffset+bulb,0,-1.34,dz),false);
}
assert.ok(sampleRoom(18,1,3).bounce>0,'The projecting bay must receive a diffuse return');
const under=sampleRoom(stairApproach,1.2,north);
const beside=sampleRoom(east,1.2,north);
assert.ok(under.bounce>0 && under.bounce<0.12,'Expected a modest diffuse return below the balcony: '+JSON.stringify(under));
assert.ok(under.sky<beside.sky,'The balcony should screen more sky than the open stairwell');

// Each stairwell must have penumbrae and fine shadow detail within the
// footprint of one coarse cell. Read the actual records served to the GPU.
assert.ok(1/stairWallScale<=.0125,'Stair shadows need a sample at least every 12.5 mm');
const mesh=texture.image.data.subarray(start+surfaceOffset(atlas),start+atlas.length-field.length-2);
for(const room of ['Stair','Back stair']){
	const values=new Set();
	let subcellChanges=0;
	for(const [i,wall] of stairWalls.entries()){
		if(wall.room!==room) continue;
		const base=mesh[4*i];
		let last=0;
		for(let y=0;y<wall.height;y++) for(let x=0;x<wall.width;x++){
			const value=sampleShadow(mesh,base,wall.width,x,y);
			assert.ok(value>=0 && Number.isFinite(value));
			if(value>0 && values.size<4096) values.add(value);
			if(x%Math.round(stairWallScale*.125)!==0 && value!==last) subcellChanges++;
			last=value;
		}
	}
	assert.ok(values.size>=4096,room+' lost its scene-linear direct-light precision');
	assert.ok(subcellChanges>0,room+' has no subcell shadow detail');
}
for(const [index,{width,height,centre,scale}] of tableCharts.entries()) {
	const base=mesh[4*stairWalls.length+index];
	const sample=(dx,dz)=>sampleShadow(mesh,base,width,width/2-.5+dx*scale,height/2-.5+dz*scale);
	const lamp=sources.findIndex(([x,y,z])=>x===centre[0] && z===centre[2] && y>centre[1] && y<centre[1]+.6);
	assert.ok(lamp>=extraOffset);
	assert.ok(sample(.225,0)>0 || sample(-.225,0)>0);
	if(fixtureData[4*(lamp-extraOffset)+3]===3) {
		// The shade transmission already accounts for its binding. A second
		// point-source shadow would draw a black ring across the plaster.
		for(const sign of [-1,1]) {
			const radius=tableShade.diameter*tableShade.bottomRatio;
			assert.equal(blocked(lamp,sign*radius*1.25,-tableShade.height*.625,0),false,
				'The shade binding casts a second shadow');
		}
		assert.equal(sample(0,0),0,'The lamp foot should occlude its bulb');
		assert.ok(sample(.225,0)>0 && sample(-.225,0)>0,'Light should reach both sides of the lamp');
	}
}

// Native point and spot lobes at the grate share the same depth map. The
// masonry must block the rear hemisphere while the open mouth lights the rug.
const grate=native.records.find(r=>Math.abs(r.point.x-chimneyBreast.x)<.01 && r.point.y<.30 && r.point.z>shell.north-.5);
assert.ok(grate,'Missing firelight bake');
function lampDepth(x,y,record=grate){
	return depthAt(native.fixed+record.index,x,y);
}
for(const x of [lampMapSize/2-1,lampMapSize/2]) for(const y of [lampMapSize/2-1,lampMapSize/2]){
	const depth=lampDepth(x,y);
	assert.ok(depth>.06 && depth<shell.north-grate.point.z,'Fire shines through its back wall: '+depth);
}
for(const x of [0,lampMapSize-1]) for(const y of [0,lampMapSize-1])
	assert.ok(lampDepth(x,y)>.5,'Firelight cannot reach the room through the mouth');
assert.equal(native.records.filter(r=>r.orbit).length,orbitSamples);

// Exercise the installed house grates against the shipped depth and transport
// channels, including the rotated inglenooks on opposite sides of the house.
{
	const scene=new Group();
	const finishes=Object.fromEntries(['slate','stone','joinery','iron','facing','brick'].map(key=>[key,new MeshStandardMaterial()]));
	const house=buildCountryHouse(scene,finishes);
	const siteToStudy=p=>new Vector3(studySite.z-p.z,p.y-storey,p.x-studySite.x);
	for(const fire of house.fires) {
		const origin=siteToStudy(fire.source.getWorldPosition(new Vector3()));
		const record=native.records.find(r=>r.point.distanceToSquared(origin)<.000004);
		assert.ok(record,fire.room+' lacks baked fire visibility');
		for(const id of [-1,-2]) assert.ok(baked.channels.some(c=>c.id===id && c.point.distanceToSquared(origin)<.000004 && c.values.length),
			fire.room+' lacks reflected firelight for lobe '+id);
		const forward=siteToStudy(fire.spill.target.getWorldPosition(new Vector3())).sub(origin).setY(0).normalize();
		const side=new Vector3(forward.z,0,-forward.x);
		function depth(direction) {
			direction.x=-direction.x;
			direction.divideScalar(Math.abs(direction.x)+Math.abs(direction.y)+Math.abs(direction.z));
			let {x,y}=direction;
			if(direction.z<0) [x,y]=[(1-Math.abs(y))*Math.sign(x || 1),(1-Math.abs(x))*Math.sign(y || 1)];
			const pixel=v=>Math.min(lampMapSize-1,Math.floor((v+1)*.5*lampMapSize));
			return lampDepth(pixel(x),pixel(y),record);
		}
		let open=0;
		for(const lateral of [-.42,-.21,0,.21,.42]) for(const slope of [-.35,-.18,0,.14]) {
			if(depth(forward.clone().addScaledVector(side,lateral).setY(slope))>.8) open++;
		}
		assert.ok(open>=3,fire.room+' firelight is trapped in the grate');
		assert.ok(depth(forward.negate())<.8,fire.room+' firelight escapes through the fireback');
	}
}
