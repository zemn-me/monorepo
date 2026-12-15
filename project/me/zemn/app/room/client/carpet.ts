import { rug as footprint } from './room-dimensions.js';
import { soundsLike } from './contact-material.js';
import type * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function layCarpet(
	workshop: SceneWorkshop,
	rugPhoto: T.Texture<HTMLImageElement>
) {
	const { surface, picture } = workshop;
	// Preserve the knotted pile and borders at full resolution, including contact under the furniture.
	const carpet = surface(2048, 1320, (c, w, h) => {
		c.drawImage(rugPhoto.image, 0, 0, w, h);
		function occlusion(
			x: number,
			z: number,
			rx: number,
			rz: number,
			opacity: number
		) {
			c.save();
			c.translate(
				(x / footprint.width + 0.5) * w,
				((z - footprint.z) / footprint.depth + 0.5) * h
			);
			c.scale((rx * w) / 5.25, (rz * h) / 3.38);
			const shadow = c.createRadialGradient(0, 0, 0, 0, 0, 1);
			shadow.addColorStop(0, 'rgba(24,15,12,' + opacity + ')');
			shadow.addColorStop(1, 'rgba(24,15,12,0)');
			c.fillStyle = shadow;
			c.fillRect(-1, -1, 2, 2);
			c.restore();
		}
		occlusion(0, -0.75, 1.75, 1.12, 0.56);
		for (const x of [-1.12, 1.12])
			for (const z of [-1.13, -0.37]) occlusion(x, z, 0.18, 0.15, 0.82);
	}).texture;
	const rug = picture(
		0,
		0.009,
		footprint.z,
		footprint.width,
		footprint.depth,
		carpet,
		-Math.PI / 2
	);
	soundsLike(rug.material, 'fabric');
}
