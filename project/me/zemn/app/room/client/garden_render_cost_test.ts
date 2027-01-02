import { diffuseMixer } from "./lightmap-codec.js";
import { collectVisibleArchitecture, transmissionBackdrop } from './visible-geometry.js';
import { retainRoomTransforms } from './rigid-parts.js';
import { bindDiffuseLighting, installLocalLampBake, streamReceivers } from './baked-local-lights.js';
import { chamberLight, lampDomains, diffuseGrid, diffuseSliceRows, diffuseTexel } from './house-lighting.js';
import { walkingSpeed } from './walking-motion.js';
import { desktopFrameReport, houseWalkPath, houseWalkthrough } from './house-walkthrough.js';
import { houseDepthMesh } from './house-depth.js';
import { PartitionDepth } from './partition-depth.js';
import { chimneySmoke, buildValleyCottages } from './valley-cottages.js';
import { createEstateRain } from './estate-rain.js';
import { singers } from './garden-birds.js';
import { choosePerches } from './bird-propagation.js';
import { prepareAlongside, prepareReflection, prepareView, surveyDraw, warmExteriorDetails, warmCasements, warmReflectionDetails, warmLinkedPrograms } from './prepare-view.js';
import { walkingPixelRatio } from './frame-budget.js';
import { axis, porch, fromStudy, libraryPoint, mainStair, stairCrossHead, gardenFront, passage, toStudy, storey, houseOrigin, hallWidth, serviceEnd } from './country-house-plan.js';
import { estateToStudy } from './estate-site.js';
import { terrainEdge, diffractionLoss } from './train-propagation.js';
import { trainSeconds } from './railway.js';
import { gardenWindowView } from './garden-visibility.js';
import { banks } from '#root/project/me/zemn/app/room/terrain/farway-relief.js';
import { seededRandom } from '#root/ts/math/random/seeded.js';
import { expect, test } from '@jest/globals';
import * as T from 'three';
import { branchWood } from './branch-wood.js';
import { lastYearsWood } from './orchard-growth.js';
import { fieldHedges } from './field-hedge.js';
import { createRoomControls } from './room-controls.js';
import { buildGarden } from './garden.js';
import { transitionMilliseconds } from './climate-transition.js';
import { gardenGate } from './garden-path.js';
import { studyClimate } from './weather.js';
import { getSeason } from '#root/ts/time/season.js';
import { studyViewDistance } from './room-dimensions.js';
import { bankShelter, fieldSurvey, meadowGate, outerSurveyRadius, valleyHeight, woodlandShade } from './coly-landscape.js';

test('draw batches follow exactly the selected furniture and release pieces that move or change shape',()=>{
	const scene=new T.Scene(),material=new T.MeshStandardMaterial(),geometry=new T.BoxGeometry();
	const parts=Array.from({length:6},()=>new T.Mesh(geometry.clone(),material));
	scene.add(...parts);
	const item=(part:T.Mesh)=>({id:part.id,object:part,geometry:part.geometry,material,materialVariant:0,
		groupOrder:0,renderOrder:0,z:0,group:null});
	const opaque=parts.map(item);
	const list={opaque,finish(){}};
	const probe=new T.Scene();
	const reflection={opaque:parts.slice(0,2).map(item),finish(){}};
	const original=reflection.finish;
	const renderer={supportsStaticIndexRanges:true,extensions:{has:()=>false},renderLists:{get:(view:T.Scene)=>view===probe ? reflection : list},xr:{isPresenting:false}} as unknown as T.WebGLRenderer;
	const close=collectVisibleArchitecture(renderer,scene,scene,probe);
	function select(...indices:number[]){
		opaque.splice(0,opaque.length,...indices.map(i=>item(parts[i]!)));
		list.finish();
		return opaque;
	}
	expect(select(0,2,5)).toHaveLength(1);
	expect(opaque[0]!.geometry.drawRange.count).toBe(3*geometry.index!.count);
	reflection.finish();
	expect(reflection.opaque).toHaveLength(1);
	expect(reflection.opaque[0]!.geometry.drawRange.count).toBe(2*geometry.index!.count);
	expect(select(0,2,5)[0]!.geometry.drawRange.count).toBe(3*geometry.index!.count);
	Object.assign(renderer.xr,{isPresenting:true});
	expect(select(0,2,5)).toHaveLength(1);
	parts[5]!.layers.set(2);
	expect(select(0,2,5)).toHaveLength(2);
	expect(opaque[1]!.object).toBe(parts[5]);
	parts[5]!.layers.set(0);
	parts[2]!.position.x=1;
	parts[2]!.updateMatrixWorld();
	expect(select(0,2)).toHaveLength(2);
	expect(opaque[1]!.object).toBe(parts[2]);
	parts[5]!.geometry.setAttribute('position',geometry.getAttribute('position').clone());
	expect(select(1,5)).toHaveLength(2);
	expect(opaque[1]!.object).toBe(parts[5]);
	close();
	expect(reflection.finish).toBe(original);
	expect(select(0,1)).toHaveLength(2);
});

test('multi-draw retains per-instance transforms and the byte offsets of nonadjacent furniture',()=>{
	const scene=new T.Scene(),material=new T.MeshStandardMaterial();
	const parts=Array.from({length:5},(_,i)=>{
		const mesh=new T.InstancedMesh(new T.BoxGeometry(1+i,1,1),material,2);
		mesh.setMatrixAt(1,new T.Matrix4().makeTranslation(i,2,3));
		mesh.setColorAt(1,new T.Color(0xff0000));
		return mesh;
	});
	scene.add(...parts);
	const opaque=parts.filter((_,i)=>i%2===0).map(object=>({id:object.id,object,material,geometry:object.geometry,
		groupOrder:0,renderOrder:0,z:0,group:null}));
	const list={opaque,finish(){}};
	const renderer={supportsStaticIndexRanges:true,extensions:{has:()=>true},renderLists:{get:()=>list},xr:{isPresenting:false}} as unknown as T.WebGLRenderer;
	const close=collectVisibleArchitecture(renderer,scene,scene);
	list.finish();
	expect(opaque).toHaveLength(1);
	const mesh=opaque[0]!.object as typeof opaque[number]["object"] & {staticIndexRanges:{starts:Int32Array,counts:Int32Array,length:number}};
	const {starts,counts,length}=mesh.staticIndexRanges;
	expect(length).toBe(3);
	expect([...starts.slice(0,3)]).toEqual([0,288,576]);
	expect([...counts.slice(0,3)]).toEqual([72,72,72]);
	const vertex=24*(2*4+1);
	expect(mesh.geometry.attributes.instanceMatrix!.array[16*vertex+12]).toBe(4);
	expect(mesh.geometry.attributes.instanceColor!.getX(vertex)).toBe(1);
	close();
});

test('retaining rigid transforms follows a moved ancestor even after another query updated it',()=>{
	const root=new T.Group(),hinge=new T.Group(),leaf=new T.Mesh();
	root.add(hinge);hinge.add(leaf);leaf.position.x=1;
	root.updateMatrixWorld();
	retainRoomTransforms(root);
	hinge.rotation.y=Math.PI/2;
	hinge.getWorldPosition(new T.Vector3());
	root.updateMatrixWorld();
	expect(leaf.getWorldPosition(new T.Vector3()).z).toBeCloseTo(-1);
	root.add(leaf);
	root.updateMatrixWorld();
	expect(leaf.getWorldPosition(new T.Vector3()).x).toBeCloseTo(1);
});

test('hidden branches retain queries and catch up before becoming visible',()=>{
	const root=new T.Scene(),room=new T.Group(),leaf=new T.Mesh();
	root.add(room);
	room.add(leaf);
	retainRoomTransforms(root);
	root.updateMatrixWorld();
	room.visible=false;
	root.position.x=4;
	leaf.position.y=3;
	root.updateMatrixWorld();
	expect(leaf.matrixWorld.elements[13]).toBe(0);
	expect(leaf.getWorldPosition(new T.Vector3()).toArray()).toEqual([4,3,0]);
	root.position.x=7;
	root.updateMatrixWorld();
	room.visible=true;
	root.updateMatrixWorld();
	expect(leaf.matrixWorld.elements[12]).toBe(7);
});

test('filtering baked diffuse light keeps slice edges and each switched source independent',()=>{
	const cells=diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth;
	const atlas=new Int32Array(cells).fill(63<<16);
	const right=diffuseGrid.width-1,next=diffuseGrid.width*diffuseGrid.height;
	const channels=[{id:0,radiance:undefined,point:new T.Vector3(),values:Int32Array.of(right*65536+T.DataUtils.toHalfFloat(.5))},
		{id:1,radiance:undefined,point:new T.Vector3(),values:Int32Array.of(next*65536+T.DataUtils.toHalfFloat(.25))}];
	const rows=diffuseSliceRows+Math.ceil(cells/4096),data=new Float32Array(4096*rows);
	const map=new T.DataTexture(data,1024,rows,T.RGBAFormat,T.FloatType);
	map.magFilter=map.minFilter=T.LinearFilter;
	const powers=[1,1];
	const update=bindDiffuseLighting({atlas,channels},map,new T.Scene(),i=>powers[i]!);
	const pixel=(cell:number)=>4*diffuseTexel(cell,0);
	update(0);
	expect(data[pixel(right)]).toBe(.5);
	expect(data[pixel(next)]).toBe(.25);
	expect(data[pixel(next)+3]).toBeCloseTo(63/127);
	powers[0]=0;
	update(100);
	expect(data[pixel(right)]).toBe(0);
	expect(data[pixel(next)]).toBe(.25);
	expect(map.updateRanges).toEqual([{start:pixel(right),count:4}]);
	map.dispose();
});

test('estate rain uses static geometry and shelters occupied rooms while leaving the court open', () => {
	const {mesh,update}=createEstateRain();
	const date=new Date('2026-06-21T12:00Z'), zone='Europe/London';
	const environment={zone,season:getSeason(date,zone)};
	const rain=studyClimate.state(date,environment,'Local','Rain');
	const positions=mesh.geometry.getAttribute('position') as T.BufferAttribute;
	const mask=mesh.material.uniforms.shelter!.value as T.DataTexture;
	const region=mesh.material.uniforms.region!.value as T.Vector4;
	const {width,height}=mask.image;
	const data=mask.image.data as Uint8Array;
	const sheltered=(east:number,north:number)=>data[Math.floor((north-region.y)*height/region.w)*width+
		Math.floor((east-region.x)*width/region.z)]!;
	expect(sheltered(18,3)).toBeGreaterThan(90); // Great Hall bay and observatory
	expect(sheltered(3,4)).toBeGreaterThan(60); // study above drawing room
	expect(sheltered(45,24)).toBe(0); // paved court open to the sky
	update(1000,1/60,{x:2,z:0},rain);
	expect(mesh.visible).toBe(true);
	expect(mesh.geometry.drawRange.count).toBeGreaterThan(0);
	update(1016,1/60,{x:3,z:1},rain);
	expect(positions.version).toBe(0);
	update(1032,1/60,{x:0,z:0},studyClimate.state(date,environment,'Local','Clear'));
	expect(mesh.visible).toBe(false);
});

test('parallel shader preparation uses only drawables in the entrance view and preserves scene ownership',async()=>{
	const scene=new T.Scene(), camera=new T.PerspectiveCamera(60,1,0.1,100);
	const front=new T.Mesh(new T.BoxGeometry()), behind=front.clone(), otherLayer=front.clone();
	front.position.z=otherLayer.position.z=-3;
	behind.position.z=3;
	otherLayer.layers.set(1);
	const hidden=new T.Group();
	hidden.visible=false;
	hidden.add(front.clone());
	const invisible=front.clone();
	invisible.material=new T.MeshBasicMaterial({visible:false});
	scene.add(front,behind,otherLayer,hidden,invisible);
	const prepared:T.Object3D[]=[];
	let parallel=true;
	const renderer={
		extensions:{has:()=>parallel},
		compileAsync:async (batch:T.Object3D,view:T.Camera,lights:T.Scene)=>{
			expect(view).toBe(camera);
			expect(lights).toBe(scene);
			batch.traverse(part=>prepared.push(part));
		},
	} as unknown as T.WebGLRenderer;
	const signal=new AbortController().signal;
	await prepareView(renderer,scene,camera,signal);
	expect(prepared).toEqual([front]);
	expect(front.parent).toBe(scene);
	const stars=new T.Points();
	stars.frustumCulled=false;
	stars.visible=false;
	scene.add(stars);
	prepareAlongside(front,stars);
	for(const night of [false,true]) {
		stars.visible=night;
		prepared.length=0;
		await prepareView(renderer,scene,camera,signal);
		expect(prepared).toEqual([front,stars]);
		expect(stars.visible).toBe(night);
	}
	prepared.length=0;
	const parked=new T.Group();
	parked.visible=false;
	const carriage=behind.clone();
	parked.add(carriage);
	scene.add(parked);
	prepareAlongside(behind,parked);
	await prepareView(renderer,scene,camera,signal);
	expect(prepared).toContain(carriage);
	expect(parked.visible).toBe(false);
	prepared.length=0;
	hidden.visible=true;
	await prepareView(renderer,scene,camera,signal,hidden);
	expect(prepared).toEqual([hidden.children[0]]);
	prepared.length=0;
	parallel=false;
	await prepareView(renderer,scene,camera,signal);
	expect(prepared).toEqual([]);
});

