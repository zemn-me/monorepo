// USWDS recommends an effective 16 CSS pixels for running text.
// https://designsystem.digital.gov/components/typography/
const readingPixels = 16;
const nearMargin = 0.01;

export function frameReadingSurface({
	width, visibleWidth = width, height, typeHeight, pitch, fov, aspect, viewportHeight, near, wholeSpread = false, minimumMagnification = 1,
}: {
	width: number; visibleWidth?: number; height: number; typeHeight: number; pitch: number;
	fov: number; aspect: number; viewportHeight: number; near: number; wholeSpread?: boolean; minimumMagnification?: number;
}) {
	const tangent = Math.tan(fov * Math.PI / 360);
	const focal = viewportHeight / (2 * tangent);
	const flatDistance = focal * typeHeight / readingPixels;
	// On small screens, excessive foreshortening makes a tilted line shrink
	// even as the reader moves closer. Retain as much of the tilt as will fit.
	const tilt = Math.min(Math.abs(pitch), Math.atan(flatDistance / (8 * height)));
	const cosine = Math.cos(tilt);
	const edgeDepth = height * Math.sin(tilt) / 2;
	const limit = flatDistance * cosine;
	// At the far edge, even with the centre panned by half the sheet height,
	// an em projects to at least focal * em * cos * (d-edge)/(d+edge)^2.
	const readable = (limit - 2 * edgeDepth + Math.sqrt(limit * (limit - 8 * edgeDepth))) / 2;
	const fitWidth = edgeDepth + width * 0.56 / (aspect * tangent);
	const fitHeight = height * cosine * 0.56 / tangent;
	const fit = fitWidth <= readable || wholeSpread
		? Math.max(fitWidth, fitHeight)
		: edgeDepth + Math.max(visibleWidth / aspect, height * cosine) * 0.56 / tangent;
	const distance = wholeSpread ? fit : Math.min(readable, fit / minimumMagnification);
	const halfVisible = (distance - edgeDepth) * tangent / 1.12;
	// For very short viewports enlarge the physical prop and distance together
	// to keep the near edge outside the camera's clipping plane.
	const scale = Math.max(1, (near + nearMargin) / (distance - edgeDepth));
	return {
		nearLimit: scale * (distance - edgeDepth) - nearMargin,
		distance: scale * distance, pitch: Math.sign(pitch) * tilt, scale,
		panX: wholeSpread || distance >= fitWidth ? 0 : scale * Math.max(0, width / 2 - halfVisible * aspect),
		panY: wholeSpread ? 0 : scale * Math.max(0, height * cosine / 2 - halfVisible),
	};
}
