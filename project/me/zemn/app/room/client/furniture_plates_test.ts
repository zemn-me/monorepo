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
