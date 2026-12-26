import assert from 'node:assert/strict';
import { buildEstateLanterns, estateLamps } from '../client/estate-lanterns.js';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { lampRange, orbitSamples } from '../client/baked-local-lights.js';
import { buildStudyFittings } from '../client/study-fittings.js';
import { gallerySubjects } from '../client/seasonal-gallery.js';
import { buildObservatory } from '../client/observatory.js';
import { bakeLampDepth } from './trace/lamp-depth.js';
import { estateHeight } from '../client/estate-height.js';
import { onEstate } from '../client/estate-site.js';
import { bakeRoomReturn, diffuseFittings } from './diffuse.mjs';
// Build the same fixed architecture as the house renderer in site coordinates.
import * as T from 'three';
import { bakeFixtureVisibility,fixtureTracer } from './baker/visibility.mjs';
import { buildBathroom } from '../client/bathroom.js';
import { buildCountryHouse } from '../client/country-house.js';
import { chamberLight, roofLamps, fixtureGrid, diffuseGrid, stairWalls, stairWallScale } from '../client/house-lighting.js';
import { buildArchitecture } from '../client/architecture.js';
import { createSceneWorkshop } from '../client/scene-workshop.js';
import { groundFloor, placeAroundStudy, houseOrigin, studySite, studyYaw, storey } from '../client/country-house-plan.js';

const scene = new T.Group();
const finishes = Object.fromEntries(['slate','stone','joinery','iron','facing','brick']
	.map(name => [name, new T.MeshStandardMaterial()]));
