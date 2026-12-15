import { expect, test } from '@jest/globals';
import * as T from 'three';
import { createSceneWorkshop } from './scene-workshop.js';
import { shell } from './room-dimensions.js';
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
