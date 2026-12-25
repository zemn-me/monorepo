import { bathroomClear, bathroomEntry, buildBathroom } from './bathroom.js';
import { firstFloor, groundFloor, hallDepth, hallWidth, houseOrigin, partitions, roomAt, storey } from './country-house-plan.js';
import { doorway } from './doorway.js';
import { indexSurface } from './rigid-parts.js';
import { seasonalHeroes } from '#root/project/me/zemn/assets/seasonal-heroes/index.js';
import { seededRandom } from '#root/ts/math/random/seeded.js';
import { observeInstalledSolids } from './testing/installed-solids.js';
import { buildBureauLight } from './bureau-light.js';
import { layCarpet } from './carpet.js';
import { railBottom } from './picture-rail.js';
import { hangSeasonalGallery } from './seasonal-gallery.js';
import { buildFloorLamp } from './floor-lamp.js';
import { placeParlourPlants } from './parlour-plants.js';
import { buildReadingLights } from './reading-lights.js';
import { buildCampaignStacks, campaignBay, reachableBays } from './bookcase-joinery.js';
import { hangCurtains } from './curtains.js';
import { fitRegisterCabinet } from './register-cabinet.js';
import { hangWallArt } from './wall-art.js';
import { buildHeatPump } from './heat-pump.js';
import { createSillRain } from './sill-rain.js';
import { createWindowRain } from './window-rain.js';
import { studyClimate } from './weather.js';
import { getSeason } from '#root/ts/time/season.js';
import { expect, test } from '@jest/globals';
import * as T from 'three';
import { createSceneWorkshop, type SceneWorkshop } from './scene-workshop.js';
import { buildSashWindow } from './sash-window.js';
import { blocksFootprint, bureauX, bureauZ, chimneyBreast, flue, floorMaterialAt, hearthRug, shell, studyWindows } from './room-dimensions.js';
import { buildWritingTable } from './writing-table.js';
import { buildHearth, hearthFootprint } from './hearth.js';
import { buildClock } from './clock.js';
import { buildArchitecture } from './architecture.js';
import { buildGardenEntrance } from './garden-entrance.js';

test('indexing static surfaces preserves every triangle corner, including grain, paint and occlusion seams', () => {
	const geometry = new T.BoxGeometry().toNonIndexed();
	const positions = geometry.getAttribute('position');
	const colour = new Float32Array(3 * positions.count);
	const occlusion = new Float32Array(2 * positions.count);
	// Give one duplicate corner an independent finish.
	colour[9] = 0.125;
	occlusion[12] = 0.75;
	geometry.setAttribute('color', new T.BufferAttribute(colour, 3));
	geometry.setAttribute('uv1', new T.BufferAttribute(occlusion, 2));
	const triangleCorners = geometry.clone();
	indexSurface(geometry);
	expect(geometry.getAttribute('position').count).toBeLessThan(positions.count);
	expect(geometry.index!.count).toBe(positions.count);
	const expanded = geometry.toNonIndexed();
	for (const name of Object.keys(triangleCorners.attributes))
		expect(expanded.getAttribute(name).array).toEqual(triangleCorners.getAttribute(name).array);
	expect(geometry.groups).toEqual(triangleCorners.groups);
});

function plottingSlab() {
	const texture = new T.CanvasTexture(), plotting = new T.Texture();
	const shop = createSceneWorkshop(new T.Scene(), new T.Texture(), new T.Texture(), new T.Texture());
	shop.surface = (width, height) => ({width, height, texture, redraw() {}});
	const slabs: T.BufferGeometry[] = [];
	observeInstalledSolids(shop, (geometry, material) => {
		if (material instanceof T.MeshStandardMaterial && material.map === plotting) slabs.push(geometry);
	});
	buildWritingTable(shop, texture, [], plotting);
	expect(slabs).toHaveLength(1);
	return slabs[0]!;
}

test('plotting oak retains three separate cuts of long grain and exposed end rings', () => {
	const slab = plottingSlab();
	const uv = slab.getAttribute('uv'), pos = slab.getAttribute('position'), norm = slab.getAttribute('normal');
	const centres = [-0.29, 0.0125, 0.3025];
	const endRings = centres.map(() => [] as number[]);
	let lengthError = 0, topWidthError = 0;
	for (let i = 0; i < uv.count; i++) {
		const along = uv.getY(i) - pos.getZ(i) * 0.65, board = Math.round(along / 0.618034);
		const x = pos.getX(i) - centres[board]!;
		lengthError = Math.max(lengthError, Math.abs(along - board * 0.618034));
		if (norm.getY(i) > 0.999)
			topWidthError = Math.max(topWidthError, Math.abs(uv.getX(i) - board * 0.381966 - x * 0.70));
		if (norm.getZ(i) > 0.999 && Math.abs(x) < 1e-6) endRings[board]!.push(uv.getX(i));
	}
	expect(lengthError).toBeLessThan(1e-6);
	expect(topWidthError).toBeLessThan(1e-6);
	for (const rings of endRings) expect(Math.max(...rings) - Math.min(...rings)).toBeGreaterThan(0.001);
});

test('planed plotting oak stays level across both glue lines up to the rounded ends', () => {
	const slab = plottingSlab();
	const pos = slab.getAttribute('position'), norm = slab.getAttribute('normal'), uv = slab.getAttribute('uv');
	const colour = slab.getAttribute('color'), triangles = slab.index!.array;
	for (const [join, x] of [-0.145, 0.17].entries()) {
		const profiles = [new Set<string>(), new Set<string>()];
		const stocks = [new Set<string>(), new Set<string>()];
		let topHeight = -Infinity, lowestTop = Infinity, lowestNormal = 1;
		for (let i = 0; i < pos.count; i++) {
			if (Math.abs(pos.getX(i) - x) > 1e-7) continue;
			const y = pos.getY(i), z = pos.getZ(i);
			const side = Math.round((uv.getY(i) - z*0.65) / 0.618034) - join;
			profiles[side]!.add([y,z,norm.getX(i),norm.getY(i),norm.getZ(i)].join('/'));
			stocks[side]!.add([uv.getX(i),uv.getY(i),colour.getX(i)].join('/'));
			if (y > 0 && Math.abs(z) < 1.078) {
				topHeight = Math.max(topHeight, y);
				lowestTop = Math.min(lowestTop, y);
				lowestNormal = Math.min(lowestNormal, norm.getY(i));
			}
		}
		expect(profiles[0]!.size).toBeGreaterThan(70);
		expect(profiles[0]).toEqual(profiles[1]);
		expect(stocks[0]).not.toEqual(stocks[1]);
		expect(topHeight).toBe(Math.fround(0.036));
		expect(lowestTop).toBe(topHeight);
		expect(lowestNormal).toBe(1);
		let buriedFaces = 0;
		for (let i = 0; i < triangles.length; i += 3)
			if ([0,1,2].every(j => Math.abs(pos.getX(triangles[i+j]!) - x) < 1e-7)) buriedFaces++;
		expect(buriedFaces).toBe(0);
	}
});

