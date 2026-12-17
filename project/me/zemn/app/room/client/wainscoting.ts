import { indexSurface } from './rigid-parts.js';
import * as T from 'three';
import { doorway } from './doorway.js';
import { chimneyBreast, panelFieldDepth, shell, skirtingProjection, windowSill } from './room-dimensions.js';
import type { SceneWorkshop } from './scene-workshop.js';

type Point = [number, number, number];

export function buildWainscoting({ scene, panelGreen, furniture }: SceneWorkshop) {
	const { west, east, north, south } = shell;
	const paint = panelGreen.clone();
	paint.vertexColors = true;
	paint.roughness = 0.48;
	const panels: T.Mesh[] = [];
	const cap = windowSill - 0.09;
	const stile = 0.068, frameDepth = 0.062;
	// Each run is drawn looking straight at it, with +Z facing the room.
	function run(x: number, z: number, yaw: number, length: number,
		leftCorner = true, rightCorner = true) {
		const vertices: number[] = [], colours: number[] = [];
		function quad(a: Point, b: Point, c: Point, d: Point, shades = [1, 1, 1, 1]) {
			const corners = [a, b, c, d];
			for (const index of [0, 1, 2, 0, 2, 3]) {
				const [u, y, depth] = corners[index]!;
				// Mitre at inside corners. At the door, return the cut end to the casing.
				const along = u === 0 && leftCorner ? depth :
					u === length && rightCorner ? length - depth : u;
				vertices.push(along, y, depth);
				const cornerDistance = Math.min(leftCorner ? u : Infinity, rightCorner ? length - u : Infinity);
				const ambient = shades[index]! * (1 - 0.17 * Math.exp(-cornerDistance / 0.13))
					* (1 - 0.18 * Math.exp(-y / 0.06));
				colours.push(ambient, ambient, ambient);
			}
		}
		function face(a: number, b: number, bottom: number, top: number, depth: number) {
			quad([a, bottom, depth], [b, bottom, depth], [b, top, depth], [a, top, depth]);
		}
		function rail(profile: readonly [number, number][]) {
			for (let i = 1; i < profile.length; i++) {
				const [y, d] = profile[i - 1]!, [h, e] = profile[i]!;
				quad([0, y, d], [length, y, d], [length, h, e], [0, h, e]);
				if (!leftCorner) quad([0,y,0], [0,y,d], [0,h,e], [0,h,0]);
				if (!rightCorner) quad([length,y,d], [length,y,0], [length,h,0], [length,h,e]);
			}
		}
		const bottom = 0.188, top = cap - 0.088;
		rail([[0, skirtingProjection - 0.003], [0.003, skirtingProjection],
			[0.009, skirtingProjection], [0.013, 0.082], [0.017, 0.077],
			[0.020, 0.076], [0.022, 0.078], [0.121, 0.078], [0.125, 0.079], [0.132, 0.077],
			[0.139, 0.072], [0.145, frameDepth], [bottom, frameDepth]]);
		rail([[top, frameDepth], [cap - 0.03, frameDepth], [cap - 0.025, 0.068],
			[cap - 0.019, 0.071], [cap - 0.014, 0.079], [cap - 0.004, 0.079],
			[cap, 0.075], [cap, 0]]);

		const count = Math.max(1, Math.round(length / 0.48));
		const margin = stile + frameDepth;
		const pitch = (length - 2 * margin + stile) / count;
		let previous = 0;
		for (let i = 0; i < count; i++) {
			const a = margin + i * pitch, b = a + pitch - stile;
			face(previous, a, bottom, top, frameDepth);
			// Run the same small ovolo and quirk around all four sides of the
			// recessed field. The rings share mitres at the panel corners.
			function ring(inset: number, depth: number): Point[] {
				return [[a+inset,bottom+inset,depth], [b-inset,bottom+inset,depth],
					[b-inset,top-inset,depth], [a+inset,top-inset,depth]];
			}
			let outer = ring(0, frameDepth);
			for (const [inset, depth] of [[0.003,0.063], [0.005,0.066], [0.009,0.067],
				[0.013,0.065], [0.017,0.059], [0.02,0.054], [0.023,0.053],
				[0.023,panelFieldDepth - 0.010]] as const) {
				const inner = ring(inset, depth);
				for (let side = 0; side < 4; side++) {
					const next = (side + 1) % 4;
					quad(outer[side]!, outer[next]!, inner[next]!, inner[side]!);
				}
				outer = inner;
			}
			// The floating panel has a thin tongue in the groove and a
			// raised field. Grazing light catches the planed shoulder while
			// the narrow rebate beneath the applied bead stays in shade.
			const rebate = ring(0.030, panelFieldDepth - 0.010);
			const shoulder = ring(0.047, panelFieldDepth - 0.002);
			const field = ring(0.050, panelFieldDepth);
			for (let side = 0; side < 4; side++) {
				const next = (side + 1) % 4;
				quad(outer[side]!, outer[next]!, rebate[next]!, rebate[side]!, [0.48, 0.48, 0.65, 0.65]);
				quad(rebate[side]!, rebate[next]!, shoulder[next]!, shoulder[side]!, [0.69, 0.69, 0.93, 0.93]);
				quad(shoulder[side]!, shoulder[next]!, field[next]!, field[side]!, [0.93, 0.93, 1, 1]);
			}
			quad(field[0]!, field[1]!, field[2]!, field[3]!);
			previous = b;
		}
		face(previous, length, bottom, top, frameDepth);
		if (!leftCorner) quad([0,bottom,0], [0,bottom,frameDepth], [0,top,frameDepth], [0,top,0]);
		if (!rightCorner) quad([length,bottom,frameDepth], [length,bottom,0], [length,top,0], [length,top,frameDepth]);
		const geometry = new T.BufferGeometry();
		geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
		geometry.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
		geometry.computeVertexNormals();
		indexSurface(geometry);
		const mesh = new T.Mesh(geometry, paint);
		mesh.name = 'Painted frame-and-panel wainscot';
		mesh.position.set(x, 0, z);
		mesh.rotation.y = yaw;
		mesh.receiveShadow = mesh.castShadow = true;
		scene.add(mesh);
		panels.push(mesh);
	}
	run(east, south, 0, west - east);
	run(west, south, -Math.PI / 2, north - south);
	run(east, north, Math.PI / 2, north - south);
	const left = doorway.x - doorway.casingWidth / 2, right = doorway.x + doorway.casingWidth / 2;
	const breastLeft = chimneyBreast.x - chimneyBreast.width / 2;
	const breastRight = chimneyBreast.x + chimneyBreast.width / 2;
	run(west, north, Math.PI, west - breastRight, true, false);
	furniture.record('wainscot', () => run(breastLeft, north, Math.PI, breastLeft - right, false, false));
	run(left, north, Math.PI, left - east, false, true);
	return panels;
}
