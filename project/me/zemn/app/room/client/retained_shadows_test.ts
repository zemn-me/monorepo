import { expect, test } from '@jest/globals';
import * as T from 'three';
import { behindLightNearPlane, retainRoomShadows, scheduleRoomShadows, shadowChanges, shadowRectangle } from './retained-shadows.js';

test('orchard refreshes leave the next room turn available and never postpone allocation', () => {
	const sun = new T.DirectionalLight(), lamp = new T.SpotLight(), orchard = new T.DirectionalLight().shadow;
	const refresh = scheduleRoomShadows([sun,lamp],sun);
	expect([sun.shadow.needsUpdate,lamp.shadow.needsUpdate]).toEqual([true,true]);
	orchard.map = new T.WebGLRenderTarget();
	orchard.needsUpdate = true;
	function turn(time: number) {
		sun.shadow.needsUpdate = lamp.shadow.needsUpdate = false;
		refresh(time,orchard,true);
		return [sun.shadow.needsUpdate,lamp.shadow.needsUpdate];
	}
	expect(turn(0)).toEqual([true,false]); // Both room maps still need storage.
	sun.shadow.map = new T.WebGLRenderTarget();
	expect(turn(16)).toEqual([false,true]);
	lamp.shadow.map = new T.WebGLRenderTarget();
	expect(turn(96)).toEqual([false,false]); // Orchard alone.
	expect(orchard.needsUpdate).toBe(true);
	expect(turn(112)).toEqual([true,false]);
	expect(turn(128)).toEqual([false,false]);
	expect(turn(144)).toEqual([false,true]);
	orchard.needsUpdate = false;
	expect(turn(160)).toEqual([true,false]); // Ordinary indoor cadence resumes.
});

test('a moved caster invalidates its old and new depths and a removed caster releases its shadow', () => {
	const scene = new T.Scene(), lightEye = new T.PerspectiveCamera();
	const group = new T.Group(), caster = new T.Mesh(new T.BoxGeometry(1,1,1));
	caster.castShadow = true;
	group.add(caster);
	scene.add(group);
	const changes = shadowChanges();
	scene.updateMatrixWorld(true);
	expect(changes(scene,lightEye)).toHaveLength(1);
	expect(changes(scene,lightEye)).toHaveLength(0);
	group.position.x = 4;
	scene.updateMatrixWorld(true);
	expect(changes(scene,lightEye)!.map(b => b.min.x)).toEqual([-0.5,3.5]);
	group.visible = false;
	expect(changes(scene,lightEye)!.map(b => b.min.x)).toEqual([3.5]);
	expect(changes(scene,lightEye)).toHaveLength(0);
});

test('the six point faces retain depth through remote changes and clear the old silhouette on cube exit', () => {
	const scene = new T.Scene(), eye = new T.PerspectiveCamera(), scan = shadowChanges();
	const cube = new T.Box3(new T.Vector3(-9,-9,-9),new T.Vector3(9,9,9));
	const mesh = new T.Mesh(new T.BoxGeometry(1,1,1), new T.MeshStandardMaterial());
	mesh.castShadow = true;
	scene.add(mesh);
	function move(x:number,y:number,z:number) {
		mesh.position.set(x,y,z);
		scene.updateMatrixWorld(true);
		return scan(scene,eye,cube);
	}
	expect(move(30,0,0)).toHaveLength(0);
	mesh.material.visible = false;
	expect(move(31,0,0)).toHaveLength(0);
	mesh.material.visible = true;
	// A point near the trihedral corner is much farther than 9 m from the
	// light but projects onto its cube. The lamp sees all six directions.
	for (const x of [-9.4,9.4]) for (const y of [-9.4,9.4]) for (const z of [-9.4,9.4]) {
		expect(move(x,y,z)).toHaveLength(1);
		expect(move(x*2,y,z)).toHaveLength(1);
		expect(move(x*2,y,z)).toHaveLength(0);
	}
	expect(move(0,0,9.4)).toHaveLength(1);
	scene.remove(mesh);
	expect(scan(scene,eye,cube)).toHaveLength(1);
	scene.add(mesh);
	mesh.material.displacementMap = new T.Texture();
	expect(move(20,0,0)).toBeUndefined();
});

