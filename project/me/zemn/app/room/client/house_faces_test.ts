import { atticBeds } from './bedside-lamps.js';
import { caustics, reed } from './reed-optics.js';
import { hingeGains, hingeRadiation, hingeProfile, doorMechanics, hingePitch, oakLeafMass } from './door-mechanics.js';
import type { HouseDoor } from './house-door.js';
import { bootPress } from './boot-press.js';
import { turnedDoorKnob, type HingeSound, hangDoor, hingePanel } from './house-door.js';
import { joinBoxFaces } from './coplanar-boxes.js';
import { installFixedLights } from './retained-shadows.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { chamberLight, roofLamps, stairBracketReach, stairLights, pendantFitting, pendantRun, tableLamps } from './house-lighting.js';
import { carbonBulbs, electricFittings, intensityPerCandlepower } from './period-bulbs.js';
import { buildPanelLight } from './panel-light.js';
import { counterpane } from './house-textiles.js';
import { buildObservatory, stormShutter } from './observatory.js';
import { washroomAt, buildBathroom } from './bathroom.js';
import { occupiedFloors, floorBase, secondFloor, loft, loftLights, loftHead, pantryScreen, serviceBedrooms, passageRise, washroomPlans, hallBay, hallBayGlazingInset, hallBayPlanes, yardGate, openCourt, cellarStair, hallChimney, backStair, stairApproach, stairUpperDoor, mainStair, stairBalconyHeight, courtLevel, eastWing, hallWidth, stairLanding, drawingRoomWindows, studyDoor, studyDepth, studyWidth, passage, fromStudy, placeAroundStudy, attic, bath, wallPlate, roofProfile, gardenPeakRise, axis, porch, firstFloor, gableFront, gardenFront, groundFloor, hallDepth, wingWidth, houseOrigin, displayRack, libraryScreen, libraryPoint, tower, partitions, roomAt, storey } from './country-house-plan.js';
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
import { createHouseRain, createWindowRain } from './window-rain.js';
import { studyClimate } from './weather.js';
import { getSeason } from '#root/ts/time/season.js';
import { expect, jest, test } from '@jest/globals';
import * as T from 'three';
import { createSceneWorkshop, type SceneWorkshop } from './scene-workshop.js';
import { buildSashWindow } from './sash-window.js';
import { partitionThickness, blocksFootprint, bureauX, bureauZ, chimneyBreast, flue, floorMaterialAt, hearthRug, shell, studyWindows } from './room-dimensions.js';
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
	placeAroundStudy(exterior);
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

test('each working hearth has a separate open chimney mouth above the roof',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	const rooms=['Study',...interior.fires.map(fire=>fire.room)];
	expect(rooms.sort()).toEqual(['Dining room','Drawing room','Hall','Library','Study']);
	expect([...interior.flueMouths.keys()].sort()).toEqual(rooms);
	const positions=new Set<string>();
	for(const mouth of interior.flueMouths.values()) {
		positions.add(mouth.toArray().join(','));
		const ray=new T.Raycaster(mouth.clone(),new T.Vector3(0,1,0),0,20);
		ray.ray.origin.y-=.15;
		expect(ray.intersectObject(grounds,true)).toHaveLength(0);
		ray.ray.direction.set(1,0,0);
		ray.far=.4;
		expect(ray.intersectObject(grounds,true).length).toBeGreaterThan(0);
	}
	expect(positions.size).toBe(rooms.length);
});