test('different fixed boards share a draw while taps hit the installed wood and miss the intervening gap', () => {
	const scene = new T.Scene();
	const shop = createSceneWorkshop(scene, new T.Texture(), new T.Texture(), new T.Texture());
	shop.box(shop.timber, -1, 0.2, 0, 0.17, 0.4, 0.3);
	shop.box(shop.timber, 1, 0.4, 0, 0.35, 0.2, 0.23);
	shop.finishStaticMeshes();
	scene.updateMatrixWorld(true);
	expect(scene.children).toHaveLength(1);
	const batch = scene.children[0]!;
	const ray = (x: number) => new T.Raycaster(new T.Vector3(x,2,0),new T.Vector3(0,-1,0)).intersectObject(batch);
	expect(ray(-1)[0]?.point.y).toBeCloseTo(0.4);
	expect(ray(0)).toHaveLength(0);
	const hit = ray(1)[0]!;
	expect(hit.object).toBe(batch);
	expect(hit.point.y).toBeCloseTo(0.5);
});

test('matching oak slats share draws and adjacent slats use different veneer cuts', () => {
	const scene = new T.Scene();
	const workshop = createSceneWorkshop(scene, new T.Texture(), new T.Texture(), new T.Texture());
	for (let i = 0; i < 5; i++) workshop.box(workshop.timber, i, 0, 0, 0.1, 0.02, 0.4);
	workshop.finishStaticMeshes();
	const boards = scene.children.filter((part): part is T.InstancedMesh => part instanceof T.InstancedMesh);
	expect(boards.length).toBeLessThan(5);
	const veneer = new Map<number, number>();
	const matrix = new T.Matrix4();
	for (const batch of boards) {
		for (let i = 0; i < batch.count; i++) {
			batch.getMatrixAt(i, matrix);
			veneer.set(new T.Vector3().setFromMatrixPosition(matrix).x, batch.geometry.getAttribute('uv').getX(0));
		}
	}
	expect([...veneer.keys()].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
	for (let i = 1; i < 5; i++) expect(veneer.get(i)).not.toBe(veneer.get(i - 1));
	expect(workshop.boardGeometry(1, 1, 1).getAttribute('uv').getX(0)).not.toBe(
		workshop.boardGeometry(1, 1, 1).getAttribute('uv').getX(0)
	);
});

// The physical installation has a mesh per solid even when the renderer
// later submits several boards in one draw. Record those solids at placement.
function individualSolids(workshop: SceneWorkshop) {
	const pieces = new T.Group();
	observeInstalledSolids(workshop, (geometry, material, matrix) => {
		const mesh = new T.Mesh(geometry, material);
		mesh.matrixAutoUpdate = false;
		mesh.matrix.copy(matrix);
		pieces.add(mesh);
	});
	return pieces;
}

test('both cornice courses follow the chimney breast continuously and leave the flue clear', () => {
	const scene = new T.Scene(), texture = new T.Texture();
	const workshop = createSceneWorkshop(scene,texture,texture,texture);
	const solids = individualSolids(workshop);
	buildArchitecture(workshop,texture,[]);
	solids.updateMatrixWorld(true);
	const cream = solids.children.filter(part => (part as T.Mesh).material === workshop.cream);
	const ray = new T.Raycaster(), up = new T.Vector3(0,1,0);
	function underside(x:number,z:number) {
		ray.set(new T.Vector3(x,shell.ceiling-0.20,z),up);
		return ray.intersectObjects(cream,false)[0]?.point.y;
	}
	const x = chimneyBreast.x, half = chimneyBreast.width/2, face = shell.north - chimneyBreast.projection;
	for (const [projection, height] of [[0.09,0.156],[0.15,0.13]] as const) {
		const undersideY = shell.ceiling-height;
		expect(underside(x,face-projection)).toBeCloseTo(undersideY,5);
		for (const side of [-1,1]) {
			const cheek = x+side*(half+projection);
			// Sample either side of the front butt and along the cheek to the wall.
			for (let z=face-0.025; z<shell.north-0.14; z+=0.008)
				expect(underside(cheek,z)).toBeCloseTo(undersideY,5);
			for (let across=projection; across<0.32; across+=0.015)
				expect(underside(x+side*(half+across),shell.north-projection)).toBeCloseTo(undersideY,5);
		}
	}
	// A strip of bare plaster above the cornice would miss these near-ceiling rays.
	const y = shell.ceiling-0.001;
	ray.set(new T.Vector3(x,y,face-0.24),new T.Vector3(0,0,1));
	expect(ray.intersectObjects(cream,false)[0]?.point.z).toBeCloseTo(face-0.18,5);
	for (const side of [-1,1]) {
		ray.set(new T.Vector3(x+side*(half+0.24),y,face+0.07),new T.Vector3(-side,0,0));
		expect(ray.intersectObjects(cream,false)[0]?.point.x).toBeCloseTo(x+side*(half+0.18),5);
	}
	expect(underside(x,shell.north-0.08)).toBeCloseTo(shell.ceiling,5);
	expect(underside(flue.x,flue.z)).toBeUndefined();
});

function house(separateSolids = false) {
	const scene = new T.Scene(),
		floor = new T.Texture();
	const workshop = createSceneWorkshop(
		scene,
		new T.Texture(),
		new T.Texture(),
		new T.Texture()
	);
	workshop.surface = (width, height) => ({ width, height, texture: new T.CanvasTexture({} as HTMLCanvasElement), redraw() {} });
	const solids = separateSolids ? individualSolids(workshop) : undefined;
	buildArchitecture(workshop, floor, []);
	buildHearth(workshop);
	if (solids) scene.add(solids);
	else workshop.finishStaticMeshes();
	const exterior = new T.Group();
	scene.add(exterior);
	buildGardenEntrance(exterior, -0.78);
	scene.updateMatrixWorld(true);
	return scene;
}

function coincidentFaces(hits: T.Intersection[]) {
	const first = hits[0];
	if (!first) return;
	for (let i = 1; i < hits.length; i++) {
		const other = hits[i]!;
		if (other.distance - first.distance >= 0.0001) break;
		if (other.object !== first.object || other.instanceId !== first.instanceId)
			return [first, other] as const;
	}
}

test('the shell depth check distinguishes flush faces on separate oak boards', () => {
	const shop = createSceneWorkshop(new T.Scene(), new T.Texture(), new T.Texture(), new T.Texture());
	const pieces = individualSolids(shop);
	shop.box(shop.timber, 0, 0.2, 0, 0.17, 0.4, 0.3);
	shop.box(shop.timber, 0.08, 0.3, 0, 0.16, 0.2, 0.23);
	pieces.updateMatrixWorld(true);
	const ray = new T.Raycaster(new T.Vector3(0.04,2,0.01), new T.Vector3(0,-1,0));
	expect(coincidentFaces(ray.intersectObject(pieces, true))).toBeDefined();
	ray.ray.origin.x = -0.04;
	expect(coincidentFaces(ray.intersectObject(pieces, true))).toBeUndefined();
});

// Compare the closest front faces of distinct solids. Offset the grid from mesh edges.
test('the room shell and garden entrance present a single surface to the viewer', () => {
	const scene = house(true);
	const ray = new T.Raycaster(),
		conflicts = new Set<string>();
	const meshes: T.Mesh[] = [];
	scene.traverse(o => {
		if (o instanceof T.Mesh) meshes.push(o);
	});
	function sample(
		x: number,
		y: number,
		z: number,
		dx: number,
		dy: number,
		dz: number
	) {
		ray.set(new T.Vector3(x, y, z), new T.Vector3(dx, dy, dz).normalize());
		const overlap = coincidentFaces(ray.intersectObjects(meshes, false));
		if (overlap) {
			const [a, b] = overlap;
			conflicts.add(
				[
					a.object.id,
					b.object.id,
					...a.point.toArray().map(n => n.toFixed(2)),
				].join(' ')
			);
		}
	}
	for (let z = -8.3; z < 3.45; z += 0.21)
		for (let y = 0.017; y < 4.25; y += 0.14) {
			sample(-1, y, z, -1, 0.003, -0.009);
			sample(-9, y, z, 1, -0.004, 0.015);
		}
	for (let x = -7.95; x < 3.93; x += 0.17)
		for (let y = -0.61; y < 4.2; y += 0.13) {
			sample(x, y, -10, 0.004, 0.005, 1);
			sample(x, y, 0, -0.003, 0.004, -1);
		}
	// Look along both gables and across the plaster/cornice junctions.
	for (let x = -6.13; x < -6.07; x += 0.004)
		for (let y = 3.805; y < 3.94; y += 0.008) sample(x, y, -9, 0, 0, 1);
	for (const x of [-3.86, 3.86])
		for (const z of [-3.37, 3.37]) {
			sample(x, 4, z, 0, -1, 0);
			sample(x, -1.4, z, 0, 1, 0);
		}
	for (let x = -3.81; x < 3.85; x += 0.09)
		for (let z = -3.46; z < 3.48; z += 0.13) {
			sample(x, 1.5, z, 0.001, -1, 0.002);
			sample(x, 1.5, z, 0.001, 1, 0.002);
		}
	expect([...conflicts].slice(0, 20)).toEqual([]);
});

test('the firebox throat opens through the ceiling, roof and chimney pot', () => {
	const scene = house();
	const ray = new T.Raycaster(new T.Vector3(flue.x, 0.55, flue.z),
		new T.Vector3(0, 1, 0), 0, 8);
	for (const dx of [-0.044, 0.044])
		for (const dz of [-0.025, 0.025]) {
			ray.ray.origin.set(flue.x + dx, 0.55, flue.z + dz);
			expect(ray.intersectObject(scene, true)).toHaveLength(0);
		}
	ray.ray.origin.set(flue.x + 0.24, 0.55, flue.z);
	const gather = ray.intersectObject(scene, true)[0]!;
	expect(gather.point.y).toBeGreaterThan(0.85);
	expect(gather.point.y).toBeLessThan(1.12);
	for (const y of [1.3, shell.ceiling - 0.3, shell.ceiling + 0.5]) {
		ray.ray.origin.set(flue.x, y, flue.z);
		ray.ray.direction.set(1, 0, 0);
		expect(ray.intersectObject(scene, true)[0]?.distance).toBeCloseTo(flue.halfWidth, 3);
		ray.ray.direction.set(0, 0, -1);
		expect(ray.intersectObject(scene, true)[0]?.distance).toBeCloseTo(flue.halfDepth, 3);
	}
});

test('exterior masonry stays behind the interior plaster', () => {
	const garden = new T.Group();
	buildGardenEntrance(garden, -0.78);
	garden.updateMatrixWorld(true);
	const interior = new T.Box3(
		new T.Vector3(shell.east - 0.001, 0, shell.south - 0.001),
		new T.Vector3(shell.west + 0.001, shell.ceiling, shell.north + 0.001)
	);
	garden.traverse(o => {
		if (o instanceof T.Mesh)
			expect(
				new T.Box3().setFromObject(o, true).intersectsBox(interior)
			).toBe(false);
	});
});

test('both windows have independent openings through the garden elevation', () => {
	const scene = house();
	const ray = new T.Raycaster();
	function hitsWall(x: number, z: number, yaw: number) {
		const normal = new T.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
		ray.set(new T.Vector3(x, 1.6, z).addScaledVector(normal, 0.5), normal.negate());
		ray.far = 1.4;
		return ray.intersectObject(scene, true).length > 0;
	}
	expect(studyWindows.map(w => hitsWall(w.x, w.z, w.yaw))).toEqual([false, false]);
	expect(hitsWall(shell.west - 0.4, shell.south, 0)).toBe(true);
	expect(hitsWall(shell.west, 2.14, -Math.PI / 2)).toBe(true);
	const texture = new T.Texture();
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	const targets: T.Object3D[] = [];
	const windows = studyWindows.map(x => buildSashWindow(workshop, targets, x));
	for (const casement of windows) {
		for (const light of casement.lights) {
			const fitting = targets.find(part => part.parent === light.leaf)!;
			fitting.userData.toggleSash();
			casement.advance(2);
			expect(casement.openArea).toBeGreaterThan(0.2);
			expect(targets.every(part => typeof part.userData.toggleSash === 'function')).toBe(true);
			fitting.userData.toggleSash();
			casement.advance(2);
			expect(casement.openArea).toBeCloseTo(0);
		}
	}
});

test('a turned wet casement prepares its current drops for whichever camera first sees it', () => {
	const scene = new T.Scene(), texture = new T.Texture();
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	const light = buildSashWindow(workshop, [], studyWindows[0]).lights[0]!;
	const outside = new T.CubeTexture(), targets: T.Object3D[] = [], normal = new T.Vector3(0, 0, 1);
	const pane = createWindowRain(light, outside, texture, new T.Vector3(), normal, targets, 0);
	const drops = light.leaf.getObjectByName('Water on window') as T.InstancedMesh;
	const glass = targets[0] as T.Mesh<T.PlaneGeometry, T.ShaderMaterial>;
	const date = new Date('2026-09-02T22:00Z'), zone = 'Europe/London';
	const weather = studyClimate.state(date, {zone, season: getSeason(date, zone)});
	light.toggle();
	light.advance(2);
	scene.updateMatrixWorld(true);
	const centre = glass.getWorldPosition(new T.Vector3());
	const direction = glass.getWorldDirection(new T.Vector3());
	const across = new T.Vector3(direction.z, 0, -direction.x);
	function view(offset: number) {
		const camera = new T.PerspectiveCamera(2, 1, 0.01, 3);
		const aim = centre.clone().addScaledVector(across, offset);
		camera.position.copy(aim).add(direction);
		camera.lookAt(aim);
		camera.updateMatrixWorld();
		return camera;
	}
	const frustum = (c: T.Camera) => new T.Frustum().setFromProjectionMatrix(
		new T.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse));
	const eye = view(0), beside = view(light.width / 2 + 0.18);
	const besideFrustum = frustum(beside);
	expect(besideFrustum.intersectsObject(glass)).toBe(true);
	expect(glass.intersectsFrustum(besideFrustum)).toBe(false);
	expect(glass.material.uniforms.inside!.value).toBe(texture);
	expect(glass.material.uniforms.outside!.value).toBe(outside);
	expect(new T.Raycaster(eye.position, direction.clone().negate()).intersectObject(glass)[0]?.object).toBe(glass);
	for (let i = 0; i < 60; i++) {
		pane.update(1 / 60, weather, {x: 0.4, z: 1});
		expect(drops.intersectsFrustum(besideFrustum)).toBe(false);
	}
	expect(drops.count).toBeGreaterThan(0);
	expect(drops.instanceMatrix.version).toBe(0);
	const stereo = new T.FrustumArray().setFromArrayCamera(new T.ArrayCamera([beside, eye]));
	expect(drops.intersectsFrustum(stereo)).toBe(true);
	expect(drops.instanceMatrix.version).toBe(1);
	expect(drops.instanceMatrix.updateRanges[0]?.count).toBe(16 * drops.count);
	expect(drops.intersectsFrustum(frustum(eye))).toBe(true);
	expect(drops.instanceMatrix.version).toBe(1);
});

