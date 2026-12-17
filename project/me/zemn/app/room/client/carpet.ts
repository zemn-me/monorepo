import { animalCarpet } from './animal-carpet.js';
import { domeMedallion, hearthCartouches, oaxacanFlatweave, weave } from './woven-rugs.js';
import {
	centralRug as footprint,
	deskRug,
	bookcaseRug,
	hearthRug,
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

export function layCarpet(workshop: SceneWorkshop) {
	const { surface, picture } = workshop;
	const carpet = surface(2048, 1320, animalCarpet).texture;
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
	rug.material.userData.pileHeight = 0.006;
	soundsLike(rug.material, 'fabric');
	finish();
	const rugs = [rug];
	for (const [area, pattern, kind, name] of [
		[deskRug, domeMedallion, 'domeRug', 'Qom dome rug'],
		[bookcaseRug, oaxacanFlatweave, 'flatweave', 'Oaxacan flatweave'],
		[hearthRug, hearthCartouches, 'hearthRug', 'Wool hearth rug'],
	] as const) {
		// The textile painters trace thousands of yarns. Make their full
		// close-view impression once, while building the room. Keep the
		// original pattern coordinates and let mipmaps select the distance.
		const width=Math.round(area.width*670), height=Math.round(area.depth*670);
		const scale=2048/Math.max(width,height);
		const map=surface(Math.round(width*scale),Math.round(height*scale),(c,w,h)=>{
			c.scale(w/width,h/height);
			pattern(c,width,height);
			weave(c,width,height,pattern===oaxacanFlatweave);
		}).texture;
		const finishRug = workshop.furniture.begin(kind);
		const textile = picture(
			area.x,
			0.008,
			area.z,
			area.width,
			area.depth,
			map,
			-Math.PI / 2
		);
		textile.name = name;
		textile.material.roughness = pattern === domeMedallion ? 0.68 : 0.96;
		textile.material.userData.pileHeight = pattern === oaxacanFlatweave ? 0.001 : 0.004;
		soundsLike(textile.material, 'fabric');
		if (area !== hearthRug) warpEnds(workshop, area, pattern === oaxacanFlatweave);
		rugs.push(textile);
		finishRug();
	}
	return rugs;
}