test('reflection preparation submits the union of cube faces once and restores the render target',async()=>{
	const scene=new T.Scene(), target=new T.WebGLCubeRenderTarget(16);
	const probe=new T.CubeCamera(.1,10,target);
	const side=new T.Mesh(new T.BoxGeometry()), seam=side.clone(), far=side.clone();
	side.position.x=3;
	seam.position.set(-3,0,-3);
	far.position.y=20;
	scene.add(side,seam,far);
	const original=new T.WebGLRenderTarget();
	let bound:T.WebGLRenderTarget=original;
	const prepared:T.Object3D[]=[];
	const renderer={
		coordinateSystem:T.WebGLCoordinateSystem,
		extensions:{has:()=>true},
		getRenderTarget:()=>bound,getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,
		setRenderTarget:(value:T.WebGLRenderTarget)=>{bound=value;},
		compileAsync:async(batch:T.Object3D)=>{
			expect(bound).toBe(target);
			batch.traverse(part=>prepared.push(part));
		},
	} as unknown as T.WebGLRenderer;
	await prepareReflection(renderer,scene,probe,new AbortController().signal);
	expect(prepared).toEqual([side,seam]);
	expect(bound).toBe(original);
});

function showClimate(garden: ReturnType<typeof buildGarden>, climate: ReturnType<typeof studyClimate.state>, date: Date,
	sun = new T.DirectionalLight(), sky = new T.HemisphereLight()) {
	garden.transition.set(climate, 0);
	garden.transition.sample(transitionMilliseconds);
	garden.update(date, {} as T.WebGLRenderer, sun, sky, false);
}

function plantedGarden(frame: "survey" | "library" = "survey") {
	const scene = new T.Scene();
	const texture = new T.Texture();
	const apple=new T.Group();
	apple.name='Apple standard';
	const garden=buildGarden(scene, {apple, birch:new T.Group(), spruce:new T.Group()}, {grass:texture,fields:texture,hay:texture,fieldwork:texture,haycut:texture,lunarAlbedo:texture,bankStone:texture,bankStoneNormal:texture,path:texture,grassNormal:texture,pathNormal:texture,boards:texture,slate:texture,stone:texture,wood:texture,brick:texture,brickNormal:texture,woodland:{bare:texture,leaf:texture,thorn:texture}});
	// Field and orchard fixtures below are sampled in surveyed coordinates.
	if(frame==="survey") {
		garden.objects.position.setScalar(0);
		garden.objects.rotation.y=0;
	}
	scene.updateMatrixWorld(true);
	return {scene,garden};
}

test('the orchard seats the whole chorus on separate branches above the ground', () => {
	const {garden} = plantedGarden("library");
	const perches = choosePerches(garden.birdPerches,singers.map(([, ,x,z]) => [x,z]));
	expect(new Set(perches).size).toBe(singers.length);
	for (const perch of perches) {
		expect(perch).toBeDefined();
		expect(perch!.y).toBeGreaterThan(garden.terrainHeight(perch!.x,perch!.z));
	}
});

test('orchard leaf-out follows local spring through UTC month boundaries in either hemisphere', () => {
	const {scene,garden}=plantedGarden();
	const canopy=scene.getObjectByName('Orchard foliage')!;
	for(const [zone,instants] of [
		['Asia/Tokyo',['2026-02-28T23:00Z','2026-03-01T00:00Z','2026-03-31T14:59Z','2026-03-31T15:00Z']],
		['America/Los_Angeles',['2026-03-01T00:00Z','2026-03-01T08:00Z','2026-04-01T06:59Z','2026-04-01T07:00Z']],
		['Australia/Sydney',['2026-08-31T22:00Z','2026-09-01T00:00Z','2026-09-30T13:59Z','2026-09-30T14:00Z']],
	] as const) {
		for(const [i,instant] of instants.entries()) {
			const date=new Date(instant);
			const climate=studyClimate.state(date,{zone,season:getSeason(date,zone)});
			showClimate(garden, climate, date);
			expect(canopy.visible).toBe(i===3);
		}
	}
});

test('chimney smoke responds independently to the firing level of each grate',()=>{
	const plumes=[0,1].map(x=>chimneySmoke([{mouth:new T.Vector3(x,12,0),scale:1}]));
	const wind={x:3,z:-2};
	for(const plume of plumes) plume.advance(0,wind,0,1);
	plumes[0]!.advance(5000,wind,.8,1);
	expect(plumes[0]!.mesh.visible).toBe(true);
	expect(plumes[1]!.mesh.visible).toBe(false);
	expect(plumes[0]!.mesh.material.uniforms.wind!.value.toArray()).toEqual([3,-2]);
	plumes[0]!.advance(30000,wind,0,1);
	expect(plumes[0]!.mesh.visible).toBe(false);
});

test('cottage smoke rises from all three stacks only during heating demand', () => {
	const group=new T.Group();
	const {advanceSmoke}=buildValleyCottages(group,()=>0,()=>1);
	const smoke=group.getObjectByName('Cottage chimney smoke') as T.Mesh<T.BufferGeometry,T.ShaderMaterial>;
	const mouths=smoke.geometry.getAttribute('position');
	const stacks=new Set<string>();
	for(let i=0;i<mouths.count;i++) {
		expect(mouths.getY(i)).toBeCloseTo(7.3);
		stacks.add(mouths.getX(i)+','+mouths.getZ(i));
	}
	expect(stacks.size).toBe(3);
	const wind={x:3,z:-2};
	advanceSmoke(0,wind,2,1);
	expect(smoke.visible).toBe(true);
	expect(smoke.material.uniforms.wind!.value.toArray()).toEqual([3,-2]);
	advanceSmoke(30000,wind,25,1);
	expect(smoke.visible).toBe(false);
});

test('valley window lights follow a repeatable local schedule with quieter nights', () => {
	const group=new T.Group();
	const {lightWindows:update}=buildValleyCottages(group,()=>0,()=>1);
	const windows=group.children[0]!.children[1] as T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>;
	const map=windows.material.emissiveMap as T.DataTexture;
	const panes=map.image.data as Uint8Array;
	const lit=()=>Array.from(panes).filter((v,i)=>i%4===0 && v>0).length;
	let evening=0, overnight=0;
	for(let day=0;day<30;day++) {
		update(day*1440+19*60);
		evening+=lit();
		update(day*1440+3*60);
		overnight+=lit();
	}
	expect(evening).toBeGreaterThan(overnight*4);
	update(19*60);
	const first=Array.from(panes), version=map.version;
	update(19*60);
	expect(map.version).toBe(version);
	update(22*60);
	expect(Array.from(panes)).not.toEqual(first);
	update(19*60);
	expect(Array.from(panes)).toEqual(first);
});

test('opening and closing the study door never prepares furnishing textures', () => {
	const {garden}=plantedGarden();
	const hall=garden.objects.getObjectByName('Hall and landing');
	if(!hall || !('weaveCarpets' in hall)) throw new Error('Missing furnished hall');
	hall.weaveCarpets=()=>{ throw new Error('Painted the house during a passage transition'); };
	for(const open of [true,false,true,false]) {
		garden.setPassage(open,false);
		expect(hall.visible).toBe(open);
	}
});

test('fast averages cannot conceal clustered misses, long tails or incomplete walks',()=>{
	const run=(spikes:number[],count=51000)=>desktopFrameReport([...spikes,...Array<number>(count).fill(6)]);
	expect(run([15,6,15]).passed).toBe(true);
	expect(run([15,15]).passed).toBe(false);
	expect(run([26]).passed).toBe(false);
	expect(run(Array<number>(600).fill(11)).passed).toBe(false);
	expect(run(Array.from({length:120},(_,i)=>i%2?17:6)).passed).toBe(false);
	expect(run([],49000).passed).toBe(false);
});

test('the full walkthrough counts stalls and visits both floors before reporting',()=>{
	const path=houseWalkPath();
	expect(Math.min(...path.map(point=>point.y))).toBe(-storey);
	expect(path[0]!.y).toBe(0);
	const camera=new T.PerspectiveCamera();
	for(const delay of [0,130]) {
		let passed:boolean|undefined,steps=0;
		const tour=houseWalkthrough(result=>{passed=result.passed;});
		for(let now=0;now<300000;now+=5) {
			if(now>=1000 && now<1000+delay) continue;
			expect(tour(now,camera,(point,step)=>{
				camera.position.copy(point);
				if(step) steps++;
			})).toBe(true);
			// At full walking speed the 6 ft 2 in avatar takes 21 steps in ten seconds.
			if(!delay && now===10000) expect(steps).toBe(21);
			if(now===500) expect(camera.position.distanceTo(path[0]!)).toBeCloseTo(.5*walkingSpeed,5);
		}
		expect(tour(300000,camera,point=>camera.position.copy(point))).toBe(false);
		expect(passed).toBe(delay===0);
		expect(path.some((a,i)=>i>0 && new T.Line3(path[i-1]!,a).closestPointToPoint(camera.position,true,new T.Vector3()).distanceTo(camera.position)<1e-6)).toBe(true);
	}
});

test('partition depth only rejects objects entirely behind solid wall coverage',()=>{
	const depth=new PartitionDepth(),camera=new T.PerspectiveCamera(90,1,.035,160);
	const wall=(x0:number,x1:number)=>({corners:[[x0,-2],[x1,-2],[x1,2],[x0,2]].map(([x,y])=>new T.Vector3(x,y,-2))});
	const front=new T.Box3(new T.Vector3(-.2,-.2,-1),new T.Vector3(.2,.2,-.9));
	const back=new T.Box3(new T.Vector3(-.2,-.2,-4),new T.Vector3(.2,.2,-3.9));
	let shut=true;
	const door={...wall(-1,1),closed:()=>shut};
	depth.update(camera,new T.Matrix4(),[door]);
	expect(depth.hides(back)).toBe(true);
	expect(depth.hides(front)).toBe(false);
	shut=false;
	depth.update(camera,new T.Matrix4(),[wall(-2,-.01),door,wall(.01,2)]);
	expect(depth.hides(back)).toBe(false);
});

test('an oblique wall occludes nearby furniture before its distant end',()=>{
	const occlusion=new PartitionDepth(),camera=new T.PerspectiveCamera(90,1,.035,160);
	const corners=[[-2,-4,-2],[20,-4,-20],[20,4,-20],[-2,4,-2]].map(([x,y,z])=>new T.Vector3(x,y,z));
	occlusion.update(camera,new T.Matrix4(),[{corners}]);
	const behind=new T.Box3(new T.Vector3(-2.1,-.1,-6.1),new T.Vector3(-1.9,.1,-5.9));
	const inFront=new T.Box3(new T.Vector3(-.7,-.1,-2.1),new T.Vector3(-.6,.1,-2));
	expect(occlusion.hides(behind)).toBe(true);
	expect(occlusion.hides(inFront)).toBe(false);
});

test('the garden shadow waits for direct sun through an overcast minute and gate movement', () => {
	const {garden}=plantedGarden();
	const sun=new T.DirectionalLight(), sky=new T.HemisphereLight();
	function illuminate(minute:number,clear=false) {
		const date=new Date(Date.UTC(2026,0,8,12,minute));
		const zone='Europe/London';
		const climate=studyClimate.state(date,{zone,season:getSeason(date,zone)},'Local',clear ? 'Clear' : 'Overcast');
		showClimate(garden, climate, date, sun, sky);
		return sun.intensity;
	}
	expect(illuminate(8)).toBe(0);
	expect(garden.sunShadow.needsUpdate).toBe(true);
	// Three allocates the registered light's depth target on its first render.
	garden.sunShadow.map = new T.WebGLRenderTarget();
	garden.sunShadow.needsUpdate = false;
	expect(illuminate(9)).toBe(0);
	expect(garden.sunShadow.needsUpdate).toBe(false);
	garden.setPassage(true);
	expect(garden.sunShadow.needsUpdate).toBe(false);
	// The JS target survives context loss while its comparison texture does not.
	for (let cycle = 0; cycle < 2; cycle++) {
		let released = false;
		garden.sunShadow.map!.addEventListener('dispose', () => { released = true; });
		garden.restoreLighting({} as T.WebGLRenderer);
		expect(released).toBe(false);
		expect(garden.sunShadow.map).toBeNull();
		illuminate(9);
		expect(garden.sunShadow.needsUpdate).toBe(true);
		garden.sunShadow.map = new T.WebGLRenderTarget();
		garden.sunShadow.needsUpdate = false;
		illuminate(9);
		expect(garden.sunShadow.needsUpdate).toBe(false);
	}
	expect(illuminate(9,true)).toBeGreaterThan(0);
	expect(garden.sunShadow.needsUpdate).toBe(true);
	garden.sunShadow.needsUpdate=false;
	illuminate(9,true);
	expect(garden.sunShadow.needsUpdate).toBe(false);
	garden.setPassage(false);
	expect(garden.sunShadow.needsUpdate).toBe(true);
});

test('a snow shower casts daylight shadows and loses its solar beam at night', () => {
	const {garden}=plantedGarden();
	const sun=new T.DirectionalLight(), sky=new T.HemisphereLight();
	const date=new Date('2026-01-08T12:00:00Z');
	const zone='Europe/London';
	const location={zone,season:getSeason(date,zone)};
	function beam(time:'Noon'|'Midnight', weather:'Snow'|'Clear'|'Overcast') {
		const climate=studyClimate.state(date,location,time,weather);
		showClimate(garden,climate,date,sun,sky);
		return sun.intensity;
	}
	const clear=beam('Noon','Clear');
	const snowy=beam('Noon','Snow');
	expect(snowy).toBeGreaterThan(clear*0.1);
	expect(snowy).toBeLessThan(clear*0.5);
	expect(beam('Midnight','Snow')).toBeLessThan(.3);
	expect(beam('Midnight','Overcast')).toBe(0);
});