test('exterior masonry stays behind the interior plaster', () => {
	const garden = new T.Group();
	buildGardenEntrance(garden, -0.78);
	placeAroundStudy(garden);
	garden.updateMatrixWorld(true);
	const interior = new T.Box3(
		new T.Vector3(shell.east - 0.001, 0, shell.south - 0.001),
		new T.Vector3(shell.west + 0.001, shell.ceiling, shell.north + 0.001)
	);
	garden.traverse(o => {
		if (!(o instanceof T.Mesh)) return;
		// A pitched tile's bounding box extends below the slope. Check
		// the actual faces for each candidate, including batched tiles.
		const {index,attributes}=o.geometry;
		const positions=attributes.position!;
		o.geometry.computeBoundingBox();
		const transform=new T.Matrix4();
		const vertex=(i:number)=>new T.Vector3()
			.fromBufferAttribute(positions,index?.getX(i) ?? i).applyMatrix4(transform);
		for(let instance=0;instance<(o instanceof T.InstancedMesh ? o.count : 1);instance++) {
			if(o instanceof T.InstancedMesh) o.getMatrixAt(instance,transform);
			transform.premultiply(o.matrixWorld);
			if(!o.geometry.boundingBox!.clone().applyMatrix4(transform).intersectsBox(interior)) continue;
			for(let i=0;i<(index?.count ?? positions.count);i+=3) {
				const face=new T.Triangle(vertex(i),vertex(i+1),vertex(i+2));
				if(interior.intersectsTriangle(face)) throw new Error(JSON.stringify(face));
			}
		}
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
	for(const w of studyWindows) {
		for(const fraction of [-0.45,0,0.45]) {
			const offset=fraction*w.width;
			expect(hitsWall(w.x+offset*Math.cos(w.yaw),w.z-offset*Math.sin(w.yaw),w.yaw)).toBe(false);
		}
	}
	expect(hitsWall(shell.west - 0.4, shell.south, 0)).toBe(true);
	expect(hitsWall(shell.west, 2.14, -Math.PI / 2)).toBe(true);
	const texture = new T.Texture();
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	const targets: T.Object3D[] = [];
	const windows = studyWindows.map(x => buildSashWindow(workshop, targets, x));
	for (const casement of windows) {
		const {frame, opening} = casement;
		frame.updateWorldMatrix(true, true);
		const direction = frame.getWorldDirection(new T.Vector3()).negate();
		for (let i = 1; i < opening.lights; i++) {
			const x = opening.width * (i / opening.lights - .5);
			const origin = frame.localToWorld(new T.Vector3(x, .6, .5));
			const hit = new T.Raycaster(origin, direction).intersectObject(frame)[0]!;
			expect((hit.object as T.Mesh<T.BufferGeometry,T.Material>).material.userData.contactMaterial).toBe('stone');
		}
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

test('house rain follows the swung glass and releases distant panes',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-.78);
	interior.setOccupied(true);
	grounds.updateMatrixWorld(true);
	const {rainGlazing}=interior;
	const outside=new T.CubeTexture(),inside=new T.CubeTexture();
	const rain=createHouseRain(rainGlazing,outside,inside);
	const date=new Date('2026-09-02T22:00Z'),zone='Europe/London';
	const weather=studyClimate.state(date,{zone,season:getSeason(date,zone)});
	const shower={...weather,kind:'rain' as const,wet:1};
	const wind={x:.4,z:1};
	const window=libraryPoint(drawingRoomWindows.south+.26,1.8);
	const eye=new T.Vector3(window.x,1.53,window.z);
	const ray=new T.Raycaster(eye,new T.Vector3(-1,0,0),0,2);
	const hit=ray.intersectObject(grounds,true).find(({object})=>object.userData.casementAt && object instanceof T.Mesh && object.material.userData.reflectingPane)!;
	const glass=hit.object;
	if(!(glass instanceof T.InstancedMesh)) throw new Error('Missing drawing room casement');
	const leaf=glass.userData.casementAt(hit.instanceId);
	const pane=rainGlazing.panes.find(p=>p.hinge===leaf)!;
	expect(pane).toBeDefined();
	for(const open of [false,true]) {
		if(open) { leaf.toggle(); leaf.advance(2); }
		rain.update(eye,.1,shower,wind);
		const pose=new T.Matrix4();
		glass.getMatrixAt(hit.instanceId!,pose);
		const centre=new T.Vector3().setFromMatrixPosition(pose.premultiply(glass.matrixWorld));
		const frame=rain.group.children.find(child=>child.localToWorld(new T.Vector3(0,pane.height/2,0)).distanceTo(centre)<.0001)!;
		const drops=frame.getObjectByName('Water on window') as T.InstancedMesh<T.PlaneGeometry,T.ShaderMaterial>;
		expect(drops.count).toBeGreaterThan(0);
		expect(drops.material.uniforms.outside!.value).toBe(outside);
		expect(drops.material.uniforms.inside!.value).toBe(inside);
		const face=drops.localToWorld(new T.Vector3(pane.width/2,pane.height/2,0));
		expect(face.distanceTo(centre)).toBeCloseTo(.003,5);
	}
	// All five splays have four pairs of fixed lights.
	expect(rainGlazing.panes.filter(p=>p.columns===4 && p.rows===5)).toHaveLength(40);
	rain.update(new T.Vector3(100,100,100),.1,shower,wind);
	expect(rain.group.children).toHaveLength(0);
	rain.update(eye,.1,shower,wind);
	expect(rain.group.children.length).toBeGreaterThan(0);
	rain.update(undefined,.1,shower,wind);
	expect(rain.group.children).toHaveLength(0);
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

test('pictures and their rail cords clear the windows, curtains and heat pump', () => {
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
	const chart=scene.getObjectByName('Celestial chart')!;
	const pictures = scene.children.filter(object => object.position.z < 0 && object.getObjectByName('Picture cord'));
	expect(pictures).toContain(chart);
	const drapes=hangCurtains(workshop,[]);
	drapes(1);
	for(const panel of scene.children.filter(o=>o.name==='Drawn window curtain')) {
		const bounds=new T.Box3().setFromObject(panel,true);
		for(const art of pictures) {
			const frame=new T.Box3().setFromObject(art,true);
			if(art===chart) expect(frame.max.z).toBeLessThan(studyWindows[1].z-studyWindows[1].width/2);
			else expect(frame.max.x).toBeLessThan(studyWindows[0].x-studyWindows[0].width/2);
			expect(bounds.intersectsBox(frame)).toBe(false);
		}
	}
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
	expect(advanceCurtains(20)).toEqual([0, 0]);
	// The walkable strip between the bureau and west wall crosses the cloth.
	expect(blocksVisitor(2.66, 0.5)).toBe(true);
	expect(blocksVisitor(2.76, 0.5)).toBe(true);
	expect(blocksVisitor(2.66, 2.7)).toBe(false);
	for (const index of [1, 3]) curtainTargets[index]!.userData.toggleCurtain();
	expect(advanceCurtains(20)).toEqual(studyWindows.map(window => window.width));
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

test('installed lamps use shaded domestic candlepower at the shared study exposure', () => {
	const texture = new T.CanvasTexture();
	const shop = createSceneWorkshop(new T.Scene(), texture, texture, texture);
	shop.surface = (width, height) => ({ width, height, texture, redraw() {} });
	const targets: T.Object3D[] = [];
	expect(Object.values(carbonBulbs).map(bulb => [bulb.watts, bulb.candlepower])).toEqual([
		[28, 8], [56, 16], [112, 32],
	]);
	for (const fitting of Object.values(electricFittings)) {
		expect(fitting.transmission).toBeGreaterThan(0);
		expect(fitting.transmission).toBeLessThanOrEqual(1);
		expect(fitting.intensity / 0.085).toBeCloseTo(carbonBulbs[fitting.bulb].candlepower * fitting.transmission);
	}
	for (const [beam, spill] of [[electricFittings.floor, electricFittings.floorSpill], [electricFittings.bureau, electricFittings.bureauSpill]] as const) {
		expect(spill.bulb).toBe(beam.bulb);
		expect(beam.transmission + spill.transmission).toBeLessThanOrEqual(1);
	}
	buildReadingLights(shop, targets, null);
	buildBureauLight(shop, targets);
	buildPanelLight(shop, targets, 0, 1.75, 1.5);
	hangSeasonalGallery(shop, targets, galleryPrints());
	const lights: (T.PointLight | T.SpotLight)[] = [];
	shop.scene.traverse(object => {
		if (object instanceof T.PointLight || object instanceof T.SpotLight) lights.push(object);
	});
	function effectiveCandlepowers() {
		return lights.map(light => Number((light.intensity / 0.085).toFixed(2))).sort((a,b) => a-b);
	}
	const expected = [10.4, 8.32, 11.84, 2.72, 12.8, 1.6, 12.8,
		8.8, 8.8, 8.8].sort((a,b) => a-b);
	expect(effectiveCandlepowers()).toEqual(expected);
	const switches = new Set(targets.map(target => target.userData.pressSwitch).filter(Boolean));
	for (const press of switches) press();
	for (const press of switches) press();
	expect(effectiveCandlepowers()).toEqual(expected);
});

test('hall lighting begins on the inside of every projecting bay window',()=>{
	const inside=(x:number,z:number)=>hallBayPlanes.every(({east,north,offset})=>east*x+north*z>=offset);
	for(const [i,[endX,endZ]] of hallBay.slice(1).entries()) {
		const [startX,startZ]=hallBay[i]!;
		const {east,north}=hallBayPlanes[i]!;
		const x=axis+(startX+endX)/2+east*hallBayGlazingInset;
		const z=gardenFront+(startZ+endZ)/2+north*hallBayGlazingInset;
		expect(inside(x-east*.02,z-north*.02)).toBe(false);
		expect(inside(x+east*.02,z+north*.02)).toBe(true);
	}
});

test('every open house grate kindles and extinguishes on the study heating demand',()=>{
	const {interior}=buildGardenEntrance(new T.Group(),-.78);
	const draught={draw:0,heat:0,leanX:0,leanZ:0};
	expect(interior.fires.map(fire=>fire.source.name).sort()).toEqual(
		['Dining room','Drawing room','Hall','Library'].map(name=>name+' furnishings firelight'));
	for(const fire of interior.fires) {
		const flame=fire.source.parent!.children.find(child=>child instanceof T.Mesh && child.material instanceof T.ShaderMaterial)!;
		expect(flame.visible).toBe(false);
		fire.advance(true,1,draught);
		expect(flame.visible).toBe(true);
		expect(fire.source.intensity).toBeGreaterThan(0);
		expect(fire.spill.intensity).toBeCloseTo(.75*fire.source.intensity);
		fire.setOpen(false);
		expect(fire.spill.intensity).toBe(0);
		fire.setOpen(true);
		expect(fire.spill.intensity).toBeGreaterThan(0);
		fire.advance(false,3,draught);
		expect(flame.visible).toBe(false);
		expect(fire.source.intensity).toBe(0);
		expect(fire.spill.intensity).toBe(0);
	}
});

test('the installed pendant in each rendered chamber receives its rated bulb output', () => {
	const lighting = chamberLight(new Map());
	const packed = lighting.texture.image.data!;
	let offset = lighting.roomDataOffset;
	for (const [level, floor] of occupiedFloors.entries()) {
		for (const [room, west, south, east, north] of floor.rooms) {
			if ((level && (room === 'Stair' || room === 'Lavatory')) || !pendantRun(room, east-west, north-south)) continue;
			const candlepower = carbonBulbs[pendantFitting(room).bulb].candlepower;
			const transmission = room==='Hall'||room==='Stair' ? 0.65 : 0.52;
			expect(packed[offset]).toBeCloseTo(west);
			expect(packed[offset + 1]).toBeCloseTo(south);
			expect(packed[offset + 6]! / 0.085).toBeCloseTo(candlepower * transmission);
			offset += 20;
		}
	}
	for(const room of lighting.rooms.slice(-2)) {
		expect(room[6]).toBeCloseTo(electricFittings.opal.intensity);
		expect(room[15]!-room[14]!).toBe(2);
	}
	lighting.texture.dispose();
});

test('night lighting reaches the average floor illuminance target in every room',()=>{
	// Midpoints of equal-area cells no wider than half a metre. This tests
	// direct lamp coverage before baking, without daylight, fires, shadows or GI.
	type Source={x:number;y:number;z:number;power:number;spot?:T.SpotLight};
	const results=new Map<string,number>();
	function sample(key:string,w:number,s:number,e:number,n:number,base:number,lamps:Source[],radius?:number) {
		const nx=Math.ceil((e-w)*2), nz=Math.ceil((n-s)*2);
		let total=0,count=0;
		for(let i=0;i<nx;i++) for(let j=0;j<nz;j++) {
			const x=w+(i+.5)*(e-w)/nx,z=s+(j+.5)*(n-s)/nz;
			if(radius && Math.hypot(x,z)>radius) continue;
			count++;
			for(const lamp of lamps) {
				const h=lamp.y-base;
				if(h<=0) continue;
				let power=lamp.power;
				if(lamp.spot) {
					const {angle,penumbra,target,position}=lamp.spot;
					const axis=target.position.clone().sub(position).normalize();
					const cosine=new T.Vector3(x,base,z).sub(position).normalize().dot(axis);
					power*=T.MathUtils.smoothstep(cosine,Math.cos(angle),Math.cos(angle*(1-penumbra)));
				}
				total+=power/intensityPerCandlepower*h/Math.hypot(x-lamp.x,h,z-lamp.z)**3;
			}
		}
		results.set(key,total/count);
	}
	const lighting=chamberLight(new Map());
	const {rooms,fixtureData,roomCircuits}=lighting;
	for(const [key,{index}] of roomCircuits) {
		const r=rooms[index]!;
		const lamps=[{x:r[8]!,y:r[9]!,z:r[10]!,power:r[6]!}];
		const {table,bracket,basin,lanternBulb}=electricFittings;
		const power=[table.intensity,bracket.intensity,bracket.intensity,table.intensity,r[6]!,basin.intensity,table.intensity,lanternBulb.intensity];
		for(let i=r[14]!;i<r[15]!;i++) {
			const k=i*4;
			lamps.push({x:fixtureData[k]!,y:fixtureData[k+1]!,z:fixtureData[k+2]!,power:power[fixtureData[k+3]!]!});
		}
		sample(key,r[0]!,r[1]!,r[2]!,r[3]!,r[4]!+(r[7]===-4 ? .04 : 0),lamps);
	}
	lighting.texture.dispose();
	// The study and observatory use native lights outside the chamber texture.
	const texture=new T.CanvasTexture();
	function workshop() {
		const shop=createSceneWorkshop(new T.Scene(),texture,texture,texture);
		shop.surface=(width,height)=>({width,height,texture,redraw(){}});
		return shop;
	}
	function points(root:T.Object3D) {
		const sources:Source[]=[];
		root.traverse(obj=>{
			if((obj instanceof T.PointLight || obj instanceof T.SpotLight) && !obj.userData.skyAperture) {
				const {x,y,z}=root.worldToLocal(obj.getWorldPosition(new T.Vector3()));
				sources.push({x,y,z,power:obj.intensity,...(obj instanceof T.SpotLight ? {spot:obj} : {})});
			}
		});
		return sources;
	}
	const study=workshop();
	buildReadingLights(study,[],null);
	buildBureauLight(study,[]);
	sample('1/Study',shell.east,shell.south,shell.west,shell.north,0,points(study.scene));
	const {radius}=tower;
	const observing=workshop();
	const shutter=new T.Group(); shutter.name='Observatory shutter'; observing.scene.add(shutter);
	sample('Observatory',-radius,-radius,radius,radius,0,points(buildObservatory(observing).room),radius);
	texture.dispose();
	for(const [i,lamp] of roofLamps.entries()) {
		const drum=i===0, half=drum ? tower.radius : attic.width/2;
		sample(drum?'Tower ladder':'Attic walk',-half,drum?-half:tower.north+tower.radius,half,drum?half:bath.south,attic.floor,
			[{x:lamp.east-tower.east,y:lamp.height,z:lamp.north-(drum?tower.north:0),power:lamp.power}],drum?half:undefined);
	}
	for(const [level,plan] of occupiedFloors.entries()) for(const [name] of plan.rooms) {
		if(!openCourt(name) && !(level===1 && name==='Stair')) expect(results.has(level+'/'+name)).toBe(true);
	}
	expect(results.has('2/Bath Room')).toBe(true);
	// Preserve the dim ruby light used for dark adaptation in the observatory.
	const failures=Array.from(results).filter(([key,lux])=>!Number.isFinite(lux)||lux<(key==='Observatory' ? .05 : 1));
	expect(failures).toEqual([]);
});

test('the hall pendant reaches both ends of the seating rug at night',()=>{
	const lighting=chamberLight(new Map());
	const room=lighting.rooms[lighting.roomCircuits.get('0/Hall')!.index]!;
	lighting.texture.dispose();
	const [east,y,north]=room.slice(8,11) as [number,number,number];
	// Sample the open rug beyond either end of the tea table. Isolate
	// the fixed pendant with the portable lamps and fire extinguished.
	expect(y).toBeGreaterThan(2.6);
	for(const end of [-1,1]) {
		const distance=Math.hypot(east-(eastWing-2.17),y,north-(gardenFront+4.04+end*1.6));
		const lux=room[6]!/intensityPerCandlepower*y/distance**3;
		expect(lux).toBeGreaterThan(1.5);
	}
});

test('library book covers receive direct light on both sides of the screen at night',()=>{
	const lighting=chamberLight(new Map());
	const {index,fixedEnd}=lighting.roomCircuits.get('0/Library')!;
	const room=lighting.rooms[index]!;
	const lamps=[room.slice(8,11)];
	for(let i=room[14]!;i<fixedEnd;i++) {
		expect(lighting.fixtureData[4*i+3]).toBe(4);
		lamps.push(lighting.fixtureData.slice(4*i,4*i+3));
	}
	lighting.texture.dispose();
	// Vertical illuminance from fixed opals alone, ignoring occlusion and bounce.
	// Keep at least one lux even at the outer covers with the desk lamp off.
	const samples:number[]=[];
	for(const side of [-1,1]) for(const face of [-1,1]) for(const edge of [-1,0,1]) {
		const east=wingWidth/2+side*displayRack.offset+edge*displayRack.span/2;
		const north=passage+libraryScreen+face*displayRack.depth;
		let lux=0;
		for(const lamp of lamps) {
			const dz=(lamp[2]!-north)*face;
			if(dz<=0) continue;
			const distance=Math.hypot(lamp[0]!-east,lamp[1]!-displayRack.bottom-.15,dz);
			lux+=room[6]!/intensityPerCandlepower*dz/distance**3;
		}
		samples.push(lux);
	}
	expect(Math.min(...samples)).toBeGreaterThan(1);
});

test('each fixed room circuit has an operable wall plate with solid backing beside the entry',()=>{
	const world=new T.Scene();
	const grounds=new T.Group(); world.add(grounds);
	const {interior}=buildGardenEntrance(grounds,-.78);
	const texture=new T.CanvasTexture();
	const shop=createSceneWorkshop(world,texture,texture,texture);
	shop.surface=(width,height)=>({width,height,texture,redraw(){}});
	for(const full of [false,true]) buildBathroom(shop,null,full);
	const lighting=chamberLight(interior.windows);
	const expected=new Set([...lighting.roomCircuits.keys(),'roof','estate']);
	world.updateMatrixWorld(true);
	world.traverse(plate=>{
		const key=plate.userData.lightCircuit;
		if(!key) return;
		expect(expected.delete(key)).toBe(true);
		const normal=new T.Vector3(0,0,1).transformDirection(plate.matrixWorld);
		const eye=plate.getWorldPosition(new T.Vector3()).addScaledVector(normal,.38);
		const hits=new T.Raycaster(eye,normal.negate(),0,.42).intersectObject(world,true);
		expect(hits[0]?.object.parent).toBe(plate);
		expect(typeof hits[0]?.object.userData.pressSwitch).toBe('function');
		expect(hits.find(hit=>hit.object.parent!==plate)?.distance).toBeCloseTo(.38,2);
	});
	expect([...expected]).toEqual([]);
	lighting.texture.dispose();
});

test('drawing room linen and opal diffusers have separate shaders and independent power', () => {
	const {interior}=buildGardenEntrance(new T.Group(),-.78);
	const room=interior.getObjectByName('Drawing room furnishings')!;
	const shades=new Set<T.MeshStandardMaterial>(),globes=new Set<T.MeshStandardMaterial>();
	room.traverse(mesh=>{
		if(mesh instanceof T.Mesh && mesh.material instanceof T.MeshStandardMaterial &&
			mesh.material.userData.lampHousing) {
			(mesh.geometry instanceof T.CylinderGeometry ? shades : globes).add(mesh.material);
		}
	});
	expect(shades.size).toBe(2);
	expect(globes.size).toBeGreaterThan(0);
	const [linen]=[...shades], [opal]=[...globes];
	expect(linen!.customProgramCacheKey()).not.toEqual(opal!.customProgramCacheKey());
	expect(linen!.roughness).toBeGreaterThan(opal!.roughness);
	const socket=room.getObjectByName('Drawing room lamp 1 socket')!;
	const plate=room.getObjectByName('Drawing room light switch')!;
	socket.userData.operate();
	expect([...shades].map(m=>m.emissiveIntensity).sort()).toEqual([0,1]);
	expect([...globes].every(m=>m.emissiveIntensity===1)).toBe(true);
	plate.userData.operate();
	expect([...globes].every(m=>m.emissiveIntensity===0)).toBe(true);
	socket.userData.operate();
	plate.userData.operate();
	expect([...shades,...globes].every(m=>m.emissiveIntensity===1)).toBe(true);
});

test('the dressing room wall switch powers the pendant and both mirror lights together', () => {
	const {interior}=buildGardenEntrance(new T.Group(),-.78);
	const lighting=chamberLight(interior.windows);
	interior.userData.setRoomPower=lighting.setRoomPower;
	const room=interior.getObjectByName('Dressing room furnishings')!;
	const plate=room.getObjectByName('Dressing room light switch')!;
	const bulbs:T.MeshStandardMaterial[]=[];
	room.traverse(mesh=>{
		if(mesh instanceof T.InstancedMesh && mesh.material instanceof T.MeshStandardMaterial &&
			mesh.material.userData.lampHousing) {
			for(let i=0;i<mesh.count;i++) bulbs.push(mesh.material);
		}
	});
	expect(bulbs).toHaveLength(3);
	const data=lighting.texture.image.data!,lit=data.slice();
	plate.userData.operate();
	expect(bulbs.every(bulb=>bulb.emissiveIntensity===0)).toBe(true);
	expect(Array.from(data.filter((value,i)=>value!==lit[i])).sort()).toEqual([-1,-1,0]);
	plate.userData.operate();
	expect(bulbs.every(bulb=>bulb.emissiveIntensity===1)).toBe(true);
	expect(data.every((value,i)=>value===lit[i])).toBe(true);
	lighting.texture.dispose();
});

test('house lamp cords finish at independently switched sockets on the finished walls', () => {
	const world=new T.Group();
	const {interior}=buildGardenEntrance(world,-.78);
	world.updateMatrixWorld(true);
	const lighting=chamberLight(interior.windows);
	interior.userData.setLampPower=lighting.setLampPower;
	for(const plan of [groundFloor,firstFloor]) for(const [name,w,s,e,n] of plan.rooms) {
		const room=interior.getObjectByName(name+' furnishings')!;
		for(const index of tableLamps(name,e-w,n-s).keys()) {
			const label=name==='Book passage' ? 'Passage lamp switch' : name+' lamp '+(index+1)+' socket';
			const plate=room.getObjectByName(label)!;
			const cord=room.getObjectByName(label+' flex') as T.Mesh<T.TubeGeometry>;
			const boot=plate.getObjectByName(label+' cord grip')!;
			const end=cord.localToWorld(cord.geometry.parameters.path.getPoint(1));
			expect(end.distanceTo(boot.localToWorld(new T.Vector3(0,-.011,0)))).toBeLessThan(.001);
			const outward=new T.Vector3(0,0,1).transformDirection(plate.matrixWorld);
			const eye=plate.getWorldPosition(new T.Vector3()).addScaledVector(outward,.08);
			const backing=new T.Raycaster(eye,outward.negate(),0,.15).intersectObject(world,true)
				.find(hit=>hit.object.parent!==plate && hit.object!==cord);
			expect(backing?.distance).toBeCloseTo(.08,2);
			const values=lighting.texture.image.data!;
			const before=values.slice();
			plate.userData.operate();
			const changed=values.filter((value,i)=>value!==before[i]);
			expect(Array.from(changed)).toEqual([-1]);
			plate.userData.operate();
			expect(values.every((value,i)=>value===before[i])).toBe(true);
		}
	}
	lighting.texture.dispose();
});

test('each portable lamp has a continuous cord and a visible switched plug', () => {
	const scene = new T.Scene(), texture = new T.CanvasTexture({} as HTMLCanvasElement), targets: T.Object3D[] = [];
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	workshop.surface = (width, height) => ({ width, height, texture, redraw() {} });
	buildArchitecture(workshop, texture, targets);
	const reading = buildReadingLights(workshop, targets, null);
	const bureau = buildBureauLight(workshop, targets);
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
	const lamp = buildFloorLamp(shop, targets);
	shop.finishStaticMeshes();
	scene.updateMatrixWorld(true);
	const glass = scene.getObjectByName('Reading bulb envelope') as T.Mesh;
	// A partially opaque diffuse shell randomly wins the Cycles depth pass
	// instead of the ceiling seen through the glass.
	expect((glass.material as T.Material).userData.optics).toBe('glass');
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
	for (let i = 0; i < 60; i++) {
		advanceDrawers(1 / 60, motion);
		expect(new T.Box3().setFromObject(upper, true).intersectsBox(below)).toBe(false);
	}
	expect(new T.Box3().setFromObject(upper, true).min.z - start.min.z).toBeCloseTo(0.183, 5);
	expect(new T.Box3().setFromObject(lower, true).equals(below)).toBe(true);
	pull.userData.chartDrawer.open = false;
	for (let i = 0; i < 60; i++) advanceDrawers(1 / 60, motion);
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
	buildFloorLamp(shop, []);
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

test('the study door has one continuous lining and saddle through to the upstairs passage',()=>{
	const world=new T.Scene();
	const house=new T.Group();
	buildGardenEntrance(house,-.78);
	placeAroundStudy(house);
	world.add(house);
	const texture=new T.CanvasTexture();
	const shop=createSceneWorkshop(world,texture,texture,texture);
	shop.surface=(width,height)=>({width,height,texture,redraw(){}});
	buildArchitecture(shop,texture,[]);
	shop.finishStaticMeshes();
	const leaf=world.getObjectByName('Study door')!;
	const casing=world.getObjectByName('Passage face of study architrave')!;
	const far=libraryPoint(studyDoor,studyDepth+.07).x-fromStudy(doorway.x,0).x;
	expect(casing.position.z).toBeCloseTo(far,5);
	const ray=new T.Raycaster();
	function distance(x:number,y:number,z:number,dx:number,dy:number,dz:number,range:number) {
		ray.set(new T.Vector3(x,y,z),new T.Vector3(dx,dy,dz));
		ray.far=range;
		return ray.intersectObject(world,true)[0]?.distance ?? Infinity;
	}
	world.updateMatrixWorld(true);
	expect(distance(doorway.x,.92,shell.north-.2,0,0,1,1)).toBeLessThan(.3);
	leaf.rotation.y=Math.PI/2;
	world.updateMatrixWorld(true);
	for(const offset of [-.38,0,.38]) for(const y of [.15,1,2.05]) {
		expect(distance(doorway.x+offset,y,shell.north-.05,0,0,1,far-shell.north+.15)).toBe(Infinity);
		expect(distance(doorway.x+offset,y,far+.08,0,0,-1,far-shell.north+.13)).toBe(Infinity);
	}
	leaf.removeFromParent(); // Sample the lining behind the open hinge stile.
	for(let z=shell.north+.012;z<far;z+=.013) {
		for(const side of [-1,1]) {
			const d=distance(doorway.x,1.42,z,side,0,0,.55);
			expect(d).toBeGreaterThan(.44);
			expect(d).toBeLessThan(.47);
		}
		expect(distance(doorway.x,2,z,0,1,0,.3)).toBeLessThan(.19);
		expect(distance(doorway.x,.15,z,0,-1,0,.2)).toBeLessThan(.15);
	}
});

test('the library threshold enters the book passage and both stairs and the hall stay open', () => {
	const exterior = new T.Group();
	buildGardenEntrance(exterior, -0.78);
	exterior.updateMatrixWorld(true);
	const threshold=fromStudy(doorway.x,shell.north);
	const ray = new T.Raycaster(new T.Vector3(threshold.x,storey+1.6,threshold.z),new T.Vector3(1,0,0),0,2);
	expect(ray.intersectObject(exterior,true)).toHaveLength(0);
	expect(roomAt(firstFloor,threshold.z-houseOrigin.z,threshold.x+1-houseOrigin.x)).toBe('Book passage');
	expect(roomAt(groundFloor,-houseOrigin.z,-houseOrigin.x)).toBe('Library');
	expect(shell.west-shell.east).toBeCloseTo(6);
	expect(shell.north-shell.south).toBeCloseTo(7.4);
	const hall=groundFloor.rooms.find(([name])=>name==='Hall')!;
	expect(tower.north).toBeCloseTo(hall[2]);
	expect(tower.east).toBeCloseTo(axis);
	for(const [east,north] of [[10,8],[18,8]] as const){
		const {x,z}=libraryPoint(east,north);
		ray.ray.origin.set(x,2.9,z);
		ray.ray.direction.set(0,1,0);
		expect(ray.intersectObject(exterior,true)).toHaveLength(0);
	}
	const arrival=libraryPoint(10,11.5);
	ray.ray.origin.set(arrival.x,storey+1,arrival.z);
	ray.ray.direction.set(0,-1,0);
	expect(ray.intersectObject(exterior,true)[0]!.point.y).toBeCloseTo(storey,3);
	ray.ray.direction.set(0,1,0);
	const floor=libraryPoint(18,hallDepth-2);
	ray.ray.origin.set(floor.x,2.9,floor.z);
	expect(ray.intersectObject(exterior,true)[0]!.point.y).toBeCloseTo(storey-0.19,3);
});

test('the drawing room and study share both window axes under the garden gable',()=>{
	const [south,west]=studyWindows;
	expect(drawingRoomWindows.south).toBeCloseTo(wingWidth/2);
	expect(fromStudy(south.x,south.z).z-houseOrigin.z).toBeCloseTo(drawingRoomWindows.south);
	expect(fromStudy(west.x,west.z).x-houseOrigin.x).toBeCloseTo(drawingRoomWindows.west);
});

test('stair globe brackets meet fixed masonry across their backplates',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	const walls=grounds.getObjectByName('Hall and landing')!.children.filter(object=>object instanceof T.Mesh);
	for(const [x,y,z,wall] of stairLights) {
		const west=wall==='west';
		const p=libraryPoint(wingWidth+x,gardenFront+z);
		for(const dy of [-.07,.07]) for(const across of [-.025,.025]) {
			const ray=new T.Raycaster(new T.Vector3(p.x+(west?across:0),y-.19+dy,p.z+(west?0:across)),
				new T.Vector3(west?0:1,0,west?-1:0));
			expect(ray.intersectObjects(walls,false)[0]?.distance).toBeCloseTo(stairBracketReach(x,z,wall),2);
		}
	}
});

test('the floor continues across both openings in the ground-floor hall screen',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	const screen=groundFloor.rooms.find(([room])=>room==='Stair')![3];
	for(const north of [mainStair.screenDoor,10]) for(const offset of [-.09,-.04,.04,.09]) {
		const {x,z}=libraryPoint(screen+offset,north);
		const ray=new T.Raycaster(new T.Vector3(x,.08,z),new T.Vector3(0,-1,0),0,.09);
		expect(ray.intersectObject(grounds,true).length).toBeGreaterThan(0);
	}
});

test('the hall entrance, library approach and stair gallery have clear sightlines',()=>{
	const house=new T.Group();
	buildGardenEntrance(house,-0.78);
	house.traverse(openDoor);
	house.updateMatrixWorld(true);
	function clear(east:number,north:number,height:number,along:number,across:number) {
		const {x,z}=libraryPoint(east,north);
		const direction=new T.Vector3(along,0,across);
		const distance=direction.length();
		const ray=new T.Raycaster(new T.Vector3(x,height,z),direction.normalize(),0,distance);
		expect(ray.intersectObject(house,true).length).toBe(0);
	}
	for(const height of [0.3,1.6]) {
		clear(axis,hallDepth+0.8,height,-2.6,0);
		// The roof stair lies north of this gallery. Approach along its south side.
		clear(mainStair.balconyEast,passage+.53,storey+height,0,hallChimney.east-mainStair.balconyEast);
		clear(hallChimney.east,passage+.53,storey+height,-2.9,0);
		clear(mainStair.balconyEast+1.29,10,height,-4,0);
		clear(stairApproach,10,height,3,0);
		clear(studyDoor,passage-stairLanding/2,storey+height,0,stairUpperDoor-studyDoor);
		clear(studyDoor,studyDepth-0.6,storey+height,passage-studyDepth+2,0);
		clear((studyWidth+wingWidth)/2,studyDepth+1,storey+height,-studyDepth,0);
	}
	clear(wingWidth-0.45,gardenFront+.14+mainStair.returnWidth/2,storey+1.6,0,1.6);
});

test('the drawing room photograph stand indexes every mounted proof and returns to the first',()=>{
	const {interior}=buildGardenEntrance(new T.Group(),-.78);
	const stand=interior.getObjectByName('Revolving photograph stand')!;
	for(let face=1;face<=3;face++) {
		const advance=stand.userData.operate();
		let frames=0;
		while(advance(1/60) && ++frames<120) {}
		expect(frames).toBeLessThan(120);
		expect(stand.rotation.y).toBeCloseTo(face*2*Math.PI/3,5);
	}
});

test('both faces of the drawing room share its lighting', () => {
	for (const [x,z] of [[3,10.75],[0.35,3.4],[0.35,7.9]] as const)
		expect(roomAt(groundFloor,x,z)).toBe('Drawing room');
	expect(roomAt(firstFloor,0.35,7.9)).toBe('Study');
});

test('both staircases support a continuous walk up and back without jumping to a deck overhead',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-0.78);
	grounds.traverse(openDoor);
	grounds.updateMatrixWorld(true);
	// At eye level the straight approaches must clear both openings.
	for(const [east,y] of [[stairApproach,1.6],[stairUpperDoor,storey+1.6]] as const) {
		const {x,z}=libraryPoint(east,11.35);
		const ray=new T.Raycaster(new T.Vector3(x,y,z),new T.Vector3(1,0,0),0,1.35);
		expect(ray.intersectObject(interior,true).length).toBe(0);
	}
	const {west,width,turn,drawingDoor,returnWidth}=mainStair;
	const first=west+width/2,landing=turn+width/2;
	const north=passage-.07-returnWidth/2, south=gardenFront+.14+returnWidth/2;
	const principalRoute=[[axis,hallDepth-.8],[axis,passage+1],[stairApproach,passage+1],[stairApproach,drawingDoor],[first,drawingDoor],
		[first,landing],[stairApproach,landing],[stairApproach,south],[wingWidth-.55,south],[stairUpperDoor,south],
		[stairApproach,south],[stairApproach,north],[stairUpperDoor,north],[stairUpperDoor,14.6]] as const;
	const route=[...principalRoute,[axis,14.6],[axis,17],
		[axis,14.6],[24,14.6],[24,attic.north],[axis,attic.north],[axis,17]] as const;
	let feet=0;
	for(const waypoints of [route,[...route].reverse()]) {
		for(let i=1;i<waypoints.length;i++) {
			const [a,b]=waypoints[i-1]!,[c,d]=waypoints[i]!;
			const distance=Math.hypot(a-c,b-d);
			const steps=Math.ceil(distance/.045);
			const heading=new T.Vector3(d-b,0,c-a).normalize();
			for(let j=1;j<=steps;j++) {
				const {x,z}=libraryPoint(a+(c-a)*j/steps,b+(d-b)*j/steps);
				const next=interior.floorAt(x,z,feet);
				if(next===undefined || Math.abs(next-feet)>0.22) throw new Error(JSON.stringify({x,z,feet,next}));
				feet=next;
				// Sweep the approach, both stair thresholds and the landings at
				// shoulder and shank level, including a real player's width.
				const routeIndex=waypoints===route ? i : route.length-i;
				if(routeIndex<principalRoute.length && j%5===1) {
					for(const h of [.34,1.53]) for(const side of [-.18,.18]) {
						const body=new T.Vector3(x+side*heading.z,feet+h,z-side*heading.x);
						const clearance=new T.Raycaster(body,heading,0,Math.min(5,steps-j)*distance/steps);
						if(clearance.intersectObject(grounds,true).length) throw Error('Blocked stair approach '+JSON.stringify({a,b,c,d,j,x,z,feet,h,side}));
					}
				}
				if(a<mainStair.balconyEast && c<mainStair.balconyEast && j%5===1) {
					const head=new T.Raycaster(new T.Vector3(x,feet+0.14,z),new T.Vector3(0,1,0),0,1.86);
					if(head.intersectObject(grounds,true).length) throw Error('Low headroom '+JSON.stringify({x,z,feet}));
				}
			}
			if(c===axis && d===14.6) expect(feet).toBeCloseTo(storey);
			if(c===axis && d===attic.north) expect(feet).toBeCloseTo(attic.floor);
		}
	}
	expect(feet).toBeCloseTo(0);
});

test('bathroom signs span the centre of the upper panels clear of the raised beads',()=>{
	const {interior}=buildGardenEntrance(new T.Group(),-.78);
	interior.updateWorldMatrix(true,true);
	const plates=interior.getObjectsByProperty('name','Bathroom door plate');
	expect(plates.length).toBeGreaterThanOrEqual(4);
	for(const plate of plates) {
		const door:HouseDoor=plate.userData.houseDoor;
		const middle=door.latchPoint.clone().setY(0).multiplyScalar(.5);
		expect(plate.position.x).toBeCloseTo(middle.x,5);
		expect(plate.position.y).toBeCloseTo(1.556,3);
		const size=new T.Box3().setFromObject(plate).getSize(new T.Vector3());
		expect(Math.max(size.x,size.z)).toBeGreaterThanOrEqual(.32);
		expect(size.y).toBeGreaterThanOrEqual(.08);
		// The hinge pin is offset from the timber. Measure from the back
		// of the plate to the crown of each bead in the leaf's own frame.
		for(const side of [-1,1]) {
			const start=plate.localToWorld(new T.Vector3(side*.054,0,.002));
			const inward=new T.Vector3(0,0,1).transformDirection(plate.matrixWorld);
			const ray=new T.Raycaster(start,inward,0,.01);
			const hit=ray.intersectObject(door.leaf,true)[0]!;
			expect(hit.distance).toBeCloseTo(.001,4);
		}
	}
});

test('washroom doors and the observatory hatch preserve the world light list and fixture positions',()=>{
	const scene=new T.Scene(),texture=new T.CanvasTexture({} as HTMLCanvasElement);
	const shop=createSceneWorkshop(scene,texture,texture,texture);
	shop.surface=(width,height)=>({width,height,texture,redraw() {}});
	const grounds=new T.Group();
	scene.add(grounds);
	buildGardenEntrance(grounds,-0.78);
	const rooms=[buildBathroom(shop),buildBathroom(shop,null,false),buildObservatory(shop)];
	const positions=new Map<T.Light,T.Vector3>();
	function visibleLights() {
		const ids:number[]=[];
		scene.traverseVisible(part=>{if(part instanceof T.Light) ids.push(part.id);});
		return ids.sort((a,b)=>a-b);
	}
	for(const {room} of rooms) {
		placeAroundStudy(room);
		room.traverse(part=>{
			if(part instanceof T.Light) positions.set(part,part.getWorldPosition(new T.Vector3()));
		});
		installFixedLights(scene,room);
	}
	expect(positions.size).toBe(2);
	const installed=visibleLights();
	for(const destination of rooms) {
		destination.stop();
		expect(visibleLights()).toEqual(installed);
		destination.room.visible=true;
		expect(visibleLights()).toEqual(installed);
		destination.dispose();
	}
	for(const [light,position] of positions) expect(light.getWorldPosition(new T.Vector3()).distanceTo(position)).toBeLessThan(1e-8);
});

test('the baked reed concentrates sunlight near the glass and loses contrast at distance',()=>{
	const range=(i:number)=>caustics.slice(4*i,4*i+3);
	const contrast=(sample:number[])=>Math.hypot(sample[1]!,sample[2]!);
	let peak=0;
	for(let i=0;i<reed.ranges;i++) {
		const sample=range(i);
		peak=Math.max(peak,sample[0]!+contrast(sample));
	}
	expect(peak).toBeGreaterThan(1.1);
	expect(contrast(range(reed.ranges-1))).toBeLessThan(.05);
	for(let i=0;i<caustics.length/4;i++) {
		const sample=range(i);
		expect(sample[0]!).toBeGreaterThanOrEqual(contrast(sample)-.00002);
		expect(sample[0]!).toBeLessThanOrEqual(1.001);
	}
});

test('both washroom windows have a glazed sightline through the lining and the porch masonry',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-.78);
	const texture=new T.CanvasTexture(), shop=createSceneWorkshop(new T.Scene(),texture,texture,texture);
	shop.surface=(width,height)=>({width,height,texture,redraw() {}});
	const lighting=chamberLight(interior.windows);
	for(const full of [false,true]) {
		const {plan,window}=full ? washroomPlans.bathroom : washroomPlans.lavatory;
		const bath=buildBathroom(shop,null,full);
		grounds.add(bath.room);
		grounds.updateMatrixWorld(true);
		const visible:T.Mesh[]=[];
		grounds.traverseVisible(part=>{if(part instanceof T.Mesh) visible.push(part);});
		const {x,z}=libraryPoint(axis+.15,plan.north-.65);
		for(const fraction of [.46,.77]) {
			const y=window.sill+fraction*(window.head-window.sill);
			const ray=new T.Raycaster(new T.Vector3(x,y,z),new T.Vector3(1,0,0),0,1.3);
			const hits=ray.intersectObjects(visible,false);
			expect(hits.length).toBeGreaterThan(0);
			for(const hit of hits) expect((hit.object as T.Mesh).material).toBeInstanceOf(T.MeshPhysicalMaterial);
		}
		const room=lighting.rooms.find(r=>r[7]===-4 && r[0]===plan.west)!;
		expect(room[13]!-room[12]!).toBe(1);
		bath.dispose();
	}
});

test('the second floor bath has a clear approach, working taps and a bounded water level', () => {
	const texture = new T.CanvasTexture();
	const shop = createSceneWorkshop(new T.Scene(), texture, texture, texture);
	shop.surface = (width, height) => ({width, height, texture, redraw() {}});
	const bathroom = buildBathroom(shop);
	expect(bathroom.floorMaterial).toBe('stone');
	try {
		const {x,z,elevation} = bathroom.entry;
		expect(washroomAt(x,z,elevation)).toBe('Bath Room');
		expect(elevation).toBeCloseTo(attic.floor+0.018);
		const wc=buildBathroom(shop,null,false);
		expect(washroomAt(wc.entry.x,wc.entry.z,wc.entry.elevation)).toBe('Lavatory');
		const lowerWater=wc.room.getObjectByName('Bath water')!;
		expect(lowerWater).toBeDefined();
		wc.room.updateMatrixWorld(true);
		const tub=lowerWater.getWorldPosition(new T.Vector3());
		expect(wc.clear(tub.x,tub.z)).toBe(false);
		const lowerEye=new T.Vector3(wc.entry.x+1.4,wc.entry.elevation+1.61,wc.entry.z);
		const lowerHandle=new T.Vector3(tub.x+.466,wc.entry.elevation+.839,tub.z-.092);
		const [lowerTap]=new T.Raycaster(lowerEye,lowerHandle.sub(lowerEye).normalize())
			.intersectObjects(wc.room.children,true).filter(hit=>hit.object.visible);
		lowerTap!.object.userData.useFitting();
		wc.advance(5);
		expect(lowerWater.visible).toBe(true);
		lowerWater.userData.useFitting();
		wc.advance(12);
		expect(lowerWater.visible).toBe(false);
		expect(wc.clear(wc.entry.x,wc.entry.z)).toBe(true);
		wc.dispose();
		expect(bathroom.room.parent).toBe(shop.scene);
		expect(bathroom.supports(x,z)).toBe(true);
		expect(bathroom.supports(x+10,z)).toBe(false);
		expect(bathroom.clear(x,z)).toBe(true);
		const water = bathroom.room.getObjectByName('Bath water')!;
		const centre = water.getWorldPosition(new T.Vector3());
		expect(bathroom.clear(centre.x,centre.z)).toBe(false);
		expect(bathroom.clear(x+1.4,z)).toBe(true);
		const eye = new T.Vector3(x+1.4, elevation+1.61, z);
		const handle = new T.Vector3(centre.x+0.466,elevation+0.839,z-0.092);
		const ray = new T.Raycaster(eye,handle.sub(eye).normalize());
		const tap = ray.intersectObjects(bathroom.room.children,true)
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
		const shower=bathroom.room.getObjectByName('Shower rose')!;
		shower.userData.useFitting();
		bathroom.advance(1);
		expect(water.visible).toBe(true);
		shower.userData.useFitting();
	} finally {
		bathroom.dispose();
	}
});

test('the east wing facing the entrance court has one masonry face below the string course',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	const faces:number[]=[];
	function sample(east:number,north:number,dx:number,dz:number) {
		const {x,z}=libraryPoint(east,north);
		const origin=new T.Vector3(x+dx,storey-.153,z+dz);
		const ray=new T.Raycaster(origin,new T.Vector3(-dx,0,-dz),.999,1.001);
		faces.push(ray.intersectObject(grounds,true).length);
	}
	// Follow the seam around the corner, including the washroom partition.
	for(const north of [17.8,18.75,21,gableFront-.41]) sample(eastWing,north,0,-1);
	for(const offset of [.41,1.65,wingWidth-1.65]) sample(eastWing+offset,gableFront,1,0);
	expect(faces).toEqual([1,1,1,1,1,1,1]);
});

test('the porch masonry has a single exterior face at the upstairs floor seam',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	const y=storey-.083;
	for(const edge of [-1,0,1]) for(const offset of [-.81,.13,.84]) {
		const {x,z}=edge===0 ? libraryPoint(axis+offset*2.9,porch.north) :
			libraryPoint(edge<0 ? porch.west : porch.east,porch.north-1.5+offset);
		const outward=edge===0 ? new T.Vector3(1,0,0) : new T.Vector3(0,0,edge);
		const origin=new T.Vector3(x,y,z).add(outward);
		const ray=new T.Raycaster(origin,outward.negate(),.999,1.001);
		expect(ray.intersectObject(grounds,true).length).toBe(1);
	}
});

test('the entrance arch is recessed and supports the lavatory on one footprint', () => {
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-0.78);
	grounds.updateMatrixWorld(true);
	const {x,z}=libraryPoint(axis,porch.north);
	function depth(offset:number,y:number) {
		const ray=new T.Raycaster(new T.Vector3(x+2,y,z+offset),new T.Vector3(-1,0,0));
		return ray.intersectObject(grounds,true)[0]!.distance-2;
	}
	// At the low end of the sloping court, neither wing admits a ray
	// beneath the front wall, even below the level of the gate.
	for(const side of [-1,1]) {
		const wing=libraryPoint(axis+side*(axis-wingWidth+0.7),gableFront);
		const ray=new T.Raycaster(new T.Vector3(wing.x+0.5,-1.55,wing.z),new T.Vector3(-1,0,0),0,0.55);
		expect(ray.intersectObject(grounds,true).length).toBeGreaterThan(0);
	}
	expect(depth(0,2.26)).toBeGreaterThan(0.4);
	expect(depth(0.68,2.26)).toBeCloseTo(0.13,3);
	expect(depth(0.82,2.26)).toBeCloseTo(-0.085,3);
	expect(depth(1.4,1)).toBeCloseTo(depth(1.4,4),3);
	const base=groundFloor.rooms.find(([name])=>name==='Porch')!;
	const upper=firstFloor.rooms.find(([name])=>name==='Lavatory')!;
	expect(upper.slice(1)).toEqual(base.slice(1));
});

