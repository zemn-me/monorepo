import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// The spine stays pinned. Integrating the angle of successive strips lets the
// free edge lead the turn without stretching the printed lines across the leaf.
export function turningLeaf(
	{ surface, mat }: SceneWorkshop,
	parent: T.Object3D,
	half: number,
	pageHeight: number,
	printLayer = 0
) {
	const width = 0.31,
		height = 0.35,
		strips = 32,
		rows = 6;
	const geometry = new T.PlaneGeometry(width, height, strips, rows);
	const leaf = new T.Group();
	leaf.name = 'Turning leaf';
	parent.add(leaf);
	let direction = 1;
	function face(reverse: boolean) {
		const image = surface(half, pageHeight, () => {});
		const material = mat(0xffffff, {
			map: image.texture,
			side: reverse ? T.BackSide : T.FrontSide,
		});
		const mesh = new T.Mesh(geometry, material);
		mesh.layers.set(printLayer);
		mesh.frustumCulled = false;
		leaf.add(mesh);
		return {
			material,
			print(paint: (c: CanvasRenderingContext2D) => void) {
				const right = reverse ? direction < 0 : direction > 0;
				image.redraw(c => {
					if (reverse) {
						c.translate(half, 0);
						c.scale(-1, 1);
					}
					if (right) c.translate(-half, 0);
					paint(c);
				});
			},
		};
	}
	const front = face(false),
		back = face(true);
	function bend(progress: number) {
		const t = progress * progress * (3 - 2 * progress);
		const lift = Math.sin(Math.PI * t);
		const positions = geometry.getAttribute('position');
		for (let row = 0; row <= rows; row++) {
			const y = 0.5 - row / rows;
			let x = 0,
				z = 0;
			for (let strip = 0; strip <= strips; strip++) {
				const col = direction > 0 ? strip : strips - strip;
				positions.setXYZ(
					row * (strips + 1) + col,
					x,
					y * height,
					0.00018 + (z * parent.scale.x) / parent.scale.z
				);
				const u = (strip + 0.5) / strips;
				const angle =
					Math.PI * t + lift * ((u - 0.5) * 1.45 - y * u * 0.4);
				x += (direction * Math.cos(angle) * width) / strips;
				z += (Math.sin(angle) * width) / strips;
			}
		}
		positions.needsUpdate = true;
		geometry.computeVertexNormals();
	}
	return {
		print(before: (c: CanvasRenderingContext2D) => void, after: (c: CanvasRenderingContext2D) => void, step: number) {
			direction = step;
			front.print(before);
			back.print(after);
			bend(0);
		},
		bend,
		dispose() {
			leaf.removeFromParent();
			geometry.dispose();
			for (const {material} of [front, back]) {
				material.map?.dispose();
				material.dispose();
			}
		},
	};
}
