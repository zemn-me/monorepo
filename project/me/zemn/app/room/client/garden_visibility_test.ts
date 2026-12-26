import { ChamberPartitions } from './chamber-visibility.js';
import { grazingHerd } from './grazing-herd.js';
import { expect, test } from '@jest/globals';
import * as T from 'three';
import { cullGardenForViewer, gardenVisibility, gardenWindowView } from './garden-visibility.js';

test.each([false,true])('solid library partitions occlude furniture while preserving the open doorway and its edges (baked %s)',baked=>{
	const walls=new ChamberPartitions();
	walls.wall(['Library','Corridor'],0,false,12,0,3.5,0,2.99);
	walls.wall(['Library','Corridor'],0,false,12,4.5,8,0,2.99);
	let shut=false;
	walls.wall(['Library','Corridor'],0,false,12.099,3.50,4.50,0.03,2.18,()=>shut);
	if(baked) walls.visibility=walls.bakeVisibility();
	const view=walls.forViewer(new T.Group()),eye=new T.PerspectiveCamera();
	eye.position.set(-4,1.61,14.5);eye.updateMatrixWorld();view.update(eye);
	const object=new T.Mesh(new T.BoxGeometry(0.3,0.4,0.25));
	const visible=(x:number,z:number)=>{
		object.position.set(x,1.61,z);object.updateMatrixWorld();return view.admits(object,'Corridor');
	};
	expect(visible(-1.4,10)).toBe(false);
	expect(visible(-4,10)).toBe(true);
	// A box crossing a doorway edge stays visible.
	expect(visible(-4.86,10)).toBe(true);
	expect(visible(-1.4,13)).toBe(true);
	shut=true;
	view.update(eye);
	expect(visible(-4,10)).toBe(false);
	shut=false;
	view.update(eye);
	expect(visible(-4,10)).toBe(true);
	eye.position.set(-14,1.61,-20);eye.updateMatrixWorld();view.update(eye);
	expect(visible(-1.4,10)).toBe(true);
});

test('precomputed visibility excludes movable doors and follows furniture across room boundaries',()=>{
	const viewer=new T.PerspectiveCamera();
	viewer.position.set(-4,1.6,17);
	viewer.updateMatrixWorld();
	const chair=new T.Mesh(new T.BoxGeometry(.4,.8,.4));
	// This wall is beyond the library, between it and the dining room.
	// A solid panel can prove occlusion from every point in the library.
	function throughWall(door:boolean) {
		const walls=new ChamberPartitions();
		walls.wall(['Stair','Hall'],0,true,13,-20,60,-1,8,door ? ()=>false : undefined);
		walls.visibility=walls.bakeVisibility();
		const view=walls.forViewer(new T.Group());
		view.update(viewer);
		return (x:number)=>{
			chair.position.set(x,1,6);
			chair.updateMatrixWorld();
			return view.admits(chair,'Dining room');
		};
	}
	const fixed=throughWall(false);
	expect(fixed(-31)).toBe(false);
	expect(fixed(-4)).toBe(true);
	expect(throughWall(true)(-31)).toBe(true);
});

test('a solid landing hides the floor below while the adjacent stair opening remains visible',()=>{
	const walls=new ChamberPartitions();
	walls.deck(0,12,5,17,3.1);
	const view=walls.forViewer(new T.Group());
	const eye=new T.PerspectiveCamera();
	eye.position.set(-4,4.79,14.5);
	eye.updateMatrixWorld();
	view.update(eye);
	const chair=new T.Mesh(new T.BoxGeometry(0.4,0.8,0.5));
	const visibleAt=(x:number,y:number)=>{
		chair.position.set(x,y,14.5);
		chair.updateMatrixWorld();
		return view.admits(chair,undefined);
	};
	expect(visibleAt(-4,1)).toBe(false);
	expect(visibleAt(-8,1)).toBe(true);
	expect(visibleAt(-4,4)).toBe(true);
});

test('either casement reveals the garden, including at the edge of a stereo view', () => {
	const {update: visible} = gardenVisibility();
	function eye(x: number, z: number, targetX: number, targetZ: number) {
		const camera = new T.PerspectiveCamera(45, 1, 0.02, 120);
		camera.position.set(x, 1.6, z);
		camera.lookAt(targetX, 1.6, targetZ);
		camera.updateMatrixWorld();
		return camera;
	}
	const door = eye(0, 0, 0, 4), front = eye(0, 0, 0, -4), side = eye(0, 0, 3, 0.5);
	expect(visible(door)).toBe(false);
	expect(visible(door,true)).toBe(true);
	expect(visible(new T.ArrayCamera([door]),true)).toBe(true);
	expect(visible(door,false)).toBe(false);
	expect(visible(front)).toBe(true);
	expect(visible(side)).toBe(true);
	expect(visible(new T.ArrayCamera([door, side]))).toBe(true);
	expect(visible(new T.ArrayCamera([]))).toBe(true);
	expect(visible(eye(0, -5, 0, -10))).toBe(true);
});