test('the projecting hall floor reaches the glass below the open hall', () => {
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-0.78);
	grounds.updateMatrixWorld(true);
	for(const [offset,depth] of [[0,2.86],[1.8,2.13],[2.6,0.93]] as const) {
		for(const side of [-1,1]) {
			const {x,z}=libraryPoint(axis+side*offset,gardenFront-depth);
			const ray=new T.Raycaster(new T.Vector3(x,0.42,z),new T.Vector3(0,-1,0));
			expect(ray.intersectObject(grounds,true)[0]?.point.y).toBeCloseTo(0,3);
		}
	}
});

test('the roof stair serves three furnished bedrooms and a private bath under the tiles',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-.78);
	grounds.traverse(openDoor);
	grounds.updateMatrixWorld(true);
	const lighting=chamberLight(interior.windows);
	const landing=(loft.landing+loft.north)/2;
	function checkFloor(east:number,north:number) {
		const {x,z}=libraryPoint(east,north);
		expect(interior.floorAt(x,z,attic.floor)).toBeCloseTo(attic.floor);
	}
	expect(secondFloor.rooms.filter(([name])=>name.endsWith('bedroom'))).toHaveLength(3);
	expect(partitions(secondFloor).filter(run=>run.door!==undefined)).toHaveLength(4);
	for(const [name,w,s,e,n] of secondFloor.rooms) {
		checkFloor((w+e)/2,(s+n)/2);
		expect(interior.getObjectByName(name+' furnishings')).toBeDefined();
		const circuit=lighting.roomCircuits.get('2/'+name)!;
		expect(lighting.rooms[circuit.index]![4]).toBeCloseTo(attic.floor);
	}
	for(const [east,north] of secondFloor.doors)
		for(let i=-8;i<=8;i++) checkFloor(east,north+i/10);
	for(let east=loft.west+.4;east<loft.bathWest-.4;east+=.1) checkFloor(east,landing);
	// The porch roof used to run through the walk at head height.
	const start=libraryPoint(loft.west+.4,landing);
	for(const height of [.2,1,1.65,1.98]) {
		const ray=new T.Raycaster(new T.Vector3(start.x,attic.floor+height,start.z),
			new T.Vector3(0,0,1),0,loft.bathWest-loft.west-.8);
		expect(ray.intersectObject(grounds,true)).toHaveLength(0);
	}
	for(const {east,north,width,sill} of loftLights) {
		const room=roomAt(secondFloor,east,loft.south+.4)!;
		expect(interior.windows.get(room)).toHaveLength(1);
		// Sample across the centre of the opening. Some rays meet a lead
		// bar, but a roof pitch or solid gable would block the whole view.
		let panes=0;
		for(let i=-4;i<=4;i++) {
			const origin=libraryPoint(east+width*i/16,loft.south+.4);
			const ray=new T.Raycaster(new T.Vector3(origin.x,attic.floor+sill+.41*(loftHead-sill),origin.z),
				new T.Vector3(-1,0,0),0,loft.south+.6-north);
			const glass=ray.intersectObject(grounds,true)[0]?.object;
			if(glass instanceof T.Mesh && glass.material.userData.reflectingPane) panes++;
		}
		expect(panes).toBeGreaterThan(4);
	}
	lighting.texture.dispose();
});