test('hidden house interiors submit no room fittings, on arrival or after a visit', () => {
	const {garden,scene}=plantedGarden();
	const house=scene.getObjectByName('Little Thakeham')!;
	function visibleMeshes() {
		const meshes=new Set<T.Mesh>();
		house.traverseVisible(object=>{if(object instanceof T.Mesh) meshes.add(object);});
		return meshes;
	}
	const onArrival=visibleMeshes();
	garden.setPassage(true);
	const occupied=visibleMeshes();
	const fittings=new Set<T.Mesh>();
	// Discover fixtures across the whole building, including misplaced siblings
	// of the interior root. A hidden parent still has individually visible children.
	house.traverse(group=>{
		if(group.name!=='Hall and landing' && !group.userData.furnishedChamber && !group.userData.windowCurtain) return;
		group.traverse(child=>{if(child instanceof T.Mesh) fittings.add(child);});
	});
	const panels=house.getObjectsByProperty('name','Window curtains');
	expect(panels.length).toBeGreaterThan(0);
	for(const pair of panels) expect(pair.children.every(child=>occupied.has(child as T.Mesh))).toBe(true);
	expect([...occupied].filter(mesh=>fittings.has(mesh)).length).toBeGreaterThan(panels.length*3);
	garden.setPassage(false);
	const afterVisit=visibleMeshes();
	expect([...afterVisit].filter(mesh=>!onArrival.has(mesh)).map(mesh=>mesh.name || mesh.type)).toEqual([]);
	for(const outside of [onArrival,afterVisit]) {
		const leaks=[...outside].filter(object=>fittings.has(object));
		expect(leaks.map(mesh=>mesh.name || mesh.parent?.name || mesh.type)).toEqual([]);
		// Count the entire shell before camera culling, including anonymous
		// meshes folded into exterior batches and every instanced copy.
		let triangles=0;
		for(const mesh of outside) {
			const geometry=mesh.geometry;
			const elements=geometry.index?.count ?? geometry.getAttribute('position').count;
			const copies=mesh instanceof T.InstancedMesh ? mesh.count : 1;
			triangles+=copies*Math.min(elements-geometry.drawRange.start,geometry.drawRange.count)/3;
		}
		expect(triangles).toBeGreaterThan(0);
		expect(triangles).toBeLessThanOrEqual(386_102);
	}
});

test('garden instances, orchard wood and hedge cells fit the visitor triangle budget', () => {
	const {scene} = plantedGarden();
	const solidVegetation = new Set(['Orchard branches','Bay laurel shoots','Bay hedge branches']);
	const camera = new T.PerspectiveCamera(70, 1.5, 0.035, 160);
	camera.position.y = 1.64;
	function trianglesFacing(z: number) {
		camera.lookAt(0,camera.position.y,z);
		camera.updateMatrixWorld();
		const clip = new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
		const frustum = new T.Frustum().setFromProjectionMatrix(clip);
		let triangles = 0, woodland = 0, banks = 0, thorn = 0;
		scene.traverseVisible(object => {
			if (!(object instanceof T.Mesh)) return;
			if (object.frustumCulled && !frustum.intersectsObject(object)) return;
			const {index, attributes} = object.geometry;
			const copies = object instanceof T.InstancedMesh ? object.count : 1;
			const count=copies * (index?.count ?? attributes.position.count) / 3;
			if(object.name==='Coly Valley woods') woodland+=count;
			else if(object.name==='Devon hedge banks') banks+=count;
			else if(object.name==='Laid thorn crowns') thorn+=count;
			else if(object instanceof T.InstancedMesh || solidVegetation.has(object.name)) triangles+=count;
		});
		return {triangles,woodland,banks,thorn};
	}
	const north=trianglesFacing(1), south=trianglesFacing(-1);
	expect(north.triangles).toBeLessThan(150_000);
	expect(south.triangles).toBeLessThan(600_000);
	for(const view of [north,south]) {
		expect(view.banks).toBeGreaterThan(0);
		expect(view.banks).toBeLessThan(38_000);
		expect(view.woodland).toBeGreaterThan(0);
		expect(view.woodland).toBeLessThan(80_000);
		expect(view.thorn).toBeLessThan(36_000);
	}
});

test('summer thorn follows the low bend of the west paddock and opens up again in winter', () => {
	const {scene,garden}=plantedGarden();
	const crowns=scene.getObjectsByProperty('name','Hawthorn leaves') as T.Mesh[];
	const bank=scene.getObjectByName('Devon hedge banks')!;
	const sky=new T.HemisphereLight(), sun=new T.DirectionalLight();
	function daylight(date:Date, weights:Partial<{autumn:number;winter:number;leafCover:number}>={}) {
		const zone='Europe/London';
		const state=studyClimate.state(date,{zone,season:getSeason(date,zone)});
		showClimate(garden, {...state,...weights}, date, sun, sky);
	}
	daylight(new Date('2026-06-15T11:00Z'));
	const down=new T.Raycaster(new T.Vector3(), new T.Vector3(0,-1,0));
	const visible=crowns.filter(mesh=>mesh.visible);
	for(const [x,z] of [[20,-9],[19.8,-6],[21,-3]] as const) {
		down.ray.origin.set(x,20,z);
		const bottom=down.intersectObject(bank)[0]!.point.y;
		let top=-Infinity;
		// The high part of a bush can hang to either side of the cut stool.
		for(const dx of [-0.35,0,0.35]) for(const dz of [-0.35,0,0.35]) {
			down.ray.origin.set(x+dx,20,z+dz);
			top=Math.max(top,down.intersectObjects(visible)[0]?.point.y ?? -Infinity);
		}
		expect(top).toBeGreaterThan(bottom);
		expect(top-bottom).toBeLessThan(1.4);
	}
	// Keep the bank and its thorn clear of the gravel below the west steps.
	for(const x of [16.3,17,17.7]) {
		down.ray.origin.set(x,20,-6);
		expect(down.intersectObject(bank)).toHaveLength(0);
		expect(down.intersectObjects(visible)).toHaveLength(0);
	}
	down.ray.origin.set(14,20,-6);
	expect(down.intersectObjects(visible)).toHaveLength(0);
	// Limit the two detailed courses to a centimetre-scale blade per face.
	let full=0;
	const a=new T.Vector3(), b=new T.Vector3();
	for(const {geometry} of crowns) {
		const p=geometry.getAttribute('position');
		let longest=0;
		for(let i=0;i<p.count;i+=4) longest=Math.max(longest,a.fromBufferAttribute(p,i).distanceTo(b.fromBufferAttribute(p,i+3)));
		expect(longest).toBeLessThan(0.11);
		full+=geometry.index!.count;
	}
	expect(full/3).toBeLessThan(115_000);
	expect(crowns.length).toBeLessThan(12);
	daylight(new Date('2026-10-15T11:00Z'));
	const remaining=crowns.reduce((total,m)=>total+m.geometry.drawRange.count,0);
	expect(remaining/full).toBeGreaterThan(0.35);
	expect(remaining/full).toBeLessThan(0.75);
	const berries=scene.getObjectByName('Haws') as T.InstancedMesh;
	expect(berries.visible).toBe(true);
	const ripe=berries.count;
	for(const weight of [0.75,0.5,0.25]) {
		daylight(new Date('2026-12-15T12:00Z'),{autumn:weight,winter:1-weight,leafCover:weight});
		const count=crowns.reduce((total,m)=>total+m.geometry.drawRange.count,0);
		expect(count/remaining).toBeCloseTo(weight,3);
		expect(berries.count).toBe(Math.round(weight*ripe));
	}
	daylight(new Date('2026-12-15T12:00Z'));
	expect(scene.getObjectByName('Laid hawthorn wood')!.visible).toBe(true);
	expect(crowns.every(mesh=>!mesh.visible)).toBe(true);
	expect(scene.getObjectByName('Coppiced hazel')!.visible).toBe(true);
});

test('the Coly Valley opens to the southwest between the Farway shoulders', () => {
	const eye=1.62;
	const angle=(x:number,z:number)=>Math.atan2(valleyHeight(x,z,0)-eye,Math.hypot(x,z))*180/Math.PI;
	// The 275 m west sightline opens below eye level before the 650 m
	// ridge. The southeast shoulder stands above the southwest valley.
	// At 48 scene metres the first surveyed ring subtends 6.3° due north.
	expect(angle(0,48)).toBeCloseTo(6.3,6);
	expect(angle(57,0)).toBeLessThan(0);
	expect(angle(76,0)).toBeGreaterThan(6);
	expect(angle(0,-66)).toBeGreaterThan(4);
	const oblique = T.MathUtils.degToRad(35);
	const x=66*Math.sin(oblique), z=-66*Math.cos(oblique);
	expect(angle(-x,z)-angle(x,z)).toBeGreaterThan(7);
});

test('the flanks of the orchard and northern valley banks meet the rendered pasture', () => {
	const {scene}=plantedGarden();
	const bank=scene.getObjectByName('Devon hedge banks') as T.Mesh<T.BufferGeometry>, pasture=scene.getObjectByName('Estate pasture')!;
	const ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
	function top(mesh:T.Object3D,x:number,z:number) {
		ray.ray.origin.set(x,100,z);
		return ray.intersectObject(mesh,false)[0];
	}
	function checkEdge(x:number,z:number,dx:number,dz:number,inside:number,outside:number) {
		expect(top(bank,x+dx*outside,z+dz*outside)).toBeUndefined();
		// Locate the actual edge of the visible geometry to within 0.1 mm.
		while(Math.abs(outside-inside)>0.0001) {
			const mid=(inside+outside)/2;
			if(top(bank,x+dx*mid,z+dz*mid)) inside=mid;
			else outside=mid;
		}
		const xx=x+dx*inside,zz=z+dz*inside;
		expect(top(bank,xx,zz)!.point.y).toBeLessThan(top(pasture,xx,zz)!.point.y);
	}
	// Cross the south orchard bank from north to south and a surveyed northern bank from west to east.
	for(const [x,z,dx,dz] of [[-5,-44,0,1],[-13.36,80,1,0]] as const) {
		const crest=top(bank,x,z)!;
		expect(crest.point.y-top(pasture,x,z)!.point.y).toBeGreaterThan(0.07);
		expect(crest.face!.normal.y).toBeGreaterThan(0);
		for(const side of [-1,1]) checkEdge(x,z,dx,dz,0,side*4);
	}
	// A second bank crosses the visitor-side dip and hides the affected foot
	// in a vertical raycast. Follow each individual mesh boundary in plan.
	const edges=new T.EdgesGeometry(bank.geometry,180).getAttribute('position');
	for(const [x,z] of [[-58.21,61.80],[63.61,-26.10]] as const) {
		const site=new T.Vector3(x,0,z),point=new T.Vector3();
		const edge=new T.Line3(),plan=new T.Line3(),nearest=new T.Line3();
		let distance=Infinity,at=0;
		for(let i=0;i<edges.count;i+=2) {
			edge.start.fromBufferAttribute(edges,i);
			edge.end.fromBufferAttribute(edges,i+1);
			plan.copy(edge);
			plan.start.y=plan.end.y=0;
			const t=plan.closestPointToPointParameter(site,true);
			const d=plan.at(t,point).distanceTo(site);
			if(d<distance) {distance=d;at=t;nearest.copy(edge);}
		}
		expect(distance).toBeLessThan(0.01);
		for(const t of [0,0.25,0.5,at,0.75,1]) {
			nearest.at(t,point);
			expect(point.y).toBeLessThan(top(pasture,point.x,point.z)!.point.y);
		}
	}
});

test('the west paddock bank continues the pasture texture and seasonal cover up from its foot', () => {
	const {scene,garden}=plantedGarden();
	const bank=scene.getObjectByName('Devon hedge banks') as T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>;
	const lawn=scene.getObjectByName('Estate pasture') as typeof bank;
	const down=new T.Raycaster(new T.Vector3(21.20,20,-11.23),new T.Vector3(0,-1,0));
	const face=down.intersectObject(bank)[0]!.face!;
	const vertex=face.a;
	const point=new T.Vector3().fromBufferAttribute(bank.geometry.getAttribute('position'),vertex);
	down.ray.origin.set(point.x,20,point.z);
	const soil=down.intersectObject(lawn)[0]!;
	const bankUV=bank.geometry.getAttribute('uv');
	const uv=new T.Vector2(bankUV.getX(vertex),bankUV.getY(vertex));
	expect(uv.distanceTo(soil.uv!)).toBeLessThan(0.00001);
	for(const [instant,sky] of [['2026-04-11T12:00Z','Clear'],['2026-07-11T12:00Z','Clear'],['2026-12-11T12:00Z','Snow']] as const) {
		const date=new Date(instant),zone='Europe/London';
		const climate=studyClimate.state(date,{zone,season:getSeason(date,zone)},'Local',sky);
		showClimate(garden, climate, date);
		expect(bank.material.map).toBe(lawn.material.map);
		expect(bank.material.color.toArray()).toEqual(lawn.material.color.toArray());
		const cover=lawn.geometry.getAttribute('color'), foot=bank.geometry.getAttribute('color');
		const {a,b,c}=soil.face!,weights=soil.barycoord!;
		for(let ch=0;ch<3;ch++)
			expect(foot.getComponent(vertex,ch)).toBeCloseTo(weights.x*cover.getComponent(a,ch)+
				weights.y*cover.getComponent(b,ch)+weights.z*cover.getComponent(c,ch),5);
	}
});

