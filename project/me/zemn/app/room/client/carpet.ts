import { domeMedallion, oaxacanFlatweave, weave } from './woven-rugs.js';
import {
	centralRug as footprint,
	deskRug,
	bookcaseRug,
} from './room-dimensions.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// One mesh for the exposed warp ends. Silk knots finish in close ivory
// bundles; the flatweave has bound end bars and ties at its four corners.
function warpEnds(
	workshop: SceneWorkshop,
	area: typeof deskRug,
	flat: boolean
) {
	const vertices: number[] = [];
	const breadth = flat ? area.depth : area.width;
	const length = flat ? area.width : area.depth;
	const groups = flat ? 2 : Math.floor(breadth / 0.007);
	for (const side of [-1, 1])
		for (let group = 0; group < groups; group++) {
			const centre =
				((group + 0.5) / groups - 0.5) *
				(flat ? breadth * 1.94 : breadth);
			const count = flat ? 9 : 3;
			for (let strand = 0; strand < count; strand++) {
				const spread = strand / (count - 1) - 0.5;
				const root = centre + spread * (flat ? 0.008 : 0.003);
				const tip =
					centre +
					spread * (flat ? 0.03 : 0.006) +
					0.0014 * Math.sin(group * 1.7 + strand);
				const reach =
					0.024 +
					0.006 * Math.sin(group * 3 + strand) +
					(flat ? 0.016 : 0);
				for (const [along, across] of [
					[length / 2 - 0.001, root - 0.001],
					[length / 2 + reach, tip],
					[length / 2 - 0.001, root + 0.001],
				] as const)
					vertices.push(
						flat ? along * side : across,
						0.005,
						flat ? across : along * side
					);
			}
		}
	const geometry = new T.BufferGeometry();
	geometry.setAttribute(
		'position',
		new T.Float32BufferAttribute(vertices, 3)
	);
	geometry.computeVertexNormals();
	const threads = workshop.mesh(
		geometry,
		soundsLike(
			workshop.mat(flat ? 0x591e2d : 0xd1c4aa, { side: T.DoubleSide }),
			'fabric'
		),
		area.x,
		0,
		area.z
	);
	threads.castShadow = false;
}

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
	const finish = workshop.furniture.begin('centralRug');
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
	finish();
	for (const [area, pattern] of [
		[deskRug, domeMedallion],
		[bookcaseRug, oaxacanFlatweave],
	] as const) {
		const map = surface(
			Math.round(area.width * 670),
			Math.round(area.depth * 670),
			(c, w, h) => {
				pattern(c, w, h);
				weave(c, w, h, pattern === oaxacanFlatweave);
			}
		).texture;
		const finishRug = workshop.furniture.begin(pattern === domeMedallion ? 'domeRug' : 'flatweave');
		const textile = picture(
			area.x,
			0.008,
			area.z,
			area.width,
			area.depth,
			map,
			-Math.PI / 2
		);
		textile.name =
			pattern === domeMedallion ? 'Qom dome rug' : 'Oaxacan flatweave';
		textile.material.roughness = pattern === domeMedallion ? 0.68 : 0.96;
		soundsLike(textile.material, 'fabric');
		warpEnds(workshop, area, pattern === oaxacanFlatweave);
		finishRug();
	}
}
