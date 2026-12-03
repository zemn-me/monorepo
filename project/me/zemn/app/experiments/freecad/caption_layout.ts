export interface Box {
	left: number;
	right: number;
	top: number;
	bottom: number;
}
function overlap(a: Box, b: Box) {
	return (
		Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
		Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
	);
}
const clamp = (n: number, lo: number, hi: number) =>
	Math.max(lo, Math.min(hi, n));
/** Place a caption as close to its preferred position as the model and earlier labels allow. */
export function captionLayout(model: Box, width: number, height: number) {
	const placed: Box[] = [];
	return (px: number, py: number, w: number, h: number) => {
		const gap = 6;
		w = Math.min(w, Math.max(1, width - 2 * gap));
		h = Math.min(h, Math.max(1, height - 2 * gap));
		const obstacles = [model, ...placed];
		const xs = [
			px,
			...obstacles.flatMap(b => [
				b.left - gap - w / 2,
				b.right + gap + w / 2,
			]),
		];
		const ys = [
			py,
			...obstacles.flatMap(b => [
				b.top - gap - h / 2,
				b.bottom + gap + h / 2,
			]),
		];
		let best: Box | undefined,
			bestCost = Infinity;
		for (const cx of xs)
			for (const cy of ys) {
				const left = clamp(cx - w / 2, gap, width - gap - w),
					top = clamp(cy - h / 2, gap, height - gap - h);
				const box = { left, top, right: left + w, bottom: top + h };
				const collision = placed.reduce(
					(sum, p) => sum + overlap(box, p),
					0
				);
				const cost =
					(4 * collision + overlap(box, model)) * 10000 +
					Math.hypot(left + w / 2 - px, top + h / 2 - py);
				if (cost < bestCost) {
					best = box;
					bestCost = cost;
				}
			}
		placed.push(best!);
		return best!;
	};
}
export function leaderEnd(box: Box, x: number, y: number) {
	return {
		x: clamp(x, box.left, box.right),
		y: clamp(y, box.top, box.bottom),
	};
}