test('wind-driven rain reaches the timber sill through an open casement', () => {
	const texture = new T.Texture();
	const workshop = createSceneWorkshop(new T.Scene(), texture, texture, texture);
	const window = buildSashWindow(workshop, [], studyWindows[0]);
	const rain = createSillRain(window, seededRandom(17));
	const streaks = window.frame.getObjectByName('Falling rain and sill splashes') as T.LineSegments;
	const positions = streaks.geometry.getAttribute('position');
	function countRebounds() {
		let hits = 0;
		for (let frame = 0; frame < 240; frame++) {
			window.advance(1 / 60);
			rain(1 / 60, 0.9, 1, 0, { x: 0, z: 2.2 });
			for (let i = 0; i < streaks.geometry.drawRange.count; i += 2) {
				if (positions.getZ(i) > -0.28 && positions.getY(i) > positions.getY(i + 1)) hits++;
			}
		}
		return hits;
	}
	expect(countRebounds()).toBe(0);
	window.lights[0]!.toggle();
	expect(countRebounds()).toBeGreaterThan(0);
	for (let i = 0; i < 150; i++) rain(1 / 60, 0, 1, 0, { x: 0, z: 0 });
	expect(streaks.geometry.drawRange.count).toBe(0);
});

test('south-wall pictures and their rail cords clear the heat pump and each other', () => {
	const scene = new T.Scene(), texture = new T.CanvasTexture({} as HTMLCanvasElement);
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	// A neutral image leaves the production carving, frame, cord and hook geometry intact.
	workshop.surface = (width, height) => ({ width, height, texture, redraw() {} });
	buildHeatPump(workshop);
	const photograph = new T.Texture({width: 1600, height: 1066} as HTMLImageElement);
	const cat = new T.Texture({width: 1024, height: 683} as HTMLImageElement);
	hangWallArt(workshop, {} as HTMLImageElement, photograph, cat);
	const dish = scene.getObjectByName('OpenAI anniversary plate')!;
	const bounds = new T.Box3().setFromObject(dish, true);
	expect(bounds.max.x - bounds.min.x).toBeCloseTo(0.30, 4);
	expect(bounds.min.x).toBeGreaterThan(doorway.x + doorway.casingWidth / 2);
	expect(bounds.max.z).toBeLessThan(shell.north);
	const centre = bounds.getCenter(new T.Vector3());
	function faceAt(height: number) {
		const origin = new T.Vector3(centre.x, centre.y + height, shell.north - 0.5);
		return new T.Raycaster(origin, new T.Vector3(0, 0, 1)).intersectObject(dish)[0]!;
	}
	const top = faceAt(0.143), bottom = faceAt(-0.143);
	expect(top.point.z).toBeLessThan(bottom.point.z);
	expect(faceAt(0).point.z - (top.point.z + bottom.point.z) / 2).toBeGreaterThan(0.01);
	expect(top.uv!.y).toBeGreaterThan(0.95);
	expect(bottom.uv!.y).toBeLessThan(0.05);
	const panes = scene.getObjectsByProperty('name', 'Picture glass');
	expect(panes.length).toBeGreaterThanOrEqual(3);
	for (const pane of panes) {
		expect(pane.position.z).toBeGreaterThan(0.009);
		expect((pane as T.Mesh<T.PlaneGeometry, T.Material>).material.userData.contactMaterial).toBe('glass');
		expect((pane as T.Mesh<T.PlaneGeometry, T.Material>).material.depthWrite).toBe(false);
	}
	const catFrame = scene.getObjectByName('Highgate Cemetery, Cat, Reclining')!;
	expect(catFrame.getObjectByName('Picture cord')).toBeDefined();
	const catBounds = new T.Box3().setFromObject(catFrame);
	expect(catBounds.min.x).toBeGreaterThanOrEqual(shell.east - 0.001);
	expect(catBounds.max.x).toBeLessThan(shell.east + 0.10);
	expect(catBounds.max.z).toBeLessThan(shell.north);
	expect(catBounds.min.z).toBeGreaterThan(1.8); // Past the palm table.
	const catPrint = catFrame.children.find(part => part instanceof T.Mesh && part.material.map === cat) as T.Mesh<T.PlaneGeometry>;
	expect(catPrint.geometry.parameters.height).toBeCloseTo(0.51, 6);
	expect(catPrint.geometry.parameters.width).toBeCloseTo(0.765, 3);
	scene.updateMatrixWorld(true);
	const overmantel = scene.children.find(object => object.position.z > 0 && object.getObjectByName('Picture cord'))!;
	const print = overmantel.children.find(part =>
		part instanceof T.Mesh && part.material.map === photograph
	) as T.Mesh<T.PlaneGeometry>;
	expect(print.geometry.parameters.width / print.geometry.parameters.height).toBeCloseTo(1600 / 1066);
	expect(overmantel.getObjectByName('Gallery engraving')).toBeDefined();
	const rails = overmantel.children.filter(part => part instanceof T.Mesh && Array.isArray(part.material));
	const eyes = overmantel.children.filter((part): part is T.Mesh<T.TorusGeometry> =>
		part instanceof T.Mesh && part.geometry instanceof T.TorusGeometry);
	expect(eyes).toHaveLength(2);
	for (const eye of eyes) {
		const centre = eye.getWorldPosition(new T.Vector3());
		const ray = new T.Raycaster(centre, new T.Vector3(0, -1, 0), 0, eye.geometry.parameters.radius);
		expect(ray.intersectObjects(rails).length).toBeGreaterThan(0);
		const cord = overmantel.children.find(part => part.name === 'Picture cord' && Math.sign(part.position.x) === Math.sign(eye.position.x)) as T.Mesh<T.CylinderGeometry>;
		const end = cord.localToWorld(new T.Vector3(0, -cord.geometry.parameters.height / 2, 0));
		expect(Math.abs(end.distanceTo(centre) - eye.geometry.parameters.radius)).toBeLessThan(eye.geometry.parameters.tube);
	}
	const pictures = scene.children.filter(object => object.position.z < 0 && object.getObjectByName('Picture cord'));
	expect(pictures).toContain(scene.getObjectByName('Shadwell armorial plaque'));
	// A picture directly behind the casing can be hidden even if their solids do not touch.
	function elevation(object: T.Object3D) {
		const { min, max } = new T.Box3().setFromObject(object, true);
		return new T.Box2(new T.Vector2(min.x, min.y), new T.Vector2(max.x, max.y));
	}
	const occupied = [elevation(scene.getObjectByName('Wall heat pump')!)];
	for (const picture of pictures) {
		const bounds = elevation(picture);
		for (const obstacle of occupied) expect(bounds.intersectsBox(obstacle)).toBe(false);
		occupied.push(bounds);
	}
});