test('the service passages turn around the enclosed stair and meet across its head',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-.78);
	interior.setOccupied(true);
	grounds.traverse(openDoor);
	grounds.updateMatrixWorld(true);
	const {west,east,south}=backStair;
	const runs=partitions(firstFloor);
	for(const [line,side] of [[west,1],[east,-1]] as const) {
		for(const n of [14,15.5,16.4,17.3]) {
			expect(runs.some(r=>r.vertical && r.line===line && r.low<n && r.high>n && r.door===undefined)).toBe(true);
			const {x,z}=libraryPoint(line-side*.55,n);
			for(const h of [.5,1.55,2.45]) {
				const ray=new T.Raycaster(new T.Vector3(x,storey+h,z),new T.Vector3(0,0,side),0,.56);
				expect(ray.intersectObject(grounds,true)[0]?.distance).toBeCloseTo(.48,2);
			}
		}
	}
	// The transverse route goes through the open jambs, not across the flight.
	const route=[[38.8,17],[50.33,17],[50.33,12.25],[54.8,12.25],[54.8,17],[58.3,17]] as const;
	for(let i=1;i<route.length;i++) {
		const [a,b]=route[i-1]!,[c,d]=route[i]!;
		const {x,z}=libraryPoint(a,b);
		const delta=new T.Vector3(d-b,0,c-a);
		for(const h of [.2,1,1.75]) {
			const ray=new T.Raycaster(new T.Vector3(x,storey+h,z),delta.clone().normalize(),0,delta.length());
			expect(ray.intersectObject(grounds,true)).toHaveLength(0);
		}
	}
	// The wash shelf in the shallow bathroom used to project through
	// the passage wall at waist height.
	const shelf=libraryPoint(49.67,17.4);
	const wash=new T.Raycaster(new T.Vector3(shelf.x,storey+.878,shelf.z),new T.Vector3(1,0,0),0,.5);
	expect(wash.intersectObject(grounds,true)).toHaveLength(0);
	const {x,z}=libraryPoint((west+east)/2,south-.6);
	const beam=new T.Raycaster(new T.Vector3(x,storey+2.2,z),new T.Vector3(1,0,0),0,.8);
	expect(beam.intersectObject(grounds,true)[0]?.distance).toBeCloseTo(.6,2);
});

test('the attic roof and gutters stay outside bedroom headroom',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	const roof:T.Mesh[]=[];
	grounds.traverse(o=>{
		if(o instanceof T.Mesh && (o.material.customProgramCacheKey?.()==='coursed-clay'
			|| o.geometry instanceof T.CylinderGeometry && o.geometry.parameters.radiusTop===.072)) roof.push(o);
	});
	expect(roof.length).toBeGreaterThan(0);
	for(const [name,w,s,e,n] of secondFloor.rooms) {
		if(!name.endsWith('attic bedroom')) continue;
		for(let north=s+.25;north<n-.15;north+=.3) {
			const {x,z}=libraryPoint(w+.12,north);
			for(let h=.5;h<2.1;h+=.07) {
				const ray=new T.Raycaster(new T.Vector3(x,attic.floor+h,z),new T.Vector3(0,0,1),0,e-w-.24);
				expect(ray.intersectObjects(roof,false)).toHaveLength(0);
			}
		}
	}
});

test('service bedroom presses swing into the room clear of the window',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-.78);
	interior.setOccupied(true);
	grounds.updateMatrixWorld(true);
	for(const [name,w,s,e] of serviceBedrooms) {
		const room=interior.getObjectByName(name+' furnishings')!;
		const leaves=room.children.filter(o=>o.name==='Fielded cupboard door');
		expect(leaves).toHaveLength(2);
		for(const leaf of leaves) {
			const closed=leaf.getWorldDirection(new T.Vector3());
			expect(closed.z).toBeCloseTo(-1);
			const advance=leaf.userData.operate();
			for(let i=0;i<120;i++) advance(1/60);
			const direction=leaf.getWorldDirection(new T.Vector3());
			const tip=leaf.localToWorld(new T.Vector3(Math.sign(direction.x)*.5,0,0));
			expect(tip.z).toBeLessThanOrEqual(libraryPoint(e-1,s).z);
			expect(tip.x).toBeGreaterThan(libraryPoint(w,s+.5).x);
		}
	}
});

test('attic panes remain visible in front of the gable masonry', () => {
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-0.78);
	grounds.updateMatrixWorld(true);
	function pane(east:number,north:number,y:number,side:number) {
		const {x,z}=libraryPoint(east+0.126,north);
		const eye=new T.Vector3(x+side,y,z);
		const ray=new T.Raycaster(eye,new T.Vector3(-side,0,0));
		const hit=ray.intersectObject(grounds,true)[0]?.object;
		if(!(hit instanceof T.Mesh)) throw Error('Missing attic glazing');
		if(side>0) {
			expect(hit.material.userData.leadedPane).toBe(true);
			expect(hit.material.transmission).toBeGreaterThan(.9);
		} else expect(hit.material.name).toBe('Leaded glass');
	}
	const inner=axis-3-wingWidth;
	const spring=wallPlate+gardenPeakRise-inner*roofProfile.gardenPitch/2;
	for(const side of [-1,1]) {
		pane(axis+side*(axis-wingWidth/2),0,wallPlate+0.8,-1);
		pane(axis+side*(3+inner/2),gardenFront,spring+0.8,-1);
	}
	pane(axis,porch.north,wallPlate+1.02,1);
});

test('four garden gables stand above the hall pitch and paired shafts crown the court wings', () => {
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-0.78);
	grounds.updateMatrixWorld(true);
	function skyline(east:number,north:number) {
		const {x,z}=libraryPoint(east,north);
		const ray=new T.Raycaster(new T.Vector3(x,20,z),new T.Vector3(0,-1,0));
		return ray.intersectObject(grounds,true)[0]!.point.y;
	}
	for(const side of [-1,1]) {
		const wing=axis+side*(axis-wingWidth/2);
		const inner=axis+side*(axis-wingWidth+3)/2;
		for(const [x,n] of [[wing,1],[inner,gardenFront+1]] as const) {
			const peak=skyline(x,n);
			expect(peak).toBeCloseTo(x===wing ? 10.5 : 12.4,1);
			for(const dx of [-2,2]) expect(skyline(x+dx,n)).toBeLessThan(peak-1.95);
		}
		const n=gableFront-0.47;
		for(const dx of [-0.62,0.62]) expect(skyline(wing+dx,n)).toBeCloseTo(14.6,1);
		expect(skyline(wing,n)).toBeLessThan(11);
	}
});

test('the refractor turns the shutter above the roof access and leaves a clear route back', () => {
	const scene=new T.Scene(), texture=new T.CanvasTexture();
	const shop=createSceneWorkshop(scene,texture,texture,texture);
	const grounds=new T.Group();
	scene.add(grounds);
	buildGardenEntrance(grounds,-0.78);
	const sky=new T.Mesh(new T.SphereGeometry(),new T.ShaderMaterial({uniforms:{day:{value:0}}}));
	sky.name='Solar sky';
	const stars=new T.Points();
	stars.name='Catalogue stars and planets';
	scene.add(sky,stars);
	const ink:string[]=[];
	const pen={fillRect(){},fillText(text:string){ink.push(text);}} as unknown as CanvasRenderingContext2D;
	shop.surface=(width,height,paint)=>({width,height,texture,redraw(){paint(pen,width,height);}});
	const observatory=buildObservatory(shop);
	observatory.room.updateMatrixWorld(true);
	observatory.room.getObjectByName('Observing register')!.userData.useFitting();
	expect(ink.slice(-3)).toEqual(['1','32.40°','78.47°']);
	expect(observatory.floorMaterial).toBe('wood');
	const eyepiece=observatory.room.getObjectByName('Telescope eyepiece')!;
	expect(typeof eyepiece.userData.eyepiece).toBe('function');
	expect(eyepiece.userData.useFitting).toBeUndefined();
	const eye=new T.Object3D();
	eyepiece.getWorldPosition(eye.position);
	const pose=eye.position.clone();
	let rendered=0;
	const renderer={
		xr:{enabled:true},getRenderTarget:()=>null,setRenderTarget:()=>{},
		render:(_scene:T.Scene,camera:T.PerspectiveCamera)=>{
			expect(renderer.xr.enabled).toBe(false);
			expect(camera.fov).toBeLessThan(12);
			rendered++;
		},
	};
	const project=(now:number)=>observatory.project(renderer as unknown as T.WebGLRenderer,eye,now);
	project(1);
	expect(rendered).toBe(0);
	eyepiece.userData.eyepiece();
	project(2);
	project(7);
	expect(rendered).toBe(1);
	expect(renderer.xr.enabled).toBe(true);
	expect(eye.position.equals(pose)).toBe(true);
	eyepiece.userData.eyepiece();
	project(61);
	expect(rendered).toBe(1);
	const shutter=scene.getObjectByName('Observatory shutter')!;
	const centre=shutter.getWorldPosition(new T.Vector3());
	expect(centre.z).toBeCloseTo(libraryPoint(axis,tower.north).z);
	expect(centre.x).toBeCloseTo(libraryPoint(axis,tower.north).x);
	grounds.updateMatrixWorld(true);
	const landing=grounds.getObjectByName('Hall and landing')!;
	for(const offset of [-1.8,0,1.8,4,6]) {
		for(const side of [-1.5,0,1.5]) {
			expect(roomAt(firstFloor,axis+side,gardenFront+offset)).toBeUndefined();
			const origin=new T.Vector3(centre.x+offset,.2,centre.z+side);
			const up=new T.Raycaster(origin,new T.Vector3(0,1,0));
			expect(up.intersectObject(grounds,true)[0]!.point.y).toBeCloseTo(wallPlate-0.18);
		}
	}
	// The overmantel balcony stands east of the bay on the surveyed hall hearth axis.
	const gallery=libraryPoint(hallChimney.east,hallChimney.north-1.9);
	const galleryFloor=new T.Vector3(gallery.x,storey+.05,gallery.z);
	expect(new T.Raycaster(galleryFloor,new T.Vector3(0,-1,0)).intersectObject(landing,true)[0]!.point.y).toBeCloseTo(storey);
	expect(new T.Raycaster(galleryFloor,new T.Vector3(0,1,0)).intersectObject(grounds,true)[0]!.point.y-storey).toBeGreaterThan(2.05);
	for(let i=0;i<attic.rises;i++) {
		const east=axis+attic.width/2+(i-0.5)*attic.going;
		const {x,z}=libraryPoint(east,attic.north);
		const down=new T.Raycaster(new T.Vector3(x,attic.floor+0.1,z),new T.Vector3(0,-1,0));
		const tread=down.intersectObject(landing,true)[0]!.point.y;
		expect(tread).toBeCloseTo(attic.floor-i*(attic.floor-storey)/attic.rises);
		for(const side of [-0.45,0.45]) {
			const up=new T.Raycaster(new T.Vector3(x+side,tread+0.01,z),new T.Vector3(0,1,0),0,2);
			expect(up.intersectObject(grounds,true).map(hit=>hit.point)).toHaveLength(0);
		}
	}
	for(const side of [-0.42,0,0.42]) {
		const origin=new T.Vector3(centre.x,attic.floor+2,centre.z+side);
		const walk=new T.Raycaster(origin,new T.Vector3(1,0,0),0,attic.north-gardenFront);
		expect(walk.intersectObject(grounds,true).map(hit=>hit.point)).toHaveLength(0);
	}
	// At standing eye height the exterior drum's outward-facing triangles
	// cannot hide the grounds. The occupied lining must intercept these rays.
	const landingEye=new T.Vector3(centre.x,attic.floor+1.61,centre.z);
	for(const direction of [new T.Vector3(-1,0,0), new T.Vector3(0,0,1), new T.Vector3(0,0,-1)]) {
		const ray=new T.Raycaster(landingEye,direction,0,tower.radius);
		expect(ray.intersectObject(landing,true).length).toBeGreaterThan(0);
	}
	const hatch=observatory.room.getObjectByName('Library stair hatch')!;
	const position=hatch.getWorldPosition(new T.Vector3());
	expect(position.y).toBeCloseTo(tower.deck,1);
	expect(position.z).toBeCloseTo(centre.z-1.48);
	expect(hatch.userData.action).toBe('descendLadder');
	for(const offset of [-0.37,0,0.37]) {
		const origin=new T.Vector3(position.x,landingEye.y,position.z+offset);
		const hit=new T.Raycaster(origin,new T.Vector3(0,1,0)).intersectObject(landing,true)[0]!;
		expect(hit.object.userData.destination).toBe('Observatory');
		expect(hit.object.userData.action).toBe('upstairs');
	}
	expect(observatory.clear(observatory.entry.x,observatory.entry.z)).toBe(true);
	expect(observatory.clear(centre.x,centre.z)).toBe(false);
	// The slit must look down onto the deck whatever the instrument bearing.
	function expectDeck() {
		grounds.updateMatrixWorld(true);
		const through=new T.Vector3(-1.2,0,0).applyQuaternion(shutter.getWorldQuaternion(new T.Quaternion())).add(centre);
		through.y+=4;
		const ray=new T.Raycaster(through,new T.Vector3(0,-1,0));
		expect(ray.intersectObject(grounds,true)[0]!.point.y).toBeCloseTo(tower.deck-0.012,3);
	}
	expectDeck();
	expect(observatory.room.parent).toBe(scene);
	expect(observatory.supports(observatory.entry.x,observatory.entry.z)).toBe(true);
	expect(observatory.supports(centre.x-4,centre.z)).toBe(false);
	const sight=new T.Raycaster(new T.Vector3(centre.x-1.6,tower.deck+1.6,centre.z),new T.Vector3(-1,0,0),0,3);
	scene.updateMatrixWorld(true);
	expect(sight.intersectObjects([grounds,observatory.room],true)).toHaveLength(0);
	const weather=stormShutter(scene);
	weather('rain',2);
	scene.updateMatrixWorld(true);
	expect(sight.intersectObject(grounds,true)[0]?.object.name).toBe('Storm shutter');
	weather('fair',2);
	const start=shutter.rotation.y;
	eyepiece.parent!.children.find(part=>part.userData.useFitting)!.userData.useFitting();
	observatory.advance(2);
	expect(shutter.rotation.y-start).toBeCloseTo(Math.PI/12,3);
	expectDeck();
	const finder=observatory.room.getObjectByName('Lunar finder')!;
	const tube=eyepiece.parent!;
	expect(finder.userData.acquire()).toBe(false);
	const moon=new T.Vector3(-0.7,0.5,0.3).normalize();
	sky.material.uniforms.moon={value:moon};
	expect(finder.userData.acquire()).toBe(true);
	observatory.advance(4);
	const aim=()=>new T.Vector3(-1,0,0).applyQuaternion(tube.getWorldQuaternion(new T.Quaternion()));
	expect(aim().angleTo(moon)).toBeLessThan(0.00001);
	observatory.room.getObjectByName('Altitude advance')!.userData.useFitting();
	observatory.advance(4);
	expect(aim().angleTo(moon)).toBeCloseTo(Math.PI/720,5);
	tube.userData.slew(0.1,-Math.PI);
	observatory.advance(4);
	expect(aim().y).toBeCloseTo(Math.sin(Math.PI/60));
	observatory.dispose();
	observatory.stop();
	expect(observatory.room.visible).toBe(false);
});

