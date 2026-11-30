export interface Material {
	pixels: Uint8Array;
	width: number;
	height: number;
}

export function wadMaterials(byName: (name: string) => DataView | undefined) {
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
	const wallCache = new Map<number, Material>(),
		flatCache = new WeakMap<DataView, Material>();
	return {
		flat(file: DataView) {
			let result = flatCache.get(file);
			if (!result) {
				result = {
					pixels: new Uint8Array(file.buffer, file.byteOffset, 4096),
					width: 64,
					height: 64,
				};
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
			const result = { pixels, width, height };
			wallCache.set(index, result);
			return result;
		},
	};
}
