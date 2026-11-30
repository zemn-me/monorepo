export interface Swatches {
	at(u: number, v: number): number;
}

// Reduce a texture to material swatches once. Each swatch is the palette
// colour closest to the mean, so trim and door markings keep their hues.
export function wadMaterials(byName: (name: string) => DataView | undefined) {
	const palette = byName('PLAYPAL')!;
	const definitions: { file: DataView; offset: number }[] = [];
	for (const name of ['TEXTURE1', 'TEXTURE2']) {
		const file = byName(name);
		if (!file) continue;
		const count = file.getUint32(0, true);
		for (let i = 0; i < count; i++)
			definitions.push({ file, offset: file.getUint32(4 + i * 4, true) });
	}
	const pnames = byName('PNAMES')!;
	const decoder = new TextDecoder();
	const wallCache = new Map<number, Swatches>(),
		flatCache = new WeakMap<DataView, Swatches>();
	const nearest = new Map<number, number>();
	function average(r: number, g: number, b: number, n: number) {
		r = Math.round(r / n);
		g = Math.round(g / n);
		b = Math.round(b / n);
		const key = (r << 16) | (g << 8) | b;
		const hit = nearest.get(key);
		if (hit !== undefined) return hit;
		let best = 0,
			distance = Infinity;
		for (let i = 0; i < 256; i++) {
			const d =
				(r - palette.getUint8(i * 3)) ** 2 +
				(g - palette.getUint8(i * 3 + 1)) ** 2 +
				(b - palette.getUint8(i * 3 + 2)) ** 2;
			if (d < distance) {
				best = i;
				distance = d;
			}
		}
		nearest.set(key, best);
		return best;
	}
	function reduce(
		pixels: Uint8Array,
		width: number,
		height: number
	): Swatches {
		const columns = Math.ceil(width / 8),
			rows = Math.ceil(height / 8),
			samples = new Uint8Array(columns * rows);
		for (let y = 0; y < height; y += 8)
			for (let x = 0; x < width; x += 8) {
				let r = 0,
					g = 0,
					b = 0,
					n = 0;
				for (let v = y; v < Math.min(height, y + 8); v++)
					for (let u = x; u < Math.min(width, x + 8); u++) {
						const i = pixels[v * width + u]! * 3;
						r += palette.getUint8(i);
						g += palette.getUint8(i + 1);
						b += palette.getUint8(i + 2);
						n++;
					}
				samples[(y >> 3) * columns + (x >> 3)] = average(r, g, b, n);
			}
		return {
			at(u, v) {
				const x = ((Math.floor(u) % width) + width) % width,
					y = ((Math.floor(v) % height) + height) % height;
				return samples[(y >> 3) * columns + (x >> 3)]!;
			},
		};
	}
	return {
		flat(file: DataView) {
			let result = flatCache.get(file);
			if (!result) {
				result = reduce(
					new Uint8Array(file.buffer, file.byteOffset, 4096),
					64,
					64
				);
				flatCache.set(file, result);
			}
			return result;
		},
		wall(index: number) {
			const hit = wallCache.get(index);
			if (hit) return hit;
			const { file, offset } = definitions[index]!;
			const width = file.getUint16(offset + 12, true),
				height = file.getUint16(offset + 14, true);
			const pixels = new Uint8Array(width * height),
				count = file.getUint16(offset + 20, true);
			for (let i = 0; i < count; i++) {
				const at = offset + 22 + i * 10,
					ox = file.getInt16(at, true),
					oy = file.getInt16(at + 2, true);
				const nameOffset = 4 + 8 * file.getUint16(at + 4, true);
				const name = decoder
					.decode(
						new Uint8Array(
							pnames.buffer,
							pnames.byteOffset + nameOffset,
							8
						)
					)
					.replace(/\0+$/, '');
				const patch = byName(name);
				if (!patch) continue;
				const pw = patch.getUint16(0, true);
				for (
					let x = Math.max(0, -ox);
					x < Math.min(pw, width - ox);
					x++
				) {
					let post = patch.getUint32(8 + x * 4, true);
					while (patch.getUint8(post) !== 255) {
						const y = oy + patch.getUint8(post),
							length = patch.getUint8(post + 1);
						for (
							let j = Math.max(0, -y);
							j < Math.min(length, height - y);
							j++
						)
							pixels[(y + j) * width + ox + x] = patch.getUint8(
								post + 3 + j
							);
						post += 4 + length;
					}
				}
			}
			const result = reduce(pixels, width, height);
			wallCache.set(index, result);
			return result;
		},
	};
}