test('two occupied bays share one campaign case', () => {
	const texture = new T.Texture();
	const workshop = createSceneWorkshop(new T.Scene(), texture, texture, texture);
	workshop.surface = (width, height) => ({ width, height, texture: new T.CanvasTexture({} as HTMLCanvasElement), redraw() {} });
	const short = buildCampaignStacks(workshop, 2);
	expect(short.bays).toHaveLength(2);
	expect(new Set(short.bays.map(bay => bay.x)).size).toBe(1);
});

test('the curtain folds clear a full campaign bookcase and the swing of its cupboard doors', () => {
	const scene = new T.Scene(), texture = new T.CanvasTexture({} as HTMLCanvasElement);
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	workshop.surface = (width, height) => ({ width, height, texture, redraw() {} });
	const curtainTargets: T.Object3D[] = [];
	const advanceCurtains = hangCurtains(workshop, curtainTargets);
	expect(advanceCurtains(1)).toEqual(studyWindows.map(window => window.width));
	const { blocksVisitor } = advanceCurtains;
	const cloth = scene.children.filter(object => object.name === 'Drawn window curtain')
		.map(panel => new T.Box3().setFromObject(panel, true).expandByScalar(0.01));
	expect(cloth).toHaveLength(4);
	const { bays, bookcaseBounds } = buildCampaignStacks(workshop, reachableBays);
	expect(bays).toHaveLength(reachableBays);
	expect(new Set(bays.map(bay => bay.x)).size).toBe(3);
	for (const bay of bays) {
		expect(bay.bottom).toBeGreaterThan(0.70);
		expect(bay.bottom + campaignBay.height / 2).toBeLessThan(1.85);
	}
	const plottingTable = new T.Box3(new T.Vector3(bureauX - 0.435, 0, studyWindows[1].z - 1.09),
		new T.Vector3(bureauX + 0.435, 0.765, studyWindows[1].z + 1.09));
	for (const panel of cloth) {
		expect(panel.intersectsBox(bookcaseBounds)).toBe(false);
		expect(panel.intersectsBox(plottingTable)).toBe(false);
		expect(panel.min.y).toBeGreaterThan(0);
		expect(panel.min.y).toBeLessThan(0.04);
	}
	for (const index of [0, 2]) curtainTargets[index]!.userData.toggleCurtain();
	for (let step = 0; step <= 20; step++) {
		advanceCurtains(0.05);
		for (const panel of curtainTargets) {
			const bounds = new T.Box3().setFromObject(panel, true);
			expect(bounds.intersectsBox(plottingTable)).toBe(false);
			expect(bounds.intersectsBox(bookcaseBounds)).toBe(false);
		}
	}
	expect(advanceCurtains(1)).toEqual([0, 0]);
	// The walkable strip between the bureau and west wall crosses the cloth.
	expect(blocksVisitor(2.66, 0.5)).toBe(true);
	expect(blocksVisitor(2.76, 0.5)).toBe(true);
	expect(blocksVisitor(2.66, 2.7)).toBe(false);
	for (const index of [1, 3]) curtainTargets[index]!.userData.toggleCurtain();
	expect(advanceCurtains(1)).toEqual(studyWindows.map(window => window.width));
	for (const bay of bays) {
		const targets: T.Object3D[] = [];
		const advance = fitRegisterCabinet(workshop, targets, {
			visitor: () => 'reader', journal: undefined, canReadJournal: () => false,
			refreshJournal() {}, journalRange: async () => [], logCredential: () => undefined, zone: () => 'UTC',
			keyEvents: async () => ({ events: [] }), appointments: async () => [],
		}, bay.x, bay.bottom, bay.front - 0.016, campaignBay.width, campaignBay.height, []);
		const cabinet = targets[0]!.parent!.parent!;
		cabinet.getObjectByName('Register cabinet key')!.children[0]!.userData.pressSwitch();
		targets[0]!.userData.toggleCabinet();
		for (let frame = 0; frame <= 36; frame++) {
			const doors = new T.Box3().setFromObject(cabinet, true);
			for (const panel of cloth) expect(panel.intersectsBox(doors)).toBe(false);
			advance(1 / 60);
		}
	}
});

