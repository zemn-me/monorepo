import { domeMedallion, oaxacanFlatweave, weave } from './woven-rugs.js';
import {
	centralRug as footprint,
	deskRug,
	bookcaseRug,
} from './room-dimensions.js';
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
				((x - footprint.x) / footprint.width + 0.5) * w,
				((z - footprint.z) / footprint.depth + 0.5) * h
			);
			c.scale((rx * w) / footprint.width, (rz * h) / footprint.depth);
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
		footprint.x,
		0.009,
		footprint.z,
		footprint.width,
		footprint.depth,
		carpet,
		-Math.PI / 2
	);
	soundsLike(rug.material, 'fabric');
	for (const [area, pattern] of [
		[deskRug, domeMedallion],
		[bookcaseRug, oaxacanFlatweave],
	] as const) {
		const map = surface(
			Math.round(area.width * 440),
			Math.round(area.depth * 440),
			(c, w, h) => {
				pattern(c, w, h);
				weave(c, w, h);
			}
		).texture;
		const textile = picture(
			area.x,
			0.008,
			area.z,
			area.width,
			area.depth,
			map,
			-Math.PI / 2
		);
		textile.material.roughness = 0.96;
		soundsLike(textile.material, 'fabric');
	}
}
