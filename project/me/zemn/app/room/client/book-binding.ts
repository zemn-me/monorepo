import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { journalFormat } from './book-layout.js';
import type { SceneWorkshop } from './scene-workshop.js';

// Build in cover coordinates (the fold is on the left), then turn the
// complete case spine-out when it goes on a shelf. The root remains pickable
// through the paper as well as the cloth, including during the pickup tween.
export function closedCase(format: ReturnType<typeof journalFormat>, spineOut: boolean) {
	const board = format.board / format.depth;
	const back = format.board / format.width;
	const blockWidth = format.trimWidth / format.width - back;
	const blockHeight = format.trimHeight / format.height;
	const blockDepth = 1 - 2 * board;
	const pieces = [
		new T.BoxGeometry(1, 1, board).translate(0, 0, (1 - board) / 2),
		new T.BoxGeometry(1, 1, board).translate(0, 0, (board - 1) / 2),
		new T.BoxGeometry(back, 1, blockDepth).translate((back - 1) / 2, 0, 0),
		new T.BoxGeometry(blockWidth, blockHeight, blockDepth).translate(-0.5 + back + blockWidth / 2, 0, 0),
	];
	const geometry = mergeGeometries(pieces)!;
	const clothIndices = pieces.slice(0, 3).reduce((n, piece) => n + piece.index!.count, 0);
	geometry.addGroup(0, clothIndices, 0);
	geometry.addGroup(clothIndices, pieces[3]!.index!.count, 1);
	if (spineOut) geometry.rotateY(Math.PI / 2);
	return geometry;
}

export type BoundBook = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial | T.MeshStandardMaterial[]>;

function coverCloth(body: BoundBook) {
	return Array.isArray(body.material) ? body.material[0]! : body.material;
}

// A spine-out binding carries its front board on the right face of the shelf mesh.
export function letterFrontBoard(workshop: SceneWorkshop, body: BoundBook, title: string, baseScale = 1) {
	const material = coverCloth(body);
	const { texture } = workshop.surface(560, 800, (ctx, w, h) => {
		ctx.fillStyle = '#' + material.color.getHexString();
		ctx.fillRect(0, 0, w, h);
		ctx.strokeStyle = ctx.fillStyle = '#e8d5a2';
		ctx.strokeRect(20, 20, w - 40, h - 40);
		ctx.textAlign = 'center';
		ctx.font = 'small-caps 42px Georgia';
		ctx.fillText(title, w / 2, h * 0.42, w - 72);
	}, baseScale);
	const cover = new T.Mesh(new T.PlaneGeometry(1, 1), workshop.mat(0xffffff, { map: texture }));
	cover.layers.set(body.userData.printLayer ?? 0);
	cover.castShadow = body.castShadow;
	cover.receiveShadow = body.receiveShadow;
	cover.rotation.y = Math.PI / 2;
	cover.position.x = 0.5 + 0.0001 / body.scale.x;
	body.add(cover);
	return cover.material;
}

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
		return { hinge, board, block, page };
	}
	const left = half(-1),
		right = half(1);
	const decoration = new T.Mesh(new T.PlaneGeometry(0.32, 0.37), leather);
	left.hinge.add(decoration);
	decoration.rotation.y = Math.PI;
	let closedGutterZ = 0,
		closedHalfWidth = 0;
	function configure(body: BoundBook, index: number, leaves: number) {
		const ed = body.userData.edition;
		const printLayer = body.userData.printLayer ?? 0;
		left.page.layers.set(printLayer);
		right.page.layers.set(printLayer);
		decoration.layers.set(printLayer);
		format.scale.set(ed.trimWidth / 0.31, ed.trimHeight / 0.35, 1);
		const width = ed.width / format.scale.x,
			height = ed.height / format.scale.y;
		closedHalfWidth = ed.width / 2;
		decoration.scale.set(width / 0.32, height / 0.37, 1);
		decoration.position.x = -width / 2;
		const leafCaliper = (ed.depth - 2 * ed.board) / leaves;
		closedGutterZ = ed.depth / 2 - index * leafCaliper - ed.board;
		for (const [part, count] of [
			[left, index],
			[right, leaves - index],
		] as const) {
			const depth = Math.max(0, count) * leafCaliper;
			part.board.material = coverCloth(body);
			part.board.scale.set(width, height, ed.board);
			part.board.position.x = ((part === left ? -1 : 1) * width) / 2;
			part.board.position.z = -depth - ed.board / 2;
			part.block.scale.set(0.31, 0.35, depth);
			part.block.visible = count > 0;
			part.block.position.z = -depth / 2;
		}
		decoration.material = body.userData.coverMaterial ?? (body.children[0] as T.Mesh).material;
		decoration.position.z = -index * leafCaliper - ed.board - 0.0001;
	}
	function fold(openness: number) {
		format.position.x = -(1 - openness) * closedHalfWidth;
		format.position.z = (1 - openness) * closedGutterZ;
		left.hinge.rotation.y = Math.PI * (1 - openness);
	}
	return { format, configure, fold };
}