test('the hay cut follows the mowing parcel and leaves the adjoining pasture and hedge verge green', () => {
	const {scene,garden}=plantedGarden();
	const soil=(scene.getObjectByName('Estate pasture') as T.Mesh).geometry;
	const p=soil.getAttribute('position'), parcels=soil.getAttribute('survey');
	const bales=scene.getObjectByName('Rolled hay in the upper field') as T.InstancedMesh;
	function grassAt(instant: string) {
		const date=new Date(instant), zone='Europe/London';
		const climate=studyClimate.state(date,{zone,season:getSeason(date,zone)},'Local','Clear');
		showClimate(garden, climate, date);
		return soil.getAttribute('color');
	}
	const spring=grassAt('2026-04-11T12:00Z');
	expect(bales.visible).toBe(false);
	const summer=grassAt('2026-07-11T12:00Z');
	expect(bales.visible).toBe(true);
	for(let i=0;i<bales.count;i++) {
		const m=new T.Matrix4();
		bales.getMatrixAt(i,m);
		expect(fieldSurvey(m.elements[12]!,m.elements[14]!)[3]).toBe(0.75);
	}
	for(const [x,z] of [[58.3,1.2],[55.8,7.2],[55.5,13.1],[45.2,14.1]] as const)
		expect(fieldSurvey(x,z)[3]).toBe(1);
	const cut:number[]=[];
	let grazing=0;
	for(let i=0;i<p.count;i++) {
		const ley=parcels.getW(i), ratio=summer.getX(i)/spring.getX(i);
		if(Math.abs(ley-0.35)<0.001 && bankShelter(p.getX(i),p.getZ(i))<0.02) cut.push(ratio);
		if(ley===1) { if(ratio!==1) throw Error('Mowing crossed into the grazing field'); grazing++; }
	}
	expect(cut.length).toBeGreaterThan(40);
	expect(Math.max(...cut)-Math.min(...cut)).toBeGreaterThan(0.20);
	expect(grazing).toBeGreaterThan(80);
	expect(bankShelter(20,-9)).toBeGreaterThan(0.9);
	expect(bankShelter(4,0)).toBe(0);
});

test('surveyed field colour fades to turf at the outer edge of the imagery', () => {
	const {scene}=plantedGarden();
	const soil=(scene.getObjectByName('Estate pasture') as T.Mesh).geometry;
	const pos=soil.getAttribute('position'), survey=soil.getAttribute('survey');
	let full=0, faded=0, outside=0;
	for(let i=0;i<pos.count;i++) {
		if(Math.abs(pos.getZ(i))>1) continue;
		const x=pos.getX(i), weight=survey.getZ(i);
		if(x>105 && x<130 && weight===1) full++;
		if(x>130 && x<145 && weight>0 && weight<1) faded++;
		if(Math.abs(x-145)<0.1 && survey.getX(i)<0) {
			expect(weight).toBe(0);
			expect(woodlandShade(x,pos.getZ(i))).toBe(1);
			outside++;
		}
	}
	expect(full).toBeGreaterThan(0);
	expect(faded).toBeGreaterThan(0);
	expect(outside).toBeGreaterThan(0);
});

test('the pasture extends past the woodland in all directions from the surveyed ridges', () => {
	const {scene}=plantedGarden();
	const turf=scene.getObjectByName('Estate pasture') as T.Mesh<T.BufferGeometry>;
	const bounds=new T.Box3().setFromObject(turf);
	const woods=new T.Box3();
	scene.traverse(object=>{
		if (object.name==='Coly Valley woods') woods.expandByObject(object,true);
	});
	expect(woods.max.z).toBeGreaterThan(100);
	expect(woods.min.z).toBeLessThan(-100);
	for (const axis of ['x','z'] as const) {
		expect(bounds.max[axis]).toBeGreaterThan(Math.max(woods.max[axis],outerSurveyRadius)+studyViewDistance);
		expect(bounds.min[axis]).toBeLessThan(Math.min(woods.min[axis],-outerSurveyRadius)-studyViewDistance);
	}
});

test('the gravel walk and its turning spur have continuous, upward facing shoulders through to the store', () => {
	const {scene} = plantedGarden();
	const walk = scene.getObjectByName('Orchard gravel walks') as T.Mesh<T.BufferGeometry>;
	const position = walk.geometry.getAttribute('position'), uv = walk.geometry.getAttribute('uv1');
	const indices = walk.geometry.index!;
	const point = (i: number) => new T.Vector3().fromBufferAttribute(position,i);
	const rows = new Set<number>();
	let leastArea = Infinity;
	for (let i=0;i<indices.count;i+=3) {
		const a = indices.getX(i), b = indices.getX(i+1), c = indices.getX(i+2);
		const start = point(a);
		leastArea = Math.min(leastArea,point(b).sub(start).cross(point(c).sub(start)).y);
		// Collect centres linked longitudinally by edges of actual triangles.
		for (const [p,q] of [[a,b],[b,c],[c,a]] as const)
			if (uv.getX(p)===0.5 && uv.getX(q)===0.5) rows.add(Math.min(p,q));
	}
	expect(leastArea).toBeGreaterThan(0);
	const centres = Array.from({length:position.count},(_,i)=>i).filter(i=>uv.getX(i)===0.5);
	const ends = centres.filter(i=>!rows.has(i));
	expect(ends).toHaveLength(2);
	const endIndex = centres.indexOf(ends[0]!);
	const fork = point(centres[endIndex+1]!);
	const approach = centres.slice(0,endIndex+1).map(point);
	expect(Math.min(...approach.map(p=>p.distanceTo(fork)))).toBeLessThan(0.24);
	const door = scene.getObjectByName('Orchard fruit store')!;
	const arrival = point(ends[1]!);
	expect(Math.hypot(arrival.x-door.position.x,arrival.z-door.position.z)).toBeLessThan(0.01);
	const incoming = arrival.sub(point(centres[centres.length-2]!));
	incoming.y=0;
	const inward = new T.Vector3(0,0,-1).applyQuaternion(door.quaternion);
	expect(incoming.normalize().dot(inward)).toBeGreaterThan(0.99);
});

test('the travelled cartway passes through the southern bank into the meadow', () => {
	const {garden,scene}=plantedGarden();
	const banks=scene.getObjectByName('Devon hedge banks')!;
	const down=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
	// Follow both wheel lines from the orchard side to four metres inside the meadow.
	for(let step=0;step<=36;step++) {
		const z=-39-0.25*step;
		const centre=T.MathUtils.lerp(-5.95,meadowGate.centre.x,(z+29)/(meadowGate.centre.y+29));
		for(const x of [centre-0.40,centre,centre+0.40]) {
			const foot=garden.surfaceAt(x,z);
			expect(foot.material).toBe('gravel');
			down.ray.origin.set(x,20,z);
			expect(down.intersectObject(banks)).toHaveLength(0);
			expect(down.intersectObject(garden.groundTarget)[0]!.point.y).toBeCloseTo(foot.height,5);
		}
	}
});

test('the field gate closes the meadow gap and opens clear of the gravel when passage is enabled', () => {
	const {scene,garden}=plantedGarden();
	const leaf=scene.getObjectByName('Meadow field gate')!;
	const returns=scene.getObjectByName('Orchard posts and gate returns')!;
	const banks=scene.getObjectByName('Devon hedge banks')!;
	const axis=meadowGate.right.clone().sub(meadowGate.left).normalize();
	const through=new T.Vector3(axis.y,0,-axis.x);

	function cross(offset:number,rise:number) {
		const x=meadowGate.centre.x+axis.x*offset, z=meadowGate.centre.y+axis.y*offset;
		const y=garden.surfaceAt(x,z).height+rise;
		return new T.Raycaster(new T.Vector3(x,y,z).addScaledVector(through,-0.3),through,0,0.6);
	}
	// The outer stakes sit on the actual bank ends. The returns close
	// the distance between those stakes and the two gateposts.
	for(const [side,stake] of [[-1,meadowGate.left],[1,meadowGate.right]] as const) {
		const span=meadowGate.centre.distanceTo(stake);
		const end=stake.clone().addScaledVector(axis,side*0.12);
		const down=new T.Raycaster(new T.Vector3(end.x,15,end.y),new T.Vector3(0,-1,0));
		expect(down.intersectObject(banks).length).toBeGreaterThan(0);
		expect(cross(side*span,0.8).intersectObject(returns).length).toBeGreaterThan(0);
		expect(cross(side*1.27,0.8).intersectObject(returns).length).toBeGreaterThan(0);
	}
	for(const open of [false,true,false]) {
		garden.setPassage(open);
		scene.updateMatrixWorld(true);
		for(const offset of [-0.80,0,0.80]) {
			// Sweep the height of the rails across the cartway.
			let blocked=false;
			for(let h=0.20;h<1.35 && !blocked;h+=0.04)
				blocked=cross(offset,h).intersectObjects([leaf,returns]).length>0;
			expect(blocked).toBe(!open);
		}
	}
});

test('verge pebbles rest on the gravel and meadow tufts leave its travelled centre clear', () => {
	const {scene} = plantedGarden();
	const walk = scene.getObjectByName('Orchard gravel walks')!;
	const ray = new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
	const matrix = new T.Matrix4(), p = new T.Vector3();
	let stonesOnApron=0, apronSeparation=0, deepestBurial=0, innermostTuft=1, groundedShoulderTufts=0;
	scene.traverse(object=>{
		if (!(object instanceof T.InstancedMesh) ||
			(object.name!=='Verge gravel' && object.name!=='Meadow grasses')) return;
		for (let i=0;i<object.count;i++) {
			object.getMatrixAt(i,matrix);
			p.setFromMatrixPosition(matrix).applyMatrix4(object.matrixWorld);
			ray.ray.origin.set(p.x,10,p.z);
			const hits = ray.intersectObject(walk,false);
			// A downward ray returns the uppermost bed first where the strips overlap.
			const top = hits[0];
			if (!top) continue;
			const separation = p.y-top.point.y;
			if (object.name==='Meadow grasses') {
				const shoulder = Math.min(...hits.map(hit=>Math.abs(hit.uv1!.x*2-1)));
				innermostTuft = Math.min(innermostTuft,shoulder);
				if (shoulder>=2/3 && shoulder<1 && Math.abs(separation)<0.008) groundedShoulderTufts++;
			} else {
				deepestBurial = Math.max(deepestBurial,-separation);
				if (p.x>8 && p.z<-23) {
					stonesOnApron++;
					apronSeparation = Math.max(apronSeparation,Math.abs(separation));
				}
			}
		}
	});
	expect(stonesOnApron).toBeGreaterThan(0);
	expect(apronSeparation).toBeLessThan(0.001);
	expect(deepestBurial).toBeLessThan(0.001);
	expect(groundedShoulderTufts).toBeGreaterThan(0);
	expect(innermostTuft).toBeGreaterThan(2/3-0.001);
});

test('grass, windfall leaves and woody stools sit on the rendered southern hedge banks', () => {
	const {scene}=plantedGarden();
	const banks=scene.getObjectByName('Devon hedge banks')!, turf=scene.getObjectByName('Estate pasture')!;
	const ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
	const matrix=new T.Matrix4(), p=new T.Vector3();
	const samples=new Map([['Meadow grasses',0],['Leaves on the orchard walk',0],['Coppiced hazel',0]]);
	let worstGap=0;
	scene.traverse(object=>{
		if(!(object instanceof T.InstancedMesh) || !samples.has(object.name)) return;
		for(let i=0;i<object.count;i++) {
			object.getMatrixAt(i,matrix);
			p.setFromMatrixPosition(matrix).applyMatrix4(object.matrixWorld);
			if(Math.abs(p.x+4.71)>14 || Math.abs(p.z+43.87)>4) continue;
			ray.ray.origin.set(p.x,30,p.z);
			const bank=ray.intersectObject(banks,false)[0];
			if(!bank) continue;
			const soil=ray.intersectObject(turf,false)[0]!;
			if(bank.point.y-soil.point.y<0.25) continue;
			samples.set(object.name,samples.get(object.name)!+1);
			worstGap=Math.max(worstGap,Math.abs(p.y-bank.point.y));
		}
	});
	for(const count of samples.values()) expect(count).toBeGreaterThan(0);
	// The leaf scatter lifts its centre up to 14 mm to clear the grass.
	expect(worstGap).toBeLessThan(0.015);
});

