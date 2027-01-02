import * as T from 'three';
import { type FurnitureKind, isRug } from './furniture-notes.js';

export interface FurnitureSubject {
	kind: FurnitureKind;
	model: T.Group;
	bounds: T.Box3;
}

// Each portrait shares geometry and finishes with the room. Keep the positions
// at installation time so a moving drawer or a held object cannot spoil a plate.
export function recordFurniture(scene: T.Scene) {
	const subjects: FurnitureSubject[] = [];
	let subject: FurnitureSubject | undefined;
	function add(geometry: T.BufferGeometry, material: T.Material | T.Material[], matrix: T.Matrix4) {
		if (!subject) return;
		const mesh = new T.Mesh(geometry, material);
		mesh.matrixAutoUpdate = false;
		mesh.matrix.copy(matrix);
		subject.model.add(mesh);
	}
	function begin(kind: FurnitureKind, installed: readonly T.Object3D[] = []) {
		if (subject) throw new Error('Overlapping furniture portraits');
		const portrait = { kind, model: new T.Group(), bounds: new T.Box3() };
		subject = portrait;
		subjects.push(subject);
		const first = scene.children.length;
		return () => {
			for (const root of [...installed, ...scene.children.slice(first)]) {
				root.updateWorldMatrix(true, true);
				root.traverseVisible(node => {
					if (node instanceof T.InstancedMesh) {
						// Plates keep rendering data only. Live fittings can point back to
						// their owning drawer through userData.
						const copy = new T.InstancedMesh(node.geometry, node.material, node.count);
						copy.instanceMatrix = node.instanceMatrix.clone() as T.InstancedBufferAttribute;
						copy.instanceColor = (node.instanceColor?.clone() as T.InstancedBufferAttribute | undefined) ?? null;
						copy.matrixAutoUpdate = false;
						copy.matrix.copy(node.matrixWorld);
						portrait.model.add(copy);
					} else if (node instanceof T.Mesh) {
						add(node.geometry, node.material, node.matrixWorld);
					}
				});
			}
			portrait.model.updateMatrixWorld(true);
			portrait.bounds.setFromObject(portrait.model);
			subject = undefined;
		};
	}
	function record<R>(kind: FurnitureKind, build: () => R) {
		const finish = begin(kind);
		try { return build(); } finally { finish(); }
	}
	return { subjects, begin, record, add };
}

export function createPlatePrinter(renderer: T.WebGLRenderer) {
	// Page-turn previews sometimes ask for the same sheet twice. Retain only
	// the most recent impression, regardless of how long the inventory grows.
	let last: { pieces: readonly FurnitureSubject[]; elevation: boolean; canvas: HTMLCanvasElement } | undefined;
	return (pieces: readonly FurnitureSubject[], elevation: boolean) => {
		const subject = pieces[0]!;
		if (last?.pieces === pieces && last.elevation === elevation) return last.canvas;
		const studio = new T.Scene();
		studio.background = new T.Color(0xffffff);
		studio.add(...pieces.map(piece => piece.model), new T.HemisphereLight(0xfffaf1, 0xa7a39e, 1.8));
		const key = new T.DirectionalLight(0xffffff, 2.7);
		studio.add(key, key.target);
		const bounds = new T.Box3();
		for (const piece of pieces) bounds.union(piece.bounds);
		const centre = bounds.getCenter(new T.Vector3());
		const radius = Math.max(0.01, bounds.getSize(new T.Vector3()).length() / 2);
		const direction = new T.Vector3(0.48, 0.32, 1);
		if (subject.kind === 'clock' || subject.kind === 'bureau' || subject.kind === 'table')
			direction.set(-1, 0.38, 0.45);
		if (subject.kind === 'sofa' || subject.kind === 'bureauChair' || subject.kind === 'highgateCat') direction.set(1, 0.34, 0.45);
		if (['irons', 'deskChair', 'door', 'mantel', 'settle', 'highgate', 'anniversaryPlate', 'wainscot'].includes(subject.kind)) direction.z = -1;
		if (isRug(subject.kind)) direction.set(0, 1, elevation ? 0.01 : 0.72);
		else if (elevation) {
			if (Math.abs(direction.x) > Math.abs(direction.z)) direction.z = 0;
			else direction.x = 0;
			direction.y = 0.08;
		}
		const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.001, radius * 8);
		camera.position.copy(centre).addScaledVector(direction.normalize(), radius * 4);
		camera.lookAt(centre);
		camera.updateMatrixWorld();
		// Rake the front mouldings from the upper left, regardless of which wall
		// the joiner fitted the piece to.
		key.target.position.copy(centre);
		key.position.set(-3, 4, 3).applyQuaternion(camera.quaternion).add(centre);
		// Fit the projected corners, leaving the same margin on tall and wide pieces.
		const frame = new T.Box3();
		for (const x of [bounds.min.x, bounds.max.x])
			for (const y of [bounds.min.y, bounds.max.y])
				for (const z of [bounds.min.z, bounds.max.z])
					frame.expandByPoint(new T.Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse));
		const extent = Math.max(frame.max.x, frame.max.y) * 1.09;
		camera.left = camera.bottom = -extent;
		camera.right = camera.top = extent;
		camera.updateProjectionMatrix();
		const size = 560;
		const target = new T.WebGLRenderTarget(size, size);
		target.texture.colorSpace = T.SRGBColorSpace;
		const previous = renderer.getRenderTarget();
		const xr = renderer.xr.enabled;
		const pixels = new Uint8Array(size * size * 4);
		try {
			renderer.xr.enabled = false;
			renderer.setRenderTarget(target);
			renderer.render(studio, camera);
			renderer.readRenderTargetPixels(target, 0, 0, size, size, pixels);
		} finally {
			renderer.setRenderTarget(previous);
			renderer.xr.enabled = xr;
			target.dispose();
			studio.clear();
		}
		const canvas = document.createElement('canvas');
		canvas.width = canvas.height = size;
		const ctx = canvas.getContext('2d')!;
		const sheet = ctx.createImageData(size, size);
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
			const i = 4 * ((size - 1 - y) * size + x);
			const j = 4 * (y * size + x);
			const grey = 0.213 * pixels[i]! + 0.715 * pixels[i + 1]! + 0.072 * pixels[i + 2]!;
			// Black ink with variable coverage lets the page stock show through.
			sheet.data[j + 3] = 255 - grey;
		}
		ctx.putImageData(sheet, 0, 0);
		last = { pieces, elevation, canvas };
		return canvas;
	};
}
