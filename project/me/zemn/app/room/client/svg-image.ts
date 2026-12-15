// Standalone SVG images do not inherit the page stylesheet. Preserve the site's
// resolved ink and fill when painting shared artwork onto room surfaces.
export async function rasterizeSvg(source: SVGSVGElement, pixelWidth: number) {
	const svg = source.cloneNode(true) as SVGSVGElement;
	const parts = svg.querySelectorAll('*');
	source.querySelectorAll('*').forEach((part, i) => {
		const paint = getComputedStyle(part);
		parts[i]!.setAttribute('fill', paint.fill);
		parts[i]!.setAttribute('stroke', paint.stroke);
	});
	const { width, height } = source.viewBox.baseVal;
	svg.setAttribute('width', String(pixelWidth));
	svg.setAttribute('height', String((pixelWidth * height) / width));
	const image = new Image();
	image.src =
		'data:image/svg+xml;charset=utf-8,' +
		encodeURIComponent(new XMLSerializer().serializeToString(svg));
	await image.decode();
	return image;
}