test('the hall sees study furniture only through an opening, and carried objects remain visible',()=>{
	const view=gardenWindowView(true);
	const camera=new T.PerspectiveCamera(80,1.6,0.03,120);
	const book=new T.Mesh(new T.BoxGeometry(0.25,0.035,0.21));
	book.position.set(-1.03,1.6,0);
	book.updateMatrixWorld();
	camera.position.set(-12,-1.6,3);
	camera.lookAt(book.position);
	camera.updateMatrixWorld();
	view.update(camera,true);
	expect(view.admitsMesh(book)).toBe(false);
	book.position.copy(camera.position);
	book.updateMatrixWorld();
	expect(view.admitsMesh(book)).toBe(true);
	book.position.set(-1.03,1.6,0);
	book.updateMatrixWorld();
	camera.position.set(-1.03,1.6,6);
	camera.lookAt(book.position);
	camera.updateMatrixWorld();
	view.update(camera,true);
	expect(view.admitsMesh(book)).toBe(true);
});

test('an indoor eye submits exterior bounds seen through a sash, including spanning branches', () => {
	const view = gardenWindowView(), camera = new T.PerspectiveCamera(80, 1.6, 0.03, 120);
	camera.position.set(0,1.5,0);
	camera.lookAt(0,1.5,-4);
	camera.updateMatrixWorld();
	view.update(camera);
	const bounds = (x: number, radius: number) =>
		new T.Box3(new T.Vector3(x-radius,1.3,-7.2), new T.Vector3(x+radius,1.8,-7));
	expect(view.admits(bounds(0,0.3))).toBe(true);
	expect(view.admits(bounds(5,0.3))).toBe(false);
	// The south casement sits left of centre when seen from the desk.
	expect(view.admits(bounds(5,3.5))).toBe(false);
	expect(view.admits(bounds(-5,3.5))).toBe(true);
	camera.position.z=-5;
	camera.lookAt(0,1.5,-10);
	camera.updateMatrixWorld();
	view.update(camera);
	expect(view.admits(bounds(5,0.3))).toBe(true);
});

test('window rejection happens before main-view preparation and does not remove a light or reflection caster', () => {
	const scene = new T.Scene(), garden = new T.Group();
	const mesh = new T.Mesh(new T.BoxGeometry(0.2,0.2,0.2), new T.MeshStandardMaterial());
	mesh.position.set(5,1.6,-7);
	garden.add(mesh);
	scene.add(garden);
	scene.updateMatrixWorld(true);
	const viewer = new T.PerspectiveCamera(95,1.5,0.04,120);
	viewer.position.y = 1.6;
	viewer.lookAt(0,1.6,-5);
	viewer.updateMatrixWorld();
	const clip = new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(viewer.projectionMatrix,viewer.matrixWorldInverse));
	const sunlight = new T.WebGLRenderTarget(8,8);
	let bound: T.WebGLRenderTarget | null = null;
	const renderer = {getRenderTarget: () => bound, renderBufferDirect: () => {}} as unknown as T.WebGLRenderer;
	expect(mesh.intersectsFrustum(clip)).toBe(true);
	cullGardenForViewer(renderer,scene,garden,viewer,()=>true);
	scene.onBeforeRender(renderer,scene,viewer,mesh.geometry,mesh.material,garden);
	expect(mesh.intersectsFrustum(clip)).toBe(false);
	bound = sunlight;
	expect(mesh.intersectsFrustum(clip)).toBe(true);
	bound = null;
	scene.onAfterRender(renderer,scene,viewer,mesh.geometry,mesh.material,garden);
	const reflection = viewer.clone();
	reflection.position.set(5,1.6,-5);
	reflection.lookAt(mesh.position);
	reflection.updateMatrixWorld();
	bound = sunlight;
	scene.onBeforeRender(renderer,scene,reflection,mesh.geometry,mesh.material,garden);
	expect(mesh.intersectsFrustum(clip)).toBe(true);
	scene.onAfterRender(renderer,scene,reflection,mesh.geometry,mesh.material,garden);
	bound = null;
	// The same mesh and geometry may move, or acquire different local bounds.
	mesh.position.x = 0;
	mesh.updateMatrixWorld();
	scene.onBeforeRender(renderer,scene,viewer,mesh.geometry,mesh.material,garden);
	expect(mesh.intersectsFrustum(clip)).toBe(true);
	mesh.geometry.translate(5,0,0);
	mesh.geometry.computeBoundingBox();
	mesh.geometry.computeBoundingSphere();
	expect(mesh.intersectsFrustum(clip)).toBe(false);
	scene.onAfterRender(renderer,scene,viewer,mesh.geometry,mesh.material,garden);
});

test('an off-centre eye sees the solar sky through the west casement', () => {
	const camera = new T.PerspectiveCamera(60, 1.5, 0.03, 120);
	camera.position.set(2,1.6,0.5);
	camera.lookAt(5,1.6,0.5);
	camera.updateMatrixWorld();
	const view = gardenWindowView();
	view.update(camera);
	const sky = new T.Mesh(new T.SphereGeometry(0.2));
	expect(view.visible).toBe(true);
	expect(view.admitsMesh(sky)).toBe(false);
	sky.frustumCulled = false;
	expect(view.admitsMesh(sky)).toBe(true);
});

