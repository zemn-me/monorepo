// USWDS recommends an effective 16 CSS pixels for running text.
// https://designsystem.digital.gov/components/typography/
const readingPixels = 16;
export function readingFontPixels() {
	return parseFloat(globalThis.getComputedStyle?.(document.body).fontSize)
		|| parseFloat(globalThis.getComputedStyle?.(document.documentElement).fontSize) || readingPixels;
}

const nearMargin = 0.01;

export function frameReadingSurface({
	width, height, typeHeight, pitch, fov, aspect, viewportHeight, near, mode, maxTypePixels,
}: {
	width: number; height: number; typeHeight: number; pitch: number;
	fov: number; aspect: number; viewportHeight: number; near: number;
	mode: 'fit' | 'page' | 'zoom';
	maxTypePixels?: number | undefined;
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
	const fit = Math.max(fitWidth, fitHeight);
	const page = fitWidth <= readable ? fit : edgeDepth + Math.max(width / (2 * aspect), height * cosine) * 0.56 / tangent;
	// Cap the projected em at the centre of a full spread. Explicit
	// magnification and single-page reading still use the available screen.
	const typeDistance = maxTypePixels ? focal * typeHeight * cosine / maxTypePixels : 0;
	const distance = mode === 'fit' ? Math.max(fit, typeDistance) : Math.min(readable, mode === 'zoom' ? fit / 1.5 : page);
	const halfVisible = (distance - edgeDepth) * tangent / 1.12;
	// For very short viewports enlarge the physical prop and distance together
	// to keep the near edge outside the camera's clipping plane.
	const scale = Math.max(1, (near + nearMargin) / (distance - edgeDepth));
	return {
		nearLimit: scale * (distance - edgeDepth) - nearMargin,
		distance: scale * distance, pitch: Math.sign(pitch) * tilt, scale,
		panX: distance >= fitWidth ? 0 : scale * Math.max(0, width / 2 - halfVisible * aspect),
		panY: mode === 'fit' ? 0 : scale * Math.max(0, height * cosine / 2 - halfVisible),
	};
}