test('each seasonal hazel leaf joins a real twig on its own stool', () => {
	const hedge=new T.Group();
	const season=fieldHedges(hedge,()=>0,seededRandom(14281));
	const wood=hedge.children.filter((m): m is T.InstancedMesh => m instanceof T.InstancedMesh && m.name==='Coppiced hazel');
	const leaves=hedge.children.filter((m): m is T.InstancedMesh => m instanceof T.InstancedMesh && m.name==='Hazel foliage');
	expect(leaves.length).toBe(wood.length);
	const verified=new Set<T.BufferGeometry>();
	for (const [i,leaf] of leaves.entries()) {
		const stem=wood[i]!;
		expect(leaf.instanceMatrix.array).toEqual(stem.instanceMatrix.array);
		if (verified.has(leaf.geometry)) continue;
		verified.add(leaf.geometry);
		const twigs = stem.geometry.getAttribute('position');
		const buds = new Set<string>();
		for (let j = 0; j < twigs.count; j++)
			buds.add([twigs.getX(j),twigs.getY(j),twigs.getZ(j)].join(','));
		const leaves = leaf.geometry.getAttribute('position');
		expect(leaves.count).toBeGreaterThan(0);
		const normals = leaf.geometry.getAttribute('normal');
		for (let vertex = 0; vertex < normals.count; vertex += 3)
			if (normals.getY(vertex) <= 0) throw Error('An upper leaf face points away from the overhead sun');
		for (let j = 0; j < leaves.count; j += 3)
			expect(buds.has([leaves.getX(j),leaves.getY(j),leaves.getZ(j)].join(','))).toBe(true);
		stem.geometry.computeBoundingBox();
		const size = stem.geometry.boundingBox!.getSize(new T.Vector3());
		expect(size.z).toBeGreaterThan(0.2 * size.y);
	}
	expect(verified.size).toBeGreaterThan(0);
	const blade=leaves[0]!.geometry;
	function firstLeafSpan() {
		const points=blade.getAttribute('position'), root=new T.Vector3().fromBufferAttribute(points,0);
		return root.distanceTo(new T.Vector3().fromBufferAttribute(points,1));
	}
	season({spring:1,autumn:0,winter:0});
	const newLeaf=firstLeafSpan();
	const springBuffer = blade.getAttribute('position');
	const eye = new T.PerspectiveCamera();
	eye.position.y = 1.6;
	eye.updateMatrixWorld();
	const view = gardenWindowView();
	view.update(eye);
	for (const batch of leaves) view.admitsMesh(batch);
	season({spring:0.5,autumn:0,winter:0});
	const intermediate=firstLeafSpan();
	season({spring:0,autumn:0,winter:0});
	expect(intermediate).toBeCloseTo((newLeaf+firstLeafSpan())/2,5);
	expect(firstLeafSpan()).toBeGreaterThan(1.3*newLeaf);
	expect(blade.getAttribute('position')).toBe(springBuffer);
	const transform = new T.Matrix4(), vertex = new T.Vector3();
	for (const batch of leaves) {
		const points = batch.geometry.getAttribute('position');
		for (let i = 0; i < batch.count; i++) {
			batch.getMatrixAt(i, transform);
			for (let p = 0; p < points.count; p++) {
				vertex.fromBufferAttribute(points, p).applyMatrix4(transform);
				if (!batch.boundingBox!.containsPoint(vertex)) throw Error('Summer foliage exceeds its spring culling bounds');
			}
		}
	}
	for (const time of ['Spring','Summer','Autumn','Winter']) {
		season({spring:Number(time==='Spring'),winter:Number(time==='Winter'),autumn:Number(time==='Autumn')});
		expect(leaves.every(mesh=>mesh.visible===(time!=='Winter'))).toBe(true);
		expect(wood.every(mesh=>mesh.visible)).toBe(true);
	}
});

test('annual fruiting wood tapers from its branch collar to the terminal buds', () => {
	const sides = 4, tolerance = 0.00001;
	const base = new T.Vector3(0,2,0), bearing = new T.Vector3(1,0.4,0).normalize();
	const random = seededRandom(1987);
	let lateralCount = 0;
	for (const radius of [0.004,0.012,0.035]) {
		for (let sample = 0; sample < 12; sample++) {
			const wood = branchWood(sides);
			const {elbow,tip} = lastYearsWood(wood,base,bearing,radius,random);
			const positions = wood.geometry().getAttribute('position');
			// Each sweep has paired collar and tip vertices, with the
			// first pair duplicated at the bark seam. Average each open ring.
			function ring(first: number) {
				const points = Array.from({length:sides}, (_,side) =>
					new T.Vector3().fromBufferAttribute(positions,first + side*2));
				const centre = points.reduce((sum,p) => sum.add(p),new T.Vector3()).divideScalar(sides);
				return {centre, radius: centre.distanceTo(points[0]!)};
			}
			const spans = [];
			for (let i = 0; i < positions.count; i += 2*(sides+1)) {
				const foot = ring(i), end = ring(i+1);
				expect(end.radius).toBeGreaterThan(0);
				expect(end.radius).toBeLessThan(foot.radius);
				spans.push({foot,end,axis:new T.Line3(foot.centre,end.centre)});
			}
			const main = spans.find(s => s.foot.centre.distanceTo(base) < tolerance)!;
			const leader = spans.find(s => s.end.centre.distanceTo(tip) < tolerance)!;
			expect(main.foot.radius).toBeCloseTo(radius,5);
			expect(main.end.centre.distanceTo(elbow)).toBeLessThan(tolerance);
			expect(leader.foot.centre.distanceTo(elbow)).toBeLessThan(tolerance);
			expect(leader.foot.radius).toBeCloseTo(main.end.radius,5);
			// Every smaller sweep springs from wood connected to the collar.
			spans.sort((a,b) => b.foot.radius - a.foot.radius);
			expect(spans[0]).toBe(main);
			for (const [i,span] of spans.entries()) {
				if (span === main) continue;
				const attached = spans.slice(0,i).some(parent => {
					const t = parent.axis.closestPointToPointParameter(span.foot.centre,true);
					const joint = parent.axis.at(t,new T.Vector3());
					const calibre = T.MathUtils.lerp(parent.foot.radius,parent.end.radius,t);
					return joint.distanceTo(span.foot.centre) < tolerance && span.foot.radius <= calibre+tolerance;
				});
				expect(attached).toBe(true);
			}
			lateralCount += spans.length - 2;
		}
	}
	expect(lateralCount).toBeGreaterThan(0);
});

test('a listener behind the surveyed Devon hedge bank hears its extra diffraction', () => {
	const {scene,garden} = plantedGarden();
	scene.updateMatrixWorld(true);
	const turf = scene.getObjectByName('Estate pasture')!;
	const ray = new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
	const pasture = (x:number,z:number) => {
		ray.ray.origin.set(x,100,z);
		return ray.intersectObject(turf)[0]!.point.y;
	};
	const x = 31, z = -49;
	const ear = {x:x-2,y:pasture(x-2,z)+0.25,z};
	const chimney = {x:x+2,y:pasture(x+2,z)+0.25,z};
	const withoutBank = diffractionLoss(terrainEdge(ear,chimney,pasture),1000,343);
	const withBank = diffractionLoss(terrainEdge(ear,chimney,garden.terrainHeight),1000,343);
	expect(withBank).toBeGreaterThan(withoutBank+3);
});

test('walking samples the installed tread, deck, path and pasture under the shoe', () => {
	const {scene,garden}=plantedGarden();
	const turf=scene.getObjectByName('Estate pasture')!, gravel=scene.getObjectByName('Orchard gravel walks')!;
	const ray=new T.Raycaster(new T.Vector3(), new T.Vector3(0,-1,0));
	for(const [x,z,mesh,material] of [[4,-11,turf,'grass'],[0.45,-13,gravel,'gravel']] as const) {
		ray.ray.origin.set(x,5,z);
		expect(garden.surfaceAt(x,z).material).toBe(material);
		expect(garden.surfaceAt(x,z).height).toBeCloseTo(ray.intersectObject(mesh)[0]!.point.y,5);
	}
	// Cross the flank and crown of a real Devon bank within the visitor bounds.
	const bank=scene.getObjectByName('Devon hedge banks')!;
	let highestRise=0;
	for(const dx of [-1,-0.35,0,0.35,1]) {
		const x=31+dx,z=-49;
		ray.ray.origin.set(x,100,z);
		const pasture=ray.intersectObject(turf)[0]!.point.y;
		const bankY=ray.intersectObject(bank)[0]?.point.y ?? -Infinity;
		const foot=garden.surfaceAt(x,z);
		expect(foot.height).toBeCloseTo(Math.max(bankY,pasture),5);
		expect(foot.material).toBe('grass');
		highestRise=Math.max(highestRise,bankY-pasture);
	}
	expect(highestRise).toBeGreaterThan(0.4);
	const stairs=scene.getObjectByName('Garden entrance')!;
	for (const x of [-3.05,-2.56,-2.20,-1.88]) {
		ray.ray.origin.set(x,0.5,-6.51);
		const shoe=garden.surfaceAt(x,-6.51);
		expect(shoe.material).toBe('stone');
		expect(shoe.height).toBeCloseTo(ray.intersectObject(stairs)[0]!.point.y,5);
	}
	// A shoe crossing the landing joint still rests on the adjacent flags.
	const seam=garden.surfaceAt(-3.12,-6.51+0.132);
	const beside=garden.surfaceAt(-3.12,-6.51+0.132+0.025);
	expect(seam.material).toBe('stone');
	expect(Math.abs(seam.height-beside.height)).toBeLessThan(0.012);
	const store=scene.getObjectByName('Orchard fruit store')!;
	const deck=store.localToWorld(new T.Vector3(0,0.2375,-1));
	expect(garden.surfaceAt(deck.x,deck.z).material).toBe('wood');
	expect(garden.surfaceAt(deck.x,deck.z).height).toBeCloseTo(deck.y,5);
});


test.each([[31, -49], [48, 34]])('an oblique Grounds selection lands on the meadow bank at (%i, %i) before the pasture behind it', async (west, north) => {
	const {garden,scene}=plantedGarden('library');
	const {x,z}=estateToStudy(west,north);
	const bank=scene.getObjectByName('Devon hedge banks')!, turf=scene.getObjectByName('Estate pasture')!;
	const point=new T.Vector3(x,garden.surfaceAt(x,z).height,z);
	const offset=estateToStudy(west+4,north+2);
	const origin=new T.Vector3(offset.x,point.y+1.7,offset.z);
	const direction=point.clone().sub(origin).normalize();
	const ray=new T.Raycaster(origin,direction);
	const crest=ray.intersectObject(bank)[0]!, pasture=ray.intersectObject(turf)[0]!;
	expect(pasture.distance-crest.distance).toBeGreaterThan(0.5);
	const picked=ray.intersectObject(garden.groundTarget)[0]!;
	expect(picked.point.distanceTo(crest.point)).toBeLessThan(1e-5);

	const rig=new T.Group(), camera=new T.PerspectiveCamera(), hands=[new T.Group(),new T.Group()];
	scene.add(rig);
	const travel={value:'Study'}, space=new EventTarget();
	const fixture={
		curtainBlocksVisitor: () => false,
		scene,rig,camera,ground:garden.groundTarget,targets:[garden.groundTarget],surfaceAt:garden.surfaceAt,
		session:{visibilityState:'visible',requestReferenceSpace(){},addEventListener(){}},
		renderer:{xr:{getReferenceSpace:()=>space,setReferenceSpaceType(){},setSession(){},getController:(i:number)=>hands[i]}},
		desk:{drawers:[],instruments:{visitor:()=>'reader',travel,passageChanges:new EventTarget()}},bookcase:{},reading:{},seats:[],fixtures:[],
	};
	const controls=createRoomControls(fixture as unknown as Parameters<typeof createRoomControls>[0]);
	await controls.connect(()=>{});
	const frame={getViewerPose:()=>({transform:{position:new T.Vector3(0,1.62,0),orientation:new T.Quaternion()}})} as unknown as XRFrame;
	controls.trackSteps(performance.now(),frame);
	const before=controls.viewer!.getWorldPosition(new T.Vector3());
	const hand=hands[0]!;
	hand.position.copy(rig.worldToLocal(origin.clone()));
	hand.quaternion.setFromUnitVectors(new T.Vector3(0,0,-1),direction)
		.premultiply(rig.getWorldQuaternion(new T.Quaternion()).invert());
	scene.updateMatrixWorld(true);
	const controller=hand as unknown as T.EventDispatcher<{select:object}>;
	controller.dispatchEvent({type:'select'});
	controls.trackSteps(performance.now(),frame);
	expect(controls.viewer!.getWorldPosition(new T.Vector3()).distanceTo(before)).toBeLessThan(1e-5);
	travel.value='Grounds';
	controller.dispatchEvent({type:'select'});
	controls.trackSteps(performance.now(),frame);
	const arrived=controls.viewer!.getWorldPosition(new T.Vector3());
	expect(arrived.x).toBeCloseTo(crest.point.x,5);
	expect(arrived.z).toBeCloseTo(crest.point.z,5);
	expect(arrived.y).toBeCloseTo(crest.point.y+1.62,5);
});

test('a visitor can select treads, the balcony and both stair returns with ordinary passage',async()=>{
	const {scene,garden}=plantedGarden('library');
	garden.setPassage(true);
	const rig=new T.Group(), camera=new T.PerspectiveCamera(), hands=[new T.Group(),new T.Group()];
	scene.add(rig);
	const door=new T.Object3D();
	door.userData.houseDoor={study:true,ajar:true,setLocked(){},blocks:()=>false};
	const space=new EventTarget();
	const controls=createRoomControls({
		scene,rig,camera,ground:garden.groundTarget,targets:[door,garden.groundTarget],
		surfaceAt:garden.surfaceAt,floorSurfaceAt:garden.floorSurfaceAt,
		session:{visibilityState:'visible',requestReferenceSpace(){},addEventListener(){}},
		renderer:{xr:{getReferenceSpace:()=>space,setReferenceSpaceType(){},setSession(){},getController:(i:number)=>hands[i]}},
		desk:{drawers:[],instruments:{visitor:()=>'reader',travel:{value:'Study'},passageChanges:new EventTarget()}},
		bookcase:{},reading:{},seats:[],fixtures:[],curtainBlocksVisitor:()=>false,
	} as unknown as Parameters<typeof createRoomControls>[0]);
	await controls.connect(()=>{});
	const frame={getViewerPose:()=>({transform:{position:new T.Vector3(0,1.62,0),orientation:new T.Quaternion()}})} as unknown as XRFrame;
	controls.trackSteps(0,frame);
	const {west,width,balconyWest,balconyEast,returnHead,returnWidth,foot,turn,lower,middle,upper}=mainStair;
	const rise=storey/(lower+middle+upper);
	const steps=[
		[west+width/2,foot+(turn-foot)/2,4],
		[west+width/2,turn+width/2,lower],
		[(west+width+stairCrossHead)/2,turn+width/2,lower+3],
		[(stairCrossHead+balconyWest)/2,turn+width/2,lower+middle],
		[(balconyWest+balconyEast)/2,turn+width+.15,lower+middle],
		[(returnHead+balconyWest)/2,gardenFront+.14+returnWidth/2,lower+middle+2],
		[(returnHead+balconyWest)/2,passage-.07-returnWidth/2,lower+middle+2],
	] as const;
	for(const [east,north,step] of [...steps,...steps.slice().reverse()]){
		const site=libraryPoint(east,north), {x,z}=toStudy(site.x,site.z);
		const target=new T.Vector3(x,step*rise-storey,z);
		const origin=target.clone().add(new T.Vector3(0,.55,.08));
		const direction=target.clone().sub(origin).normalize();
		const ray=new T.Raycaster(origin,direction);
		expect(ray.intersectObject(garden.groundTarget)[0]!.point.distanceTo(target)).toBeLessThan(.001);
		const hand=hands[0]!;
		hand.position.copy(rig.worldToLocal(origin));
		hand.quaternion.setFromUnitVectors(new T.Vector3(0,0,-1),direction)
			.premultiply(rig.getWorldQuaternion(new T.Quaternion()).invert());
		scene.updateMatrixWorld(true);
		(hand as unknown as T.EventDispatcher<{select:object}>).dispatchEvent({type:'select'});
		controls.trackSteps(performance.now(),frame);
		expect(controls.viewer!.getWorldPosition(new T.Vector3()).distanceTo(target.add(new T.Vector3(0,1.62,0)))).toBeLessThan(.001);
	}
});

