// BMP can carry the IWAD's eight-bit indices and palette directly, with no
// canvas, codec dependency or loss of detail. Rows are padded to four bytes.
export function indexedBitmap(
	pixels: Uint8Array,
	width: number,
	height: number,
	palette: Uint8Array
) {
	const stride = (width + 3) & ~3;
	const offset = 14 + 40 + 256 * 4;
	const bytes = new Uint8Array(offset + stride * height);
	const view = new DataView(bytes.buffer);
	view.setUint16(0, 0x4d42, true);
	view.setUint32(2, bytes.length, true);
	view.setUint32(10, offset, true);
	view.setUint32(14, 40, true);
	view.setInt32(18, width, true);
	view.setInt32(22, -height, true);
	view.setUint16(26, 1, true);
	view.setUint16(28, 8, true);
	for (let i = 0; i < 256; i++) {
		bytes[54 + i * 4] = palette[i * 3 + 2]!;
		bytes[55 + i * 4] = palette[i * 3 + 1]!;
		bytes[56 + i * 4] = palette[i * 3]!;
	}
	for (let y = 0; y < height; y++)
		bytes.set(
			pixels.subarray(y * width, (y + 1) * width),
			offset + y * stride
		);
	return new Blob([bytes], { type: 'image/bmp' });
}

const ns = 'http://www.w3.org/2000/svg';

// The engine supplies a coverage mask for sprites, grates and the HUD. Pixels
// cleared by the geometry bridge remain transparent over the SVG world.
export function artworkRenderer(screen: Element) {
	const image = document.createElementNS(ns, 'image');
	image.setAttribute('width', '320');
	image.setAttribute('height', '200');
	image.style.imageRendering = 'pixelated';
	screen.append(image);
	const width = 320,
		height = 200,
		offset = 14 + 108;
	const bytes = new Uint8Array(offset + 4 * width * height);
	const header = new DataView(bytes.buffer);
	header.setUint16(0, 0x4d42, true);
	header.setUint32(2, bytes.length, true);
	header.setUint32(10, offset, true);
	header.setUint32(14, 108, true);
	header.setInt32(18, width, true);
	header.setInt32(22, -height, true);
	header.setUint16(26, 1, true);
	header.setUint16(28, 32, true);
	header.setUint32(30, 3, true);
	[0xff0000, 0xff00, 0xff, 0xff000000, 0x73524742].forEach((mask, i) =>
		header.setUint32(54 + 4 * i, mask, true)
	);
	let pending = false,
		url = '';
	image.addEventListener('load', () => {
		pending = false;
	});
	image.addEventListener('error', () => {
		pending = false;
	});
	return (
		frame: Uint8Array,
		palette: Uint8Array,
		_step: 1 | 2,
		coverage?: Uint8Array
	) => {
		if (pending) return;
		for (let i = 0; i < frame.length; i++) {
			const color = frame[i]!,
				at = offset + i * 4;
			bytes[at] = palette[color * 3 + 2]!;
			bytes[at + 1] = palette[color * 3 + 1]!;
			bytes[at + 2] = palette[color * 3]!;
			bytes[at + 3] = color || !coverage || coverage[i] ? 255 : 0;
		}
		const next = URL.createObjectURL(
			new Blob([bytes], { type: 'image/bmp' })
		);
		pending = true;
		image.setAttribute('href', next);
		if (url) URL.revokeObjectURL(url);
		url = next;
	};
}
