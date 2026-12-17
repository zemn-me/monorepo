import { buildBureauLight } from './bureau-light.js';
import { buildReadingLights } from './reading-lights.js';
import { buildCampaignStacks, campaignBay, reachableBays } from './bookcase-joinery.js';
import { hangCurtains } from './curtains.js';
import { fitRegisterCabinet } from './register-cabinet.js';
import { hangWallArt } from './wall-art.js';
import { buildHeatPump } from './heat-pump.js';
import { createSillRain } from './sill-rain.js';
import { expect, test } from '@jest/globals';
import * as T from 'three';
import { createSceneWorkshop } from './scene-workshop.js';
import { buildSashWindow } from './sash-window.js';
import { bureauX, chimneyBreast, shell, studyWindows } from './room-dimensions.js';
import { buildHearth } from './hearth.js';
import { buildArchitecture } from './architecture.js';
import { buildGardenEntrance } from './garden-entrance.js';

function house() {
	const scene = new T.Scene(),
		floor = new T.Texture();
	const workshop = createSceneWorkshop(
		scene,
		new T.Texture(),
		new T.Texture(),
		new T.Texture()
	);
	buildArchitecture(workshop, floor, []);
	buildHearth(workshop);
	workshop.finishStaticMeshes();
	const exterior = new T.Group();
	scene.add(exterior);
	buildGardenEntrance(exterior, -0.78);
	scene.updateMatrixWorld(true);
	return scene;
}

// Compare the nearest two front-facing surfaces, so an internal butt joint
// never counts as a visible depth conflict. Offset the grid from mesh edges.
test('the room shell and garden entrance present a single surface to the viewer', () => {
	const scene = house();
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
		const [a, b] = ray.intersectObjects(meshes, false);
		if (
			a &&
			b &&
			b.distance - a.distance < 0.0001 &&
			(a.object !== b.object || a.instanceId !== b.instanceId)
		) {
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

test('the firebox throat opens into the shaft above the mantel', () => {
	const scene = house();
	const ray = new T.Raycaster(new T.Vector3(chimneyBreast.x, 0.82, shell.north - 0.25),
		new T.Vector3(0, 1, 0), 0, 0.8);
	expect(ray.intersectObject(scene, true)).toHaveLength(0);
	ray.ray.origin.y = 1.3;
	ray.ray.direction.set(1, 0, 0);
	expect(ray.intersectObject(scene, true)[0]?.distance).toBeCloseTo(0.14, 2);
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

test('wind-driven rain reaches the timber sill through an open casement', () => {
	const texture = new T.Texture();
	const workshop = createSceneWorkshop(new T.Scene(), texture, texture, texture);
	const window = buildSashWindow(workshop, [], studyWindows[0]);
	let seed = 17;
	const rain = createSillRain(window, () => (seed = seed * 16807 % 2147483647) / 2147483647);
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
	hangWallArt(workshop, {} as HTMLImageElement);
	const pictures = scene.children.filter(object => object.getObjectByName('Picture cord'));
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

test('the curtain folds clear a full campaign bookcase and the swing of its cupboard doors', () => {
	const scene = new T.Scene(), texture = new T.CanvasTexture({} as HTMLCanvasElement);
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	workshop.surface = (width, height) => ({ width, height, texture, redraw() {} });
	const curtainTargets: T.Object3D[] = [];
	const { advance: advanceCurtains, blocksVisitor } = hangCurtains(workshop, curtainTargets);
	expect(advanceCurtains(1)).toBe(1);
	const cloth = scene.children.filter(object => object.name === 'Drawn window curtain')
		.map(panel => new T.Box3().setFromObject(panel, true).expandByScalar(0.01));
	expect(cloth).toHaveLength(4);
	const { bays, bookcaseBounds } = buildCampaignStacks(workshop, reachableBays);
	expect(bays).toHaveLength(reachableBays);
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
	expect(advanceCurtains(1)).toBeCloseTo(0);
	// The walkable strip between the bureau and west wall crosses the cloth.
	expect(blocksVisitor(2.66, 0.5)).toBe(true);
	expect(blocksVisitor(2.76, 0.5)).toBe(true);
	expect(blocksVisitor(2.66, 2.7)).toBe(false);
	for (const index of [1, 3]) curtainTargets[index]!.userData.toggleCurtain();
	expect(advanceCurtains(1)).toBe(1);
	for (const bay of bays) {
		const targets: T.Object3D[] = [];
		const advance = fitRegisterCabinet(workshop, targets, {
			visitor: () => 'reader', journal: undefined, canReadJournal: () => false,
			journalDay: async () => [], canReadLog: () => false, zone: () => 'UTC',
			keyEvents: async () => ({ events: [] }), appointments: async () => [],
		}, bay.x, bay.bottom, bay.front - 0.016, campaignBay.width, campaignBay.height, []);
		const cabinet = targets[0]!.parent!.parent!;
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
