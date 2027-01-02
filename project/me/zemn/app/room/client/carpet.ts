import { animalCarpet } from './animal-carpet.js';
import { paintStudyRug, type StudyRug } from './woven-rugs.js';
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

const textiles = [
	[deskRug, 'domeRug', 'Qom dome rug'],
	[bookcaseRug, 'flatweave', 'Oaxacan flatweave'],
	[hearthRug, 'hearthRug', 'Wool hearth rug'],
] as const;

function dimensions(area:typeof deskRug,pattern:StudyRug['pattern']):StudyRug {
	const warp=Math.round(area.width*670), weft=Math.round(area.depth*670);
	const scale=2048/Math.max(warp,weft);
	return {pattern,warp,weft,width:Math.round(warp*scale),height:Math.round(weft*scale)};
}

export async function prepareStudyRugs(signal:AbortSignal) {
	if(typeof Worker==='undefined' || typeof OffscreenCanvas==='undefined') return;
	let worker:Worker|undefined;
	try {
		const {openStoneWorker,releaseStoneWorker}=await import('./open-stone-worker.js');
		const loom=worker=await openStoneWorker('Study rugs',signal);
		const rugs=await new Promise<Map<string,ImageData>>((resolve,reject)=>{
			const results=new Map<string,ImageData>();
			const abort=()=>reject(signal.reason);
			signal.throwIfAborted();
			signal.addEventListener('abort',abort,{once:true});
			function next() {
				const item=textiles[results.size];
				if(!item) {
					signal.removeEventListener('abort',abort);
					resolve(results);
					return;
				}
				loom.onmessage=({data}:MessageEvent<ImageData>)=>{
					results.set(item[1],data);
					next();
				};
				loom.postMessage(dimensions(item[0],item[1]));
			}
			loom.onerror=loom.onmessageerror=()=>{
				signal.removeEventListener('abort',abort);
				reject(Error('Study rug worker failed'));
			};
			next();
		});
		releaseStoneWorker(signal,loom);
		worker=undefined;
		return rugs;
	} catch(error) {
		if(!signal.aborted) console.warn('Using local rug canvas',error);
	} finally { worker?.terminate(); }
}

export function layCarpet(workshop: SceneWorkshop, prepared?:Map<string,ImageData>) {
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
	rug.material.userData.swatch='central';
	soundsLike(rug.material, 'fabric');
	finish();
	const rugs = [rug];
	for (const [area, kind, name] of textiles) {
		const job=dimensions(area,kind);
		const map=surface(job.width,job.height,c=>{
			const image=prepared?.get(kind);
			if(image) c.putImageData(image,0,0);
			else paintStudyRug(c,job);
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
		textile.material.userData.swatch=kind;
		textile.material.roughness = kind === 'domeRug' ? 0.68 : 0.96;
		textile.material.userData.pileHeight = kind === 'flatweave' ? 0.001 : 0.004;
		soundsLike(textile.material, 'fabric');
		if (area !== hearthRug) warpEnds(workshop, area, kind === 'flatweave');
		rugs.push(textile);
		finishRug();
	}
	return rugs;
}