test('a parked curtain dirties only its billowing edge and its previous silhouette', () => {
	const geometry = new T.BufferGeometry();
	geometry.setAttribute('position', new T.Float32BufferAttribute([0,0,0, 1,1,0], 3));
	geometry.morphAttributes.position = [
		new T.Float32BufferAttribute([0,0,0, 5,1,0], 3),
		new T.Float32BufferAttribute([0,0,0, 1,1,1], 3),
	];
	const curtain = new T.Mesh(geometry);
	curtain.castShadow = true;
	const scene = new T.Scene(), eye = new T.PerspectiveCamera();
	scene.add(curtain);
	const scan = shadowChanges();
	scan(scene,eye);
	curtain.morphTargetInfluences![1] = 0.5;
	const [old, current] = scan(scene,eye)!;
	expect(old!.max.toArray()).toEqual([1,1,0]);
	expect(current!.max.toArray()).toEqual([1,1,0.5]);
});

test('a relative leaf displacement keeps its depth footprint when the gust reverses', () => {
	const geometry = new T.BufferGeometry();
	geometry.setAttribute('position', new T.Float32BufferAttribute([1,0,0, 2,1,0], 3));
	geometry.morphTargetsRelative = true;
	geometry.morphAttributes.position = [new T.Float32BufferAttribute([1,0,0, 2,0,0], 3)];
	const leaf = new T.Mesh(geometry);
	leaf.castShadow = true;
	const scene = new T.Scene(), eye = new T.PerspectiveCamera();
	scene.add(leaf);
	const scan = shadowChanges();
	leaf.morphTargetInfluences![0] = 1;
	scan(scene,eye);
	leaf.morphTargetInfluences![0] = -0.5;
	const [old, current] = scan(scene,eye)!;
	expect(old!.max.x).toBe(4);
	for (let i = 0; i < 2; i++)
		expect(current!.containsPoint(leaf.getVertexPosition(i, new T.Vector3()))).toBe(true);
	expect(current!.max.x).toBeLessThan(old!.max.x);
});

test('a signed leaf pose enters a finite light even when its rest geometry stays beyond the reach', () => {
	const g = new T.BufferGeometry();
	g.setAttribute('position', new T.Float32BufferAttribute([6,0,0, 6,1,0, 6,0,1],3));
	g.morphAttributes.position = [new T.Float32BufferAttribute([2,0,0, 2,0,0, 2,0,0],3)];
	g.morphTargetsRelative = true;
	const leaf = new T.Mesh(g), scene = new T.Scene(), eye = new T.PerspectiveCamera();
	const reach = new T.Sphere(new T.Vector3(),3);
	leaf.castShadow = true;
	scene.add(leaf);
	const scan = shadowChanges();
	function pose(weight: number) {
		leaf.morphTargetInfluences![0] = weight;
		return scan(scene,eye,reach)!.map(b => b.min.x);
	}
	expect(pose(1)).toEqual([]);
	expect(pose(-2)).toEqual([2]); // The signed pose reaches two metres from the bulb.
	expect(pose(-2)).toEqual([]);
	expect(pose(0)).toEqual([2]); // Restore the old silhouette after the leaf moves out.
	expect(pose(2)).toEqual([]);
});

test('a point-light face preserves off-face depth and keeps static occluders behind a moving occluder', () => {
	const camera = new T.PerspectiveCamera(90,1,0.1,20);
	camera.updateMatrixWorld();
	const project = shadowRectangle();
	const box = (x: number, z: number) => new T.Box3(new T.Vector3(x-.1,-.1,z-.1),new T.Vector3(x+.1,.1,z+.1));
	expect(project(camera,[box(0,4)],256,256)?.rectangle.z).toBe(0);
	const region = project(camera,[box(0,-4)],256,256)!;
	expect(region.rectangle.z).toBeLessThan(16);
	expect(region.frustum.intersectsBox(box(0,-7))).toBe(true);
	expect(region.frustum.intersectsBox(box(3,-7))).toBe(false);
	expect(project(camera,[box(0,-.1)],256,256)).toBeUndefined();
});

