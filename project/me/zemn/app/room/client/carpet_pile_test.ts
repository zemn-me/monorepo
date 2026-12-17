import { expect, test } from '@jest/globals';
import * as T from 'three';
import { brushCarpetPile } from './carpet-pile.js';
import { createSceneWorkshop } from './scene-workshop.js';

test('the cut pile meets each installed foot and stays flat beneath raised wood', () => {
	const scene = new T.Scene();
	const workshop = createSceneWorkshop(scene, new T.Texture(), new T.Texture(), new T.Texture());
	const rug = new T.Mesh(new T.PlaneGeometry(2, 1), new T.MeshStandardMaterial());
	rug.position.set(1, 0.009, -1);
	rug.material.userData.pileHeight = 0.006;
	workshop.furniture.record('table', () => {
		const feet = new T.InstancedMesh(new T.BoxGeometry(0.06,0.3,0.06), new T.MeshStandardMaterial(), 3);
		feet.setMatrixAt(0, new T.Matrix4().makeTranslation(0.4, 0.15, -1));
		feet.setMatrixAt(1, new T.Matrix4().makeTranslation(1.6, 0.15, -1));
		feet.setMatrixAt(2, new T.Matrix4().makeTranslation(1, 0.6, -1));
		scene.add(feet);
	});
	const first = scene.children.length;
	brushCarpetPile(workshop, [rug]);
	expect(scene.children.length).toBe(first+1);
	const tufts = scene.children[first] as T.Mesh;
	const tips = tufts.geometry.getAttribute('position');
	const uv = tufts.geometry.getAttribute('uv');
	const raised = new Set<number>(), rooted = new Set<number>();
	for (let i=0; i<tips.count; i++) {
		const x = tips.getX(i), z = tips.getZ(i);
		const centre = x < 1 ? 0.4 : 1.6;
		if (tips.getY(i) > rug.position.y + 0.001) raised.add(centre);
		if (tips.getY(i) <= rug.position.y) rooted.add(centre);
		const radius = Math.max(Math.abs(x-centre), Math.abs(z+1));
		expect(radius).toBeGreaterThan(0.027);
		expect(radius).toBeLessThan(0.037);
		expect(uv.getX(i)).toBeCloseTo(x/2);
		expect(uv.getY(i)).toBeCloseTo(0.5-(z+1));
	}
	expect(raised).toEqual(new Set([0.4, 1.6]));
	expect(rooted).toEqual(raised);
});