test('a sill and its backing have a single pickable finish across their lap',()=>{
	const wall=new T.Group(), unit=new T.BoxGeometry();
	const sill=new T.Mesh(unit), backing=new T.Mesh(unit);
	sill.scale.set(0.9,0.1,0.4);
	sill.position.y=0.45;
	backing.scale.set(3,1,0.4);
	wall.add(sill,backing);
	joinBoxFaces(wall.children,unit);
	wall.updateMatrixWorld(true);
	const ray=new T.Raycaster();
	for(const [x,y,expected] of [[0.1,0.47,sill],[0.7,0.46,backing],[0.2,0.24,backing]] as const) {
		ray.set(new T.Vector3(x,y,1),new T.Vector3(0,0,-1));
		expect(ray.intersectObject(wall,true).filter(hit=>hit.distance<0.81).map(hit=>hit.object)).toEqual([expected]);
	}
});

test('all case drawers travel with their bodies and return independently to their runners',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-0.78);
	interior.setOccupied(true);
	for(const [name,count] of [['Map drawer',5],['Chest drawer',4],['Kitchen drawer',6],['Ash drawer',1],['Folio drawer',10]] as const) {
		const drawers=interior.getObjectsByProperty('name',name);
		expect(drawers).toHaveLength(count);
		const rest=drawers.map(drawer=>drawer.position.clone());
		for(const [i,drawer] of drawers.entries()) {
			const orientation=drawer.quaternion.clone();
			const events: [number,number,boolean,boolean][]=[];
			const notify=(r:{width:number;depth:number}, moving:boolean, closing:boolean)=>events.push([r.width,r.depth,moving,closing]);
			const advance=drawer.userData.operate(undefined,notify);
			advance(1);
			expect(drawer.position.distanceTo(rest[i]!)).toBeGreaterThan(0.18);
			expect(drawer.quaternion.angleTo(orientation)).toBeCloseTo(0);
			drawers.forEach((other,j)=>{if(j!==i) expect(other.position.equals(rest[j]!)).toBe(true);});
			drawer.userData.operate(undefined,notify)(1);
			expect(events.map(e=>e.slice(2))).toEqual([[true,false],[false,false],[true,true],[false,true]]);
			const [width,depth]=events[0]!;
			expect(width).toBeGreaterThan(.4);
			expect(depth).toBeGreaterThan(.2);
			expect(drawer.position.equals(rest[i]!)).toBe(true);
		}
	}
});

test('opening the house reveals furnishings and preserves the same leaded glass and shadows',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-0.78);
	grounds.updateMatrixWorld(true);
	const window=libraryPoint(drawingRoomWindows.south+0.26,1.8);
	const ray=new T.Raycaster(new T.Vector3(window.x,1.53,window.z),new T.Vector3(-1,0,0),0,2);
	const pane=ray.intersectObject(grounds,true).find(({object})=>object instanceof T.Mesh && object.material.userData.reflectingPane)?.object;
	if(!(pane instanceof T.Mesh)) throw new Error('Missing drawing room window');
	const glazing=pane.material;
	expect(pane.castShadow).toBe(false);
	interior.setOccupied(true);
	expect(pane.material.userData.reflectingPane).toBe(true);
	expect(pane.castShadow).toBe(false);
	// Aim through a single light from the drawing room, then reach its
	// swung glass from the side. Its neighbour stays shut throughout.
	const picked=()=>ray.intersectObject(grounds,true).find(({object})=>object.userData.casementAt && object instanceof T.Mesh && object.material.userData.reflectingPane);
	const closed=picked()!;
	const movingPane=closed.object;
	const light=movingPane.userData.casementAt(closed.instanceId);
	const neighbour=libraryPoint(drawingRoomWindows.south-0.26,1.8);
	const nextRay=new T.Raycaster(new T.Vector3(neighbour.x,1.53,neighbour.z),ray.ray.direction,0,2);
	const adjoining=()=>nextRay.intersectObject(grounds,true).find(({object})=>object===movingPane)?.point.x;
	const latched=adjoining();
	expect(latched).toBeDefined();
	light.toggle();
	light.advance(2);
	expect(picked()).toBeUndefined();
	expect(adjoining()).toBe(latched);
	const openRay=new T.Raycaster();
	const glassPose=new T.Matrix4();
	if(!(movingPane instanceof T.InstancedMesh)) throw new Error('Missing batched casement');
	movingPane.getMatrixAt(closed.instanceId!,glassPose);
	glassPose.premultiply(movingPane.matrixWorld);
	const centre=new T.Vector3().setFromMatrixPosition(glassPose);
	const normal=new T.Vector3().setFromMatrixColumn(glassPose,2).normalize();
	openRay.set(centre.clone().addScaledVector(normal,0.08),normal.negate());
	const swung=openRay.intersectObject(movingPane).find(hit=>hit.instanceId===closed.instanceId)!;
	movingPane.userData.casementAt(swung.instanceId).toggle();
	light.advance(2);
	expect(picked()?.point.x).toBeCloseTo(closed.point.x,5);
	// From the hall, the face of a lead came is only millimetres in front
	// of the glass it holds, even when looking through a splayed facet.
	for(const [a,b,u,v] of [[-1.2,-3,1.2,-3],[-2.6,-1.8,-1.2,-3]] as const) {
		const width=Math.hypot(u-a,v-b), de=(u-a)/width, dn=(v-b)/width;
		const along=(width/2-0.176+0.074)/2;
		const start=libraryPoint(axis+(a+u)/2+along*de-0.4*dn,gardenFront+(b+v)/2+along*dn+0.4*de);
		const through=new T.Raycaster(new T.Vector3(start.x,1.45,start.z),new T.Vector3(-de,0,dn),0,0.6);
		const hits=through.intersectObject(grounds,true);
		const glass=hits.find(({object})=>object instanceof T.Mesh && object.material.userData.reflectingPane);
		expect(glass).toBeDefined();
		expect(glass!.distance-hits[0]!.distance).toBeGreaterThan(0.001);
		expect(glass!.distance-hits[0]!.distance).toBeLessThan(0.009);
	}
	for(const [level,plan] of [groundFloor,firstFloor].entries()) for(const [room] of plan.rooms) {
		// The study and upper lavatory are built separately, the main stair spans both floors.
		if(room==='Study' || level && (room==='Stair' || room==='Lavatory')) continue;
		const furniture=interior.getObjectByName(room+' furnishings');
		expect(furniture?.children.some(child=>child instanceof T.InstancedMesh)).toBe(true);
		// Contact shadows are transparent decals. Every solid furnishing,
		// including movable children, must use the study's physical lighting.
		const flat=new Set<string>();
		furniture?.traverse(part=>{
			if(!(part instanceof T.Mesh)) return;
			for(const material of Array.isArray(part.material) ? part.material : [part.material]) {
				if(part instanceof Reflector) {
					expect(['Dressing room','Lavatory']).toContain(room);
					expect(material).toBeInstanceOf(T.ShaderMaterial);
					expect((material as T.ShaderMaterial).uniforms.tDiffuse!.value).toBe(part.getRenderTarget().texture);
					continue;
				}
				if(material instanceof T.MeshStandardMaterial) continue;
				if(material instanceof T.MeshBasicMaterial && material.transparent && !material.depthWrite) continue;
				flat.add(room+' / '+part.name+' / '+material.type);
			}
		});
		expect([...flat]).toEqual([]);
	}
	interior.setOccupied(false);
	expect(interior.visible).toBe(false);
	expect(pane.material).toBe(glazing);
	expect(pane.castShadow).toBe(false);
});


test('the bay has one walkable oak surface clear of the exterior flags',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-0.78);
	grounds.updateMatrixWorld(true);
	for(const north of [2.3,3.4,4.36,4.64]) {
		const {x,z}=libraryPoint(axis+1.25,north);
		const down=new T.Raycaster(new T.Vector3(x,0.01,z),new T.Vector3(0,-1,0),0,0.02);
		expect(down.intersectObject(grounds,true)).toHaveLength(1);
		expect(interior.floorAt(x,z,0)).toBeCloseTo(0);
	}
	const outside=libraryPoint(axis+2.5,2.3);
	expect(interior.floorAt(outside.x,outside.z,0)).toBeUndefined();
});

function settleDoor(door:ReturnType<typeof hangDoor>) {
	for(let i=0;i<600;i++) if(!door.advance(1/60)) return;
	throw new Error('Door spring did not settle');
}

function openDoor(part:T.Object3D) {
	const door=part.userData.houseDoor;
	if(door && !door.ajar) {
		door.toggle();
		settleDoor(door);
	}
}

test('both passages under the stair balcony remain open with all door leaves shut',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	for(const north of [mainStair.screenDoor,10]) for(const y of [.25,1.6,2.1]) {
		const {x,z}=libraryPoint(mainStair.balconyEast+.72,north);
		const through=new T.Raycaster(new T.Vector3(x,y,z),new T.Vector3(0,0,-1),0,1.44);
		expect(through.intersectObject(grounds,true)).toHaveLength(0);
	}
	// From either side of the gallery there is uninterrupted plaster over the rail.
	for(const offset of [-.25,-.02,.02,.25]) {
		const {x,z}=libraryPoint(mainStair.balconyEast+offset,8.15);
		const above=new T.Raycaster(new T.Vector3(x,5.1,z),new T.Vector3(0,1,0));
		expect(above.intersectObject(grounds,true)[0]!.point.y).toBeCloseTo(wallPlate-.18);
	}
});

test('oak lining leaves the hall doors open through the full reveal',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-0.78);
	grounds.traverse(openDoor);
	grounds.updateMatrixWorld(true);
	for(const [east,north,direction,length] of [[mainStair.balconyEast+1.49,10,-1,1.98],[mainStair.balconyEast+1.49,mainStair.screenDoor,-1,1.98],[21,6,1,7]] as const) {
		for(const y of [0.25,1.55,2.1]) for(const offset of [-0.4,0,0.4]) {
			const {x,z}=libraryPoint(east,north+offset);
			const across=new T.Raycaster(new T.Vector3(x,y,z),new T.Vector3(0,0,direction),0,length);
			expect(across.intersectObject(grounds,true).map(hit=>hit.point)).toHaveLength(0);
		}
	}
});

test('the built shell leaves every internal doorway clear, including chimney breasts',()=>{
	const house=new T.Group();
	buildGardenEntrance(house,-0.78);
	house.traverse(openDoor);
	house.updateMatrixWorld(true);
	for(const [level,plan] of [groundFloor,firstFloor].entries()) {
		for(const {a,b,line,door,vertical} of partitions(plan)) {
			// Exterior yard doors have closed leaves.
			if(door===undefined || openCourt(a) || openCourt(b)) continue;
			const {x,z}=libraryPoint(vertical ? line : door,vertical ? door : line);
			for(const offset of [-0.38,0,0.38]) for(const height of [0.21,1.6,2.05]) {
				const origin=new T.Vector3(x+(vertical ? offset : -0.7),level*storey+height,z+(vertical ? -0.7 : offset));
				const ray=new T.Raycaster(origin,new T.Vector3(vertical ? 0 : 1,0,vertical ? 1 : 0),0,1.4);
				if(ray.intersectObject(house,true).length) throw Error('Obstructed doorway between '+a+' and '+b);
			}
		}
	}
});

test('the hall remains one full-height room up to the dining partition',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-0.78);
	grounds.updateMatrixWorld(true);
	const {x,z}=libraryPoint(axis+4,7.9);
	// Check across the whole extension, away from the doorway and above chairs.
	for(const height of [1.62,2.72,4.25]) {
		const sight=new T.Raycaster(new T.Vector3(x,height,z),new T.Vector3(0,0,1),0,eastWing-axis-4.3);
		expect(sight.intersectObject(grounds,true)).toHaveLength(0);
	}
	const up=new T.Raycaster(new T.Vector3(x,1.8,z+2.7),new T.Vector3(0,1,0));
	expect(up.intersectObject(grounds,true)[0]!.distance).toBeGreaterThan(3.7);
});

test('the forecourt library, stair and kitchen routes follow the ground plan',()=>{
	expect(roomAt(groundFloor,wingWidth/2,hallDepth+2)).toBe('Library');
	const links=partitions(groundFloor).filter(p=>p.door!==undefined);
	expect(links.filter(p=>p.a==='Drawing room' || p.b==='Drawing room')).toHaveLength(1);
	expect(roomAt(groundFloor,wingWidth/2,passage+1)).toBe('Library');
	for(const [a,b] of [['Drawing room','Stair'],['Library','Corridor'],['Hall','Dining room'],
		['Kitchen','Back stair'],['Back stair','Larders']] as const) {
		expect(links.some(p=>p.a===a && p.b===b || p.a===b && p.b===a)).toBe(true);
	}
});