test('the downstairs cistern flushes from the porcelain handle or the chain and resets after refill',()=>{
	const {scene,garden}=plantedGarden('library');
	garden.setPassage(true);
	const pull=scene.getObjectByName('WC furnishings')!.getObjectByName('Cistern pull')!;
	// Put the chain within the selection ray's two-metre reach.
	scene.position.sub(pull.getWorldPosition(new T.Vector3()));
	scene.updateMatrixWorld(true);
	const hits:T.Vector3[]=[];
	const targets:T.Object3D[]=[];
	const controls=createRoomControls({
		scene,targets,camera:new T.PerspectiveCamera(),rig:new T.Group(),bookcase:{},reading:{},
		desk:{drawers:[],instruments:{visitor:()=>'reader',travel:{value:'Grounds'}}},
		sound:{switchSound(){},cisternFlush:(point:T.Vector3)=>{hits.push(point);}},
	} as unknown as Parameters<typeof createRoomControls>[0]);
	controls.advance(0,0,0);
	const resting=pull.position.y;
	const bowl=pull.localToWorld(pull.userData.flushBowl.clone());
	for(const height of [1.165,1.666]) {
		const at=pull.localToWorld(new T.Vector3(0,height-2.111,0));
		const origin=pull.localToWorld(new T.Vector3(-.3,height-2.111,0));
		const ray=new T.Raycaster(origin,at.clone().sub(origin).normalize());
		const picked=ray.intersectObjects(targets,false)[0]!;
		expect(picked.object.parent).toBe(pull);
		const count=hits.length;
		picked.object.userData.useFitting(picked.point);
		picked.object.userData.useFitting(picked.point);
		expect(hits.length).toBe(count+1);
		expect(hits[count]!.distanceTo(bowl)).toBeLessThan(.001);
		controls.advance(.3,0,0);
		expect(pull.position.y).toBeCloseTo(resting-.068);
		controls.advance(8,0,0);
		expect(pull.position.y).toBeCloseTo(resting);
	}
});

test('the porch and garden doors have continuous footing out to the grounds and back', () => {
	const {garden}=plantedGarden('library');
	for(const [east,threshold,outward] of [[axis,porch.north,1],[mainStair.gardenDoor,gardenFront,-1]] as const) {
		let feet=-storey;
		const route=Array.from({length:81},(_,i)=>-0.4+0.05*i);
		for(const distance of [...route,...route.reverse()]) {
			const site=libraryPoint(east,threshold+outward*distance);
			const {x,z}=toStudy(site.x,site.z);
			const height=garden.floorAt(x,z,feet) ?? garden.surfaceAt(x,z).height;
			expect(Math.abs(height-feet)).toBeLessThan(0.24);
			if(distance>0.1 && distance<0.8) {
				expect(height).toBeCloseTo(-storey,5);
				expect(garden.surfaceAt(x,z).material).toBe('stone');
			}
			if(distance>0.1) {
				const ray=new T.Raycaster(new T.Vector3(x,height+0.4,z),new T.Vector3(0,-1,0));
				expect(ray.intersectObject(garden.groundTarget)[0]!.point.y).toBeCloseTo(height,5);
			}
			feet=height;
		}
	}
});

test('oblique garden picks meet the gravel, tread, deck and stone sill at their rendered tops', () => {
	const {garden,scene}=plantedGarden();
	const store=scene.getObjectByName('Orchard fruit store')!;
	const deck=store.localToWorld(new T.Vector3(0,0.2375,-1));
	const sill=store.localToWorld(new T.Vector3(0,0.18,0.32));
	for(const [x,z,material] of [[0.45,-13,'gravel'],[-3.12,-6.51,'stone'],
		[deck.x,deck.z,'wood'],[sill.x,sill.z,'stone']] as const) {
		const floor=garden.surfaceAt(x,z);
		expect(floor.material).toBe(material);
		const aim=new T.Vector3(x,floor.height,z);
		const origin=aim.clone().add(new T.Vector3(0.23,0.93,0.25));
		const ray=new T.Raycaster(origin,aim.clone().sub(origin).normalize());
		expect(ray.intersectObject(garden.groundTarget)[0]!.point.distanceTo(aim)).toBeLessThan(1e-5);
	}
});


test('grazing selections cannot land on the sill underneath the fruit-store deck', () => {
	const {garden,scene}=plantedGarden();
	const store=scene.getObjectByName('Orchard fruit store')!;
	for(const x of [-0.55,0,0.55]) {
		const origin=store.localToWorld(new T.Vector3(x,0.4325,1));
		const buried=store.localToWorld(new T.Vector3(x,0.18,-0.01));
		const deck=garden.surfaceAt(buried.x,buried.z);
		expect(deck.material).toBe('wood');
		expect(deck.height-buried.y).toBeCloseTo(0.0575,5);
		const distance=origin.distanceTo(buried);
		const ray=new T.Raycaster(origin,buried.clone().sub(origin).normalize(),0,distance+0.001);
		expect(ray.intersectObject(garden.groundTarget)).toHaveLength(0);
		const exposed=store.localToWorld(new T.Vector3(x,0.18,0.30));
		ray.ray.direction.copy(exposed).sub(origin).normalize();
		const pick=ray.intersectObject(garden.groundTarget)[0]!;
		expect(pick.point.distanceTo(exposed)).toBeLessThan(1e-5);
		expect(garden.surfaceAt(pick.point.x,pick.point.z).material).toBe('stone');
	}
});

test('walking and picking use the same travelled triangle at the orchard fork', () => {
	const {garden,scene}=plantedGarden();
	const gravel=scene.getObjectByName('Orchard gravel walks')!, turf=scene.getObjectByName('Estate pasture')!;
	const ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
	let overlap=0, faded=0;
	for(const z of [-17.8,-18.6,-19.3]) for(const x of [-1.6,-1.1,-0.45,0.10,0.38,0.86,1.28,1.75,2.16]) {
		ray.ray.origin.set(x,5,z);
		const raw=ray.intersectObject(gravel), lane=raw.find(h=>h.uv1!.x>=1/6 && h.uv1!.x<=5/6);
		const soil=ray.intersectObject(turf)[0]!;
		const expected=lane && lane.point.y>=soil.point.y ? lane : soil;
		if(lane && raw[0]!.point.y>lane.point.y+0.005) overlap++;
		if(raw.length && !lane) faded++;
		const walked=garden.surfaceAt(x,z);
		expect(walked.material).toBe(expected.object===gravel?'gravel':'grass');
		expect(walked.height).toBeCloseTo(expected.point.y,5);
		expect(ray.intersectObject(garden.groundTarget)[0]!.point.y).toBeCloseTo(walked.height,5);
	}
	expect(overlap).toBeGreaterThan(0);
	expect(faded).toBeGreaterThan(0);
});


test('oblique picks and walking share the pointed joint across every entrance tread', () => {
	const {garden,scene}=plantedGarden();
	const mortar=scene.getObjectByName('Pointed joints between entrance flags')!;
	const straight=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
	for(const [start,length,centre] of [[-3.57,0.92,-6.378],[-2.65,0.31,-6.757],
		[-2.34,0.31,-6.378],[-2.03,0.31,-6.757]] as const) {
		for(const x of [start+0.035,start===-3.57 ? -3.12 : start+length/2,start+length-0.008]) {
			for(const z of [centre-0.005,centre,centre+0.005]) {
				straight.ray.origin.set(x,2,z);
				const foot=garden.surfaceAt(x,z);
				expect(foot.material).toBe('stone');
				const pick=straight.intersectObject(garden.groundTarget)[0]!;
				expect(pick.point.y).toBeCloseTo(foot.height,5);
				if(z!==centre) continue;
				const joint=straight.intersectObject(mortar)[0]!;
				expect(foot.height).toBeCloseTo(joint.point.y,5);
				// Look down the joint towards the door from the lower riser.
				const eye=joint.point.clone().add(new T.Vector3(0.38,0.42,0));
				const slant=new T.Raycaster(eye,joint.point.clone().sub(eye).normalize());
				expect(slant.intersectObject(garden.groundTarget)[0]!.point.distanceTo(joint.point)).toBeLessThan(1e-5);
			}
		}
	}
});

test('picked ground supports the foot at the edges of built surfaces and across the pasture', () => {
	const {garden,scene}=plantedGarden();
	const store=scene.getObjectByName('Orchard fruit store')!;
	const sites:[number,number][]=[];
	for(const x of [-65,-33,-1,27,56]) for(const z of [-73,-46,-12]) sites.push([x,z]);
	for(const x of [-1.62,-0.4,0.1,0.45,1.35,2.05]) sites.push([x,-18.60]);
	for(const dx of [-1,-0.4,0,0.4,1]) sites.push([31+dx,-49]);
	for(const [x,z] of [[2.20,-1],[2.26,-1],[2.37,-1],[0,0.02],[0,0.42],[0,0.47]]) {
		const site=store.localToWorld(new T.Vector3(x,0,z)); sites.push([site.x,site.z]);
	}
	for(const [x,z] of sites) {
		const foot=garden.surfaceAt(x,z), vertical=new T.Raycaster(new T.Vector3(x,100,z),new T.Vector3(0,-1,0));
		expect(vertical.intersectObject(garden.groundTarget)[0]!.point.y).toBeCloseTo(foot.height,5);
		const aim=new T.Vector3(x,foot.height,z), eye=aim.clone().add(new T.Vector3(0.68,0.93,-0.37));
		const oblique=new T.Raycaster(eye,aim.clone().sub(eye).normalize());
		const picked=oblique.intersectObject(garden.groundTarget)[0]!.point;
		expect(garden.surfaceAt(picked.x,picked.z).height).toBeCloseTo(picked.y,5);
	}
});

test('the survey retains an outer parcel edge whose neighbouring centre is beyond the cutoff', () => {
	expect(banks).toContainEqual([1041,401,1130,252]);
	expect(new Set(banks.map(edge => edge.join(','))).size).toBe(banks.length);
});

test('the mowing field stays open between its boundary hedges', () => {
	const {scene} = plantedGarden();
	const near = new T.Vector2(57,-15);
	expect(woodlandShade(near.x,near.y)).toBe(1);
	scene.traverse(part => {
		if (!(part instanceof T.Mesh) || part.name !== 'Coly Valley woods') return;
		const pos = part.geometry.getAttribute('position');
		for (let i=0; i<pos.count; i++)
			if (Math.hypot(pos.getX(i)-near.x,pos.getZ(i)-near.y) < 0.9)
				throw Error('Woodland crown inside the mowing field');
	});
});

test('rain wets the pasture, hedge banks, grass blades and gravel without glazing snow',()=>{
	const {garden,scene}=plantedGarden();
	const uniforms=['Estate pasture','Devon hedge banks','Meadow grasses','Orchard gravel walks','Verge gravel'].map(name=>{
		const mesh=scene.getObjectByName(name) as T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>;
		const shader={...T.ShaderLib.lambert,uniforms:{}} as T.WebGLProgramParametersWithUniforms;
		mesh.material.onBeforeCompile(shader,{} as T.WebGLRenderer);
		expect(shader.fragmentShader).toContain('float saturation=rainWet');
		return shader.uniforms.rainWet!;
	});
	const date=new Date('2026-09-04T11:00Z'),zone='Europe/London';
	for(const sky of ['Clear','Rain','Snow','Rain','Overcast'] as const) {
		const climate=studyClimate.state(date,{zone,season:getSeason(date,zone)},'Local',sky);
		showClimate(garden,climate,date);
		for(const wet of uniforms) expect(wet.value).toBe(sky==='Rain' ? climate.wet : 0);
	}
});