test('each portable lamp has a continuous cord and a visible switched plug', () => {
	const scene = new T.Scene(), texture = new T.CanvasTexture({} as HTMLCanvasElement), targets: T.Object3D[] = [];
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	workshop.surface = (width, height) => ({ width, height, texture, redraw() {} });
	buildArchitecture(workshop, texture, targets);
	const reading = buildReadingLights(workshop, targets, null);
	const bureau = buildBureauLight(workshop, targets, reading.electric);
	scene.updateMatrixWorld(true);
	const panelling = scene.children.filter(o => o.name === 'Painted frame-and-panel wainscot');
	for (const [name, light] of [
		['Desk lamp socket', reading.lamp], ['Bureau lamp socket', bureau.bureauLamp],
		['Floor lamp socket', reading.floorLamp],
	] as const) {
		const plate = scene.getObjectByName(name)!;
		const plug = scene.getObjectByName(name + ' plug')!;
		const flex = scene.getObjectByName(name + ' flex') as T.Mesh<T.TubeGeometry>;
		const path = flex.geometry.parameters.path;
		const end = path.getPoint(1);
		const boot = plate.getObjectByName(name + ' cord grip')!;
		expect(new T.Box3().setFromObject(boot).containsPoint(end)).toBe(true);
		if (light === bureau.bureauLamp) {
			// The lead beyond the near end of the desk stays on the skirting,
			// clear of the rug, the chair and the approach to the fire.
			const approach = path.getSpacedPoints(240).filter(p => p.z > bureauZ + 0.85);
			expect(approach.length).toBeGreaterThan(10);
			for (const point of approach) {
				expect(shell.west - point.x).toBeLessThan(0.13);
				expect(point.y).toBeGreaterThan(0.05);
			}
		}
		const start = path.getPoint(0);
		const bodyParts = scene.children.filter(o => o !== flex && !panelling.includes(o));
		const atInlet = new T.Raycaster(start.clone().add(new T.Vector3(0, 0.025, 0)),
			new T.Vector3(0, -1, 0), 0, 0.05);
		expect(atInlet.intersectObjects(bodyParts, true).some(hit => hit.object instanceof T.Mesh)).toBe(true);
		const outward = new T.Vector3(0, 0, 1).applyQuaternion(plate.quaternion);
		const eye = plug.getWorldPosition(new T.Vector3()).addScaledVector(outward, 0.2);
		const ray = new T.Raycaster(eye, outward.negate());
		expect(ray.intersectObjects([plate, ...panelling], true)[0]?.object).toBe(plug);
		// The brass face must also be visible past the timber field.
		const face = plate.localToWorld(new T.Vector3(-0.061, 0.034, 0.2));
		ray.set(face, outward);
		expect(ray.intersectObjects([plate, ...panelling], true)[0]?.object.parent).toBe(plate);
		const switchPlate = targets.find(o => o.parent === plate)!;
		expect(light.intensity).toBeGreaterThan(0);
		switchPlate.userData.pressSwitch();
		expect(light.intensity).toBe(0);
		if (light === bureau.bureauLamp) bureau.switchBureau();
		switchPlate.userData.pressSwitch();
		if (light === bureau.bureauLamp) {
			expect(light.intensity).toBe(0);
			bureau.switchBureau();
		}
		expect(light.intensity).toBeGreaterThan(0);
	}
});

