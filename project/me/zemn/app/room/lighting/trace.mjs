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
import { entryLighting, compressLighting, encodeSurface, bakeRoomReturn, checkEmitterClearance, diffuseFittings } from './diffuse.mjs';
// Build the same fixed architecture as the house renderer in site coordinates.
import * as T from 'three';
import { deflateSync } from "node:zlib";
import { finishProfile, linearMean, fixtureTracer, visibleTriangles, transportMaterial, transportOpacity } from './baker/visibility.mjs';
import { bureauX, bureauZ, bureauTop } from '../client/room-dimensions.js';
import { buildBathroom } from '../client/bathroom.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { prepareTree } from '../client/orchard-specimen.js';
import { buildGarden } from '../client/garden.js';
import { catalogue } from '../catalogue.server.js';
import { furnishOfflineStudy } from '../client/offline-study.mjs';
import { chamberLight, roofLamps, diffuseGrid, skyDirections } from '../client/house-lighting.js';
import { buildArchitecture } from '../client/architecture.js';
import { createSceneWorkshop } from '../client/scene-workshop.js';
import { studyWidth, studyDepth, placeAroundStudy, houseOrigin, studySite, studyYaw, storey } from '../client/country-house-plan.js';

if(process.argv[2]==='--entry') {
	const bytes=readFileSync(process.argv[3]);
	const metadata=JSON.parse(readFileSync(process.argv[4],'utf8'));
	writeFileSync(1,entryLighting(new Int32Array(bytes.buffer,bytes.byteOffset,bytes.length/4),metadata,
		{width:studyWidth,depth:studyDepth,floor:storey,ceiling:2*storey}));
	process.exit(0);
}

if(process.argv[2]==='--compress') {
	const input=Buffer.concat([readFileSync(process.argv[3]),readFileSync(process.argv[4])]);
	const cells=diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth;
	writeFileSync(1,compressLighting(new Int32Array(input.buffer,input.byteOffset,input.length/4),cells,diffuseGrid.width));
	process.exit(0);
}

const [mode,first,second,...rest]=process.argv.slice(2);
if(!['--cycles-scene','--cycles-return','--direct'].includes(mode)) throw Error('A Cycles build action is required');
const inputs=mode==='--cycles-scene' ? rest : mode==='--direct' ? [first,second,...rest] : [second,...rest];

const swatches=JSON.parse(readFileSync(inputs.find(p=>p.endsWith('/swatches.json')),'utf8'));
const textures=new Map();
for(const path of inputs) {
	if(!/\.(png|webp|avif)$/.test(path)) continue;
	const name=path.split('/').pop().split('.')[0];
	const {data,info:{width,height}}=await sharp(readFileSync(path)).ensureAlpha().raw().toBuffer({resolveWithObject:true});
	const map=new T.DataTexture(data,width,height);
	map.colorSpace=T.SRGBColorSpace;
	map.flipY=!path.endsWith('.webp');
	if(/walnut|boards|shed-wood|plotting-oak|bark/.test(name)) map.userData.finish='wood';
	if(/stone|brick|slate/.test(name)) map.userData.finish='stone';
	if(/leaves|needles|woodland/.test(name)) map.userData.finish='foliage';
	if(name==='plaster'||name==='leather') map.userData.finish=name;
	textures.set(name,map);
}
function image(name) {
	const map=textures.get(name);
	assert.ok(map,'Missing material map '+name);
	return map;
}
const means=new WeakMap();
function reflectance(part,m) {
	if(part.isReflector) return m.uniforms?.color?.value ?? new T.Color(.9,.9,.9);
	const {swatch,grainModulation}=m.userData;
	if(swatch) {
		assert.ok(swatches[swatch]?.every(Number.isFinite),'Missing swatch '+swatch);
		return new T.Color(...swatches[swatch]);
	}
	const base=m.color?.clone() ?? new T.Color(.45,.45,.45);
	const pixels=m.map?.image?.data;
	if(!pixels || pixels.length!==4*m.map.image.width*m.map.image.height || pixels.BYTES_PER_ELEMENT!==1) return base;
	if(!means.has(m)) {
		const rgb=linearMean(pixels,m.alphaTest,m.map.colorSpace===T.SRGBColorSpace);
		const value=.3*rgb[0]+.59*rgb[1]+.11*rgb[2];
		// joineryFinish uses the grain to modulate the board stain.
		means.set(m,grainModulation ? new T.Color().setScalar(.52+1.06*value/(value+.16)) : new T.Color(...rgb));
	}
	return base.multiply(means.get(m));
}
const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
loader.register(parser=>({name:'Offline textures',loadTexture:async index=>{
	const texture=parser.json.textures[index];
	return image(parser.json.images[texture.source].uri.split('/').pop().replace(/\.webp$/,''));
}}));
async function specimen(name) {
	const path=inputs.find(path=>path.endsWith('/'+name+'.glb'));
	assert.ok(path,'Missing garden model '+name);
	return loader.parseAsync(Uint8Array.from(readFileSync(path)).buffer,'');
}
const specimens={
	apple:prepareTree((await specimen('apple-tree')).scene),
	spruce:prepareTree((await specimen('norway-spruce')).scene),
	birch:prepareTree((await specimen('silver-birch')).scene),
	cattle:[await specimen('dairy-cow-near'),await specimen('dairy-cow-far')],
};