test('the stair balcony looks over its whole screen into the hall, while the nursery and landing remain enclosed',()=>{
	const {interior}=buildGardenEntrance(new T.Group(),-0.78);
	interior.updateWorldMatrix(true,true);
	const stair=firstFloor.rooms.find(([name])=>name==='Stair')!;
	for(const [edge,side] of [[stair[3],1],[eastWing,-1]] as const) {
		for(const north of [gardenFront+.2,6,8,passage-.2]) {
			const {x,z}=libraryPoint(edge-side*.4,north);
			const across=new T.Raycaster(new T.Vector3(x,stairBalconyHeight+1.55,z),new T.Vector3(0,0,side),0,.8);
			if(edge===stair[3]) {
				expect(across.intersectObject(interior,true)).toHaveLength(0);
				// Both the iron rail and the stone-capped end parapets guard
				// this same walking level, not the first-floor corridor above.
				across.ray.origin.y=stairBalconyHeight+1.01;
			}
			expect(across.intersectObject(interior,true).length).toBeGreaterThan(0);
		}
	}
	const {x,z}=libraryPoint(eastWing-1,passage+0.4);
	const back=new T.Raycaster(new T.Vector3(x,storey+1.2,z),new T.Vector3(-1,0,0),0,0.8);
	expect(back.intersectObject(interior,true).length).toBeGreaterThan(0);
});

test('a cart can pass between the larder and the stores at courtyard level',()=>{
	const house=new T.Group();
	const {interior}=buildGardenEntrance(house,-0.78);
	house.updateMatrixWorld(true);
	for(const north of [26.36,27,27.64]) {
		const {x,z}=libraryPoint(49.7,north);
		for(const h of [0.05,0.31,0.73,1.57,1.98]) {
			const ray=new T.Raycaster(new T.Vector3(x,courtLevel+h,z),new T.Vector3(0,0,1),0,4.58);
			expect(ray.intersectObject(house,true).map(hit=>hit.point)).toHaveLength(0);
		}
		for(let d=0;d<4.3;d+=0.1) expect(interior.floorAt(x,z+d,courtLevel)).toBeCloseTo(courtLevel);
	}
});

test('the coal store opens onto the cartway and the boiler steps descend from the yard',()=>{
	const {interior}=buildGardenEntrance(new T.Group(),-0.78);
	const links=partitions(groundFloor).filter(run=>run.door!==undefined);
	expect(links.some(run=>run.a==='Cartway' && run.b==='Coal')).toBe(true);
	expect(links.some(run=>run.a==='Yard WC' && run.b==='Coal')).toBe(false);
	const {west,east,landing,drop,south,north}=cellarStair;
	let feet=courtLevel;
	for(const direction of [-1,1]) {
		for(let j=0;j<=100;j++) {
			const u=(direction===1 ? j : 100-j)/100;
			const point=libraryPoint(west+landing/2+u*(east-west-landing/2+0.18),(south+north)/2+0.33);
			const next=interior.floorAt(point.x,point.z,feet);
			if(next===undefined || Math.abs(next-feet)>0.2) throw Error('Broken cellar flight at '+u);
			feet=next;
		}
		expect(feet).toBeCloseTo(direction===1 ? courtLevel : courtLevel-drop);
	}
});

test('the back stair joins the servants’ passage and both ends of the raised first-floor corridor',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	const stops=[
		[53.16,14.35,backStair.loft],[53.16,13.22,(backStair.loft+storey)/2],
		[53.16,12.25,storey],[50.34,12.25,storey],[50.34,17,storey],
		[37,17,storey],[37,14.75,storey],[eastWing,14.75,storey],
		[eastWing-.26,14.75,storey+passageRise/2],[axis,14.75,storey+passageRise],
		[mainStair.balconyEast+.26,14.75,storey+passageRise/2],[11,14.75,storey],
	] as const;
	for(const route of [stops,[...stops].reverse()]) {
		let feet=route[0]![2];
		for(const [i,[e,n,height]] of route.entries()) {
			const [start,near]=route[Math.max(0,i-1)]!;
			const count=Math.max(1,Math.ceil(Math.hypot(e-start,n-near)/.05));
			for(let j=1;j<=count;j++) {
				const p=libraryPoint(start+(e-start)*j/count,near+(n-near)*j/count);
				const next=interior.floorAt(p.x,p.z,feet);
				if(next===undefined || Math.abs(next-feet)>.21) throw Error('Broken route at '+[p.x,p.z]);
				feet=next;
			}
			expect(feet).toBeCloseTo(height);
		}
	}
	for(const [e,n,height] of stops) {
		const {x,z}=libraryPoint(e,n);
		const clearance=new T.Raycaster(new T.Vector3(x,height+.01,z),new T.Vector3(0,1,0),0,1.87);
		expect(clearance.intersectObject(grounds,true)).toHaveLength(0);
	}
	const openings=partitions(firstFloor).filter(run=>run.door!==undefined);
	for(const [room] of serviceBedrooms) expect(openings.some(({a,b})=>
		(a===room && /passage|landing/i.test(b)) || (b===room && /passage|landing/i.test(a)))).toBe(true);
});

test('the back stair supports a walk from the service floor to the loft and down',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-0.78);
	grounds.updateMatrixWorld(true);
	// Across the flight the inward faces should share one continuous
	// soffit. The adjacent scullery roof used to cut across one side.
	for(const north of [15.9,16.1,16.4,16.6]) {
		const heights=[51.3,51.9,52.5,53.1,53.7].map(east=>{
			const {x,z}=libraryPoint(east,north);
			// Cast above the pitched string to sample the roof, not the stair underside.
			const ray=new T.Raycaster(new T.Vector3(x,backStair.loft,z),new T.Vector3(0,1,0),0,3);
			const hit=ray.intersectObject(grounds,true)[0];
			if(!hit) throw Error('Open ceiling over back stair at '+[east,north]);
			return hit.point.y;
		});
		expect(Math.max(...heights)-Math.min(...heights)).toBeLessThan(0.01);
	}
	const east=backStair.east-0.84;
	let feet=0;
	for(const direction of [-1,1]) {
		for(let j=0;j<=90;j++) {
			const north=backStair.south+1.1+0.05*(direction<0 ? 90-j : j);
			const {x,z}=libraryPoint(east,north);
			const next=interior.floorAt(x,z,feet);
			if(next===undefined || Math.abs(next-feet)>0.21) throw Error('Gap in back stair at '+north);
			feet=next;
			const clearance=new T.Raycaster(new T.Vector3(x,feet+0.3,z),new T.Vector3(0,1,0),0,1.7);
			if(clearance.intersectObject(grounds,true).length) throw Error('Low back stair soffit at '+north);
		}
		expect(feet).toBeCloseTo(direction<0 ? backStair.loft : 0);
	}
});

test('furnishings leave a clear approach from both sides of every connecting door',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-0.78);
	grounds.traverse(openDoor);
	grounds.updateMatrixWorld(true);
	const fittings=interior.children.filter(part=>part instanceof T.Group);
	for(const [level,plan] of occupiedFloors.entries()) {
		for(const [east,north] of plan.doors) {
			const {x,z}=libraryPoint(east,north);
			const vertical=partitions(plan).some(p=>p.vertical && p.line===east && p.door===north);
			for(const offset of [-0.48,-0.24,0,0.24,0.48]) {
				const start=new T.Vector3(x+(vertical ? offset : -0.86),floorBase(level),z+(vertical ? -0.86 : offset));
				const ray=new T.Raycaster(start,new T.Vector3(vertical ? 0 : 1,0,vertical ? 1 : 0),0,1.72);
				for(const height of [0.16,0.43,0.77,1.1,1.6,2.02]) {
					start.y=floorBase(level)+height;
					const hit=ray.intersectObjects(fittings,true)[0];
					if(hit) throw Error(hit.object.parent?.name+' obstructs '+[east,north,height]);
				}
			}
		}
	}
	// Include all of each room's instances, even those outside the
	// camera frustum. A displaced sink must not end up in the passage.
	for(const [name,w,s,e,n] of groundFloor.rooms) {
		if(w<hallWidth && !['Porch','Cloakroom','Lavatory','WC','Pantry'].includes(name)) continue;
		const room=interior.getObjectByName(name+' furnishings')!;
		const bounds=new T.Box3().setFromObject(room);
		const low=libraryPoint(w,s),high=libraryPoint(e,n);
		expect(bounds.isEmpty()).toBe(false);
		expect(bounds.min.x).toBeGreaterThanOrEqual(low.x-0.001);
		expect(bounds.min.z).toBeGreaterThanOrEqual(low.z-0.001);
		expect(bounds.max.x).toBeLessThanOrEqual(high.x+0.001);
		expect(bounds.max.z).toBeLessThanOrEqual(high.z+0.001);
	}
	const yard=interior.getObjectByName('Paved court furnishings')!;
	expect(new T.Box3().setFromObject(yard).min.y).toBeCloseTo(courtLevel,3);
});

test('each bed has two supported lamps with matching positions in the lighting bake',()=>{
	const {interior}=buildGardenEntrance(new T.Group(),-.78);
	const {fixtureData}=chamberLight(interior.windows);
	for(const [name,w,s,e,n] of [...firstFloor.rooms,...secondFloor.rooms]) {
		const atticBed=atticBeds.get(name);
		const base=atticBed ? attic.floor : storey;
		if(!atticBed && !['Guest room','East bedroom','Nursery'].includes(name)) continue;
		const room=interior.getObjectByName(name+' furnishings')!;
		const lamps=room.children.filter(p=>p.name===name+' bedside lamp');
		const beds=name==='Nursery' ? [2.2,5.9] : [atticBed?.x ?? (e-w)/2];
		expect(lamps).toHaveLength(2*beds.length);
		for(const x of beds) for(const side of [-1,1]) {
			const pair=lamps.filter(p=>{const dx=(-p.position.x-x)*side; return dx>.5 && dx<1.6;});
			expect(pair).toHaveLength(1);
			const lamp=pair[0]!;
			room.updateWorldMatrix(true,true);
			const at=room.localToWorld(lamp.position.clone());
			const support=new T.Raycaster(at.clone().add(new T.Vector3(0,.01,0)),new T.Vector3(0,-1,0),0,.02)
				.intersectObjects(room.children.filter(p=>p!==lamp),true)[0]!;
			expect(support.point.y).toBeCloseTo(at.y,2);
			expect(fixtureData.some((v,i)=>i%4===0 && Math.abs(v-(w-lamp.position.x))<.001 &&
				Math.abs(fixtureData[i+2]!-(s+lamp.position.z))<.001 &&
				fixtureData[i+1]!>base+lamp.position.y && fixtureData[i+1]!<base+lamp.position.y+.58)).toBe(true);
		}
	}
});

test('the brass hinge faces stand clear of the oak on every room door',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-.78);
	interior.setOccupied(true);
	grounds.updateMatrixWorld(true);
	let count=0;
	const seen=new Set<T.Object3D>();
	grounds.traverse(mesh=>{
		const door=mesh.userData.houseDoor;
		if(!door || door.study || seen.has(door.leaf)) return;
		const leaf:T.Object3D=door.leaf;
		seen.add(leaf);
		const run=door.latchPoint.clone().setY(0);
		if(Math.abs(run.length()-1.064)>.001) return;
		run.normalize();
		const normal=new T.Vector3(-run.z,0,run.x);
		const direction=run.clone().transformDirection(leaf.matrixWorld);
		for(const y of [.23,1.09,1.95]) {
			// Probe down the edge, clear of the barrel. Only one of the
			// two offsets intersects the stile, depending on the handing.
			const distances:number[]=[];
			for(const offset of [-.025,.025]) {
				const start=new T.Vector3(0,y,0).addScaledVector(run,-.01).addScaledVector(normal,offset);
				const ray=new T.Raycaster(leaf.localToWorld(start),direction,0,.011);
				for(const hit of ray.intersectObject(leaf,true)) distances.push(hit.distance);
			}
			expect(Math.min(...distances)).toBeCloseTo(.0092,5);
			count++;
		}
	});
	expect(count).toBeGreaterThan(30);
});

test('solid furniture stays behind the far face of shared room partitions',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-.78);
	const instance=new T.Matrix4(),bounds=new T.Box3();
	let corridorParts=0;
	for(const plan of occupiedFloors) {
		const walls=partitions(plan);
		for(const [name,w,s] of plan.rooms) {
			const room=grounds.getObjectByName(name+' furnishings');
			if(!room) continue;
			const adjoining=walls.filter(({a,b})=>(a===name || b===name) &&
				!(a==='Stair' && b==='Hall')); // Open stone arcade
			room.traverse(mesh=>{
				if(!(mesh instanceof T.InstancedMesh)) return;
				const materials=Array.isArray(mesh.material) ? mesh.material : [mesh.material];
				if(materials.every(m=>m.transparent)) return;
				if(name==='Corridor') corridorParts+=mesh.count;
				// Work in room space even for batches whose world transforms
				// are deferred until visible. Local X points west.
				const transform=new T.Matrix4();
				for(let part:T.Object3D=mesh;part!==room;part=part.parent!) {
					if(part.matrixAutoUpdate) part.updateMatrix();
					transform.premultiply(part.matrix);
				}
				const shape=mesh.geometry;
				if(!shape.boundingBox) shape.computeBoundingBox();
				for(let i=0;i<mesh.count;i++) {
					mesh.getMatrixAt(i,instance);
					bounds.copy(shape.boundingBox!).applyMatrix4(instance.premultiply(transform));
					for(const {vertical,line,low,high} of adjoining) {
						const min=vertical ? s+bounds.min.z : w-bounds.max.x;
						const max=vertical ? s+bounds.max.z : w-bounds.min.x;
						if(min>=high || max<=low) continue;
						const over=vertical ? (line===w ? bounds.max.x : w-bounds.min.x-line)
							: (line===s ? -bounds.min.z : s+bounds.max.z-line);
						if(over>partitionThickness/2+.0001)
							throw Error(name+' furniture crosses wall at '+line+' by '+(over-partitionThickness/2).toFixed(3)+' m');
					}
				}
			});
		}
	}
	expect(corridorParts).toBeGreaterThan(0);
});

test('the Great Hall rugs leave bare boards in front of the hearth',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	const hearth=new T.Box3().setFromObject(grounds.getObjectByName('Great Hall hearth')!);
	let rugs=0;
	grounds.traverse(mesh=>{
		if(mesh.name!=='Hall floor rug') return;
		rugs++;
		const bounds=new T.Box3().setFromObject(mesh);
		if(bounds.max.z<hearth.min.z || bounds.min.z>hearth.max.z) return;
		expect(bounds.max.x).toBeLessThanOrEqual(hearth.min.x-.5);
	});
	expect(rugs).toBe(2);
	const foot=hearth.getCenter(new T.Vector3());
	foot.x=hearth.min.x-.25;
	expect(interior.floorSurfaceAt(foot.x,foot.z,0)?.material).toBe('wood');
});

test('the visible house rugs select carpet footfalls only on their own floor',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	const rooms=new Set<string>();
	grounds.traverse(mesh=>{
		if(!mesh.name.endsWith(' floor rug')) return;
		rooms.add(mesh.parent!.name);
		for(const [u,v] of [[0,0],[.44,.44],[-.44,-.44]]) {
			const foot=mesh.localToWorld(new T.Vector3(u,.5,v));
			expect(interior.floorSurfaceAt(foot.x,foot.z,foot.y)?.material).toBe('fabric');
		}
	});
	expect(rooms.has('Drawing room furnishings')).toBe(true);
	expect(rooms.has('Stair furnishings')).toBe(true);
	// The west landing runner lies directly above bare library boards here.
	const p=libraryPoint(2,14);
	expect(interior.floorSurfaceAt(p.x,p.z,storey)?.material).toBe('fabric');
	expect(interior.floorSurfaceAt(p.x,p.z,0)?.material).toBe('wood');
});

test('bed linen and the wooden rail report their own contact sounds',()=>{
	const {interior}=buildGardenEntrance(new T.Group(),-.78);
	for(const [name,w,s,e,n] of firstFloor.rooms) {
		if(name!=='East bedroom' && name!=='Guest room') continue;
		const room=interior.getObjectByName(name+' furnishings')!;
		room.updateWorldMatrix(true,true);
		const x=-(e-w)/2,z=n-s-2.16;
		function touch(dx:number,y:number,dz:number,dir:T.Vector3) {
			const origin=room.localToWorld(new T.Vector3(x+dx,y,z+dz));
			const hit=new T.Raycaster(origin,dir.transformDirection(room.matrixWorld),0,1).intersectObject(room,true)[0]!;
			return (hit.object as T.Mesh<T.BufferGeometry,T.Material>).material.userData.contactMaterial;
		}
		for(const [dx,dz] of [[0,-.36],[.38,.72],[0,-.73]] as const)
			expect(touch(dx,1.32,dz,new T.Vector3(0,-1,0))).toBe('fabric');
		expect(touch(1.15,.57,0,new T.Vector3(-1,0,0))).toBe('fabric');
		expect(touch(1.15,.36,0,new T.Vector3(-1,0,0))).toBe('wood');
	}
});