test('the visible night sky lights the pasture and condenser independently of the curtains', () => {
	const { garden, scene } = plantedGarden();
	const dome = scene.getObjectByName('Solar sky') as T.Mesh<T.BufferGeometry,T.ShaderMaterial>;
	const light = new T.HemisphereLight(), sun = new T.DirectionalLight();
	const uniforms = ['Estate pasture', 'Service garden condenser grille'].map(name => {
		const mesh = scene.getObjectByName(name) as T.Mesh<T.BufferGeometry,T.MeshLambertMaterial>;
		const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms;
		mesh.material.onBeforeCompile(shader, {} as T.WebGLRenderer);
		return shader.uniforms;
	});
	function illuminate(instant: string, sky: 'Clear' | 'Overcast') {
		const date = new Date(instant), zone = 'Europe/London';
		const climate = studyClimate.state(date, {zone,season:getSeason(date,zone)}, 'Local', sky);
		showClimate(garden, climate, date, sun, light);
	}
	illuminate('2026-12-15T22:00Z','Clear');
	const clearNight = dome.material.uniforms.nightSky!.value.clone() as T.Color;
	expect(clearNight.r).toBeGreaterThan(0);
	for (const uncovered of [1, 0.5, 0, 1]) {
		garden.setWindowLight(light, 0.8, uncovered);
		expect(light.intensity).toBeCloseTo(0.8 * (0.18 + 0.82 * uncovered));
		for (const outdoor of uniforms) {
			expect(outdoor.nightSky!.value).toEqual(clearNight);
			expect(outdoor.daylight!.value).toBe(0);
			expect(outdoor.beamColour!.value).toEqual(new T.Color(0));
		}
	}
	illuminate('2026-12-15T22:00Z','Overcast');
	for (const outdoor of uniforms) {
		expect(outdoor.nightSky!.value).toEqual(dome.material.uniforms.nightSky!.value);
		expect(outdoor.nightSky!.value.r).toBeLessThan(clearNight.r);
	}
	illuminate('2026-06-15T12:00Z','Clear');
	expect(dome.material.uniforms.day!.value).toBe(1);
	for (const outdoor of uniforms) expect(outdoor.daylight!.value).toBe(1);
});

test('the clear night beam comes from the visible Moon at its calculated illuminance',()=>{
	const {garden,scene}=plantedGarden();
	const date=new Date('2026-01-03T00:00Z');
	const climate=studyClimate.state(date,{zone:'Europe/London',season:getSeason(date,'Europe/London')},'Local','Clear');
	const light=new T.DirectionalLight();
	showClimate(garden,climate,date,light);
	const dome=scene.getObjectByName('Solar sky') as T.Mesh<T.BufferGeometry,T.ShaderMaterial>;
	const sky=dome.material.uniforms;
	expect(sky.moon!.value.y).toBeGreaterThan(.5);
	expect(light.intensity).toBeGreaterThan(.1);
	expect(light.intensity).toBeCloseTo(sky.lunarLux!.value,6);
	expect(light.position.clone().sub(light.target.position).normalize().distanceTo(sky.moon!.value)).toBeLessThan(1e-6);
});

test('the shadow light tracks the solar disc halfway from summer noon to midnight', () => {
	const {garden, scene} = plantedGarden();
	const date = new Date('2026-06-21T12:00Z');
	const local = {zone: 'Europe/London', season: 2} as const;
	const sun = new T.DirectionalLight();
	garden.transition.set(studyClimate.state(date, local, 'Noon', 'Clear'), 0);
	garden.transition.set(studyClimate.state(date, local, 'Midnight', 'Clear'), 0);
	garden.transition.sample(transitionMilliseconds / 2);
	garden.update(date, {} as T.WebGLRenderer, sun, new T.HemisphereLight(), false);
	const dome = scene.getObjectByName('Solar sky') as T.Mesh<T.BufferGeometry, T.ShaderMaterial>;
	const beam = sun.position.clone().sub(sun.target.position).normalize();
	expect(beam.distanceTo(dome.material.uniforms.solar!.value)).toBeLessThan(1e-6);
	expect(Math.abs(beam.x)).toBeGreaterThan(.8);
});

test('totality extinguishes the direct beam, dims daylight and reveals stars', () => {
	const {garden, scene} = plantedGarden();
	const sun = new T.DirectionalLight();
	const stars = scene.getObjectByName('Catalogue stars and planets')!;
	function illuminate(instant: string) {
		const date = new Date(instant);
		const climate = studyClimate.state(date, {zone: 'America/Indiana/Indianapolis', season: 1}, 'Local', 'Clear');
		showClimate(garden, {...climate, latitude: 39.77, longitude: -86.15}, date, sun);
	}
	illuminate('2024-04-08T17:40:00Z');
	expect(sun.intensity).toBeGreaterThan(0);
	expect(garden.transition.current.daylight).toBe(1);
	expect(stars.visible).toBe(false);
	illuminate('2024-04-08T19:07:58Z');
	expect(sun.intensity).toBe(0);
	expect(garden.transition.current.daylight).toBeLessThan(.02);
	expect(stars.visible).toBe(true);
});

test('a cloudy Indian night keeps stars available through openings until sunrise', () => {
	const {garden, scene} = plantedGarden();
	const catalogue = scene.getObjectByName('Catalogue stars and planets')!;
	function lookAtSky(instant: string) {
		const date = new Date(instant), zone = 'Asia/Kolkata';
		const climate = studyClimate.state(date, {zone, season: getSeason(date, zone)});
		showClimate(garden, climate, date);
		return climate;
	}
	const night = lookAtSky('2026-12-18T19:42:00Z');
	expect(night.cloud).toBeGreaterThan(.85);
	expect(catalogue.visible).toBe(true);
	lookAtSky('2026-12-19T06:30:00Z');
	expect(catalogue.visible).toBe(false);
});

test('the sandstone grain keeps its scale around the gate cap bevel', () => {
	const gate = new T.Group(), sandstone = new T.Texture();
	gardenGate(gate, 0, -13, sandstone);
	const cap = gate.children.find(part => part instanceof T.Mesh &&
		part.material.map === sandstone && part.position.y === 0.355) as T.Mesh;
	expect(cap).toBeDefined();
	const { geometry } = cap;
	const points = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
	let greatestStretch = 0;
	const flatFaces = new Set<string>();
	const vertex = (i: number) => geometry.index?.getX(i) ?? i;
	for (let tri = 0; tri < (geometry.index?.count ?? points.count); tri += 3) {
		const triangle = new T.Triangle(
			new T.Vector3().fromBufferAttribute(points, vertex(tri)),
			new T.Vector3().fromBufferAttribute(points, vertex(tri + 1)),
			new T.Vector3().fromBufferAttribute(points, vertex(tri + 2))
		);
		const normal = triangle.getNormal(new T.Vector3());
		const planar = Math.max(Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z)) > 0.99999;
		if (planar) flatFaces.add(normal.round().toArray().join(','));
		for (let edge = 0; edge < 3; edge++) {
			const a = vertex(tri + edge), b = vertex(tri + (edge + 1) % 3);
			const length = Math.hypot(points.getX(a) - points.getX(b),
				points.getY(a) - points.getY(b), points.getZ(a) - points.getZ(b));
			const grain = Math.hypot(uv.getX(a) - uv.getX(b), uv.getY(a) - uv.getY(b));
			if (!length) continue;
			const stretch = 3 * grain / length;
			greatestStretch = Math.max(greatestStretch, stretch);
			if (planar) expect(stretch).toBeCloseTo(1, 3);
		}
	}
	// The three-metre tile is full scale on the broad faces and follows
	// their projections onto the bevel without squeezing extra repeats in.
	expect(flatFaces.size).toBe(6);
	expect(greatestStretch).toBeCloseTo(1, 3);
});

test('the study floor connects to the landing above the drawing room',()=>{
	const {garden}=plantedGarden('library');
	for(let z=0;z<11;z+=0.05) {
		expect(garden.floorAt(-1.03,z,0)).toBeCloseTo(0);
		expect(garden.floorAt(-1.03,z,-storey)).toBeCloseTo(-storey);
	}
});

test('a visitor joining the local quarter-past service sees the moving engine across the west window', () => {
	const {scene,garden} = plantedGarden('library');
	const engine = scene.getObjectByName('Steam locomotive')!;
	const apples=scene.getObjectsByProperty('name','Apple standard');
	expect(apples).toHaveLength(2);
	for(const apple of apples){
		const root=apple.getWorldPosition(new T.Vector3());
		expect(Math.hypot(root.x,root.z)).toBeGreaterThan(8);
	}
	const train = engine.parent!;
	const visit = (iso: string, zone: string) => {
		const date = new Date(iso);
		const local = studyClimate.state(date,{zone,season:getSeason(date,zone)});
		garden.advanceTrain(trainSeconds(local.localHour,local.localMinute,date.getTime()));
	};
	// Kathmandu's quarter-hour offset puts the pass at 06:30 UTC.
	visit('2026-08-01T06:29:59Z','Asia/Kathmandu');
	expect(train.visible).toBe(false);
	visit('2026-08-01T06:30:24Z','Asia/Kathmandu');
	expect(train.visible).toBe(true);
	const approach = engine.position.clone();
	visit('2026-08-01T06:30:38Z','Asia/Kathmandu');
	// The engine comes out of the cutting and gathers speed across the field.
	expect(engine.position.z-approach.z).toBeGreaterThan(17);
	expect(engine.position.z-approach.z).toBeLessThan(20);
	const eye = new T.Vector3(0,1.64,0.5);
	const line = engine.getWorldPosition(new T.Vector3()).add(new T.Vector3(0,0.43,0)).sub(eye);
	const jamb = eye.clone().addScaledVector(line,3/line.x);
	expect(jamb.z).toBeGreaterThan(0.5-1.36);
	expect(jamb.z).toBeLessThan(0.5+1.36);
	expect(jamb.y).toBeGreaterThan(0.92);
	expect(jamb.y).toBeLessThan(2.4);
	const ground = scene.getObjectByName('Estate pasture')!;
	const ray = new T.Raycaster(eye,line.clone().normalize(),0,line.length());
	expect(ray.intersectObject(ground)).toHaveLength(0);
	visit('2026-08-01T06:31:04Z','Asia/Kathmandu');
	expect(train.visible).toBe(false);
	visit('2026-08-01T07:30:30Z','Asia/Kathmandu');
	expect(train.visible).toBe(false);
	visit('2026-08-01T09:30:30Z','Asia/Kathmandu');
	expect(train.visible).toBe(true);
});

test('the hillside stays below the paved court and service buildings', () => {
	const {scene}=plantedGarden('library');
	const ground=scene.getObjectByName('Estate pasture') as T.Mesh;
	const positions=ground.geometry.getAttribute('position');
	const v=new T.Vector3();
	let count=0;
	let highest=-Infinity;
	for(let i=0;i<positions.count;i++) {
		v.fromBufferAttribute(positions,i).applyMatrix4(ground.matrixWorld);
		const site=fromStudy(v.x,v.z);
		const east=site.z-houseOrigin.z, north=site.x-houseOrigin.x;
		if(east<hallWidth-1 || east>serviceEnd+1 || north<10 || north>32) continue;
		highest=Math.max(highest,v.y+storey);
		count++;
	}
	expect(count).toBeGreaterThan(100);
	expect(highest).toBeLessThan(-0.75);
});

test('adjusts supersampling for sustained missed frames and restores native detail with headroom', () => {
	const adapt=walkingPixelRatio(2,1000/120);
	let now=0;
	const step=(dt:number)=>adapt(now+=dt,dt);
	for(let i=0;i<90;i++) expect(step(1000/120)).toBe(2);
	expect(step(180)).toBe(2);
	for(let i=0;i<180;i++) step(20);
	expect(step(20)).toBe(.75);
	expect(adapt(now+1,20,false)).toBe(2);
	for(let i=0;i<13000;i++) step(1000/120);
	expect(step(1000/120)).toBe(2);

	expect(walkingPixelRatio(2,1000/120,32)(0,0)).toBe(.75);
	const calibrated=walkingPixelRatio(2,1000/120,36);
	expect(calibrated(now,0)).toBe(.75);
	expect(calibrated(now+1,10,false)).toBe(2);
	const slowGPU=walkingPixelRatio(2,1000/60,120);
	expect(slowGPU(0,0)).toBe(1);
	const sixtyHz=walkingPixelRatio(2,1000/60);
	for(let i=1;i<120;i++) expect(sixtyHz(i*1000/60,1000/60)).toBe(2);
});

test('the architectural depth pass preserves openings and only copies solid installed surfaces',()=>{
	const root=new T.Group();
	root.rotation.y=.63;
	root.position.set(12,3,-8);
	const surface=new T.PlaneGeometry(2,2);
	const wall=new T.Mesh(surface,new T.MeshStandardMaterial());
	wall.position.set(0,1,-3);
	const glass=wall.clone();
	glass.material=new T.MeshStandardMaterial({transparent:true,opacity:.4});
	glass.position.x=2;
	const grate=wall.clone();
	grate.material=new T.MeshStandardMaterial({wireframe:true});
	grate.position.x=4;
	root.add(wall,glass,grate);
	const door=[new T.Vector3(-1,0,0),new T.Vector3(1,0,0),new T.Vector3(1,2,0),new T.Vector3(-1,2,0)];
	const proxy=houseDepthMesh(root.children,root,[{corners:door,closed:()=>true}]);
	const positions=proxy.geometry.getAttribute('position');
	expect(positions.count).toBe(6);
	for(let i=0;i<positions.count;i++) expect(positions.getZ(i)).toBeCloseTo(-3);
	expect(proxy.material.colorWrite).toBe(false);
	expect(proxy.material.depthWrite).toBe(true);
	expect(proxy.material.polygonOffsetUnits).toBeGreaterThan(0);
	expect(new T.Raycaster(new T.Vector3(0,1,0),new T.Vector3(0,0,-1)).intersectObject(proxy)).toEqual([]);
});

test('cut glass backdrop retains displaced rays, unbounded draws and the full rolled-glass pass',()=>{
	const camera=new T.PerspectiveCamera(60,1,.035,300);
	const target={width:512,height:512};
	const item=(x:number,z:number)=>{
		const geometry=new T.BoxGeometry(.02,.02,.02);
		const material=new T.MeshPhysicalMaterial({flatShading:true,roughness:.09,thickness:.05});
		const object=new T.Mesh(geometry,material);
		object.position.set(x,0,z);
		object.updateMatrixWorld();
		return {id:object.id,object,geometry,material,materialVariant:0,groupOrder:0,renderOrder:0,z,group:null};
	};
	const grip=item(0,-1),behind=item(.2,-4),beside=item(2,-4),sky=item(-2,-4);
	const opaque=[behind,beside,sky];
	sky.object.frustumCulled=false;
	expect(transmissionBackdrop(opaque,[grip],camera,target)).toBeUndefined();
	grip.object.userData.cutGlass=true;
	expect(transmissionBackdrop(opaque,[grip],camera,target)).toEqual([behind,sky]);
	grip.object.position.z=-.06;
	grip.object.updateMatrixWorld();
	expect(transmissionBackdrop(opaque,[grip],camera,target)).toBeUndefined();
});

