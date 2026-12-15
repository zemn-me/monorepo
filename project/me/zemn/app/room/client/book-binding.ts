import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { leafCaliper } from './book-layout.js';

// Each board and its share of the text block pivot together at the gutter.
export function createReadingBinding(workshop: SceneWorkshop, ink: T.Material) {
	const { cube, paper, leather } = workshop;
	const format = new T.Group();
	function half(side: number) {
		const hinge = new T.Group();
		const board = new T.Mesh(cube, leather);
		const block = new T.Mesh(cube, paper);
		const pageGeometry = new T.PlaneGeometry(0.31, 0.35);
		const uv = pageGeometry.attributes.uv!;
		for (let i = 0; i < uv.count; i++)
			uv.setX(i, (uv.getX(i) + (side + 1) / 2) / 2);
		const page = new T.Mesh(pageGeometry, ink);
		page.position.set(side * 0.155, 0, 0.00003);
		block.position.x = side * 0.155;
		format.add(hinge);
		hinge.add(board, block, page);
		return { hinge, board, block };
	}
	const left = half(-1),
		right = half(1);
	const decoration = new T.Mesh(new T.PlaneGeometry(0.32, 0.37), leather);
	left.hinge.add(decoration);
	decoration.rotation.y = Math.PI;
	let closedGutterZ = 0,
		closedHalfWidth = 0;
	function configure(body: T.Mesh, index: number) {
		const ed = body.userData.edition;
		format.scale.set(ed.trimWidth / 0.31, ed.trimHeight / 0.35, 1);
		const width = ed.width / format.scale.x,
			height = ed.height / format.scale.y;
		closedHalfWidth = ed.width / 2;
		decoration.scale.set(width / 0.32, height / 0.37, 1);
		decoration.position.x = -width / 2;
		closedGutterZ = ed.depth / 2 - index * leafCaliper - ed.board;
		const leaves = Math.ceil(ed.pages / 2);
		for (const [part, count] of [
			[left, index],
			[right, leaves - index],
		] as const) {
			const depth = count * leafCaliper;
			part.board.material = body.material as typeof leather;
			part.board.scale.set(width, height, ed.board);
			part.board.position.x = ((part === left ? -1 : 1) * width) / 2;
			part.board.position.z = -depth - ed.board / 2;
			part.block.scale.set(0.31, 0.35, depth);
			part.block.visible = count > 0;
			part.block.position.z = -depth / 2;
		}
		decoration.visible = !body.userData.spineOut;
		decoration.material = (body.children[0] as T.Mesh)
			.material as typeof leather;
		decoration.position.z = -index * leafCaliper - ed.board - 0.0001;
	}
	function fold(openness: number) {
		format.position.x = -(1 - openness) * closedHalfWidth;
		format.position.z = (1 - openness) * closedGutterZ;
		left.hinge.rotation.y = Math.PI * (1 - openness);
	}
	return { format, configure, fold };
}