test('bedrooms, reception rooms and service rooms have doors operable from either side',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-0.78);
	grounds.updateMatrixWorld(true);
	const rooms=['Guest room','Nursery','East bedroom','Kitchen','Store','Library','Drawing room',
		'Dining room','Servants’ hall','Cloakroom','Pantry','Scullery','Lavatory','Bath Room',...atticBeds.keys(),'Attic en suite'];
	for(const room of rooms) {
		const leaf=interior.children.find(part=>part.name.split(' / ').includes(room));
		if(!leaf) throw Error('Missing door for '+room);
		const door=leaf.children[0]!.userData.houseDoor;
		expect(door.ajar).toBe(false);
		door.toggle();
		settleDoor(door);
		expect(Math.abs(leaf.rotation.y)).toBeCloseTo(Math.PI/2);
		door.toggle();
		settleDoor(door);
		expect(leaf.rotation.y).toBeCloseTo(0);
	}
});

test('the first-floor east forecourt bedroom has a side light and a private washroom',()=>{
	const {interior}=buildGardenEntrance(new T.Group(),-.78);
	for(const [room,side] of [['East bedroom',1],['Bedroom washroom',-1]] as const) {
		const openings=interior.windows.get(room)!;
		expect(openings).toHaveLength(1);
		expect(openings[0]![5]).toBe(0);
		expect(openings[0]![6]).toBe(side);
	}
	const doors=partitions(firstFloor).filter(run=>run.door!==undefined);
	const neighbours=(room:string)=>doors.filter(run=>run.a===room || run.b===room)
		.map(run=>run.a===room ? run.b : run.a).sort();
	expect(neighbours('East bedroom')).toEqual(['Bedroom lobby','Bedroom washroom']);
	expect(neighbours('Bedroom washroom')).toEqual(['East bedroom']);
});

test('open privacy doors leave clear passage beside the brass knobs',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-0.78);
	grounds.traverse(openDoor);
	grounds.updateMatrixWorld(true);
	for(const [level,plan] of [groundFloor,firstFloor].entries()) {
		for(const {a,b,line,door,vertical} of partitions(plan)) {
			if(door===undefined || !(level ? [a,b].some(name=>['Guest room','East bedroom','Nursery'].includes(name)) :
				a==='Lavatory'||b==='Lavatory')) continue;
			const {x,z}=libraryPoint(vertical ? line : door,vertical ? door : line);
			for(const offset of [-0.41,0,0.41]) {
				const origin=new T.Vector3(x+(vertical ? offset : -1.14),level*storey+1.023,z+(vertical ? -1.14 : offset));
				const ray=new T.Raycaster(origin,new T.Vector3(vertical ? 0 : 1,0,vertical ? 1 : 0),0,2.28);
				if(ray.intersectObject(interior,true).length) throw Error('Blocked door between '+a+' and '+b+' at '+offset);
			}
		}
	}
});

test('hanging counterpane triangles clear both mattress and bedstead',()=>{
	const cloth=counterpane(),indices=cloth.getIndex()!,points=cloth.getAttribute('position');
	for(const width of [1.04,1.65]) {
		const frame=new T.Box3(new T.Vector3(-width/2,0.25,-1.05),new T.Vector3(width/2,0.69,1.05));
		const scale=new T.Vector3(width*1.245,1,1.91),centre=new T.Vector3(0,0.726,-0.26);
		const vertex=(i:number)=>new T.Vector3().fromBufferAttribute(points,indices.getX(i)).multiply(scale).add(centre);
		for(let i=0;i<indices.count;i+=3) {
			if(frame.intersectsTriangle(new T.Triangle(vertex(i),vertex(i+1),vertex(i+2))))
				throw Error('Counterpane intersects bed at triangle '+i/3+' for width '+width);
		}
	}
	cloth.dispose();
});

test('the stable wicket opens from either side and clears the path into the yard',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	const {x,z}=libraryPoint(hallWidth,yardGate.south+.63);
	for(const side of [-1,1]) {
		const ray=new T.Raycaster(new T.Vector3(x,.4,z+side*.85),new T.Vector3(0,0,-side),0,1.7);
		const door:HouseDoor=ray.intersectObject(grounds,true)[0]!.object.userData.houseDoor;
		expect(door).toBeDefined();
		expect(door.blocks(x,courtLevel,z)).toBe(true);
		expect(door.toggle()).toBe(true);
		settleDoor(door);
		grounds.updateMatrixWorld(true);
		expect(ray.intersectObject(grounds,true)).toHaveLength(0);
		for(let step=-8;step<=8;step++) expect(door.blocks(x,courtLevel,z+side*step*.1)).toBe(false);
		expect(door.toggle()).toBe(false);
		settleDoor(door);
		grounds.updateMatrixWorld(true);
		expect(door.blocks(x,courtLevel,z)).toBe(true);
	}
});

test('the pump yard and boarded wicket screen service traffic from the forecourt',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-0.78);
	grounds.updateMatrixWorld(true);
	for(const north of [gableFront+0.24,25.4,yardGate.south+0.63]) {
		const {x,z}=libraryPoint(hallWidth-0.64,north);
		const ray=new T.Raycaster(new T.Vector3(x,1.28,z),new T.Vector3(0,0,1),0,0.98);
		expect(ray.intersectObject(grounds,true).length).toBeGreaterThan(0);
	}
});

test('each principal entrance has a boot scraper fixed to the side of its exterior landing',()=>{
	const grounds=new T.Group();
	buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	const scrapers=grounds.getObjectsByProperty('name','Boot scraper');
	expect(scrapers).toHaveLength(2);
	for(const [east,north,outward,depth] of [[axis,porch.north,1,.825],[mainStair.gardenDoor,gardenFront,-1,.94]] as const) {
		const threshold=libraryPoint(east,north);
		const blade=scrapers.find(part=>Math.abs(part.getWorldPosition(new T.Vector3()).x-threshold.x)<depth)!;
		const bounds=new T.Box3().setFromObject(blade);
		for(const x of [bounds.min.x,bounds.max.x]) {
			expect(outward*(x-threshold.x)).toBeGreaterThan(0);
			expect(outward*(x-threshold.x)).toBeLessThan(depth);
		}
		for(const z of [bounds.min.z,bounds.max.z]) {
			expect(Math.abs(z-threshold.z)).toBeGreaterThan(1);
			expect(Math.abs(z-threshold.z)).toBeLessThan(1.18);
		}
		expect(bounds.min.y).toBeLessThan(0);
		expect(bounds.max.y).toBeGreaterThan(.15);
	}
});

test('the service WC has drawn blinds on both forecourt windows and a cistern on the solid east partition',()=>{
	const house=new T.Group();
	const {interior}=buildGardenEntrance(house,-0.78);
	house.updateMatrixWorld(true);
	function sightline(east:number,north:number,dx:number,dz:number) {
		const {x,z}=libraryPoint(east,north);
		const ray=new T.Raycaster(new T.Vector3(x,1.83,z),new T.Vector3(dx,0,dz),0,1);
		return ray.intersectObject(house,true);
	}
	// Sample clear of the mullions. The cloth must intercept the ray
	// before it reaches the glazing, even in the deeper northern reveal.
	for(const [east,north,dx,dz,glass] of [
		[eastWing+1,21.13,0,-1,0.76],
		[eastWing+1.47,gableFront-1,1,0,0.44],
	] as const) {
		const hits=sightline(east,north,dx,dz);
		expect(hits[0]!.distance).toBeLessThan(glass-0.03);
		expect(hits[0]!.distance).toBeGreaterThan(glass-0.08);
		const blind=hits[0]!.object.parent!;
		expect(blind.name).toBe('WC roller blind');
		const openings=interior.windows.get('WC')!;
		expect(openings.map(w=>interior.curtainOpenings.get(w))).toEqual([0,0]);
		expect(blind.userData.operate()(20)).toBe(false);
		house.updateMatrixWorld(true);
		expect(openings.filter(w=>interior.curtainOpenings.get(w)!>.9)).toHaveLength(1);
		const visiblePane=()=>sightline(east,north,dx,dz).find(hit=>{
			for(let part:T.Object3D|null=hit.object;part;part=part.parent) if(!part.visible) return false;
			return true;
		})!.object as T.Mesh<T.BufferGeometry,T.MeshPhysicalMaterial>;
		for(const near of [false,true]) {
			interior.showCasements(near);
			expect(visiblePane().material.transmission).toBe(.96);
			expect(visiblePane().material.customProgramCacheKey()).toContain('rolled-privacy-glass');
		}
		interior.showCasements(false);
		expect(blind.userData.operate()(20)).toBe(false);
		house.updateMatrixWorld(true);
		expect(sightline(east,north,dx,dz)[0]!.object.parent).toBe(blind);
	}
	const cistern=sightline(29.13,gableFront-1.32,0,1);
	expect(cistern[0]!.object.parent?.name).toBe('WC furnishings');
	expect(cistern.some(hit=>hit.object.parent?.name==='Hall and landing')).toBe(true);
});

test('the back handrail covers every turned baluster up to the loft',()=>{
	const house=new T.Group();
	const {interior}=buildGardenEntrance(house,-0.78);
	house.updateMatrixWorld(true);
	const {south,east,loft,steps,going}=backStair;
	for(let i=1;i<steps-1;i++) for(const offset of [0.5,0.94]) {
		const run=i-1+offset;
		const {x,z}=libraryPoint(east-1.37,south+1.68+run*going);
		const joint=loft+0.92-run*loft/steps;
		// The exposed string must carry every tread, even between posts.
		const side=new T.Raycaster(new T.Vector3(x,joint-1.14,z-0.18),new T.Vector3(0,0,1),0,0.18);
		expect(side.intersectObject(interior,true).length).toBeGreaterThan(0);
		const ray=new T.Raycaster(new T.Vector3(x,joint+0.16,z),new T.Vector3(0,-1,0),0,0.3);
		const hit=ray.intersectObject(interior,true)[0]!;
		expect(hit.point.y-joint).toBeGreaterThan(0.035);
		expect(hit.point.y-joint).toBeLessThan(0.055);
	}
});

test('the scullery board drains over the inside of the ceramic rim',()=>{
	const house=new T.Group();
	const {interior}=buildGardenEntrance(house,-0.78);
	house.updateMatrixWorld(true);
	const fittings=interior.getObjectByName('Scullery furnishings')!;
	function surface(east:number) {
		const {x,z}=libraryPoint(east,18.07);
		const ray=new T.Raycaster(new T.Vector3(x,1.4,z),new T.Vector3(0,-1,0),0,1.5);
		return ray.intersectObject(fittings,true).map(hit=>hit.point.y);
	}
	const [lip,bowl]=surface(38.87);
	expect(bowl).toBeCloseTo(0.81);
	expect(lip).toBeGreaterThan(0.948);
	expect(surface(39.64)[0]!).toBeGreaterThan(lip!);
});

test('the fitted range swings into the kitchen and the nursery engine returns to its track start',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-0.78);
	grounds.updateMatrixWorld(true);
	// The two joined service roofs carry their gutters outside the
	// scullery return, never below the kitchen's plaster ceiling.
	for(const [east,north] of [[49.718,17.93],[48.31,18.282]] as const) {
		const {x,z}=libraryPoint(east,north);
		const ray=new T.Raycaster(new T.Vector3(x,2.75,z),new T.Vector3(0,1,0));
		expect(ray.intersectObject(grounds,true)[0]!.point.y).toBeCloseTo(2.935);
	}
	const doors=interior.getObjectsByProperty('name','Range door');
	expect(doors).toHaveLength(3);
	for(const item of [...doors,interior.getObjectByName('Nursery locomotive')!]) {
		const start=item.position.clone(),yaw=item.rotation.y;
		const run=()=>{
			const advance=item.userData.operate();
			for(let frame=0;frame<150;frame++) if(!advance(1/60)) return;
			throw new Error(item.name+' failed to settle');
		};
		run();
		if(doors.includes(item)) expect(yaw-item.rotation.y).toBeCloseTo(1.52);
		else expect(item.position.x-start.x).toBeCloseTo(1.34);
		run();
		expect(item.position.distanceTo(start)).toBeCloseTo(0);
		expect(item.rotation.y).toBeCloseTo(yaw);
	}
});

test('registered house windows have operable dressings and the reception rooms have distinct textiles',()=>{
	const {interior}=buildGardenEntrance(new T.Group(),-.78);
	const materials=new Map<string,T.MeshPhysicalMaterial>();
	for(const dressing of interior.children) {
		const pair=dressing.getObjectByName('Window curtains');
		if(pair) materials.set(dressing.userData.furnishedChamber,(pair.children[0] as T.Mesh<T.BufferGeometry,T.MeshPhysicalMaterial>).material);
	}
	for(const [room,openings] of interior.windows) {
		if(room==='Study') continue; // The study builds its own paired curtains.
		for(const window of openings) expect(interior.curtainOpenings.has(window)).toBe(true);
	}
	const reception=['Drawing room','Dining room','Library'].map(room=>materials.get(room)!);
	expect(new Set(reception.map(m=>m.name)).size).toBe(3);
	expect(new Set(reception.map(m=>m.color.getHex())).size).toBe(3);
});

test('either curtain panel draws its pair across the glass and updates just that window in the light atlas',()=>{
	const scene=new T.Group();
	const {interior}=buildGardenEntrance(scene,-.78);
	const lighting=chamberLight(interior.windows);
	interior.curtainLighting.update=lighting.setOpening;
	const fabric=scene.getObjectByName('Window curtains')!;
	const [left,right]=fabric.children as T.Mesh[];
	const gap=()=>right!.position.x-right!.scale.x/2-left!.position.x-left!.scale.x/2;
	const initial=gap();
	const advance=fabric.userData.operate();
	expect(advance(.4)).toBe(true);
	expect(gap()).toBeGreaterThan(0);
	expect(gap()).toBeLessThan(initial);
	const before=new Map(interior.curtainOpenings);
	expect(advance(20)).toBe(false);
	expect(gap()).toBeCloseTo(0);
	const changed=[...before].filter(([window,value])=>interior.curtainOpenings.get(window)!==value);
	expect(changed).toHaveLength(1);
	const window=changed[0]![0];
	expect(interior.curtainOpenings.get(window)).toBe(0);
	const records=lighting.texture.updateRanges.map(({start})=>start+3);
	expect(records.length).toBeGreaterThan(0);
	expect(records.filter(i=>lighting.texture.image.data![i]===0).length).toBeGreaterThanOrEqual(2);
	expect(fabric.userData.operate()(20)).toBe(false);
	expect(gap()).toBeCloseTo(initial);
	expect(records.every(i=>Math.abs(lighting.texture.image.data![i]!)>0)).toBe(true);
});

test('each strike lip faces the approaching leaf and meets the sloped face of its latch',()=>{
	const world=new T.Group();
	buildGardenEntrance(world,-.78);
	const study=new T.Scene(),texture=new T.CanvasTexture();
	const shop=createSceneWorkshop(study,texture,texture,texture);
	shop.surface=(width,height)=>({width,height,texture,redraw(){}});
	buildArchitecture(shop,texture,[]);
	placeAroundStudy(world);
	world.add(study);
	world.updateMatrixWorld(true);
	const bolts:T.Mesh[]=[];
	const keepers:T.Object3D[]=[];
	world.traverse(part=>{
		if(part.name==='Spring latch bolt' && part instanceof T.Mesh) bolts.push(part);
		if(part.name==='Latch strike') keepers.push(part);
	});
	expect(bolts.length).toBeGreaterThan(20);
	expect(keepers.length).toBe(bolts.length);
	for(const bolt of bolts) {
		const closed=bolt.getWorldPosition(new T.Vector3());
		const matches=keepers.filter(k=>k.getWorldPosition(new T.Vector3()).distanceTo(closed)<.001);
		expect(matches).toHaveLength(1);
		const keeper=matches[0]!;
		const lip=keeper.getObjectByName('Strike lip') as T.Mesh;
		const positions=bolt.geometry.getAttribute('position');
		const section=Array.from({length:positions.count},(_,i)=>keeper.worldToLocal(
			bolt.localToWorld(new T.Vector3().fromBufferAttribute(positions,i))));
		const door:HouseDoor=bolt.userData.houseDoor;
		door.toggle();
		door.advance(.03);
		const approach=Math.sign(keeper.worldToLocal(bolt.getWorldPosition(new T.Vector3())).z);
		const vertices=lip.geometry.getAttribute('position');
		const reach=Math.max(...Array.from({length:vertices.count},(_,i)=>approach*keeper.worldToLocal(
			lip.localToWorld(new T.Vector3().fromBufferAttribute(vertices,i))).z));
		expect(reach).toBeGreaterThan(.05);
		// The nose projects furthest on the trailing side. The leading edge
		// hits brass on its slope so continued closure pushes the bolt inward.
		const nose=(sign:number)=>Math.max(...section.filter(p=>sign*p.z>.005).map(p=>p.x));
		expect(nose(approach)-nose(-approach)).toBeGreaterThan(.008);
		const normals=bolt.geometry.getAttribute('normal');
		const bevel=Array.from({length:normals.count},(_,i)=>new T.Vector3().fromBufferAttribute(normals,i))
			.find(n=>n.x>.25 && Math.abs(n.z)>.25)!;
		door.advance(2);
		door.toggle();
		let compression=0;
		for(let i=0;i<480;i++) {
			const moving=door.advance(1/240);
			const toStrike=keeper.getWorldPosition(new T.Vector3()).sub(bolt.getWorldPosition(new T.Vector3()));
			if(toStrike.length()>.08) {
				expect(bolt.position.x).toBeCloseTo(0,6);
				expect(bevel.clone().transformDirection(bolt.matrixWorld).dot(toStrike.normalize())).toBeGreaterThan(0);
			}
			compression=Math.max(compression,-bolt.position.x);
			if(!moving) break;
		}
		expect(compression).toBeGreaterThan(.005);
		expect(bolt.position.x).toBeCloseTo(0,6);
	}
});

