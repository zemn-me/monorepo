import { indexedBitmap } from './bitmap.js';
import type { Patch } from './texture_projection.js';

const ns = 'http://www.w3.org/2000/svg';
function wrap(value: number, size: number) {
	const n = Math.floor(value) % size;
	return n < 0 ? n + size : n;
}
// Sample only the material of this plane. Its rectangular patch has no
// silhouette or depth mask: the SVG path supplies both boundary and draw order.
function sample(patch: Patch, out: Uint8Array, start: number, stride: number) {
	const { material, shade, u, v, reciprocalDepth: q } = patch;
	const powerOfTwo =
		(material.width & (material.width - 1)) === 0 &&
		(material.height & (material.height - 1)) === 0;
	for (let y = 0; y < patch.height; y++) {
		let uz = u.origin + y * u.dy,
			vz = v.origin + y * v.dy,
			iz = q.origin + y * q.dy;
		let dest = start + y * stride;
		for (let x = 0; x < patch.width; x++) {
			const depth = 1 / iz;
			const tx = powerOfTwo
				? Math.floor(uz * depth) & (material.width - 1)
				: wrap(uz * depth, material.width);
			const ty = powerOfTwo
				? Math.floor(vz * depth) & (material.height - 1)
				: wrap(vz * depth, material.height);
			out[dest++] = shade[material.pixels[ty * material.width + tx]!]!;
			uz += u.dx;
			vz += v.dx;
			iz += q.dx;
		}
	}
}
// Faces with disjoint screen rectangles can share an image and a clip path.
// Record the last layer touching each tile to preserve BSP order wherever
// surfaces could overlap. Each face still has its own vector outline.
function layersFor(patches: Patch[], width: number, height: number) {
	const tile = 8,
		cols = Math.ceil(width / tile),
		depth = new Uint16Array(cols * Math.ceil(height / tile));
	const layers: { faces: Patch[]; top: number; bottom: number }[] = [];
	for (const p of patches) {
		const left = Math.floor(p.left / tile),
			right = Math.ceil((p.left + p.width) / tile);
		const top = Math.floor(p.top / tile),
			bottom = Math.ceil((p.top + p.height) / tile);
		let layer = 0;
		for (let y = top; y < bottom; y++)
			for (let x = left; x < right; x++)
				layer = Math.max(layer, depth[y * cols + x]!);
		for (let y = top; y < bottom; y++)
			depth.fill(layer + 1, y * cols + left, y * cols + right);
		const group = (layers[layer] ??= { faces: [], top: height, bottom: 0 });
		group.faces.push(p);
		group.top = Math.min(group.top, p.top);
		group.bottom = Math.max(group.bottom, p.top + p.height);
	}
	return layers;
}
export function textureAtlas(defs: SVGDefsElement, surfaces: SVGGElement) {
	const slots: {
		clip: SVGClipPathElement;
		group: SVGGElement;
		use: SVGUseElement;
	}[] = [];
	const banks = [0, 1].map(i => {
		const image = document.createElementNS(ns, 'image');
		image.id = 'surface-atlas-' + i;
		image.style.imageRendering = 'pixelated';
		defs.append(image);
		return { image, url: '' };
	});
	let pending = false,
		next = 0;
	function slot(i: number) {
		if (slots[i]) return slots[i]!;
		const clip = document.createElementNS(ns, 'clipPath');
		clip.id = 'surface-layer-' + i;
		defs.append(clip);
		const use = document.createElementNS(ns, 'use');
		const group = document.createElementNS(ns, 'g');
		group.setAttribute('clip-path', 'url(#' + clip.id + ')');
		group.append(use);
		surfaces.append(group);
		const value = { clip, use, group };
		slots.push(value);
		return value;
	}
	return {
		ready: () => !pending,
		draw(
			patches: Patch[],
			palette: Uint8Array,
			width: number,
			height: number
		) {
			const bank = banks[next]!,
				layers = layersFor(patches, width, height);
			const rows = Math.max(
				1,
				layers.reduce((sum, l) => sum + l.bottom - l.top, 0)
			);
			const pixels = new Uint8Array(width * rows);
			let row = 0;
			const runs = layers.map(layer => {
				const offset = row - layer.top;
				row += layer.bottom - layer.top;
				const paths = layer.faces.map(p => {
					sample(p, pixels, (offset + p.top) * width + p.left, width);
					return (
						p.outline
							.map(
								([x, y], i) =>
									(i ? 'L' : 'M') +
									x.toFixed(3) +
									' ' +
									y.toFixed(3)
							)
							.join('') + 'Z'
					);
				});
				return { paths, offset };
			});
			bank.image.setAttribute('width', String(width));
			bank.image.setAttribute('height', String(rows));
			const url = URL.createObjectURL(
				indexedBitmap(pixels, width, rows, palette)
			);
			pending = true;
			bank.image.onload = () => {
				for (let i = 0; i < runs.length; i++) {
					const { clip, use, group } = slot(i),
						{ paths, offset } = runs[i]!;
					for (let j = 0; j < paths.length; j++) {
						let path = clip.children.item(j);
						if (!path) {
							path = document.createElementNS(ns, 'path');
							clip.append(path);
						}
						path.setAttribute('d', paths[j]!);
					}
					while (clip.children.length > paths.length)
						clip.lastElementChild!.remove();
					use.setAttribute('href', '#' + bank.image.id);
					use.setAttribute('y', String(-offset));
					group.style.display = '';
				}
				for (let i = runs.length; i < slots.length; i++)
					slots[i]!.group.style.display = 'none';
				pending = false;
				next = 1 - next;
			};
			bank.image.onerror = () => {
				pending = false;
			};
			bank.image.setAttribute('href', url);
			if (bank.url) URL.revokeObjectURL(bank.url);
			bank.url = url;
		},
	};
}