const scene = new T.Group();
const studyScene = new T.Scene();
const texture = new T.Texture({width:1024,height:768});
const workshop = createSceneWorkshop(studyScene,image('walnut'),image('plaster'),image('leather'));
workshop.surface = (width,height) => ({width,height,texture,redraw() {}});
const studyTargets=[];
buildArchitecture(workshop,image('floorboards'),studyTargets,image('walnut-veneer'));
// Bind the complete checked-in catalogue independently of the build clock.
furnishOfflineStudy(workshop,image("walnut-veneer"),studyTargets,await catalogue(new Date(8640000000000000)),({leaf,width,height})=>{
	// The browser installs this pane with its rain/reflection shader.
	const pane=new T.Mesh(new T.PlaneGeometry(width,height),new T.MeshBasicMaterial());
	pane.material.userData.optics='thin';
	pane.position.set(0,height/2,-.01);
	leaf.add(pane);
});
workshop.finishStaticMeshes();
studyScene.rotation.y = studyYaw;
studyScene.position.set(studySite.x,storey,studySite.z);
scene.add(studyScene);
const washrooms=new T.Scene();
const bathroomWorkshop=createSceneWorkshop(washrooms,image('walnut'),image('plaster'),image('leather'));
bathroomWorkshop.surface=workshop.surface;
const baths=[true,false].map(full=>buildBathroom(bathroomWorkshop,null,full));
scene.add(washrooms);
const estate=buildGarden(studyScene,specimens,{
	woodland:{bare:image('woodland-bare'),leaf:image('woodland-leaf'),thorn:image('thorn-leaves')},
	fields:texture,fieldwork:texture,hay:texture,haycut:texture,lunarAlbedo:texture,
	bankStone:image('bank-stone'),bankStoneNormal:texture,boards:image('barn-boards'),wood:image('weathered-shed-wood'),slate:image('barn-slate'),
	grass:image('orchard-grass'),grassNormal:texture,path:image('orchard-path'),pathNormal:texture,
	stone:image('gate-sandstone'),brick:image('orchard-brick'),brickNormal:texture,walnut:image('walnut'),
	wallPaper:texture,bathroomPlate:texture,floorboards:image('floorboards'),
});
estate.setPassage(true);
const {interior}=estate;
const lighting=chamberLight(interior.windows);
const {sources,rooms,windowData,fixtureData}=lighting;
const observatory=buildObservatory(modellingWorkshop(scene));
// Instantiate the same fittings as the viewer. Collect native point and spot
// emitters after their parent transforms, including secondary spill lobes.
const fittings=new T.Scene(),hearthScene=new T.Scene();
function modellingWorkshop(root) {
	const w=createSceneWorkshop(root,image('walnut'),image('plaster'),image('leather'));
	w.surface=workshop.surface;
	return w;
}
const lamps=modellingWorkshop(fittings);
const prints=new Map();
for(const path of inputs){
	if(/\.(glb|avif|webp|png|json)$/.test(path)) continue;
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
const {hearth:fireplace}=await buildStudyFittings(hearth,studyTargets,gallery,null,undefined,lamps);
// The summer front hangs shut only while the fire is out.
fireplace.advance(true,1,{draw:0,heat:0,leanX:0,leanZ:0});
hearth.finishStaticMeshes();
placeAroundStudy(observatory.room);
lamps.finishStaticMeshes();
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
		const lamp={source,centre:gridPoint(source),kind:9,power:1,transmission:light.userData.shadeTransmission,colour:light.color.toArray(),id:light.isSpotLight ? -2 : -1};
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
studyScene.add(hearthScene,fittings);
const transport={scene,reflectance,toGrid:p=>new T.Vector3(p.z-houseOrigin.z,p.y,p.x-houseOrigin.x),
	exclude:part=>part.name==='Solar sky'};
const origins=[...sources.map(p=>new T.Vector3().fromArray(p)),...emitters.map(e=>gridPoint(e.source))];
if(mode==='--cycles-scene') {
	const metadata=diffuseLights.map(({centre,kind,power,radius,colour,direction,outer,inner,transmission=1})=>({
		centre:centre.toArray(),kind,power:power/transmission, gain:1/transmission,
		// Sample the bulb inside the shade, not a sphere protruding through it.
		radius:transmission<1 ? Math.min(radius ?? .012,.012) : radius,colour,direction:direction?.toArray(),outer,inner
	}));
	const projections=origins.map(origin=>{
		const lamp=metadata.find(m=>origin.distanceToSquared(new T.Vector3(...m.centre))<1e-8);
		return {centre:origin.toArray(),radius:lamp.radius ?? 0,gain:lamp.gain};
	});
	for(const lamp of diffuseLights) assert.ok(origins.some(p=>p.distanceToSquared(lamp.centre)<1e-8),'Missing Cycles projection');
	// Count installed furniture independently of the traversal writing the
	// triangles. Each table owns its top and four turned legs, even when
	// multiple pieces share a batch or the distant proxy starts visible.
	const tables=new Map();
	interior.traverse(part=>{
		for(const owner of part.userData.furnitureOwners ?? []) {
			if(owner?.label.startsWith('Table ')) tables.set(owner,{legs:0,top:false});
		}
	});
	assert.ok(tables.size,'No tables installed');
	// Independently inventory Three's visible draws before streaming. No
	// camera culling, interaction flags or batching rules enter this check.
	scene.traverse(part=>{
		if(part.isLOD) part.levels.forEach(({object},i)=>{object.visible=i===0;});
	});
	const pending=new Map();
	scene.traverseVisible(part=>{
		if(!part.isMesh || part.name==='Solar sky') return;
		const materials=Array.isArray(part.material) ? part.material : [part.material];
		if(!materials.some(m=>m.visible && m.colorWrite && (!m.transparent || m.opacity>0))) return;
		const g=part.geometry;
		if(Math.min(g.drawRange.count,(g.index ?? g.attributes.position).count-g.drawRange.start)<3) return;
		if(part.isInstancedMesh && !part.count) return;
		pending.set(part,new Uint8Array(part.isInstancedMesh ? part.count : 1));
	});
	const draws=pending.size;
	const finishes=[],ranges=[],masks=[],uvBlocks=[],catalog=new Map(),maskIds=new Map();
	const uvBuffer=Buffer.alloc(24*16384);
	let uvBytes=0;
	function flushUV() {
		if(uvBytes) uvBlocks.push(deflateSync(uvBuffer.subarray(0,uvBytes)).toString('base64'));
		uvBytes=0;
	}
	function register(part,m) {
		const profile=finishProfile(part,m);
		if(!profile) return -1;
		if(m.alphaTest>0 && m.map?.image?.data) {
			const {width,height,data}=m.map.image;
			if(!part.geometry.attributes.uv || data.length!==width*height*4) throw Error('Invalid cutout '+part.name);
			if(!maskIds.has(data)) {
				const pixels=Buffer.alloc(width*height);
				for(let i=0;i<pixels.length;i++) pixels[i]=data[i*4+3];
				maskIds.set(data,masks.length);
				masks.push({width,height,pixels:deflateSync(pixels).toString('base64')});
			}
			profile.mask=maskIds.get(data);
			profile.cutoff=m.alphaTest;
			m.map.updateMatrix();
		} else if(profile.kind==='foliage' && m.alphaTest>0) throw Error('Missing leaf mask '+part.name);
		const key=JSON.stringify(profile);
		if(!catalog.has(key)) {
			catalog.set(key,finishes.length);
			finishes.push(profile);
		}
		return catalog.get(key);
	}
	let activePart,activeMaterial,slot;
	const uv=new T.Vector2();
	const optical=[];
	const optics=new Map();
	let previousPart,previousInstance,instances,draw;
	const exported=new Set();
	const tableCentre=gridPoint(new T.Vector3(bureauX,bureauTop,bureauZ));
	let studyTop=false;
	let triangles=0;
	const fd=openSync(second,'w'),chunk=Buffer.alloc(48*8192);
	let offset=0;
	try {
		for(const {tri,part,material,instance,reflected,ids} of visibleTriangles(transport)) {
			let {a,b,c,colour}=tri;
			if(draw!==part) { draw=part; instances=pending.get(part); }
			instances[instance]=1;
			const opacity=transportOpacity(part,material);
			if(!studyTop && opacity===1 && Math.abs(a.y-tableCentre.y)<.001 && tri.containsPoint(tableCentre)
				&& Math.abs(tri.getNormal(new T.Vector3()).y)>.99) studyTop=true;
			if((part!==previousPart || instance!==previousInstance) && opacity===1) {
				previousPart=part;
				previousInstance=instance;
				exported.add(part);
				const table=tables.get(part.userData.furnitureOwners?.[instance]);
				if(table) {
					if(part.parent.isLOD && part.parent.levels[0].object===part) table.legs++;
					else {
						// An intact board spans both directions. Aprons,
						// brass collars and the contact decals do not.
						const pose=new T.Matrix4();
						part.getMatrixAt(instance,pose);
						const size=new T.Vector3().setFromMatrixScale(pose);
						if(size.x>.2 && size.z>.2 && size.y<.06) table.top=true;
					}
				}
			}
			if(part!==activePart || material!==activeMaterial) {
				activePart=part;
				activeMaterial=material;
				slot=register(part,material);
			}
			const masked=slot>=0 && finishes[slot].mask!==undefined;
			if(masked) {
				for(const id of ids) {
					uv.fromBufferAttribute(part.geometry.attributes.uv,id).applyMatrix3(material.map.matrix);
					uvBuffer.writeFloatLE(uv.x,uvBytes);
					uvBuffer.writeFloatLE(material.map.flipY ? 1-uv.y : uv.y,uvBytes+4);
					uvBytes+=8;
				}
				if(uvBytes===uvBuffer.length) flushUV();
			}
			if(opacity===1 || masked) {
				assert.ok(slot>=0,'Opaque material without transport model');
				const last=ranges.at(-1);
				if(last && last[1]===triangles && last[2]===slot) last[1]++;
				else ranges.push([triangles,triangles+1,slot]);
			} else {
				const last=optical.at(-1);
				if(!optics.has(material)) optics.set(material,transportMaterial(material));
				const medium=optics.get(material);
				// The site-to-grid X/Z swap reverses winding. Glass needs
				// outward normals to choose the correct side of the interface.
				if(medium && !reflected) [b,c]=[c,b];
				if(last && last[1]===triangles && last[2]===opacity && last[3]===medium) last[1]++;
				else optical.push([triangles,triangles+1,opacity,medium]);
			}
			triangles++;
			for(const value of [a.x,a.y,a.z,b.x,b.y,b.z,c.x,c.y,c.z,colour.r,colour.g,colour.b]) {
				chunk.writeFloatLE(value,offset);
				offset+=4;
			}
			if(offset===chunk.length) {writeSync(fd,chunk);offset=0;}
		}
		if(offset) writeSync(fd,chunk.subarray(0,offset));
	} finally {closeSync(fd);}
	const missing=[];
	for(const [part,instances] of pending) {
		const index=instances.indexOf(0);
		if(index>=0) missing.push([part.name,part.parent.name,part.geometry.type,index]);
	}
	assert.equal(missing.length,0,'Missing visible instances '+JSON.stringify(missing.slice(0,10)));
	assert.ok(studyTop,'Missing study writing table at its surveyed height');
	for(const [owner,table] of tables) {
		assert.equal(table.legs,4,'Missing full-detail legs for '+owner.label);
		assert.ok(table.top,'Missing surface for '+owner.label);
	}
	for(const root of [interior,hearthScene,fittings,observatory.room,...baths.map(b=>b.room)]) {
		let included=false;
		root.traverse(part=>{if(exported.has(part)) included=true;});
		assert.ok(included,'Missing scene geometry '+root.name);
	}
	console.error('Cycles triangles',triangles,'optical ranges',optical.length,'tables',tables.size,'meshes',draws);
	flushUV();
	const coverage={};
	for(const [a,b,index] of ranges) {
		const kind=finishes[index].kind;
		coverage[kind]=(coverage[kind]??0)+b-a;
	}
	for(const family of ['wood','fabric','metal','mirror','foliage','ceramic','plaster','stone'])
		assert.ok(coverage[family]>0,'Missing finish '+family);
	assert.ok(masks.length && uvBlocks.length,'Missing leaf cutouts');
	assert.ok(optical.some(range=>range[3]?.kind==='water'),'Missing water interfaces');
	console.error('Material coverage',coverage,'masks',masks.length,'slots',finishes.length);
	assert.equal([...ranges,...optical].reduce((n,[a,b])=>n+b-a,0),triangles);
	writeFileSync(first,JSON.stringify({triangles,finishes,ranges,masks,uvBlocks,optical,projections,grid:diffuseGrid,lamps:[...metadata,...skyDirections]}));
	process.exit(0);
}
const lampTracer=fixtureTracer(transport);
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