test('animated pasture animals can extend into the window beyond their bind pose', () => {
	const camera = new T.PerspectiveCamera(60, 1.5, 0.03, 120);
	camera.position.set(2,1.6,0.5);
	camera.lookAt(5,1.6,0.5);
	camera.updateMatrixWorld();
	const view = gardenWindowView();
	view.update(camera);
	const bindPose = new T.BoxGeometry(0.2,0.2,0.2);
	expect(view.admitsMesh(new T.Mesh(bindPose))).toBe(false);
	const posed = new T.SkinnedMesh(bindPose);
	posed.frustumCulled = false;
	expect(view.admitsMesh(posed)).toBe(true);
	camera.position.set(0,1.6,0);
	camera.fov = 45;
	camera.aspect = 1;
	camera.updateProjectionMatrix();
	camera.lookAt(0,1.6,4);
	camera.updateMatrixWorld();
	view.update(camera);
	expect(view.admitsMesh(posed)).toBe(false);
});

test('each animated herd LOD bypasses the renderer’s first-pose bounds', () => {
	function rig() {
		const scene = new T.Group(), bone = new T.Bone();
		const skin = new T.SkinnedMesh(new T.BoxGeometry(), new T.MeshStandardMaterial());
		bone.name = 'shoulder';
		skin.add(bone);
		skin.bind(new T.Skeleton([bone]));
		scene.add(skin);
		const animations = ['idle','graze'].map(name => new T.AnimationClip(name, 5, [
			new T.NumberKeyframeTrack('shoulder.position[y]', [0,5], [0,0.15]),
		]));
		return { scene, animations };
	}
	const field = new T.Group();
	const ground = (x: number, z: number) => 0.12*x - 0.07*z;
	const preference = {matches: true};
	const herd = grazingHerd(field, [rig(),rig()], ground, preference);
	const normal = new T.Vector3(-0.12,1,0.07).normalize();
	for (const animal of field.children[0]!.children.filter(part => part instanceof T.Group)) {
		const {x,y,z} = animal.position;
		expect(y).toBeCloseTo(ground(x,z), 3);
		expect(new T.Vector3(0,1,0).applyQuaternion(animal.quaternion).dot(normal)).toBeCloseTo(1, 4);
	}
	herd.advance(200);
	const lods: T.SkinnedMesh[] = [];
	field.traverse(part => { if (part instanceof T.SkinnedMesh) lods.push(part); });
	expect(lods).toHaveLength(8);
	expect(lods.every(mesh => !mesh.frustumCulled)).toBe(true);
	const bone = lods[1]!.skeleton.bones[0]!;
	const initial = bone.position.y;
	herd.advance(400);
	expect(bone.position.y).toBe(initial);
	preference.matches = false;
	herd.advance(500);
	herd.advance(600);
	expect(bone.position.y).not.toBe(initial);
	expect(lods[0]!.skeleton.bones[0]).toBe(bone);
	field.updateMatrixWorld(true);
	// Compare each uploaded palette with Three's ordinary skinning, including
	// the first draw after an LOD was absent during a mixer tick.
	const [near, far] = lods.map(mesh => mesh.skeleton);
	for (const skin of [near!,far!]) skin.computeBoneTexture();
	function draw(skin: T.Skeleton) {
		const reference = new T.Skeleton(skin.bones, skin.boneInverses);
		reference.computeBoneTexture();
		reference.update();
		skin.update();
		expect(skin.boneMatrices).toEqual(reference.boneMatrices);
		return skin.boneTexture!.version;
	}
	const nearVersion = draw(near!), farVersion = draw(far!);
	herd.advance(615);
	field.updateMatrixWorld(true);
	expect(draw(near!)).toBe(nearVersion);
	herd.advance(650);
	field.updateMatrixWorld(true);
	expect(draw(near!)).toBeGreaterThan(nearVersion);
	expect(draw(far!)).toBeGreaterThan(farVersion);
	const beforeMove = draw(far!);
	field.position.x += 1;
	field.updateMatrixWorld(true);
	expect(draw(far!)).toBeGreaterThan(beforeMove);

	const lod = field.getObjectByProperty('isLOD', true) as T.LOD;
	const camera = new T.PerspectiveCamera();
	lod.getWorldPosition(camera.position);
	camera.position.z += 22;
	camera.updateMatrixWorld();
	lod.update(camera);
	expect(lod.levels.map(level => level.object.visible)).toEqual([true, false]);
	camera.position.z += 6;
	camera.updateMatrixWorld();
	lod.update(camera);
	expect(lod.levels.map(level => level.object.visible)).toEqual([false, true]);

	herd.turnOut(false);
	const visibleMeshes: T.Mesh[] = [];
	field.traverseVisible(part => { if (part instanceof T.Mesh) visibleMeshes.push(part); });
	expect(visibleMeshes).toHaveLength(0);
});
