const width = 320;
const height = 200;
const ns = 'http://www.w3.org/2000/svg';

// Each palette entry owns one persistent SVG path. A subpath is a run of
// equally coloured pixels on a scanline, stroked at the sample height.
export function renderer(screen: Element) {
	const layers = Array.from({ length: 256 }, () => {
		const path = document.createElementNS(ns, 'path');
		screen.append(path);
		return { path, segments: [] as string[], geometry: '', color: -1 };
	});
	const positions = Array.from({ length: width }, (_, x) => 'M' + x + ' ');
	const lengths = Array.from({ length: width + 1 }, (_, n) => 'h' + n);
	const rows = Array.from({ length: height }, (_, y) => String(y + 0.5));
	return (
		frame: Uint8Array,
		palette: Uint8Array,
		step: 1 | 2,
		coverage?: Uint8Array
	) => {
		screen.setAttribute('stroke-width', String(step));
		for (let y = 0; y < height; y += step) {
			const offset = y * width;
			const row = step === 1 ? rows[y]! : String(y + 1);
			for (let x = 0; x < width; ) {
				const start = x;
				const color = frame[offset + x]!;
				const visible =
					color !== 0 || !coverage || coverage[offset + x] !== 0;
				do {
					x += step;
				} while (
					x < width &&
					frame[offset + x] === color &&
					(color !== 0 ||
						!coverage ||
						(coverage[offset + x] !== 0) === visible)
				);
				if (!visible) continue;
				layers[color]!.segments.push(
					positions[start]! + row + lengths[x - start]!
				);
			}
		}
		for (const [i, layer] of layers.entries()) {
			const rgb =
				(palette[i * 3]! << 16) |
				(palette[i * 3 + 1]! << 8) |
				palette[i * 3 + 2]!;
			if (rgb !== layer.color) {
				layer.path.setAttribute(
					'stroke',
					'#' + rgb.toString(16).padStart(6, '0')
				);
				layer.color = rgb;
			}
			const geometry = layer.segments.join('');
			layer.segments.length = 0;
			if (geometry !== layer.geometry) {
				layer.path.setAttribute('d', geometry);
				layer.geometry = geometry;
			}
		}
	};
}
