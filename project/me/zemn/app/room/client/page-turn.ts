import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// The spine stays pinned. Integrating the angle of successive strips lets the
// free edge lead the turn without stretching the printed lines across the leaf.
export function turningLeaf(
	{ surface, mat }: SceneWorkshop,
	parent: T.Object3D,
	before: HTMLCanvasElement,
	after: HTMLCanvasElement,
	direction: number
) {
	const width = 0.31,
		height = 0.35,
		strips = 32,
		rows = 6;
	const geometry = new T.PlaneGeometry(width, height, strips, rows);
	const leaf = new T.Group();
	leaf.name = 'Turning leaf';
	parent.add(leaf);
	const half = before.width / 2;
	function face(canvas: HTMLCanvasElement, reverse: boolean) {
		const right = reverse ? direction < 0 : direction > 0;
		const image = surface(half, canvas.height, c => {
			if (reverse) {
				c.translate(half, 0);
				c.scale(-1, 1);
			}
			c.drawImage(
				canvas,
				right ? half : 0,
				0,
				half,
				canvas.height,
				0,
				0,
				half,
				canvas.height
			);
		});
		const material = mat(0xffffff, {
			map: image.texture,
			side: reverse ? T.BackSide : T.FrontSide,
		});
		const mesh = new T.Mesh(geometry, material);
		mesh.frustumCulled = false;
		leaf.add(mesh);
		return material;
	}
	const front = face(before, false),
		back = face(after, true);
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
	bend(0);
	return {
		bend,
		dispose() {
			leaf.removeFromParent();
			geometry.dispose();
			for (const material of [front, back]) {
				material.map?.dispose();
				material.dispose();
			}
		},
	};
}