test('a caster crossing the near plane at the edge of a spot preserves the untouched depth columns', () => {
	const camera = new T.PerspectiveCamera(90, 1, 0.1, 8);
	camera.updateMatrixWorld();
	const projection = shadowRectangle();
	const box = new T.Box3(new T.Vector3(0.42,-0.08,-0.8), new T.Vector3(0.9,0.08,0.12));
	const size = 96;
	const region = projection(camera, [box], size, size)!.rectangle;
	expect(region.x).toBeGreaterThan(size/2);
	expect(region.x + region.z).toBe(size);
	const ray = new T.Raycaster(), ndc = new T.Vector2(), hit = new T.Vector3();
	let covered = 0;
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
		ndc.set(2*(x+0.5)/size-1,2*(y+0.5)/size-1);
		ray.setFromCamera(ndc,camera);
		if (!ray.ray.intersectBox(box,hit)) continue;
		covered++;
		expect(x >= region.x && x < region.x + region.z &&
			y >= region.y && y < region.y + region.w).toBe(true);
	}
	expect(covered).toBeGreaterThan(100);
	const enclosing = new T.Box3(new T.Vector3(-20,-20,-20),new T.Vector3(20,20,20));
	expect(projection(camera,[enclosing],size,size)).toBeUndefined();
});

test('a shallow shade behind its own light cannot write depth until it crosses the near plane', () => {
	const shade = new T.Box3(new T.Vector3(-0.15,-0.15,-0.002), new T.Vector3(0.15,0.15,0.002));
	const view = new T.Matrix4().makeTranslation(0,0,-0.01);
	expect(behindLightNearPlane(shade,view,0.04)).toBe(true);
	view.makeTranslation(0,0,-0.04);
	expect(behindLightNearPlane(shade,view,0.04)).toBe(false);
	view.makeRotationY(Math.PI/2);
	expect(behindLightNearPlane(shade,view,0.04)).toBe(false);
});

test('a finite spot submits boundary casters and omits rigid casters beyond every lit receiver', () => {
	const scene = new T.Scene(), eye = new T.PerspectiveCamera();
	const lamp = new T.SpotLight(0xffffff,1,4), target = new T.WebGLRenderTarget(512,512);
	lamp.position.set(3,0,0);
	lamp.target.position.set(3,0,-1);
	lamp.shadow.map = target;
	scene.add(lamp,lamp.target);
	const caster = new T.Mesh(new T.BoxGeometry(0.2,0.2,0.2));
	caster.castShadow = true;
	scene.add(caster);
	const depth = new T.MeshDepthMaterial();
	let draws = 0, faceBinds = 0;
	const adapter = {
		domElement: new EventTarget(), getRenderTarget: () => null,
		getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
		setRenderTarget(bound: T.WebGLRenderTarget | null) { if (bound === target) faceBinds++; },
		renderBufferDirect(_eye: T.Camera,_scene: null,_geometry: T.BufferGeometry,
			_material: T.Material,_mesh: T.Mesh,_group: null) { draws++; },
		shadowMap: {type: T.PCFShadowMap, render() {
			if (!lamp.shadow.needsUpdate) return;
			lamp.shadow.updateMatrices(lamp);
			adapter.setRenderTarget(target);
			caster.modelViewMatrix.multiplyMatrices(lamp.shadow.camera.matrixWorldInverse,caster.matrixWorld);
			adapter.renderBufferDirect(lamp.shadow.camera,null,caster.geometry,depth,caster,null);
			adapter.setRenderTarget(null);
		}},
	};
	const renderer = adapter as unknown as T.WebGLRenderer;
	retainRoomShadows(renderer,scene,[lamp]);
	function refresh(x: number) {
		caster.position.set(x,0,-3);
		scene.updateMatrixWorld(true);
		lamp.shadow.needsUpdate = true;
		draws = 0;
		faceBinds = 0;
		renderer.shadowMap.render([lamp],scene,eye);
		return draws;
	}
	expect(refresh(6.5)).toBe(0); // Inside the projection but beyond the 4 m light.
	expect(refresh(5.7)).toBe(1); // Its near corner crosses into reach.
	expect(refresh(5.88)).toBe(1); // Outside 4 m, still inside the padded PCF footprint.
	expect(refresh(6.5)).toBe(0);
	expect(faceBinds).toBe(1); // Clear the previous silhouette.
	expect(refresh(6.8)).toBe(0);
	expect(faceBinds).toBe(0); // Both endpoints lie beyond all lit receivers.
	scene.remove(caster);
	expect(refresh(6.8)).toBe(0);
	expect(faceBinds).toBe(0);
	scene.add(caster);
	lamp.distance = 0;
	expect(refresh(6.5)).toBe(1);
	lamp.distance = 4;
	depth.displacementMap = new T.Texture();
	expect(refresh(6.5)).toBe(1);
});

