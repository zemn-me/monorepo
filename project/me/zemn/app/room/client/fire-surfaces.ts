import * as T from 'three';

// Periodic value noise keeps ember fissures and masonry grain seamless.
function hash(x: number, y: number, z: number) {
	let h =
		Math.imul(x + 1, 374761393) +
		Math.imul(y + 7, 668265263) +
		Math.imul(z + 23, 1274126177);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function grain(u: number, v: number, cells: number) {
	const x = u * cells,
		y = v * cells,
		i = Math.floor(x),
		j = Math.floor(y);
	const a = T.MathUtils.smoothstep(x - i, 0, 1),
		b = T.MathUtils.smoothstep(y - j, 0, 1);
	const corner = (dx: number, dy: number) =>
		hash((i + dx) % cells, (j + dy) % cells, 5);
	return T.MathUtils.lerp(
		T.MathUtils.lerp(corner(0, 0), corner(1, 0), a),
		T.MathUtils.lerp(corner(0, 1), corner(1, 1), a),
		b
	);
}

export function fireSurface(kind: 'coal' | 'masonry') {
	const size = 256,
		skin = new Uint8Array(size * size * 4),
		heat = new Uint8Array(skin.length);
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			const u = x / size,
				v = y / size;
			const coarse = grain(u, v, 6),
				mid = grain(u, v, 25),
				fine = grain(u, v, 88),
				grit = hash(x, y, 1);
			const vein = Math.abs(
				coarse - 0.48 + 0.24 * (mid - 0.5) + 0.075 * (fine - 0.5)
			);
			const fissure = Math.exp(-vein * vein * 1400);
			const hot = Math.min(
				1,
				(0.18 + 0.82 * grain(u, v, 3)) * fissure +
					Math.max(0, 0.4 - coarse) * 1.7
			);
			const ash = T.MathUtils.smoothstep(coarse + 0.28 * mid, 0.58, 0.94);
			const base =
				kind === 'coal'
					? 24 + 102 * ash + 30 * grit - 17 * fissure
					: 93 + 66 * coarse + 46 * mid + 48 * grit;
			const n = 4 * (x + y * size);
			skin.set(
				[
					base,
					base * (kind === 'coal' ? 0.94 : 0.89),
					base * 0.83,
					255,
				],
				n
			);
			heat.set(
				[255 * Math.sqrt(hot), 188 * hot ** 1.6, 43 * hot ** 3, 255],
				n
			);
		}
	function texture(pixels: Uint8Array<ArrayBuffer>) {
		const t = new T.DataTexture(pixels, size, size);
		t.colorSpace = T.SRGBColorSpace;
		t.wrapS = t.wrapT = T.RepeatWrapping;
		t.magFilter = T.LinearFilter;
		t.minFilter = T.LinearMipmapLinearFilter;
		t.generateMipmaps = true;
		t.needsUpdate = true;
		return t;
	}
	return {
		skin: texture(skin),
		heat: kind === 'coal' ? texture(heat) : undefined,
	};
}