test('the reading bulb fits inside the reflector and its filament follows both switches', () => {
	const scene = new T.Scene(), texture = new T.Texture(), targets: T.Object3D[] = [];
	const shop = createSceneWorkshop(scene, texture, texture, texture);
	shop.surface = (width, height) => ({width, height, texture: new T.CanvasTexture({} as HTMLCanvasElement), redraw() {}});
	const lamp = buildFloorLamp(shop, targets, 1);
	shop.finishStaticMeshes();
	scene.updateMatrixWorld(true);
	const glass = scene.getObjectByName('Reading bulb envelope') as T.Mesh;
	const coil = scene.getObjectByName('Reading bulb filament') as T.Mesh<T.TubeGeometry,T.MeshStandardMaterial>;
	const bulb = glass.parent!;
	const bulbBounds = new T.Box3();
	bulb.traverse(part => {
		if (!(part instanceof T.Mesh)) return;
		expect(part.castShadow).toBe(false);
		part.geometry.computeBoundingBox();
		bulbBounds.union(part.geometry.boundingBox!.clone().applyMatrix4(part.matrix));
	});
	const size = bulbBounds.getSize(new T.Vector3());
	expect(size.x).toBeCloseTo(0.055,4);
	expect(size.y).toBeCloseTo(0.080,4);
	const shade = scene.getObjectByName('Reading lamp opal shade') as T.Mesh;
	shade.geometry.computeBoundingBox();
	expect(bulb.position.y + bulbBounds.min.y).toBeGreaterThan(shade.geometry.boundingBox!.min.y);
	const beam = new T.Raycaster(lamp.position, lamp.target.position.clone().sub(lamp.position).normalize());
	expect(beam.intersectObject(shade)).toHaveLength(0);
	coil.geometry.computeBoundingBox();
	expect(coil.geometry.boundingBox!.containsPoint(coil.worldToLocal(lamp.position.clone()))).toBe(true);
	const rotary = scene.getObjectByName('Floor lamp rotary switch')!;
	const socket = targets.find(target => target.parent?.name === 'Floor lamp socket')!;
	for (const [control, powered] of [[socket,false],[rotary,false],[socket,false],[rotary,true]] as const) {
		control.userData.pressSwitch();
		expect(lamp.intensity > 0).toBe(powered);
		expect(coil.material.emissiveIntensity > 0).toBe(powered);
	}
});

test('the campaign pedestal drawers travel separately along the original runners', () => {
	const scene = new T.Scene(), texture = new T.CanvasTexture({} as HTMLCanvasElement);
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	const targets: T.Object3D[] = [];
	workshop.surface = (width, height) => ({ width, height, texture, redraw() {} });
	const { advanceDrawers } = buildCampaignStacks(workshop, 1, targets);
	const upper = scene.getObjectByName('Upper drawer')!;
	const lower = scene.getObjectByName('Lower drawer')!;
	const pull = targets.find(target => target.parent === upper)!;
	expect(pull.userData.chartDrawer.drawer).toBe(upper);
	const start = new T.Box3().setFromObject(upper, true);
	const below = new T.Box3().setFromObject(lower, true);
	const stops: boolean[] = [];
	const motion = (_: unknown, moving: boolean, closing: boolean) => {
		if (!moving) stops.push(closing);
	};
	pull.userData.chartDrawer.open = true;
	for (let i = 0; i < 30; i++) {
		advanceDrawers(1 / 60, motion);
		expect(new T.Box3().setFromObject(upper, true).intersectsBox(below)).toBe(false);
	}
	expect(new T.Box3().setFromObject(upper, true).min.z - start.min.z).toBeCloseTo(0.183, 5);
	expect(new T.Box3().setFromObject(lower, true).equals(below)).toBe(true);
	pull.userData.chartDrawer.open = false;
	for (let i = 0; i < 30; i++) advanceDrawers(1 / 60, motion);
	expect(new T.Box3().setFromObject(upper, true).equals(start)).toBe(true);
	expect(stops).toEqual([false, true]);
});

