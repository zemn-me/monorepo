import { buildArchitecture } from './architecture.js';
import { buildHearth } from './hearth.js';
import { studyWindows } from './room-dimensions.js';
import { buildSashWindow } from './sash-window.js';
import { createSceneWorkshop } from './scene-workshop.js';
import { batchRigidParts } from './rigid-parts.js';
import { expect, test } from '@jest/globals';
import * as T from 'three';
import { recordFurniture } from './furniture-plates.js';

test('the first plate frames the installed joinery and its fittings together', () => {
	const scene = new T.Scene();
	const inventory = recordFurniture(scene);
	const board = new T.BoxGeometry(1, 1, 1);
	const timber = new T.MeshBasicMaterial();
	const wall = new T.Mesh(board, timber);
	scene.add(wall);
	inventory.record('desk', () => {
		inventory.add(board, timber, new T.Matrix4().makeTranslation(3, 1, -4));
		const drawer = new T.Group();
		drawer.position.set(3, 1, -4);
		const handle = new T.Mesh(board, timber);
		handle.position.z = 1;
		drawer.add(handle);
		scene.add(drawer);
	});
	const [desk] = inventory.subjects;
	expect(inventory.subjects).toHaveLength(1);
	expect(desk!.bounds.min.toArray()).toEqual([2.5, 0.5, -4.5]);
	expect(desk!.bounds.max.toArray()).toEqual([3.5, 1.5, -2.5]);
	expect(wall.parent).toBe(scene);
});

test('a stationery plate captures the stock independently of the live drawer', () => {
	const scene = new T.Scene();
	const inventory = recordFurniture(scene);
	const paper = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshBasicMaterial(), 2);
	paper.setMatrixAt(1, new T.Matrix4().makeTranslation(0, 0.01, 0));
	paper.setColorAt(1, new T.Color(0xf0eee3));
	paper.userData.chartDrawer = { stock: paper };
	inventory.record('desk', () => scene.add(paper));
	const portrait = inventory.subjects[0]!.model.children[0] as T.InstancedMesh;
	expect(portrait.userData).toEqual({});
	expect(portrait.instanceMatrix.array).toEqual(paper.instanceMatrix.array);
	expect(portrait.instanceMatrix).not.toBe(paper.instanceMatrix);
	expect(portrait.instanceColor!.array).toEqual(paper.instanceColor!.array);
});

test('rigid batches keep distinct finishes, exact occupied positions and the identity of pick targets', () => {
	const frame = new T.Group(), board = new T.BoxGeometry(0.2,0.03,0.3);
	const wood = new T.MeshStandardMaterial(), metal = new T.MeshStandardMaterial();
	const pick = new T.Mesh(board,wood);
	pick.userData.action = 'open';
	frame.add(pick);
	for (const x of [1,2]) {
		const rail = new T.Mesh(board,wood);
		rail.position.x = x;
		frame.add(rail);
	}
	const blocks = [new T.BoxGeometry(0.3,0.1,0.2), new T.BoxGeometry(0.2,0.3,0.1)];
	blocks.forEach((shape, i) => {
		const block = new T.Mesh(shape, wood);
		block.position.set(3+i,0.2*i,0);
		frame.add(block);
	});
	const screw = new T.Mesh(new T.SphereGeometry(0.05),metal);
	frame.add(screw);
	batchRigidParts(frame);
	// The pick target, screw, repeated rails and joined blocks draw separately.
	expect(frame.children).toHaveLength(4);
	const rails = frame.children.find((part):part is T.InstancedMesh => part instanceof T.InstancedMesh)!;
	expect(rails.count).toBe(2);
	expect(rails.geometry).toBe(board);
	expect(rails.material).toBe(wood);
	expect(frame.children).toContain(pick);
	expect(frame.children).toContain(screw);
	frame.position.y = 3;
	frame.updateMatrixWorld();
	for (const [x,height] of [[1,3.015],[2,3.015],[3,3.05],[4,3.35]] as const) {
		const ray = new T.Raycaster(new T.Vector3(x,4,0),new T.Vector3(0,-1,0));
		expect(ray.intersectObject(frame)[0]!.point.y).toBeCloseTo(height);
	}
});

test('architectural plates isolate the fitted joinery from the room shell', () => {
	const finish = new T.Texture();
	const shop = createSceneWorkshop(new T.Scene(), finish, finish, finish);
	shop.surface = (width, height) => ({ width, height, texture: new T.CanvasTexture({} as HTMLCanvasElement), redraw() {} });
	buildArchitecture(shop, finish, []);
	buildHearth(shop);
	for (const opening of studyWindows) buildSashWindow(shop, [], opening);

	const sizes = Object.fromEntries(shop.furniture.subjects.map(piece =>
		[piece.kind, piece.bounds.getSize(new T.Vector3())]));
	expect(sizes['casements']!.x).toBeCloseTo(studyWindows[0].width + 0.064);
	expect(sizes['door']!.y).toBeGreaterThan(2.16);
	expect(sizes['mantel']!.x).toBeGreaterThan(1.3);
	expect(sizes['wainscot']!.x).toBeGreaterThan(1);
	for (const kind of ['casements', 'door', 'mantel', 'wainscot']) {
		expect(sizes[kind]!.x).toBeLessThan(3);
		expect(sizes[kind]!.z).toBeLessThan(0.35);
	}
});
