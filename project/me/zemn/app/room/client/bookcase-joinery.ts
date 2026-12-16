import { furnishStorageBay } from './shelf-storage.js';
import { shell } from './room-dimensions.js';
import * as T from 'three';
import cad from '#root/project/me/zemn/app/experiments/freecad/modular_campaign_bookcase.json';
import type { AssemblyMesh, ModelNode } from '#root/project/me/zemn/app/experiments/freecad/scene.js';
import type { SceneWorkshop } from './scene-workshop.js';
import { soundsLike } from './contact-material.js';

const design = cad as unknown as AssemblyMesh;
const assembled = design.measurements.Assembled!;
function bounds(node: ModelNode) {
	return new T.Box3().setFromPoints(assembled[node.id]!.corners.map(p => new T.Vector3(...p)));
}
function member(node: ModelNode, name: string): ModelNode {
	const matches = (part: ModelNode): boolean => part.name.replace(/\d+$/, '').trim() === name;
	function find(part: ModelNode): ModelNode | undefined {
		if (matches(part)) return part;
		for (const child of part.children) {
			const found = find(child);
			if (found) return found;
		}
	}
	const result = find(node);
	if (!result) throw new Error(`Missing campaign bookcase part: ${name}`);
	return result;
}

const base = member(design.tree, 'Plinth'), cap = member(design.tree, 'Lift-off cap');
function boxModule(kind: string) {
	const node = design.tree.children.find(child => child.name.endsWith(kind));
	if (!node) throw new Error(`Missing campaign module: ${kind}`);
	return node;
}
const drawers = boxModule('Drawer box'), box = boxModule('Book box');
const deck = member(base, 'Plinth deck'), deckBounds = bounds(deck);
// The gallery normalizes each pose for its viewer. Restore native metres using the deck.
const scale = assembled[deck.id]!.mm[0] / 1000 / (deckBounds.max.x - deckBounds.min.x);
const leftSide = bounds(member(box, 'Left side')), rightSide = bounds(member(box, 'Right side'));
const bottom = bounds(member(box, 'Bottom')), top = bounds(member(box, 'Top'));
export const campaignBay = {
	width: (rightSide.min.x - leftSide.max.x) * scale,
	height: (top.min.y - bottom.max.y) * scale,
};

const maxColumns = 3;
// Two low storage boxes and up to three reading shelves on each drawer base.
const storageLevels = 2;
const readingLevels = 3;
export const reachableBays = (readingLevels + 1) * maxColumns;

export function buildCampaignStacks(w: SceneWorkshop, count: number) {
	const centre = shell.west - 0.93, front = shell.south + 0.56;
	const positions = design.poses.Assembled!;
	const finishes = design.colors.map(rgb => new T.Color(...rgb).convertSRGBToLinear());
	const components = design.parts.map((p, i) => ({ ...p, end: design.parts[i + 1]?.firstFace ?? design.faces.length }));
	// Share each module's geometry across every copy of that carrying box.
	function moduleMesh(node: ModelNode) {
		const ids = new Set<string>();
		function collect(part: ModelNode) {
			ids.add(part.id);
			part.children.forEach(collect);
		}
		collect(node);
		const group = new T.Group();
		group.name = node.name;
		for (const metal of [false, true]) {
			const vertices: number[] = [], colours: number[] = [];
			for (const part of components) {
				if (!ids.has(part.id) || (part.material === 'Brass' || !part.material) !== metal) continue;
				for (let i = part.firstFace; i < part.end; i++) {
					const [colour, a, b, c] = design.faces[i]!;
					for (const index of [a, b, c]) {
						vertices.push(...positions[index]!);
						colours.push(...finishes[colour]!.toArray());
					}
				}
			}
			if (!vertices.length) continue;
			const geometry = new T.BufferGeometry();
			geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
			geometry.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
			geometry.computeVertexNormals();
			// Project grain along the board face in physical units, including its return edges.
			if (!metal) {
				const normals = geometry.getAttribute('normal'), uvs: number[] = [];
				for (let i = 0; i < normals.count; i++) {
					const pos = geometry.getAttribute('position');
					const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
					const side = Math.abs(normals.getX(i)) > 0.7;
					const horizontal = Math.abs(normals.getY(i)) > 0.7;
					uvs.push((side ? y : x) * scale * 2, (side || horizontal ? z : y) * scale * 2);
				}
				geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
			}
			const mesh = new T.Mesh(geometry, soundsLike(w.mat(0xffffff, {
				map: metal ? null : w.timber.map,
				vertexColors: true, roughness: metal ? 0.32 : 0.49, metalness: metal ? 0.68 : 0,
			}), metal ? 'metal' : 'wood'));
			mesh.castShadow = mesh.receiveShadow = true;
			group.add(mesh);
		}
		return group;
	}
	const modules = [base, drawers, box, cap].map(moduleMesh);
	const baseFloor = bounds(base).min.y, drawerSide = bounds(member(drawers, 'Left side'));
	const capBoard = bounds(member(cap, 'Cap board'));
	const columns = Math.min(maxColumns, Math.ceil(count / readingLevels));
	const envelope = bounds(design.tree);
	const pitch = (envelope.max.x - envelope.min.x) * scale + 0.012;
	const bays: { x: number; bottom: number; front: number }[] = [];
	const bookcaseBounds = new T.Box3();
	for (let column = 0; column < columns; column++) {
		const x = centre + (column - (columns - 1) / 2) * pitch;
		let y = 0;
		function place(index: number, low: number, high: number) {
			const copy = modules[index]!.clone();
			copy.scale.setScalar(scale);
			copy.position.set(x - (leftSide.max.x + rightSide.min.x) * scale / 2,
				y - low * scale, front - bottom.max.z * scale);
			w.scene.add(copy);
			bookcaseBounds.expandByObject(copy);
			y += (high - low) * scale;
		}
		place(0, baseFloor, deckBounds.max.y);
		// A fourth reading shelf replaces the separate drawer pedestal.
		// Keep both open storage bays and the top titles below standing reach.
		if (Math.ceil((count - column) / columns) <= readingLevels)
			place(1, drawerSide.min.y, drawerSide.max.y);
		for (let level = 0; level < storageLevels; level++) {
			furnishStorageBay(w, column * storageLevels + level, x,
				y + (bottom.max.y - leftSide.min.y) * scale, front);
			place(2, leftSide.min.y, leftSide.max.y);
		}
		for (let i = column; i < count; i += columns) {
			bays.push({ x, bottom: y + (bottom.max.y - leftSide.min.y) * scale, front });
			place(2, leftSide.min.y, leftSide.max.y);
		}
		place(3, capBoard.min.y, capBoard.max.y);
	}
	return { bays, bookcaseBounds };
}