test('the longcase and hearth exclude floor picks and inward steps, including from an overlapping eye', () => {
	const scene = new T.Scene(), map = new T.Texture();
	const workshop = createSceneWorkshop(scene, map, map, map);
	workshop.surface = (width, height) => ({width, height, redraw() {}, texture: new T.CanvasTexture({} as HTMLCanvasElement)});
	const clock = buildClock(workshop, {} as HTMLImageElement).footprint;
	expect(blocksFootprint(clock, 0.36, 3.775)).toBe(true);
	const insideFront = { x: clock.x, z: clock.z - clock.halfZ + 0.05 };
	expect(blocksFootprint(clock, insideFront.x, insideFront.z + 0.02, insideFront)).toBe(true);
	expect(blocksFootprint(clock, insideFront.x, insideFront.z - 0.03, insideFront)).toBe(false);
	expect(blocksFootprint(clock, clock.x, clock.z + 0.06, {x: clock.x, z: clock.z - 0.02})).toBe(true);
	expect(blocksFootprint(hearthFootprint, 1.46, 3.80)).toBe(true);
	expect(blocksFootprint(hearthFootprint, 1.46, 3.35, {x: 1.46, z: 3.32})).toBe(true);
	expect(blocksFootprint(hearthFootprint, 1.46, 3.30, {x: 1.46, z: 3.32})).toBe(false);
	expect(blocksFootprint(clock, -1.25, 3.80)).toBe(false);
	expect(blocksFootprint(hearthFootprint, 2.55, 3.71)).toBe(false);
});

test('the hearth rug covers the approach to the cushioned settle and leaves bare boards before the slate', () => {
	const scene = new T.Scene(), map = new T.Texture({width: 16, height: 16} as HTMLImageElement);
	const shop = createSceneWorkshop(scene, map, map, map);
	shop.surface = (width, height) => ({ width, height, texture: new T.CanvasTexture({} as HTMLCanvasElement), redraw() {} });
	const carpets = layCarpet(shop);
	const targets: T.Object3D[] = [];
	const { settle } = buildHearth(shop, targets);
	scene.updateMatrixWorld(true);
	const ray = new T.Raycaster(new T.Vector3(settle.x, 1, settle.z), new T.Vector3(0, -1, 0));
	const hit = ray.intersectObjects(targets)[0]!;
	expect(hit.object.userData.action).toBe('sit');
	expect(hit.object.userData.seat.x).toBe(settle.x);
	expect(hit.object).toBeInstanceOf(T.Mesh);
	expect((hit.object as T.Mesh<T.BufferGeometry, T.Material>).material.userData.contactMaterial).toBe('fabric');
	expect(hit.point.y).toBeGreaterThan(0.5);
	ray.ray.origin.set(settle.x, 1, hearthRug.z);
	const textile = ray.intersectObjects<(typeof carpets)[number]>(carpets)[0]!;
	expect(textile.object.name).toBe('Wool hearth rug');
	expect(textile.object.material.userData.contactMaterial).toBe('fabric');
	expect(floorMaterialAt(textile.point.x, textile.point.z)).toBe('fabric');
	expect(blocksFootprint(settle, settle.x, hearthRug.z)).toBe(false);
	const edge = hearthRug.z + hearthRug.depth / 2;
	const slate = hearthFootprint.z - hearthFootprint.halfZ;
	expect(slate - edge).toBeGreaterThan(0.1);
	expect(floorMaterialAt(hearthFootprint.x, (slate + edge) / 2)).toBe('wood');
});

function galleryPrints() {
	return [...new Set(Object.values(seasonalHeroes))].map(({caption, date}) => {
		const [width, height] = caption === 'East Devon AONB' ? [1920, 1440] : [1280, 720];
		return {caption, date, texture: new T.Texture({width, height} as HTMLImageElement)};
	});
}

test.each([
	['en-GB', ['Kenwood House', 'Archive date · 27 August 2017', 'East Devon AONB', 'Recorded · 25 December 2024', 'Kenwood House Gardens']],
	['zh-CN', ['肯伍德庄园', '档案日期 · 2017年8月27日', '东德文杰出自然风景区', '拍摄日期 · 2024年12月25日', '肯伍德庄园花园']],
] as const)('the %s seasonal gallery lights three prints at eye level and engraves each available date', (language, labels) => {
	const scene = new T.Scene();
	const texture = new T.Texture({width: 1280, height: 720} as HTMLImageElement);
	const shop = createSceneWorkshop(scene, texture, texture, texture, [language]);
	const lettering: string[] = [];
	const engraver: Partial<CanvasRenderingContext2D> = {fillRect() {}, strokeRect() {}, fillText(text) { lettering.push(text); }};
	shop.surface = (width, height, paint) => {
		paint(engraver as CanvasRenderingContext2D, width, height);
		return {width, height, redraw() {}, texture: new T.CanvasTexture({} as HTMLCanvasElement)};
	};
	const targets: T.Object3D[] = [];
	const titles = ['Kenwood House', 'East Devon AONB', 'Kenwood House Gardens'] as const;
	hangSeasonalGallery(shop, targets, galleryPrints());
	expect(lettering).toEqual(labels);
	const frames = titles.map(title => scene.getObjectByName(title)!);
	const middle = frames[1]!.position.z;
	for (const frame of frames) {
		expect(frame.getObjectByName('Picture glass')).toBeDefined();
		const centre = frame.getObjectByName('Seasonal hero poster')!.getWorldPosition(new T.Vector3());
		expect(centre.y).toBeGreaterThan(1.45);
		expect(centre.y).toBeLessThan(1.65);
	}
	expect(frames[0]!.position.z - middle).toBeCloseTo(middle - frames[2]!.position.z);
	const bounds = frames.map(frame => new T.Box3().setFromObject(frame, true));
	expect(bounds[0]!.intersectsBox(bounds[1]!)).toBe(false);
	expect(bounds[1]!.intersectsBox(bounds[2]!)).toBe(false);
	const lights = frames.map(frame => frame.getObjectByProperty('type', 'SpotLight') as T.SpotLight);
	targets[0]!.userData.pressSwitch();
	expect(lights.map(light => light.intensity)).toEqual([0, 0, 0]);
	targets[0]!.userData.pressSwitch();
	for (const light of lights) expect(light.intensity).toBeGreaterThan(0);
});