const interior = buildCountryHouse(scene, finishes);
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
const spans=[],bits=sources.map((_,i)=>i);
for(const [r,room] of rooms.entries()) {
	const bounds=[room[0],room[4],room[1]-(room[7]===1 ? 3 : 0),
		room[2],room[5],room[3]];
	spans[primaryOffset+r]=bounds;
	bits[primaryOffset+r]=primaryOffset;
	for(let i=room[14];i<room[15];i++) {
		spans[extraOffset+i]=bounds;
		bits[extraOffset+i]=primaryOffset+1+i-room[14];
	}
}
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
const tracer=fixtureTracer({
	scene,
	toGrid:p=>new T.Vector3(p.z-houseOrigin.z,p.y,p.x-houseOrigin.x),
	exclude:part=>part.userData.houseDoor || part.userData.operate || part.userData.lampHousing ||
		part.userData.casementAt || part.userData.furnishedChamber,
	excludeMaterial:material=>material.userData.lampHousing || material.userData.leadedPane,
});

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
for(const path of process.argv.slice(2)){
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
function collect(light) {
	if(!(light.isPointLight || light.isSpotLight)) return;
	const p=light.getWorldPosition(new T.Vector3());
	const radius=light.userData.orbitRadius;
	for(let i=0;i<(radius ? orbitSamples : 1);i++){
		const source=p.clone();
		if(radius){
			const angle=2*Math.PI*i/orbitSamples;
			source.copy(light.parent.localToWorld(new T.Vector3(-radius*Math.cos(angle),light.position.y,radius*Math.sin(angle))));
		}
		const lamp={source,centre:gridPoint(source),kind:9,power:1,id:light.isSpotLight ? -2 : -1};
		if(light.isSpotLight) {
			lamp.direction=gridPoint(light.target.getWorldPosition(new T.Vector3())).sub(lamp.centre).normalize();
			lamp.outer=Math.cos(light.angle);
			lamp.inner=Math.cos(light.angle*(1-light.penumbra));
		}
		diffuseLights.push(lamp);
		if(!emitters.some(e=>e.source.distanceToSquared(source)<1e-8)) emitters.push({source,orbit:!!radius});
	}
}
// The other grates are modelled in survey space. The lookup table uses
// study coordinates just like the runtime camera and the study fireplace.
for(const fire of interior.fires) {
	const p=fire.source.getWorldPosition(new T.Vector3());
	const source=new T.Vector3(studySite.z-p.z,p.y-storey,p.x-studySite.x);
	emitters.push({source,orbit:false});
	diffuseLights.push({source,centre:gridPoint(source),kind:9,power:1,id:-1});
}
fittings.traverse(collect);
hearthScene.traverse(collect);
process.stdout.write(bakeFixtureVisibility({tracer,grid:fixtureGrid,sources,bits,spans}));
studyScene.add(hearthScene,observatory.room);
// Lamp housings are emitters. The fireback, walls, floors and chimney are
// occluders; the luminous coals must not enclose their own light source.
const lampTracer=fixtureTracer({scene,toGrid:p=>new T.Vector3(p.z-houseOrigin.z,p.y,p.x-houseOrigin.x),
	exclude:part=>part.userData.emitsLight || part.userData.houseDoor || part.userData.operate || part.userData.lampHousing ||
		part.userData.casementAt,
	excludeMaterial:m=>m.userData.lampHousing || m.userData.leadedPane || m.emissiveMap});
const metadata=[];
for(const {source,orbit} of emitters){
	metadata.push(...source.toArray().map(v=>Math.round(v*1000)),Number(orbit));
	const origin=new T.Vector3(studySite.z-houseOrigin.z-source.x,source.y+storey,source.z+studySite.x-houseOrigin.x);
	process.stdout.write(bakeLampDepth(direction=>{
		direction.x=-direction.x;
		const hit=lampTracer.surface(origin,direction,lampRange);
		return hit ? origin.distanceTo(hit.point) : lampRange;
	}));
}
process.stdout.write(Buffer.from(new Int32Array([...metadata,emitters.length]).buffer));
// Integrate the apparent luminous disc from each plaster sample. The ray
// starts just proud of the finish so the wall cannot shadow itself.
for(const wall of stairWalls) {
	const room=groundFloor.rooms.find(([name])=>name===wall.room);
	const index=rooms.findIndex(r=>r[0]===room[1] && r[1]===room[2] && r[4]===0);
	const record=rooms[index];
	const lights=[sources[primaryOffset+index],...sources.slice(extraOffset+record[14],extraOffset+record[15])];
	if(lights.length>4) throw Error('Stair wall bake exceeds four fixtures');
	const samples=new Int32Array(Math.ceil(wall.width*wall.height/2));
	const {ray,blocked}=tracer;
	const receiver=new T.Vector3(),across=new T.Vector3(),up=new T.Vector3(),axis=new T.Vector3();
	const centres=lights.map(v=>new T.Vector3(...v));
	for(let y=0;y<wall.height;y++) for(let x=0;x<wall.width;x++){
		const run=wall.start+(x+.5)/stairWallScale,line=wall.line+.003*wall.sign;
		receiver.set(wall.alongZ ? line : run,(y+.5)/stairWallScale,wall.alongZ ? run : line);
		let value=0;
		for(const [slot,centre] of centres.entries()) {
			axis.subVectors(centre,receiver).normalize();
			across.set(0,1,0);
			if(Math.abs(axis.y)>.99) across.set(1,0,0);
			across.cross(axis).normalize();
			up.crossVectors(axis,across);
			// The stair pendants are 290 mm across; bracket globes are 193 mm.
			const radius=slot===0 ? .145 : .0965;
			let clear=0;
			for(let i=0;i<4;i++){
				ray.origin.copy(receiver);
				ray.direction.copy(centre).addScaledVector(across,(i&1 ? radius : -radius)*.5)
					.addScaledVector(up,(i&2 ? radius : -radius)*.5).sub(receiver);
				const d=ray.direction.lengthSq();
				ray.direction.normalize();
				if(!blocked(d)) clear++;
			}
			value|=clear<<(slot*3);
		}
		const pixel=x+y*wall.width;
		samples[pixel>>1]|=value<<((pixel%2)*12);
	}
	process.stdout.write(Buffer.from(samples.buffer));
}
process.stdout.write(bakeRoomReturn(lampTracer,diffuseGrid,rooms,windowData,diffuseLights));
