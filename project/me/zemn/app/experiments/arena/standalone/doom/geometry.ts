import { artworkBitmap, loadBitmap } from './bitmap.js';
import { textureAtlas } from './texture_atlas.js';
import type { YawPitchPose } from '#root/ts/math/camera_pose.js';
import { point } from '#root/ts/math/cartesian.js';

import { campaignGeometry } from './subsectors.js';
import {
	textureProjector,
	type Surface,
	type Patch,
} from './texture_projection.js';

const ns = 'http://www.w3.org/2000/svg';
const world = (east: number, north: number, height: number) =>
	point<3>(-north, height, east);
export interface GeometryEngine {
	memory: WebAssembly.Memory;
	svg_coverage(): number;
}

export function geometryScene(wad: Uint8Array, mode: string) {
	const campaign = campaignGeometry(wad);
	const screen = document.getElementById('screen')!;
	const banks = [0, 1].map(i => {
		const group = document.createElementNS(ns, 'g');
		group.setAttribute('visibility', 'hidden');
		const viewport = document.createElementNS(ns, 'svg');
		viewport.setAttribute('overflow', 'hidden');
		viewport.setAttribute('stroke-width', '0');
		const image = document.createElementNS(ns, 'image');
		image.setAttribute('width', '320');
		image.setAttribute('height', '200');
		image.style.imageRendering = 'pixelated';
		group.append(viewport, image);
		screen.append(group);
		return {
			group,
			viewport,
			image,
			atlas: textureAtlas(viewport, i),
			artURL: '',
		};
	});
	const artwork = artworkBitmap();
	let next = 0,
		pending = false,
		presented = 0;
	let viewLeft = 0,
		viewTop = 0;
	let atlasWidth = 320,
		atlasHeight = 200;
	let engine: GeometryEngine,
		active = false,
		eyeX = 0,
		eyeY = 0,
		eyeZ = 0,
		light = 1;
	let level = '',
		cells: ReturnType<typeof campaign.map> = [];
	let leaves: Surface[][] = [],
		current: Surface[] = [];
	let project: ReturnType<typeof textureProjector>;
	function plane(
		cell: ReturnType<typeof campaign.map>[number],
		height: number,
		index: number
	) {
		if (cell.length < 3) return;
		current.push({
			vertices: cell.map(([x, y]) => world(x, y, height)),
			uv: cell.map(([x, y]) => [x, -y]),
			material: campaign.materials.flat(campaign.flat(index)),
			shade: campaign.shade(light),
		});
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
			const pose: YawPitchPose = {
				position: world(x, y, z),
				yaw: (-(angle >>> 0) * Math.PI) / 0x80000000,
				pitch: 0,
			};
			project = textureProjector(pose, width, height);
			viewLeft = left;
			viewTop = top;
			const name =
				mode === 'commercial'
					? 'MAP' + String(map).padStart(2, '0')
					: `E${episode}M${map}`;
			if (name !== level) {
				cells = campaign.map(name);
				level = name;
			}
			atlasWidth = width;
			atlasHeight = height;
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
			const length = Math.hypot(dx, dy);
			if (!length) return;
			const material = campaign.materials.wall(texture);
			const shade = campaign.shade(
				light * (0.78 + (0.22 * Math.abs(dy)) / length)
			);
			current.push({
				vertices: [
					world(ax, ay, low),
					world(bx, by, low),
					world(bx, by, high),
					world(ax, ay, high),
				],
				uv: [
					[u, anchor - low],
					[u + length, anchor - low],
					[u + length, anchor - high],
					[u, anchor - high],
				],
				material,
				shade,
			});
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
		get presented() {
			return presented;
		},
		draw(frame: Uint8Array, palette: Uint8Array) {
			if (pending) return;
			const bank = banks[next]!;
			const { viewport } = bank;
			viewport.style.display = active ? '' : 'none';
			const patches: Patch[] = [];
			if (active) {
				viewport.setAttribute('x', String(viewLeft));
				viewport.setAttribute('y', String(viewTop));
				viewport.setAttribute('width', String(atlasWidth));
				viewport.setAttribute('height', String(atlasHeight));
				viewport.setAttribute(
					'viewBox',
					`0 0 ${atlasWidth} ${atlasHeight}`
				);
				for (let i = leaves.length - 1; i >= 0; i--)
					for (const face of leaves[i]!) {
						const projected = project(face);
						if (projected) patches.push(projected);
					}
			}
			const coverage = active
				? new Uint8Array(
						engine.memory.buffer,
						engine.svg_coverage(),
						64000
					)
				: undefined;
			if (bank.artURL) URL.revokeObjectURL(bank.artURL);
			bank.artURL = URL.createObjectURL(
				artwork(frame, palette, coverage)
			);
			pending = true;
			// Load the actual painted images, including the overlay from this tick.
			// Keep the entire preceding camera frame visible until the swap.
			Promise.all([
				loadBitmap(bank.image, bank.artURL),
				active
					? bank.atlas(patches, palette, atlasWidth, atlasHeight)
					: undefined,
			])
				.then(() => {
					banks[1 - next]!.group.setAttribute('visibility', 'hidden');
					bank.group.setAttribute('visibility', 'visible');
					next = 1 - next;
					presented++;
				})
				.catch(error => {
					document.getElementById('status')!.textContent =
						String(error);
				})
				.finally(() => {
					pending = false;
				});
		},
	};
}