test('the gallery approach has clear sightlines past the palm and standard lamp', () => {
	const scene = new T.Scene(), texture = new T.Texture({width: 1920, height: 1080} as HTMLImageElement);
	const shop = createSceneWorkshop(scene, texture, texture, texture);
	shop.surface = (width, height) => ({width, height, texture: new T.CanvasTexture({} as HTMLCanvasElement), redraw() {}});
	buildFloorLamp(shop, [], 1);
	placeParlourPlants(shop, new T.Vector3());
	const furnishings = scene.children.slice();
	const prints = galleryPrints();
	hangSeasonalGallery(shop, [], prints);
	scene.updateMatrixWorld(true);
	for (const {caption} of prints) {
		const frame = scene.getObjectByName(caption)!;
		const plate = frame.children.find((o): o is T.Mesh => o instanceof T.Mesh && o.geometry === shop.cube && o.position.y > 0 && o.position.z < 0)!;
		const fixing = new T.Box3().setFromObject(plate);
		const timber = frame.children.find(o => o instanceof T.Mesh && Array.isArray(o.material))!;
		expect(fixing.min.y).toBeGreaterThan(new T.Box3().setFromObject(timber).max.y);
		expect(fixing.max.y).toBeLessThan(railBottom);
		const drop = frame.children.find((o): o is T.Mesh<T.CylinderGeometry> =>
			o instanceof T.Mesh && o.geometry instanceof T.CylinderGeometry && o.position.z < 0 && o.name !== 'Picture cord')!;
		expect(drop.geometry.parameters.height).toBeGreaterThan(0);
		const conduit = new T.Box3().setFromObject(drop);
		expect(conduit.max.y).toBeCloseTo(railBottom, 5);
		expect(conduit.min.y).toBeCloseTo(fixing.max.y, 5);
		for (const part of ['Seasonal hero poster', 'Gallery engraving']) {
			const panel = frame.getObjectByName(part) as T.Mesh<T.PlaneGeometry>;
			const {width, height} = panel.geometry.parameters;
			for (const [x, y, z] of [[-0.54, 1.64, 0.51], [-0.54, 1.62, 0.31], [-0.54, 1.62, 0.71], [-0.72, 1.57, 0.51]] as const) {
				const eye = new T.Vector3(x, y, z);
				for (const across of [-0.48, 0, 0.48]) for (const up of [-0.46, 0, 0.46]) {
					const target = panel.localToWorld(new T.Vector3(across * width, up * height, 0));
					const ray = new T.Raycaster(eye, target.clone().sub(eye).normalize(), 0, eye.distanceTo(target));
					expect(ray.intersectObjects(furnishings, true)).toHaveLength(0);
				}
			}
		}
	}
});

test.each([groundFloor, firstFloor])('every chamber has a route to the main stair', plan => {
	const runs = partitions(plan).filter(run => run.door !== undefined);
	expect(runs).toHaveLength(plan.doors.length);
	const reached = new Set(['Stair']);
	for (const _ of plan.rooms) for (const run of runs) {
		expect(Math.min(run.door!-run.low,run.high-run.door!)).toBeGreaterThan(0.51);
		if (reached.has(run.a)) reached.add(run.b);
		if (reached.has(run.b)) reached.add(run.a);
	}
	expect(reached).toEqual(new Set(plan.rooms.map(([name])=>name)));
	for (const [i,a] of plan.rooms.entries()) for (const b of plan.rooms.slice(i+1))
		expect(a[3]<=b[1] || a[1]>=b[3] || a[4]<=b[2] || a[2]>=b[4]).toBe(true);
});

test('the study threshold opens into the gallery and the upstairs stairwell stays open', () => {
	const exterior = new T.Group();
	buildGardenEntrance(exterior, -0.78);
	exterior.updateMatrixWorld(true);
	const ray = new T.Raycaster(new T.Vector3(doorway.x,1.6,shell.north),new T.Vector3(0,0,1),0,2);
	expect(ray.intersectObject(exterior,true)).toHaveLength(0);
	ray.ray.origin.set(houseOrigin.x-6.75,2.6,houseOrigin.z+4.3);
	ray.ray.direction.set(0,1,0);
	expect(ray.intersectObject(exterior,true)).toHaveLength(0);
});

test('the nursery, bedroom and guest room windows clear the adjoining roofs', () => {
	const garden = new T.Group();
	buildGardenEntrance(garden,-0.78);
	garden.updateMatrixWorld(true);
	const openings = [
		{east:hallWidth,north:3.4,width:2.17,side:true},
		{east:hallWidth,north:7.9,width:2.17,side:true},
		{east:hallWidth/2,north:hallDepth,width:1.65,side:false},
	];
	for (const {east,north,width,side} of openings) {
		const outward = new T.Vector3(side ? -1 : 0,0,side ? 0 : 1);
		for (let i=0; i<=24; i++) {
			const offset = width*(i/24-0.5);
			const sill = new T.Vector3(houseOrigin.x-east+(side ? 0 : offset),storey+0.86,
				houseOrigin.z+north+(side ? offset : 0));
			// Start beyond the projecting stone sill and check the first metre
			// of outlook, including the ridge where the porch meets the wall.
			const ray = new T.Raycaster(sill.addScaledVector(outward,0.12),outward,0,1);
			expect(ray.intersectObject(garden,true)).toHaveLength(0);
		}
	}
});

test('the first-floor deck stays recessed behind the garden render', () => {
	const garden = new T.Group();
	buildGardenEntrance(garden,-0.78);
	garden.updateMatrixWorld(true);
	const floors = garden.getObjectByName('Hall and landing')!;
	for (const x of [12,15,18,21]) {
		const ray = new T.Raycaster(new T.Vector3(houseOrigin.x-x,storey-0.08,houseOrigin.z-1),
			new T.Vector3(0,0,1));
		expect(ray.intersectObject(floors,true)[0]!.distance).toBeCloseTo(1.15,3);
	}
});

test('both faces of the drawing room share its lighting', () => {
	for (const [x,z] of [[3,10.75],[0.35,3.4],[0.35,7.9]] as const)
		expect(roomAt(groundFloor,x,z)).toBe('Drawing room');
	expect(roomAt(firstFloor,0.35,7.9)).toBe('Principal bedroom');
});

test('the first floor bath has a clear approach, working taps and a bounded water level', () => {
	const texture = new T.CanvasTexture();
	const shop = createSceneWorkshop(new T.Scene(), texture, texture, texture);
	shop.surface = (width, height) => ({width, height, texture, redraw() {}});
	const bathroom = buildBathroom(shop);
	try {
		const {x,z,elevation} = bathroomEntry;
		expect(roomAt(firstFloor,houseOrigin.x-x,z-houseOrigin.z)).toBe('Bath');
		expect(bathroomClear(x,z)).toBe(true);
		const water = bathroom.scene.getObjectByName('Bath water')!;
		const centre = water.getWorldPosition(new T.Vector3());
		expect(bathroomClear(centre.x,centre.z)).toBe(false);
		expect(bathroomClear(x,z+1.4)).toBe(true);
		const eye = new T.Vector3(x, elevation+1.61, z+1.4);
		const handle = new T.Vector3(x+0.092,elevation+0.839,centre.z+0.466);
		const ray = new T.Raycaster(eye,handle.sub(eye).normalize());
		const tap = ray.intersectObjects(bathroom.scene.children,true)
			.find(hit=>hit.object.visible)!.object;
		expect(water.visible).toBe(false);
		tap.userData.useFitting();
		bathroom.advance(5);
		const partway = water.position.y;
		expect(water.visible).toBe(true);
		tap.userData.useFitting();
		bathroom.advance(1);
		expect(water.position.y).toBe(partway);
		tap.userData.useFitting();
		bathroom.advance(120);
		expect(water.position.y).toBeGreaterThan(partway);
		expect(water.position.y).toBeLessThan(0.6);
		water.userData.useFitting();
		bathroom.advance(11);
		expect(water.visible).toBe(false);
	} finally {
		bathroom.dispose();
	}
});
