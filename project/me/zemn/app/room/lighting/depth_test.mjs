import { BoxGeometry, DataTexture, PointLight, Scene, DataUtils, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { buildCountryHouse } from '../client/country-house.js';
import { fixtureTracer } from './baker/visibility.mjs';
import { adaptiveReceiver, bakeRoomReturn, checkEmitterClearance, diffusePath } from './diffuse.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tableLampPower, chamberLight, diffuseGrid, fixtureGrid as g, stairWalls, stairWallWords, stairWallScale } from '../client/house-lighting.js';
import { firstFloor, groundFloor, houseOrigin, studySite, stairApproach, stairBalconyHeight, storey, tower, washroomPlans } from '../client/country-house-plan.js';
import { bindDiffuseLighting, readDiffuseBake, localLampRecords, lampRange, lampMapSize, orbitSamples } from '../client/baked-local-lights.js';
import { chimneyBreast, shell } from '../client/room-dimensions.js';
import { estateLamps } from '../client/estate-lanterns.js';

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

// Three baffles interrupt the direct connection from each of the first
// three reflection points to the source. Only the fourth wall sees it.
{
	const scene=new Group();
	const material=new MeshStandardMaterial({color:0xcccccc});
	function slab(x,z,width,length) {
		const mesh=new Mesh(new BoxGeometry(width,2,length),material);
		mesh.position.set(x,0,z);
		scene.add(mesh);
	}
	slab(1.05,1.5,.1,8);
	slab(-1.05,1.5,.1,8);
	for(const [x,z] of [[.5,1.5],[-.5,2],[.5,2.5]]) slab(x,z,.16,.16);
	const tracer=fixtureTracer({scene});
	const hit=tracer.surface(new Vector3(),new Vector3(1,0,0),Infinity);
	const lamp={centre:new Vector3(0,0,3),kind:4,power:1};
	function trace(lamps,depth) {
		// On alternating walls tangent points along +Z then -Z.
		const samples=[.2,0,.2,.5,.2,0];
		let i=0;
		let reflections=1;
		const bounded={
			ray:tracer.ray,
			blocked:(distance)=>tracer.blocked(distance),
			surface:(...args)=>++reflections<=depth ? tracer.surface(...args) : undefined,
		};
		return diffusePath(bounded,hit,lamps,()=>samples[i++] ?? .99);
	}
	assert.equal(trace([lamp],3),0,'An occluded path must stay dark through three reflections');
	const fourth=trace([lamp],4);
	assert.ok(fourth>0,'A fourth reflection must transport light around the baffles');
	assert.ok(Math.abs(trace([lamp,lamp],4)-2*fourth)<1e-12,'Fixed lights must add linearly');
}

// The lamp is visible only at reflection five. Enumerating the roulette
// outcomes gives the same energy as tracing every path at full weight.
{
	const hit={point:new Vector3(),normal:new Vector3(0,1,0),albedo:.5};
	const lamp={centre:new Vector3(0,1.004,0),kind:4,power:1};
	function sample(draw) {
		let depth=1;
		const tracer={
			ray:{origin:new Vector3(),direction:new Vector3()},
			blocked:()=>depth!==5,
			surface:()=>++depth<=5 ? hit : undefined,
		};
		return diffusePath(tracer,hit,[lamp],()=>draw);
	}
	const survival=.5**4;
	assert.equal(sample(.99),0);
	assert.ok(Math.abs(survival*sample(0)-.5**5/1.87)<1e-12);
}

// A source visible only after 128 diffuse reflections can still contribute.
{
	const normal=new Vector3(0,1,0),hit={point:new Vector3(),normal,albedo:1};
	let depth=1;
	const tracer={ray:{origin:new Vector3(),direction:new Vector3()},blocked:()=>depth<128,
		surface:()=>++depth<=128 ? hit : undefined};
	assert.ok(diffusePath(tracer,hit,[{centre:normal,kind:4,power:1}],()=>0)>0);
}

// Exercise the encoder, decoder, switch updates and shader-facing half floats
// together. A native lamp and a fixed fitting have independent power.
// Multi-material partition geometry must also block direct rays.
{
	const wall=new Mesh(new BoxGeometry(.1,3,3),Array.from({length:6},()=>new MeshStandardMaterial()));
	wall.position.set(2,.5,.5);
	const floor=new Mesh(new BoxGeometry(8,.1,8),new MeshStandardMaterial());
	const root=new Group();root.add(wall,floor);
	const lamps=[{id:0,kind:4,power:1,centre:new Vector3(.5,1,.5)},
		{id:-1,kind:9,power:1,source:new Vector3(),centre:new Vector3(.5,1,.5)}];
	const small=bakeRoomReturn(fixtureTracer({scene:root}),{width:1,height:1,depth:1,west:0,bottom:0,south:0},[],[],lamps);
	const decoded=readDiffuseBake(new Int32Array(small.buffer,small.byteOffset,small.byteLength/4));
	assert.ok(decoded.channels.every(c=>c.values.length===1));
	const tracer=fixtureTracer({scene:root});
	checkEmitterClearance(tracer,lamps);
	const brass=new Mesh(new BoxGeometry(.1,.1,.1),new MeshStandardMaterial());
	brass.position.copy(lamps[0].centre);
	root.add(brass);
	assert.throws(()=>checkEmitterClearance(fixtureTracer({scene:root}),lamps),/No clear emission path/);
	tracer.ray.set(new Vector3(.5,.5,.5),new Vector3(1,0,0));
	assert.ok(tracer.blocked(9),'Multi-material partition must cast a shadow');
	const size=diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth;
	const atlas=new Int32Array(size);atlas[0]=decoded.atlas[0];
	const rows=Math.ceil(size/4096), pixels=new Float32Array(rows*4096);
	const texture=new DataTexture(pixels,1024,rows);
	const scene=new Scene(),native=new PointLight(0xffffff,0);scene.add(native);
	let power=0;
	const update=bindDiffuseLighting({atlas,channels:decoded.channels},texture,scene,()=>power);
	update(0);
	const energy=()=>DataUtils.fromHalfFloat(pixels[0]&65535);
	assert.equal(energy(),0);
	power=1;update(100);const first=energy();assert.ok(first>0);
	native.intensity=1;update(200);assert.ok(energy()>first);
	power=0;native.intensity=0;update(300);assert.equal(energy(),0);
}

const data=readFileSync(new URL('./fixture-depth.bin',import.meta.url));
const baked=readDiffuseBake(new Int32Array(data.buffer,data.byteOffset,data.length/4));
const atlas=baked.atlas;
const {sources,rooms,fixtureData,primaryOffset,extraOffset}=chamberLight(new Map());
// Every direct emitter has a transfer channel, including garden lanterns,
// the Book passage and positions sampled along the moving aperture's orbit.
const fixed=baked.channels.filter(c=>c.id>=0);
assert.deepEqual(fixed.map(c=>c.id),sources.map((_,i)=>i));
for(const c of baked.channels) assert.ok(c.values.length,'No reflected light from source '+c.id+' at '+c.point.toArray());
for(const record of localLampRecords(atlas).records)
	assert.ok(baked.channels.some(c=>c.id<0 && c.point.distanceToSquared(record.point)<1e-8),'Missing native diffuse channel');
function blocked(lamp,dx,dy,dz,bit=lamp) {
	const [east,height,north]=sources[lamp];
	const x=Math.floor((east+dx-g.west)*g.scale);
	const y=Math.floor((height+dy-g.bottom)*g.scale);
	const z=Math.floor((north+dz-g.south)*g.scale);
	let record=(x>>2)+g.columns*((y>>2)+g.levels*(z>>2));
	const head=atlas[record];
	if(head<0) record=-head+(x&3)+4*(y&3)+16*(z&3);
	return !!(atlas[record] & (1<<bit));
}
// Check actual receiver masks for every source. Restrict shared bits to
// their owning chamber so a neighbouring lamp cannot make the test pass.
for(const [index,[x,y,z]] of sources.entries()) {
	const room=index<primaryOffset ? undefined : index<extraOffset ? rooms[index-primaryOffset] :
		rooms.find(r=>index-extraOffset>=r[14] && index-extraOffset<r[15]);
	const bit=index<primaryOffset ? index : index<extraOffset ? primaryOffset : primaryOffset+1+index-extraOffset-room[14];
	const visibility=new Set();
	for(let dy=-4;dy<=4;dy+=.5) for(let dx=-2;dx<=2;dx+=.5) for(let dz=-2;dz<=2;dz+=.5) {
		if(!dx && !dy && !dz) continue;
		const east=x+dx,height=y+dy,north=z+dz;
		if(east<g.west || east>=g.west+4*g.columns/g.scale || height<g.bottom ||
			height>=g.bottom+4*g.levels/g.scale || north<g.south || north>=g.south+4*g.rows/g.scale) continue;
		if(room && (east<room[0] || east>=room[2] || north<room[1]-(room[7]===1 ? 3 : 0) ||
			north>=room[3] || height<room[4] || height>=room[5])) continue;
		visibility.add(blocked(index,dx,dy,dz,bit));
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
for(const [index,i] of tableSlots.entries()) assert.equal(blocked(extraOffset+i,index===0 ? .5 : -.5,0,0,primaryOffset+1+i-hall[14]),false);
assert.ok(tableLampPower(0)>tableLampPower(1)*.5 && tableLampPower(0)<tableLampPower(1));
assert.equal(tableLampPower(0),tableLampPower(.2));

// The main pendant sees the top of the stair flight. A receiver below the
// same treads must be in shadow even though both points are in one chamber.
const [,west,south]=groundFloor.rooms.find(([name])=>name==='Stair');
const stair=rooms.findIndex(room=>room[0]===west && room[1]===south && room[4]===0);
assert.ok(stair>=0);
const [east,height,north]=sources[primaryOffset+stair];
const across=stairApproach-east;
assert.equal(blocked(primaryOffset+stair,across,stairBalconyHeight+.35-height,0,primaryOffset),false);
assert.equal(blocked(primaryOffset+stair,across,1.2-height,0,primaryOffset),true);

// Light must escape both opal globes and wash across both basins. The
// fixed pipework below the far bracket interrupts its downward light.
const washrooms=rooms.filter(room=>room[7]===-4);
assert.equal(washrooms.length,2);
for(const room of washrooms) {
	const pendant=primaryOffset+rooms.indexOf(room);
	assert.equal(blocked(pendant,0,-0.6,0,primaryOffset),false);
	for(let i=room[14];i<room[15];i++) {
		const bit=primaryOffset+1+i-room[14];
		assert.equal(blocked(extraOffset+i,-0.4,0,0,bit),false);
	}
	assert.equal(blocked(extraOffset+room[14]+1,0,-0.3,0,primaryOffset+2),true);
}

// The undercroft is lit by a finite diffuse return. It must not inherit
// the direct ceiling-pendant contribution or the full outdoor sky.
const field=atlas.subarray(-diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth);
assert.ok(field.every(v=>v & (1<<23)),'Unvisited probe in the surveyed house volume');
function sampleRoom(x,y,z) {
	const cell=Math.floor(x)-diffuseGrid.west+diffuseGrid.width*(Math.floor(y)-diffuseGrid.bottom+diffuseGrid.height*(Math.floor(z)-diffuseGrid.south));
	const packed=field[cell];
	return {bounce:DataUtils.fromHalfFloat(packed&65535),sky:((packed>>>16)&127)/127};
}
// Check the plan independently of the list of rooms that own pendants.
function assertCovered(name,x,y,z) {
	for(const [coordinate,origin,size] of [[x,diffuseGrid.west,diffuseGrid.width],
		[y,diffuseGrid.bottom,diffuseGrid.height],[z,diffuseGrid.south,diffuseGrid.depth]]) {
		assert.ok(coordinate>=origin && coordinate<origin+size,name+' is outside the diffuse bake');
	}
}
for(const channel of baked.channels) {
	const p=channel.point;
	const [x,y,z]=channel.id>=0 ? sources[channel.id] :
		[studySite.z-houseOrigin.z-p.x,p.y+storey,p.z+studySite.x-houseOrigin.x];
	assertCovered('Light source at '+[x,y,z],x,y,z);
}
for(const [level,plan] of [groundFloor,firstFloor].entries()) {
	for(const [name,w,s,e,n] of plan.rooms) {
		assertCovered(name,w,level*storey,s);
		assertCovered(name,e,level*storey+storey,n);
	}
}
assertCovered('Observatory crown',tower.east,tower.deck+tower.radius+1,tower.north);
const bath=washroomPlans.bathroom;
assertCovered('Attic bathroom',bath.plan.east,bath.floorHeight+bath.height,bath.plan.north);
const bulbs=Array.from({length:hall[15]-hall[14]},(_,j)=>hall[14]+j).filter(i=>fixtureData[4*i+3]===7);
assert.equal(bulbs.length,2);
for(const bulb of bulbs) {
	const bit=primaryOffset+1+bulb-hall[14];
	// The socket occludes the vertical ray. Light reaches the table past
	// either side of the socket through the lantern glazing.
	assert.equal(blocked(extraOffset+bulb,0,-1.34,0,bit),true);
	for(const dz of [-1,1]) assert.equal(blocked(extraOffset+bulb,0,-1.34,dz,bit),false);
}
assert.ok(sampleRoom(18,1,3).bounce>0,'The projecting bay must receive a diffuse return');
const under=sampleRoom(stairApproach,1.2,north);
const beside=sampleRoom(east,1.2,north);
assert.ok(under.bounce>0 && under.bounce<0.12,'Expected a modest diffuse return below the balcony: '+JSON.stringify(under));
assert.ok(under.sky<beside.sky,'The balcony should screen more sky than the open stairwell');

// Each stairwell must have penumbrae and fine shadow detail within the
// footprint of one coarse cell. Read the actual records served to the GPU.
assert.ok(1/stairWallScale<=.0125,'Stair shadows need a sample at least every 12.5 mm');
let offset=atlas.length-field.length-stairWallWords;
for(const room of ['Stair','Back stair']){
	const partial=new Set();
	let subcellChanges=0;
	for(const wall of stairWalls.filter(w=>w.room===room)){
		function sample(x,y){
			const pixel=x+wall.width*y;
			return (atlas[offset+(pixel>>1)]>>((pixel%2)*12))&4095;
		}
		for(let y=0;y<wall.height;y++) for(let x=0;x<wall.width;x++){
			const value=sample(x,y);
			for(let shift=0;shift<12;shift+=3){
				const coverage=(value>>shift)&7;
				if(coverage>0 && coverage<7) partial.add(coverage);
			}
			if(x%(stairWallScale/g.scale)!==0 && value!==sample(x-1,y)) subcellChanges++;
		}
		offset+=Math.ceil(wall.width*wall.height/2);
	}
	assert.equal(partial.size,6,room+' does not resolve all intermediate lamp coverages');
	assert.ok(subcellChanges>0,room+' has no subcell shadow detail');
}
assert.equal(offset,atlas.length-field.length);

// Native point and spot lobes at the grate share the same depth map. The
// masonry must block the rear hemisphere while the open mouth lights the rug.
const native=localLampRecords(atlas);
for(const record of native.records) {
	const wordsPerMap=lampMapSize**2/2, start=native.offset+record.index*wordsPerMap;
	const map=atlas.subarray(start,start+wordsPerMap);
	assert.ok(map.some(pair=>(pair&4095)<4095 || (pair>>>12)<4095),'No occluder at '+record.point.toArray());
	assert.ok(map.some(pair=>Math.max(pair&4095,pair>>>12)*lampRange/4095>.45),
		'All shadow rays terminate within the fitting at '+record.point.toArray());
}
const grate=native.records.find(r=>Math.abs(r.point.x-chimneyBreast.x)<.01 && r.point.y<.30 && r.point.z>shell.north-.5);
assert.ok(grate,'Missing firelight bake');
function lampDepth(x,y,record=grate){
	const pixel=x+y*lampMapSize;
	const packed=atlas[native.offset+record.index*lampMapSize**2/2+(pixel>>1)];
	return ((packed>>((pixel%2)*12))&4095)*lampRange/4095;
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