test('empty shadow faces skip traversal and release the world for later passes, including after an error', () => {
	const scene = new T.Scene(), eye = new T.PerspectiveCamera(), lamp = new T.SpotLight();
	const mesh = new T.Mesh(new T.BoxGeometry());
	mesh.position.z = 3; // behind the shadow camera
	mesh.castShadow = true;
	scene.add(mesh);
	const target = new T.WebGLRenderTarget(32,32);
	lamp.shadow.map = target;
	const observed: boolean[] = [], scissored: boolean[] = [];
	const otherLamp = new T.SpotLight();
	const entryTarget = new T.WebGLCubeRenderTarget(64);
	entryTarget.scissor.set(4,7,11,13);
	entryTarget.scissorTest = true;
	let boundTarget: T.WebGLRenderTarget | null = null, boundFace = 0, boundLevel = 0;
	const boundScissor = new T.Vector4();
	let boundScissorTest = false, fail = false;
	const adapter = {
		domElement: new EventTarget(),
		getRenderTarget: () => boundTarget,
		getActiveCubeFace: () => boundFace,
		getActiveMipmapLevel: () => boundLevel,
		setRenderTarget(bound: T.WebGLRenderTarget | null, face = 0, level = 0) {
			boundTarget = bound;
			boundFace = face;
			boundLevel = level;
			boundScissorTest = bound?.scissorTest ?? false;
			if (bound) boundScissor.copy(bound.scissor);
			if (bound === target) scissored.push(bound.scissorTest);
		},
		renderBufferDirect() {},
		shadowMap: {
			type: T.PCFShadowMap,
			render() {
				if (!lamp.shadow.needsUpdate) return;
				const saved = adapter.getRenderTarget(), face = boundFace, level = boundLevel;
				adapter.setRenderTarget(target);
				observed.push(scene.visible);
				if (fail) throw Error('interrupted depth pass');
				adapter.setRenderTarget(saved,face,level);
				expect(scene.visible).toBe(true);
			},
		},
	};
	const renderer = adapter as unknown as T.WebGLRenderer;
	retainRoomShadows(renderer,scene,[lamp,otherLamp]);
	function refresh() {
		mesh.position.x += 0.1;
		scene.updateMatrixWorld();
		lamp.shadow.needsUpdate = true;
		renderer.shadowMap.render([lamp],scene,eye);
	}
	refresh();
	refresh();
	expect(boundTarget).toBeNull();
	adapter.setRenderTarget(entryTarget,3,1);
	otherLamp.shadow.needsUpdate = false;
	fail = true;
	expect(refresh).toThrow('interrupted depth pass');
	expect(scene.visible).toBe(true);
	expect(otherLamp.shadow.needsUpdate).toBe(true);
	function expectEntryTarget() {
		expect(boundTarget).toBe(entryTarget);
		expect([boundFace,boundLevel,boundScissorTest]).toEqual([3,1,true]);
		expect(boundScissor.toArray()).toEqual([4,7,11,13]);
	}
	expectEntryTarget();
	fail = false;
	// Retry without moving the caster or manually marking this light dirty.
	renderer.shadowMap.render([lamp],scene,eye);
	expect(observed).toEqual([true,false,false,true]);
	expect(scissored).toEqual([false,true,true,false]);
	expectEntryTarget();
	// A failure during an ordinary full-map redraw also restores the canvas.
	adapter.setRenderTarget(null);
	lamp.shadow.camera.near *= 2;
	fail = true;
	expect(refresh).toThrow('interrupted depth pass');
	expect(observed.at(-1)).toBe(true);
	expect(boundTarget).toBeNull();
	expect([boundFace,boundLevel,boundScissorTest]).toEqual([0,0,false]);
});

