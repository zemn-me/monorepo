import { createOrderedFacePainter } from '#root/ts/3d/svg_scene.js';
import type { YawPitchPose } from '#root/ts/math/camera_pose.js';
import { point } from '#root/ts/math/cartesian.js';
import {
	perspective,
	renderFaces,
	styledFace,
	type StyledFace3D,
} from '#root/ts/math/wireframe_render.js';
import { unwrap } from '#root/ts/result/result.js';
import { campaignGeometry, planeTiles } from './subsectors.js';

const ns = 'http://www.w3.org/2000/svg';
const world = (east: number, north: number, height: number) =>
	point<3>(-north, height, east);
export interface GeometryEngine {
	memory: WebAssembly.Memory;
	svg_coverage(): number;
	wasmdoom_get_palette(): number;
}

export function geometryScene(wad: Uint8Array, mode: string) {
	const campaign = campaignGeometry(wad);
	const viewport = document.createElementNS(ns, 'svg');
	viewport.id = 'world';
	viewport.setAttribute('overflow', 'hidden');
	viewport.setAttribute('stroke-width', '.18');
	viewport.setAttribute('stroke-linejoin', 'round');
	document.getElementById('screen')!.before(viewport);
	const background = document.createElementNS(ns, 'rect');
	background.setAttribute('width', '100%');
	background.setAttribute('height', '100%');
	background.setAttribute('fill', '#586779');
	viewport.append(background);
	let engine: GeometryEngine;
	let active = false;
	let pose: YawPitchPose;
	let eyeX = 0,
		eyeY = 0,
		eyeZ = 0,
		light = 1;
	let projection = perspective(320, 200);
	let level = '';
	let cells: ReturnType<typeof campaign.map> = [];
	let leaves: StyledFace3D[][] = [],
		current: StyledFace3D[] = [];
	let palette: Uint8Array;

	const tiles = new WeakMap<
		ReturnType<typeof campaign.map>[number],
		ReturnType<typeof planeTiles>
	>();
	const surfaces = document.createElementNS(ns, 'g');
	viewport.append(surfaces);
	const paint = createOrderedFacePainter(surfaces);
	function color(index: number, brightness: number) {
		const channel = (n: number) =>
			Math.min(255, Math.round(palette[index * 3 + n]! * brightness));
		return (
			'#' +
			((channel(0) << 16) | (channel(1) << 8) | channel(2))
				.toString(16)
				.padStart(6, '0')
		);
	}
	function plane(
		cell: ReturnType<typeof campaign.map>[number],
		height: number,
		index: number
	) {
		if (cell.length < 3) return;
		const texture = campaign.materials.flat(campaign.flat(index));
		const base = texture.at(32, 32);
		if (
			cell.every(
				([x, y]) => Math.abs(x - eyeX) > 640 || Math.abs(y - eyeY) > 640
			)
		) {
			current.push(
				styledFace(
					cell.map(([x, y]) => world(x, y, height)),
					color(base, light),
					0,
					true
				)
			);
			return;
		}
		let parts = tiles.get(cell);
		if (!parts) {
			parts = planeTiles(cell);
			tiles.set(cell, parts);
		}
		for (const part of parts)
			current.push(
				styledFace(
					part.polygon.map(([x, y]) => world(x, y, height)),
					color(texture.at(part.u, part.v), light),
					0,
					true
				)
			);
	}
	const imports = {
		begin(
			x: number,
			y: number,
			z: number,
			angle: number,
			left: number,
			top: number,
			width: number,
			height: number,
			episode: number,
			map: number
		) {
			active = true;
			eyeX = x;
			eyeY = y;
			eyeZ = z;
			pose = {
				position: world(x, y, z),
				yaw: (-(angle >>> 0) * Math.PI) / 0x80000000,
				pitch: 0,
			};
			projection = perspective(width, height, {
				focalScale: width / (2 * Math.min(width, height)),
				nearPlane: 0.5,
				farPlane: 131072,
			});
			viewport.setAttribute('x', String(left));
			viewport.setAttribute('y', String(top));
			viewport.setAttribute('width', String(width));
			viewport.setAttribute('height', String(height));
			viewport.setAttribute('viewBox', `0 0 ${width} ${height}`);
			const name =
				mode === 'commercial'
					? 'MAP' + String(map).padStart(2, '0')
					: `E${episode}M${map}`;
			if (name !== level) {
				cells = campaign.map(name);
				level = name;
			}
			palette = new Uint8Array(
				engine.memory.buffer,
				engine.wasmdoom_get_palette(),
				768
			);
			leaves = [];
		},
		leaf(
			index: number,
			floor: number,
			ceiling: number,
			floorPic: number,
			ceilingPic: number,
			lightLevel: number
		) {
			current = [];
			leaves.push(current);
			light = Math.max(0.25, Math.min(1, lightLevel / 224));
			const cell = cells[index]!;
			if (floor < eyeZ) plane(cell, floor, floorPic);
			if (ceiling > eyeZ && ceilingPic !== -1)
				plane(cell, ceiling, ceilingPic);
		},
		wall(
			ax: number,
			ay: number,
			bx: number,
			by: number,
			low: number,
			high: number,
			texture: number,
			u: number,
			anchor: number
		) {
			const dx = bx - ax,
				dy = by - ay;
			if (dx * (eyeY - ay) - dy * (eyeX - ax) >= 0) return;
			const tile = campaign.materials.wall(texture);
			const length = Math.hypot(dx, dy);
			if (!length) return;
			const along = Math.max(
				0,
				Math.min(
					1,
					((eyeX - ax) * dx + (eyeY - ay) * dy) / (length * length)
				)
			);
			const distance = Math.hypot(
				eyeX - ax - along * dx,
				eyeY - ay - along * dy
			);
			// Hold a fixed material grid in world units as the camera moves.
			const size = distance < 256 ? 8 : distance < 640 ? 16 : 32;
			const illumination =
				light * (0.78 + (0.22 * Math.abs(dy)) / length);
			const cellSize = Math.max(
				size,
				2 ** Math.ceil(Math.log2(Math.max(length, high - low) / 32))
			);
			for (let a = 0; a < length; ) {
				const b = Math.min(
					length,
					(Math.floor((u + a) / cellSize) + 1) * cellSize - u
				);
				if (b <= a) break;
				const x1 = ax + (dx * a) / length,
					y1 = ay + (dy * a) / length,
					x2 = ax + (dx * b) / length,
					y2 = ay + (dy * b) / length;
				const sampleU = u + (a + b) / 2;
				for (let top = high; top > low; ) {
					const bottom = Math.max(
						low,
						anchor -
							(Math.floor((anchor - top) / cellSize) + 1) *
								cellSize
					);
					if (bottom >= top) break;
					const sampleV = anchor - (top + bottom) / 2;
					current.push(
						styledFace(
							[
								world(x1, y1, bottom),
								world(x2, y2, bottom),
								world(x2, y2, top),
								world(x1, y1, top),
							],
							color(tile.at(sampleU, sampleV), illumination),
							0,
							true
						)
					);
					top = bottom;
				}
				a = b;
			}
		},
	};
	return {
		imports,
		attach(value: GeometryEngine) {
			engine = value;
		},
		beforeTick() {
			active = false;
		},
		draw() {
			viewport.style.display = active ? '' : 'none';
			if (!active) return undefined;
			// DOOM traverses leaves front-to-back for occlusion. SVG paints far-to-near.
			const faces = unwrap(
				renderFaces(leaves.reverse().flat(), pose, projection, {
					preserveOrder: true,
				})
			);
			paint(faces);
			return new Uint8Array(
				engine.memory.buffer,
				engine.svg_coverage(),
				64000
			);
		},
	};
}
