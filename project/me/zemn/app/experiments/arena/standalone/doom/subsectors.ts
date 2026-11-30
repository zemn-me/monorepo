import { wadMaterials } from './materials.js';
type Vertex = readonly [number, number];
type Polygon = Vertex[];

// Classic SEGS omit the invisible edges introduced by BSP splits. Intersect
// each leaf's inherited convex cell with its directed wall half-planes.
function halfPlane(
	polygon: Polygon,
	x: number,
	y: number,
	dx: number,
	dy: number,
	side: number
): Polygon {
	const result: Polygon = [];
	for (let i = 0; i < polygon.length; i++) {
		const a = polygon[i]!,
			b = polygon[(i + 1) % polygon.length]!;
		const da = side * (dx * (a[1] - y) - dy * (a[0] - x));
		const db = side * (dx * (b[1] - y) - dy * (b[0] - x));
		if (da >= 0) result.push(a);
		if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
			const t = da / (da - db);
			result.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
		}
	}
	return result;
}

// Keep the floor material aligned across neighbouring BSP leaves.
export function planeTiles(cell: Polygon) {
	const xs = cell.map(v => v[0]),
		ys = cell.map(v => v[1]);
	const left = Math.min(...xs),
		right = Math.max(...xs),
		bottom = Math.min(...ys),
		top = Math.max(...ys);
	const size = Math.max(
		16,
		2 ** Math.ceil(Math.log2(Math.max(right - left, top - bottom) / 12))
	);
	const tiles: { polygon: Polygon; u: number; v: number }[] = [];
	for (let x = Math.floor(left / size) * size; x < right; x += size) {
		const strip = halfPlane(
			halfPlane(cell, x, 0, 0, 1, -1),
			x + size,
			0,
			0,
			1,
			1
		);
		for (let y = Math.floor(bottom / size) * size; y < top; y += size) {
			const polygon = halfPlane(
				halfPlane(strip, 0, y, 1, 0, 1),
				0,
				y + size,
				1,
				0,
				-1
			);
			if (polygon.length >= 3)
				tiles.push({ polygon, u: x + size / 2, v: -y - size / 2 });
		}
	}
	return tiles;
}

export function campaignGeometry(wad: Uint8Array) {
	const data = new DataView(wad.buffer, wad.byteOffset, wad.byteLength);
	const count = data.getUint32(4, true),
		directory = data.getUint32(8, true);
	const lumps: DataView[] = [];
	const names = new Map<string, number>();
	const decoder = new TextDecoder();
	for (let i = 0; i < count; i++) {
		const offset = directory + i * 16;
		names.set(
			decoder
				.decode(wad.subarray(offset + 8, offset + 16))
				.replace(/\0+$/, ''),
			i
		);
		lumps.push(
			new DataView(
				wad.buffer,
				wad.byteOffset + data.getUint32(offset, true),
				data.getUint32(offset + 4, true)
			)
		);
	}
	return {
		materials: wadMaterials(name => {
			const index = names.get(name);
			return index === undefined ? undefined : lumps[index];
		}),
		flat(index: number) {
			return lumps[index]!;
		},
		map(label: string) {
			const marker = names.get(label);
			if (marker === undefined) throw new Error('Missing map ' + label);
			const vertices = lumps[marker + 4]!,
				segs = lumps[marker + 5]!,
				leaves = lumps[marker + 6]!,
				nodes = lumps[marker + 7]!;
			const vertex = (index: number): Vertex => [
				vertices.getInt16(index * 4, true),
				vertices.getInt16(index * 4 + 2, true),
			];
			const polygons: Polygon[] = [];
			function visit(child: number, cell: Polygon) {
				if (child & 0x8000) {
					const index = child & 0x7fff;
					const first = leaves.getUint16(index * 4 + 2, true),
						count = leaves.getUint16(index * 4, true);
					for (let i = first; i < first + count; i++) {
						const a = vertex(segs.getUint16(i * 12, true)),
							b = vertex(segs.getUint16(i * 12 + 2, true));
						cell = halfPlane(
							cell,
							a[0],
							a[1],
							b[0] - a[0],
							b[1] - a[1],
							-1
						);
					}
					polygons[index] = cell;
					return;
				}
				const at = child * 28,
					x = nodes.getInt16(at, true),
					y = nodes.getInt16(at + 2, true);
				const dx = nodes.getInt16(at + 4, true),
					dy = nodes.getInt16(at + 6, true);
				visit(
					nodes.getUint16(at + 24, true),
					halfPlane(cell, x, y, dx, dy, -1)
				);
				visit(
					nodes.getUint16(at + 26, true),
					halfPlane(cell, x, y, dx, dy, 1)
				);
			}
			visit(nodes.byteLength ? nodes.byteLength / 28 - 1 : 0x8000, [
				[-32768, -32768],
				[32768, -32768],
				[32768, 32768],
				[-32768, 32768],
			]);
			return polygons;
		},
	};
}
