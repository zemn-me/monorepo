import { lampMapSize, lampRange } from '../client/lightmap-codec.js';
import assert from 'node:assert/strict';
import { buildEstateLanterns, estateLamps } from '../client/estate-lanterns.js';
import { closeSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { orbitSamples } from '../client/baked-local-lights.js';
import { buildStudyFittings } from '../client/study-fittings.js';
import { gallerySubjects } from '../client/seasonal-gallery.js';
import { buildObservatory } from '../client/observatory.js';
import { bakeLampDepth } from './trace/lamp-depth.js';
import { estateHeight } from '../client/estate-height.js';
import { onEstate, fromEstate, siteYaw } from '../client/estate-site.js';
import { entryLighting, compressLighting, encodeSurface, bakeRoomReturn, checkEmitterClearance, diffuseFittings } from './diffuse.mjs';
// Build the same fixed architecture as the house renderer in site coordinates.
import * as T from 'three';
import { fixtureTracer } from './baker/visibility.mjs';
import { buildBathroom } from '../client/bathroom.js';
import { buildGardenEntrance, footOfSteps } from '../client/garden-entrance.js';
import { chamberLight, roofLamps, diffuseGrid, stairWalls, stairWallScale, tableCharts, skyDirections } from '../client/house-lighting.js';
import { buildArchitecture } from '../client/architecture.js';
import { createSceneWorkshop } from '../client/scene-workshop.js';
import { groundFloor, studyWidth, studyDepth, libraryPoint, placeAroundStudy, houseOrigin, studySite, studyYaw, storey } from '../client/country-house-plan.js';

if(process.argv[2]==='--entry') {
	const bytes=readFileSync(process.argv[3]);
	const metadata=JSON.parse(readFileSync(process.argv[4],'utf8'));
	writeFileSync(1,entryLighting(new Int32Array(bytes.buffer,bytes.byteOffset,bytes.length/4),metadata,
		{width:studyWidth,depth:studyDepth,floor:storey,ceiling:2*storey}));
	process.exit(0);
}

if(process.argv[2]==='--compress') {
	const input=Buffer.concat(process.argv.slice(3).map(path=>readFileSync(path)));
	const charts=[...stairWalls.map(w=>({...w,stride:4})),...tableCharts.map(w=>({...w,stride:1}))];
	const cells=diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth;
	writeFileSync(1,compressLighting(new Int32Array(input.buffer,input.byteOffset,input.length/4),charts,cells,diffuseGrid.width));
	process.exit(0);
}

const scene = new T.Group();
const garden = new T.Group();
const gardenOrigin = fromEstate(0,0);
garden.position.set(gardenOrigin.x,0,gardenOrigin.z);
garden.rotation.y=siteYaw;
scene.add(garden);
const {interior}=buildGardenEntrance(garden,estateHeight(footOfSteps.x,footOfSteps.y)+.045,scene,(east,north)=>{
	const point=libraryPoint(east,north),at=onEstate(point.x,point.z);
	return estateHeight(at.x,at.z);
});
buildEstateLanterns(scene);
interior.setOccupied(true);
const studyScene = new T.Scene();
const texture = new T.Texture();
const workshop = createSceneWorkshop(studyScene,texture,texture,texture);
workshop.surface = (width,height) => ({width,height,texture,redraw() {}});
buildArchitecture(workshop,texture,[]);
workshop.finishStaticMeshes();
studyScene.rotation.y = studyYaw;
studyScene.position.set(studySite.x,storey,studySite.z);
scene.add(studyScene);
const washrooms=new T.Scene();
const bathroomWorkshop=createSceneWorkshop(washrooms,texture,texture,texture);
bathroomWorkshop.surface=workshop.surface;
const baths=[true,false].map(full=>buildBathroom(bathroomWorkshop,null,full));
scene.add(washrooms);
const lighting=chamberLight(interior.windows);
const {sources,rooms,primaryOffset,extraOffset,windowData,fixtureData}=lighting;
const observatory=buildObservatory(modellingWorkshop(scene));
// The ground is a reflector and an occluder for outdoor lanterns. Sample the
// same graded terrain used by the pasture mesh in the viewer.
const soil=new T.PlaneGeometry(diffuseGrid.depth,diffuseGrid.width,diffuseGrid.depth,diffuseGrid.width);
soil.rotateX(-Math.PI/2);
soil.translate(houseOrigin.x+diffuseGrid.south+diffuseGrid.depth/2,0,houseOrigin.z+diffuseGrid.west+diffuseGrid.width/2);
const positions=soil.attributes.position;
for(let i=0;i<positions.count;i++) {
	const point=onEstate(positions.getX(i),positions.getZ(i));
	positions.setY(i,estateHeight(point.x,point.z));
}
scene.add(new T.Mesh(soil,new T.MeshLambertMaterial({color:0x62764b})));
// Instantiate the same fittings as the viewer. Collect native point and spot
// emitters after their parent transforms, including secondary spill lobes.
const fittings=new T.Scene(),hearthScene=new T.Scene();
function modellingWorkshop(root) {
	const w=createSceneWorkshop(root,texture,texture,texture);
	w.surface=workshop.surface;
	return w;
}
const lamps=modellingWorkshop(fittings);
const prints=new Map();
const [mode,first,second,...rest]=process.argv.slice(2);
if(!['--cycles-scene','--cycles-return','--direct'].includes(mode)) throw Error('A Cycles build action is required');
const posters=mode==='--cycles-scene' ? rest : mode==='--direct' ? [first,second,...rest] : [second,...rest];
for(const path of posters){
	const bytes=readFileSync(path);
	const {width,height}=await sharp(bytes).metadata();
	const digest=createHash('sha256').update(bytes).digest('hex');
	prints.set(digest,new T.Texture({width,height}));
}
const gallery=gallerySubjects().map(hero=>{
	const image=prints.get(hero.poster.src.split('/').pop().split('.')[0]);
	if(!image) throw Error('Missing gallery image dimensions for '+hero.caption);
	return {...hero,texture:image};
});
const hearth=modellingWorkshop(hearthScene);
const studyTargets=[];
const {hearth:fireplace}=await buildStudyFittings(hearth,studyTargets,gallery,null,undefined,lamps);
// The summer front hangs shut only while the fire is out.
fireplace.advance(true,1,{draw:0,heat:0,leanX:0,leanZ:0});
hearth.finishStaticMeshes();
placeAroundStudy(observatory.room);
fittings.add(observatory.room);
// Exercise the installed controls before paying for the bake. A newly added
// source must actually lose and regain power through a reachable switch.
function verifySwitches() {
	const lanterns=buildEstateLanterns(new T.Group());
	interior.userData.setEstatePower=lanterns.setPower;
	interior.userData.setRoomPower=lighting.setRoomPower;
	interior.userData.setLampPower=lighting.setLampPower;
	for(const bath of baths) bath.room.userData.setRoomPower=lighting.setRoomPower;
	const data=lighting.texture.image.data;
	const start=lighting.roomDataOffset;
	const fixtures=start-fixtureData.length;
	const powers=rooms.map((_,i)=>start+i*20+6);
	const kinds=Array.from({length:fixtureData.length/4},(_,i)=>fixtures+4*i+3);
	const controls=new Set(),native=new Set();
	for(const fire of interior.fires) fire.advance(true,1,{draw:0,heat:0,leanX:0,leanZ:0});
	for(const target of studyTargets) if(target.userData.pressSwitch) controls.add(target.userData.pressSwitch);
	for(const root of [scene,hearthScene,fittings]) root.traverse(part=>{
		if(part.name==='Grate draught control') controls.add(part.userData.operate);
		if(part.userData.wallSwitch) controls.add(part.userData.wallSwitch);
		if((part.isPointLight || part.isSpotLight) && !part.userData.skyAperture)
			native.add(part);
	});
	// Also catch two working switches wired to each other's rooms.
	for(const [key,{index,fixedEnd}] of lighting.roomCircuits) {
		const plates=[];
		scene.traverse(part=>{if(part.userData.lightCircuit===key) plates.push(part);});
		assert.equal(plates.length,1,'Expected one wall switch for '+key);
		const toggle=plates[0].userData.operate;
		toggle();
		for(const [i,offset] of powers.entries())
			assert.equal(data[offset],i===index ? 0 : Math.fround(rooms[i][6]),'Pendant circuit '+key);
		for(const [i,offset] of kinds.entries())
			assert.equal(data[offset],i>=rooms[index][14] && i<fixedEnd ? -1 : fixtureData[4*i+3],'Fixture circuit '+key);
		toggle();
	}
	const checks=[
		...powers.map((offset,i)=>({name:'room pendant '+rooms[i].slice(0,2),read:()=>data[offset],off:0})),
		...kinds.map((offset,i)=>({name:'fixture '+fixtureData.slice(4*i,4*i+3),read:()=>data[offset],off:-1})),
		{name:'estate lanterns',read:()=>lanterns.power.value,off:0},
		{name:'attic lights',read:()=>interior.userData.roofPower.value,off:0},
		...[...native].map(light=>({name:light.name || light.type+' at '+light.position.toArray(),read:()=>light.intensity,off:0})),
	];
	assert.equal(powers.length+kinds.length+estateLamps.length+roofLamps.length,sources.length);
	const paired=new Set();
	for(const toggle of controls) {
		const initial=checks.map(check=>check.read());
		toggle();
		for(const [i,check] of checks.entries())
			if(initial[i]!==check.off && check.read()===check.off) paired.add(check);
		toggle();
		for(const [i,check] of checks.entries())
			assert.equal(check.read(),initial[i],'Switch did not restore '+check.name);
	}
	assert.deepEqual(checks.filter(check=>!paired.has(check)).map(check=>check.name),[],'Unpaired light sources');
	for(const fire of interior.fires) fire.advance(false,4,{draw:0,heat:0,leanX:0,leanZ:0});
}
verifySwitches();
const emitters=[];
const diffuseLights=diffuseFittings(lighting,estateLamps.length);
const gridPoint=p=>new T.Vector3(studySite.z-houseOrigin.z-p.x,p.y+storey,p.z+studySite.x-houseOrigin.x);
function collect(light,toStudy=p=>p) {
	if(!(light.isPointLight || light.isSpotLight)) return;
	const p=toStudy(light.getWorldPosition(new T.Vector3()));
	const radius=light.userData.orbitRadius;
	for(let i=0;i<(radius ? orbitSamples : 1);i++){
		const source=p.clone();
		if(radius){
			const angle=2*Math.PI*i/orbitSamples;
			source.copy(light.parent.localToWorld(new T.Vector3(-radius*Math.cos(angle),light.position.y,radius*Math.sin(angle))));
		}
		const lamp={source,centre:gridPoint(source),kind:9,power:1,colour:light.color.toArray(),id:light.isSpotLight ? -2 : -1};
		if(light.isSpotLight) {
			lamp.direction=gridPoint(toStudy(light.target.getWorldPosition(new T.Vector3()))).sub(lamp.centre).normalize();
			lamp.outer=Math.cos(light.angle);
			lamp.inner=Math.cos(light.angle*(1-light.penumbra));
		}
		diffuseLights.push(lamp);
		if(!emitters.some(e=>e.source.distanceToSquared(source)<1e-8)) emitters.push({source,orbit:!!radius});
	}
}
// The other grates are modelled in survey space. The lookup table uses
// study coordinates just like the runtime camera and the study fireplace.
const siteToStudy=p=>new T.Vector3(studySite.z-p.z,p.y-storey,p.x-studySite.x);
for(const fire of interior.fires) {
	collect(fire.source,siteToStudy);
	collect(fire.spill,siteToStudy);
}
fittings.traverse(collect);
hearthScene.traverse(collect);
studyScene.add(hearthScene,observatory.room);
// Lamp housings are emitters. The fireback, walls, floors and chimney are
// occluders; the luminous coals must not enclose their own light source.
const lampTracer=fixtureTracer({scene,toGrid:p=>new T.Vector3(p.z-houseOrigin.z,p.y,p.x-houseOrigin.x),
	exclude:part=>part.userData.emitsLight || part.userData.houseDoor || part.userData.operate || part.userData.lampHousing ||
		part.userData.casementAt,
	excludeMaterial:m=>m.userData.lampHousing || m.userData.leadedPane || m.emissiveMap});
const origins=[...sources.map(p=>new T.Vector3().fromArray(p)),...emitters.map(e=>gridPoint(e.source))];
if(mode==='--cycles-scene') {
	const metadata=diffuseLights.map(({centre,kind,power,radius,colour,direction,outer,inner})=>({
		centre:centre.toArray(),kind,power,radius,colour,direction:direction?.toArray(),outer,inner
	}));
	const walls=stairWalls.map(wall=>{
		const room=groundFloor.rooms.find(([name])=>name===wall.room);
		const i=rooms.findIndex(r=>r[0]===room[1] && r[1]===room[2] && r[4]===0);
		const indices=[primaryOffset+i];
		for(let j=rooms[i][14];j<rooms[i][15];j++) indices.push(extraOffset+j);
		if(indices.length>4) throw Error('Stair wall bake exceeds four fixtures');
		return {...wall,lights:indices};
	});
	const tableSlots=[...lighting.lampFixtures.values()];
	assert.equal(tableSlots.length,tableCharts.length);
	for(const [i,chart] of tableCharts.entries()) {
		const slot=extraOffset+tableSlots[i];
		const [x,,z]=metadata[slot].centre;
		assert.ok(Math.hypot(chart.centre[0]-x,chart.centre[2]-z)<.001);
		walls.push({...chart,lights:[slot]});
	}
	const projections=origins.map((origin,i)=>({centre:origin.toArray(),radius:i<sources.length ? metadata[i].radius : 0}));
	for(const lamp of diffuseLights) assert.ok(origins.some(p=>p.distanceToSquared(lamp.centre)<1e-8),'Missing Cycles projection');
	writeFileSync(first,JSON.stringify({projections,grid:diffuseGrid,lamps:[...metadata,...skyDirections],walls,scale:stairWallScale}));
	const fd=openSync(second,'w'),chunk=Buffer.alloc(48*8192);
	let offset=0;
	try {
		for(const {a,b,c,colour} of lampTracer.surfaces()) {
			for(const value of [a.x,a.y,a.z,b.x,b.y,b.z,c.x,c.y,c.z,colour.r,colour.g,colour.b]) {
				chunk.writeFloatLE(value,offset);
				offset+=4;
			}
			if(offset===chunk.length) {writeSync(fd,chunk);offset=0;}
		}
		if(offset) writeSync(fd,chunk.subarray(0,offset));
	} finally {closeSync(fd);}
	process.exit(0);
}
if(mode==='--cycles-return') {
	const returns=readFileSync(first);
	const cells=diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth;
	diffuseLights.push(...skyDirections);
	if(returns.length!==cells*diffuseLights.length*12) throw Error('Incomplete Cycles light groups');
	const values=new Float32Array(returns.buffer,returns.byteOffset,returns.length/4);
	writeFileSync(1,bakeRoomReturn(lampTracer,diffuseGrid,rooms,windowData,diffuseLights,values));
	process.exit(0);
}
checkEmitterClearance(lampTracer,diffuseLights);
// All local emitters use the same light-space triangle atlas. Native
// point and spot lobes at a common position share a single projection.
const metadata=[];
for(const {source,orbit} of emitters) {
	metadata.push(...source.toArray().map(v=>Math.round(v*1000)),Number(orbit));
}
const offsets=new Float32Array(origins.length);
let words=offsets.length;
const planes=origins.map((origin,i)=>{
	const raw=bakeLampDepth(direction=>{
		const hit=lampTracer.surface(origin,direction,lampRange);
		return hit ? origin.distanceTo(hit.point) : lampRange;
	});
	offsets[i]=words;
	const plane=encodeSurface(raw,0,lampMapSize,lampMapSize,1,true);
	words+=plane.length;
	return plane;
});
if(words>=2**24) throw Error('Lamp atlas exceeds exact shader addressing');
for(const block of [offsets,...planes,new Int32Array([...metadata,emitters.length,sources.length])])
	process.stdout.write(Buffer.from(block.buffer));