test('a scissored shadow redraw exposes the receiver and preserves the rest of the depth face', () => {
	const width = 48, height = 32;
	const scene = new T.Scene(), eye = new T.PerspectiveCamera(), light = new T.DirectionalLight();
	const camera = new T.OrthographicCamera(0,width,height,0,1,11);
	light.shadow.camera = camera;
	light.shadow.mapSize.set(width,height);
	const target = new T.WebGLRenderTarget(width,height);
	light.shadow.map = target;

	function caster(x: number, y: number, z: number, w: number, h: number) {
		const mesh = new T.Mesh(new T.PlaneGeometry(w,h));
		mesh.position.set(x,y,z);
		mesh.castShadow = true;
		scene.add(mesh);
		return mesh;
	}
	caster(29,9,-7,16,8);
	const moving = caster(26,9,-3,4,4);
	const second = caster(5,24,-5,6,4);
	const wideRail = caster(30,23,-5,56,1);

	// Model the framebuffer operations used by Three's PCF pass. Binding a
	// target latches its scissor for both the depth clear and subsequent draws.
	// Orthographic ray hits provide a depth reference independent of the crop.
	function framebuffer() {
		const depths = new Float32Array(width*height);
		const clears = new Uint8Array(width*height);
		const draws = new Set<T.Mesh>();
		const scissor = new T.Vector4();
		const ray = new T.Raycaster(), ndc = new T.Vector2(), depthMaterial = new T.MeshDepthMaterial();
		const pixels = (visit: (x: number, y: number, index: number) => void) => {
			for (let y = scissor.y; y < scissor.y + scissor.w; y++)
				for (let x = scissor.x; x < scissor.x + scissor.z; x++)
					visit(x,y,y*width+x);
		};
		const adapter = {
			domElement: new EventTarget(),
			getRenderTarget: () => null,
			getActiveCubeFace: () => 0,
			getActiveMipmapLevel: () => 0,
			setRenderTarget(bound: T.WebGLRenderTarget) {
				if (bound.scissorTest) scissor.copy(bound.scissor);
				else scissor.set(0,0,bound.width,bound.height);
			},
			renderBufferDirect(_camera: T.Camera, _scene: null, _geometry: T.BufferGeometry,
				_material: T.Material, object: T.Mesh, _group: null) {
				draws.add(object);
				pixels((x,y,i) => {
					ndc.set(2*(x+0.5)/width-1,2*(y+0.5)/height-1);
					ray.setFromCamera(ndc,camera);
					const hit = ray.intersectObject(object,false)[0];
					if (hit) depths[i] = Math.min(depths[i]!, (hit.distance-camera.near)/(camera.far-camera.near));
				});
			},
			shadowMap: {
				type: T.PCFShadowMap,
				render(_lights: T.Light[], world: T.Scene, _eye: T.Camera) {
					if (!light.shadow.needsUpdate) return;
					adapter.setRenderTarget(target);
					pixels((_x,_y,i) => { depths[i] = 1; clears[i] = 1; });
					for (const part of world.children) {
						if (part instanceof T.Mesh && part.castShadow)
							adapter.renderBufferDirect(camera,null,part.geometry,depthMaterial,part,null);
					}
					light.shadow.needsUpdate = false;
				},
			},
		};
		return {
			renderer: adapter as unknown as T.WebGLRenderer, depths, clears, draws,
			render() {
				scene.updateMatrixWorld(true);
				clears.fill(0);
				draws.clear();
				light.shadow.needsUpdate = true;
				adapter.shadowMap.render([light],scene,eye);
			},
		};
	}

	const retained = framebuffer(), full = framebuffer();
	retained.renderer.shadowMap.autoUpdate = true;
	light.shadow.autoUpdate = false;
	retainRoomShadows(retained.renderer,scene,[light]);
	retained.render();
	const oldPixel = 9*width+26, newPixel = 9*width+33, untouched = 24*width+5;
	expect(retained.depths[oldPixel]).toBeCloseTo(0.2);
	expect(retained.depths[untouched]).toBeCloseTo(0.4);

	moving.position.x = 33;
	retained.render();
	full.render();
	expect(retained.depths[oldPixel]).toBeCloseTo(0.6);
	expect(retained.depths[newPixel]).toBeCloseTo(0.2);
	expect(retained.clears[oldPixel]).toBe(1);
	expect(retained.clears[untouched]).toBe(0);
	expect(full.draws.has(wideRail)).toBe(true);
	expect(retained.draws.has(wideRail)).toBe(false);
	expect(retained.depths).toEqual(full.depths);

	// Two distant motions leave the static depth columns between them intact.
	second.position.x += 2;
	moving.position.x -= 3;
	retained.render();
	full.render();
	expect(retained.clears[16*width+20]).toBe(0);
	expect(retained.clears[untouched]).toBe(1);
	expect(retained.clears[newPixel]).toBe(1);
	expect(retained.depths).toEqual(full.depths);
});