test('a passage door carries its spring bolt past the strike on the fixed jamb',()=>{
	const group=new T.Group();
	const {interior}=buildGardenEntrance(group,-.78);
	const leaf=interior.getObjectByName('Landing / Lavatory')!;
	const bolt=leaf.getObjectByName('Spring latch bolt')!;
	const closed=bolt.getWorldPosition(new T.Vector3());
	const strikes=interior.children.filter(child=>child.name==='Latch strike');
	const keeper=strikes.find(child=>child.getWorldPosition(new T.Vector3()).distanceTo(closed)<.025)!;
	expect(keeper).toBeDefined();
	const strike=keeper.getWorldPosition(new T.Vector3());
	const door=bolt.userData.houseDoor;
	door.toggle();
	door.advance(.02);
	expect(bolt.position.x).toBeLessThan(0);
	door.advance(1);
	expect(bolt.getWorldPosition(new T.Vector3()).distanceTo(strike)).toBeGreaterThan(1);
	expect(keeper.getWorldPosition(new T.Vector3())).toEqual(strike);
	door.toggle();
	door.advance(1);
	expect(bolt.getWorldPosition(new T.Vector3()).distanceTo(closed)).toBeCloseTo(0);
});

test('door audio uses hinge inertia and a frame-rate independent impact speed',()=>{
	const width=.9, light=oakLeafMass(width,2,.03);
	const thin=doorMechanics(width,light), heavy=doorMechanics(width,2*light);
	expect(heavy.impactEnergy(1.2)).toBeCloseTo(2*thin.impactEnergy(1.2));
	expect(heavy.frequencyRatio/thin.frequencyRatio).toBeCloseTo(1/Math.sqrt(2));
	function seatSpeed(dt:number) {
		const door=hangDoor(new T.Group(),width,0,Math.PI/2,light);
		door.toggle(); door.advance(5); door.toggle();
		let strike=0;
		while(door.advance(dt,(speed,event)=>{if(event==='seat') strike=speed;})) {}
		return strike;
	}
	expect(seatSpeed(1/30)).toBeGreaterThan(0);
	expect(seatSpeed(1/30)).toBeCloseTo(seatSpeed(1/144),4);
});

test('door audio follows a fresh opening pace through the whole swing',()=>{
	const leaf=new T.Group(), door=hangDoor(leaf,.9,0,Math.PI/2,45);
	const random=jest.spyOn(Math,'random');
	try {
		for(const [draw,time] of [[0,.19],[.999,.55]] as const) {
			random.mockReturnValue(draw);
			door.toggle();
			for(let i=0;i<10;i++) door.advance(time/10);
			expect(leaf.rotation.y/(Math.PI/2)).toBeCloseTo(.9,2);
			door.advance(3);
			door.toggle();
			settleDoor(door);
		}
		expect(random).toHaveBeenCalledTimes(2);
	} finally {
		random.mockRestore();
	}
});

test('door audio follows hinge motion and contacts the keeper only at the frame',()=>{
	const door=hangDoor(new T.Group(),.9,0,Math.PI/2,45);
	const contacts:string[]=[];
	let lastSpeed=0;
	const listen=(speed:number,event?:string)=>{
		lastSpeed=speed;
		if(event) contacts.push(event);
	};
	door.toggle();
	door.advance(.08,listen);
	expect(lastSpeed).toBeGreaterThan(0);
	door.toggle();
	door.advance(.03,listen);
	door.toggle();
	door.advance(3,listen);
	expect(lastSpeed).toBe(0);
	expect(contacts).toEqual(['release']);
	door.toggle();
	for(let i=0;i<90;i++) door.advance(1/60,listen);
	expect(contacts).toEqual(['release','seat']);
	expect(lastSpeed).toBe(0);
});

test('bedroom door panels and pulls have distinct contact surfaces and return square to the frame',()=>{
	const group=new T.Group();
	const {interior}=buildGardenEntrance(group,-.78);
	group.updateMatrixWorld(true);
	const leaf=interior.children.find(p=>p.name.includes('East bedroom') && p.getObjectByName('Spring latch bolt'))!;
	const bolt=leaf.getObjectByName('Spring latch bolt')!;
	const edge=bolt.parent!;
	const along=new T.Vector3(1,0,0).applyQuaternion(edge.quaternion);
	const normal=new T.Vector3(-along.z,0,along.x);
	const closed=leaf.quaternion.clone();
	const strike=edge.getWorldPosition(new T.Vector3());
	const door=bolt.userData.houseDoor;
	for(const [u,y,expected] of [[.30,1.07,'wood'],[.986,1.021,'metal']] as const) {
		const start=edge.position.clone().addScaledVector(along,u-1.064).addScaledVector(normal,.2);
		start.y=y;
		leaf.localToWorld(start);
		const direction=normal.clone().negate().transformDirection(leaf.matrixWorld);
		const hit=new T.Raycaster(start,direction).intersectObject(leaf,true)[0]!;
		expect((hit.object as T.Mesh<T.BufferGeometry,T.Material>).material.userData.contactMaterial).toBe(expected);
	}
	door.toggle();
	door.advance(.12);
	door.toggle();
	for(let i=0;i<90;i++) door.advance(1/60);
	expect(leaf.quaternion.angleTo(closed)).toBe(0);
	expect(edge.getWorldPosition(new T.Vector3()).distanceTo(strike)).toBeLessThan(1e-8);
});

test('the lavatory opens off the public corridor before the closed pantry lobby door',()=>{
	const grounds=new T.Group();
	const {interior}=buildGardenEntrance(grounds,-.78);
	grounds.updateMatrixWorld(true);
	expect(interior.getObjectByName('Corridor / Lavatory')).toBeDefined();
	expect(interior.getObjectByName('Pantry lobby / Pantry')).toBeDefined();
	const leaf=interior.getObjectByName('Corridor / Pantry lobby')!;
	const door=leaf.children[0]!.userData.houseDoor;
	const point=libraryPoint(pantryScreen,(passage+hallDepth)/2);
	const look=new T.Raycaster(new T.Vector3(point.x,1.6,point.z-.7),new T.Vector3(0,0,1),0,1.4);
	for(const closed of [true,false,true]) {
		expect(door.blocks(point.x,0,point.z)).toBe(closed);
		expect(look.intersectObject(interior,true).length>0).toBe(closed);
		expect(door.ajar).toBe(!closed);
		door.toggle();
		settleDoor(door);
		grounds.updateMatrixWorld(true);
	}
});

test('the finished corridor wall meets both sides of the pantry screen',()=>{
	const {interior}=buildGardenEntrance(new T.Group(),-.78);
	interior.updateWorldMatrix(true,true);
	const east=groundFloor.rooms.find(([name])=>name==='Pantry')![1];
	const ray=new T.Raycaster();
	for(const [height,depth] of [[1.6,.14],[.86,.14],[.115,.204]] as const) {
		for(const offset of [-.18,-.14,.14,.18]) {
			const origin=interior.localToWorld(new T.Vector3(-east-offset,height,hallDepth-.4));
			ray.set(origin,new T.Vector3(0,0,1).transformDirection(interior.matrixWorld));
			ray.far=.4;
			expect(ray.intersectObjects(interior.children,false)[0]?.distance).toBeCloseTo(.4-depth/2,4);
		}
	}
});

test('touching exposed plaster on each storey and its adjoining woodwork selects the surface hit',()=>{
	const {interior}=buildGardenEntrance(new T.Group(),-.78);
	interior.updateWorldMatrix(true,true);
	function finishAt(x:number,y:number,z:number,dx:number,dz:number) {
		const origin=interior.localToWorld(new T.Vector3(x,y,z));
		const direction=new T.Vector3(dx,0,dz).transformDirection(interior.matrixWorld);
		const hit=new T.Raycaster(origin,direction,0,1).intersectObjects(interior.children,false)[0]!;
		return (hit.object as T.Mesh<T.BufferGeometry,T.Material>).material.userData.contactMaterial;
	}
	const pantry=groundFloor.rooms.find(([name])=>name==='Pantry')![1];
	expect(finishAt(-pantry-.24,1.6,hallDepth+.4,0,-1)).toBe('plaster');
	expect(finishAt(-pantry-.24,.86,hallDepth+.4,0,-1)).toBe('wood');
	const gallery=(passage+gardenFront)/2;
	expect(finishAt(-eastWing+.4,storey+1.6,gallery,-1,0)).toBe('plaster');
	expect(finishAt(-eastWing+.4,storey+.861,gallery,-1,0)).toBe('wood');
	// The guest-room picture rail bridges the door head on both faces.
	for(const side of [-1,1]) expect(finishAt(-5,storey+2.47,hallDepth+side*.25,0,-side)).toBe('wood');
	expect(finishAt(-tower.east,attic.floor+1.6,attic.north,1,0)).toBe('plaster');
	expect(finishAt(-tower.east,attic.floor+.5,attic.north-.3,1,0)).toBe('wood');
});

test('both boot press pulls open the picked leaf and the meeting stiles reseat',()=>{
	const wood=new T.MeshStandardMaterial(),brass=new T.MeshStandardMaterial();
	const press=bootPress(1.04,{oak:wood,joinery:wood,timber:wood,edge:wood,brass},new T.BoxGeometry(),turnedDoorKnob());
	const ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,0,1),0,2);
	const pick=(x:number)=>{
		press.updateMatrixWorld(true);
		ray.ray.origin.set(x,1.025,-1);
		return ray.intersectObject(press,true)[0]!.object;
	};
	const leaves=[-1,1].map(side=>pick(side*.064).parent!);
	expect(new Set(leaves).size).toBe(2);
	for(const leaf of leaves) {
		expect(leaf.name).toBe('Under-stair press');
		for(const open of [true,false]) {
			const advance=leaf.userData.operate();
			for(let i=0;i<240;i++) advance(1/60);
			expect(Math.abs(leaf.rotation.y)).toBeCloseTo(open ? 1.52 : 0);
			expect(pick(Math.sign(leaf.position.x)*.064).parent===leaf).toBe(!open);
		}
	}
	// On each side of the narrow meeting gap there must be timber.
	expect(pick(-.003).parent).toBe(leaves[0]);
	expect(pick(.003).parent).toBe(leaves[1]);
});

test('cupboard hinges squeak at the pivot during both swings and fall silent at rest',()=>{
	const panel=new T.Group();
	panel.position.set(3,1,-2);
	hingePanel(panel,-1.5,{width:0.5,mass:oakLeafMass(0.5,0.8,0.028),pivotHeight:0.4,material:'timber'});
	const swings:boolean[]=[];
	const speeds:number[]=[];
	const sound:HingeSound=(leaf,position,speed,opening,mass,kind,material)=>{
		expect([kind,material]).toEqual(['cupboard','timber']);
		expect(leaf).toBe(panel);
		expect(position.toArray()).toEqual([3,1.4,-2]);
		expect(mass).toBeCloseTo(7.56);
		speeds.push(speed);
		if (speed>0) swings.push(opening);
	};
	for (const opening of [true,false]) {
		const step=panel.userData.operate(undefined,undefined,sound);
		while (step(1/60)) { /* advance to rest */ }
		expect(swings.length).toBeGreaterThan(1);
		expect(swings.every(direction=>direction===opening)).toBe(true);
		expect(speeds.at(-1)).toBe(0);
		const count=speeds.length;
		step(1/60);
		expect(speeds).toHaveLength(count);
		swings.length=0;
	}
});

test('a glazed casement sings above a timber hinge, with a lower pitch on the heavier sash',()=>{
	for(const opening of [false,true]) {
		const pitch=(leaf:'door'|'cupboard'|'window',mass:number)=>hingePitch(leaf,mass,4,opening);
		expect(pitch('window',6)).toBeGreaterThan(pitch('window',15));
		expect(pitch('window',15)).toBeGreaterThan(pitch('cupboard',15));
		expect(pitch('cupboard',15)).toBeGreaterThan(pitch('door',45));
	}
});

test('opposite-handed study casements report their own hinge through a complete swing',()=>{
	const texture=new T.Texture();
	const workshop=createSceneWorkshop(new T.Scene(),texture,texture,texture);
	const sash=buildSashWindow(workshop,[],studyWindows[0]);
	for(const leaf of sash.lights.slice(0,2)) {
		const pivot=leaf.hinge.localToWorld(new T.Vector3(0,leaf.height/2,0));
		for(const opening of [true,false]) {
			leaf.toggle();
			const speeds:number[]=[];
			for(let i=0;i<120;i++) sash.advance(1/60,(_key,point,speed,isOpening,mass,kind,material)=>{
				expect(kind).toBe('window');
				expect(material).toBe('glazed');
				expect(point.distanceTo(pivot)).toBeLessThan(1e-6);
				expect(mass).toBeGreaterThan(0);
				if(speed>0) expect(isOpening).toBe(opening);
				speeds.push(speed);
			});
			expect(Math.max(...speeds)).toBeGreaterThan(1);
			expect(speeds.at(-1)).toBe(0);
			expect(speeds.length).toBeLessThan(120);
		}
	}
});

test('hinge wear belongs to the installed leaf across reconstructions',()=>{
	const left={x:-2.3,y:1.4,z:4.7}, right={...left,x:-1.4};
	const initial=hingeProfile('door',left);
	expect(hingeProfile('door',right).squeakGain).not.toBe(initial.squeakGain);
	expect(hingeProfile('door',{...left,z:left.z+1e-10})).toEqual(initial);
	const gains=Array.from({length:40},(_,x)=>hingeProfile('door',{...left,x}).squeakGain);
	expect(Math.min(...gains)).toBeLessThan(.01);
	expect(Math.max(...gains)).toBeGreaterThan(.8);
});

test('a study cabinet pin can squeak over the rubbing of a light oak leaf',()=>{
	const mass=oakLeafMass(campaignBay.width/2-.004,campaignBay.height-.005,.018);
	const profile={...hingeRadiation('timber'),squeakGain:.17};
	const gain=hingeGains('cupboard',mass,8,profile);
	expect(gain.squeak).toBeGreaterThan(gain.friction);
	expect(hingeGains('cupboard',mass,0,profile).squeak).toBe(0);
	expect(hingeGains('cupboard',mass,8,{...profile,squeakGain:0}).squeak).toBe(0);
	expect(hingeGains('cupboard',mass,4,profile).squeak).toBeLessThan(gain.squeak);
	expect(hingeGains('cupboard',2*mass,8,profile).squeak).toBeGreaterThan(gain.squeak);
	for(const kind of ['door','window'] as const) {
		const other=hingeGains(kind,mass,8,profile);
		expect(other.friction).toBeCloseTo(gain.friction);
		expect(other.squeak).toBeCloseTo(other.friction*profile.squeakGain);
	}
});

test('the mounting voices the squeak independently of installed wear and leaf mass',()=>{
	const timber=hingeRadiation('timber'),glazing=hingeRadiation('glazed'),iron=hingeRadiation('iron');
	expect(timber.highShelfDb).toBeLessThan(0);
	expect(glazing.highShelfDb).toBeGreaterThan(timber.highShelfDb);
	expect(iron.amplitude).toBeGreaterThan(timber.amplitude);
	expect(hingePitch('cupboard',3,1,true,'glazed')).toBeGreaterThan(hingePitch('cupboard',3,1,true,'timber'));
});