test('filtering baked light reconciles changes while the replacement is primed',()=>{
	const cells=diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth;
	const atlas=new Int32Array(cells);
	const data=new Float32Array(4096*(diffuseSliceRows+Math.ceil(cells/4096)));
	const map=new T.DataTexture(data,1024,data.length/4096,T.RGBAFormat,T.FloatType);
	const channels=[0,1].map(id=>{
		const values=new Int32Array(id ? 4 : 131072);
		const radiance=new Float32Array(values.buffer);
		for(let i=0;i<values.length;i+=4) {
			values[i]=id;
			radiance[i+1]=1;
		}
		return {id,values,radiance,point:new T.Vector3()};
	});
	let switched=1;
	const update=bindDiffuseLighting({atlas,channels},map,new T.Scene(),i=>i || switched);
	expect(update.prime()).toBe(false);
	switched=0;
	expect(update.prime()).toBe(true);
	expect(map.version).toBe(0);
	update(0);
	expect(data[4*diffuseTexel(0,0)]).toBeCloseTo(0);
	expect(data[4*diffuseTexel(1,0)]).toBeCloseTo(Math.PI);
	map.dispose();
});

test('casement warmup submits one pane per finish and restores culling after a failed draw',()=>{
	const root=new T.Group(),glass=new T.MeshStandardMaterial();
	glass.userData.reflectingPane=true;
	const geometry=new T.BoxGeometry();
	geometry.setAttribute('windowUV',new T.InstancedBufferAttribute(new Float32Array(4),4));
	const first=new T.InstancedMesh(geometry,glass,1),second=first.clone();
	const ordinary=new T.InstancedMesh(new T.BoxGeometry(),glass,1);
	const moving=new T.Group();
	moving.visible=false;
	moving.add(first,second);
	root.add(moving,ordinary);
	expect(()=>warmCasements(root,panes=>{
		expect([...panes]).toEqual([first]);
		expect(moving.visible).toBe(true);
		expect(first.frustumCulled).toBe(false);
		expect(second.frustumCulled).toBe(true);
		expect(ordinary.frustumCulled).toBe(true);
		throw Error('interrupted draw');
	})).toThrow('interrupted draw');
	expect(moving.visible).toBe(false);
	expect(first.frustumCulled).toBe(true);
});

test('reflection preparation restores nested hidden branches and original culling on failure',()=>{
	const root=new T.Group(),room=new T.Group(),lamp=new T.Group();
	room.name='Guest room furnishings';
	lamp.name='Guest room bedside lamp';
	const globe=new T.Mesh(),path=new T.Mesh(),other=new T.Mesh();
	path.name='Orchard gravel walks';
	room.visible=globe.visible=other.visible=false;
	path.frustumCulled=false;
	root.add(room,path,other);
	room.add(lamp);
	lamp.add(globe);
	expect(()=>warmReflectionDetails(root,(mirror,cube)=>{
		expect([...mirror]).toEqual([path]);
		expect([...cube]).toEqual([globe]);
		expect(room.visible && globe.visible).toBe(true);
		expect(globe.frustumCulled).toBe(false);
		expect(other.visible).toBe(false);
		throw Error('interrupted draw');
	})).toThrow('interrupted draw');
	expect(room.visible).toBe(false);
	expect(globe.visible).toBe(false);
	expect(lamp.visible).toBe(true);
	expect(globe.frustumCulled).toBe(true);
	expect(path.frustumCulled).toBe(false);
});

test('filtering baked sky in a worker preserves switches, atlas alpha and channel offsets',()=>{
	const samples=new Int32Array(12);
	const raw=new Float32Array(samples.buffer);
	raw.set([0,1,.25,.5,0,.25,.5,.75],4);
	const texels=Uint32Array.of(2);
	const sum=Float64Array.of(Math.PI,.25*Math.PI,.5*Math.PI);
	const mix=diffuseMixer(samples,Uint32Array.of(4,8,8,12),texels,Float64Array.of(1,1,1,0,0,0),sum);
	const pixels=new Float32Array(12).fill(.75);
	const on=Float64Array.of(1,1,1,2,1,0);
	mix(on,pixels);
	expect(pixels.slice(8)).toEqual(Float32Array.of(1.5*Math.PI,.75*Math.PI,.5*Math.PI,.75));
	mix(on,pixels);
	expect(pixels[8]).toBe(Math.fround(1.5*Math.PI));
	mix(Float64Array.of(0,0,0,2,1,0),pixels);
	expect(pixels.slice(8)).toEqual(Float32Array.of(.5*Math.PI,.5*Math.PI,0,.75));
	expect(pixels[0]).toBe(.75);
});

test('parallel shader preparation only inspects linked programs', () => {
	const inspected: number[] = [];
	warmLinkedPrograms([true, false, true].map((ready, index) => ({
		isReady: () => ready,
		getUniforms: () => inspected.push(index),
	})));
	expect(inspected).toEqual([0, 2]);
});

test('doorway survey submits new materials and restores the normal draw list after errors',()=>{
	const scene=new T.Scene(),camera=new T.PerspectiveCamera();
	const a=new T.Mesh(), b=new T.Mesh(), alternate=new T.MeshBasicMaterial();
	const list={
		opaque:[{object:a,material:a.material}],transparent:[],transmissive:[],
		finish(){},
	};
	const finish=list.finish;
	let fail=false;
	const draw=surveyDraw({
		renderLists:{get:()=>list},
		render(){list.finish();if(fail) throw Error('cancelled');},
	} as unknown as T.WebGLRenderer,scene);
	draw(camera);
	expect(list.opaque).toHaveLength(1);
	expect(list.finish).toBe(finish);
	list.opaque.push({object:a,material:alternate},{object:b,material:a.material});
	draw(camera);
	expect(list.opaque.map(item=>item.object)).toEqual([a,b]);
	expect(list.opaque[0]!.material).toBe(alternate);
	fail=true;
	expect(()=>draw(camera)).toThrow('cancelled');
	expect(list.finish).toBe(finish);
});

test('lamp domains retain baked shadows for point and spot bulbs including sampler prefixes',()=>{
	const data=new Int32Array(14+diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth);
	new Float32Array(data.buffer)[0]=3;
	data.set([0,1000,0,0,2,1,0,1,-202616],5);
	const scene=new T.Scene(), material=new T.MeshStandardMaterial();
	scene.add(new T.Mesh(new T.BoxGeometry(),material),new T.PointLight(),new T.SpotLight());
	const renderer={supportsStaticIndexRanges:true} as unknown as T.WebGLRenderer;
	const cleanup=installLocalLampBake(renderer,scene,new T.DataTexture(),data);
	try {
		const shader={...T.ShaderLib.standard,uniforms:{}} as T.WebGLProgramParametersWithUniforms;
		material.onBeforeCompile(shader,renderer);
		const source=shader.fragmentShader;
		for(const kind of ['point','spot']){
			expect(source).toContain('localLampVisibility('+kind+'Light.lightBakeIndex');
			expect(source).toContain(kind+'ShadowMap[ i ]');
			expect(source).toContain(kind+'Lights[bulb]');
		}
	} finally {cleanup();}
});

test('lamp domains include the hall bay and both storeys for every light in the room',()=>{
	const domains=lampDomains([[12,gardenFront,24,12,0,6.1,1,1,0,0,0,0,0,0,1,3]],14,30);
	const hall=domains.get(14)!;
	expect(domains.get(31)).toBe(hall);
	expect(domains.get(32)).toBe(hall);
	for(const shared of [0,13,30,33]) expect(domains.has(shared)).toBe(false);
	for(const [east,north,height] of [[18,gardenFront-3,1],[12,12,6.1],[24,12,0]] as const) {
		const site=libraryPoint(east,north), p=toStudy(site.x,site.z);
		expect(hall.containsPoint(new T.Vector3(p.x,height-storey,p.z))).toBe(true);
	}
});

test('approaching a uniformly lit panel cannot paint a checkerboard over its shadow',async()=>{
	// One +X face, four adjacent samples in the YZ plane. Two octants
	// contain zero radiance. The holes retain the uniform projection.
	const words=new Float32Array([2,0,0,0,0,0,0,0, -4,0,0,0,0,0,-4,0, 0,0,0,0]);
	const bytes=new Uint8Array(words.buffer);
	const planes=Uint8Array.from(bytes,(_,i)=>bytes[4*(i%words.length)+Math.floor(i/words.length)]!);
	const page='data:application/octet-stream;base64,'+btoa(String.fromCharCode(...planes));
	const json=(a:unknown)=>'data:application/json,'+encodeURIComponent(JSON.stringify(a));
	const index=json([[0,0,0,json([[0,0,0,0,0,2097151,page,2]])]]);
	const depths=new Int32Array(14+diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth);
	depths.set([1,-202616],12);
	async function approach(compare?:boolean){
		const {texture}=chamberLight(new Map(),depths,false,2048,compare);
		const controller=new AbortController();
		const update=streamReceivers(texture,index,controller.signal,()=>true);
		const pixels=texture.image.data as Float32Array;
		const header=(texture.image.height-2)*4096;
		// Read only the two tree levels used by this fixture. Lamp and
		// cell zero hash to bucket zero. Zero child means no override.
		function sample(){
			if(!pixels[header+1]) return [1,1,1,1];
			const base=pixels[header+2048+6]!*4096;
			const children=base+4*pixels[base]!;
			return [0,2,4,6].map(i=>{
				const leaf=pixels[children+i]!;
				return leaf<0 ? pixels[base-4*leaf] : 1;
			});
		}
		try {
			let now=0;
			for(const x of [20,.25]){
				const site=libraryPoint(x,.5),p=toStudy(site.x,site.z);
				const eye=new T.Vector3(p.x,.5-storey,p.z);
				for(let i=0;update && i<8;i++){
					update(eye,now+=150);
					await new Promise(resolve=>setTimeout(resolve,0));
				}
				if(x===20) expect(sample()).toEqual([1,1,1,1]);
			}
			return sample();
		} finally {
			controller.abort();
			texture.dispose();
		}
	}
	// Positive control exercises the old failure, including page decoding.
	expect(await approach(true)).toEqual([0,1,1,0]);
	expect(await approach()).toEqual([1,1,1,1]);
});

test('lamp domains retain receiver flags across aliases and evictions',async()=>{
	const data=new Float32Array(4096*40);
	const map=new T.DataTexture(data,1024,40,T.RGBAFormat,T.FloatType);
	const flags=new Int32Array(4);
	map.userData={receiverSlots:2,receiverBase:0,receiverMin:new Float32Array(3),
		receiverMax:new Float32Array(3),receiverLamps:flags};
	const json=(a:unknown)=>'data:application/json,'+encodeURIComponent(JSON.stringify(a));
	const sector=json([31,159,40,68].map(lamp=>[0,0,0,lamp,0,0,'data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',2]));
	const controller=new AbortController();
	let active=[31,159];
	const update=streamReceivers(map,json([[0,0,0,sector]]),controller.signal,i=>active.includes(i))!;
	const site=libraryPoint(.5,.5),p=toStudy(site.x,site.z);
	const eye=new T.Vector3(p.x,.5-storey,p.z);
	let now=0;
	async function settle(){
		for(let i=0;i<10;i++){
			update(eye,now+=150);
			await new Promise(resolve=>setTimeout(resolve,0));
		}
	}
	try {
		await settle();
		expect([...flags]).toEqual([-2147483648,0,0,0]);
		active=[159,40];
		await settle();
		expect([...flags]).toEqual([-2147483648,256,0,0]);
		active=[40,68];
		await settle();
		expect([...flags]).toEqual([0,256,16,0]);
	} finally {
		controller.abort();
		map.dispose();
	}
});

test('room workers hand off completed jobs once and close only idle workers on abort',async()=>{
	const {openStoneWorker,releaseStoneWorker}=await import('./open-stone-worker.js');
	const load=new AbortController();
	let terminated=0;
	const worker={onmessage:()=>{},terminate(){terminated++;}} as unknown as Worker;
	releaseStoneWorker(load.signal,worker);
	expect(worker.onmessage).toBeNull();
	expect(await openStoneWorker('next',load.signal)).toBe(worker);
	load.abort();
	expect(terminated).toBe(0);
	const second=new AbortController();
	releaseStoneWorker(second.signal,worker);
	second.abort();
	expect(terminated).toBe(1);
});

test('reflection preparation draws the fitting with the exterior lights and restores probe membership',()=>{
	const scene=new T.Scene(),probe=new T.Scene(),sun=new T.DirectionalLight(),lamp=new T.Mesh();
	scene.add(lamp);
	lamp.position.set(2,3,4);
	scene.updateMatrixWorld();
	probe.add(sun);
	expect(()=>warmExteriorDetails(probe,[lamp],()=>{
		const sample=probe.children[1]!.children[0] as T.Mesh;
		expect(sample.material).toBe(lamp.material);
		expect(sample.geometry).toBe(lamp.geometry);
		expect(sample.matrix.equals(lamp.matrixWorld)).toBe(true);
		expect(sample.frustumCulled).toBe(false);
		expect(lamp.parent).toBe(scene);
		throw Error('interrupted capture');
	})).toThrow('interrupted capture');
	expect(probe.children).toEqual([sun]);
});
