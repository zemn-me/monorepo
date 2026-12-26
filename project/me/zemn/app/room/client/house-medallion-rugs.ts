type Loom = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const tau = Math.PI * 2;

// Drawn in units of 1/1000 of the short side so flowers remain round.
function bands(c: Loom, length: number, stripes: ReadonlyArray<readonly [number, string]>) {
	for (const [inset, colour] of stripes) {
		c.fillStyle = colour;
		c.fillRect(inset, inset, length - inset * 2, 1000 - inset * 2);
	}
}

function borders(c: Loom, length: number, inset: number, draw: (span: number) => void) {
	for (const [x, y, angle, span] of [
		[inset, inset, 0, length], [length - inset, inset, tau / 4, 1000],
		[length - inset, 1000 - inset, tau / 2, length], [inset, 1000 - inset, -tau / 4, 1000],
	] as const) {
		c.save();
		c.translate(x, y);
		c.rotate(angle);
		draw(span - 2 * inset);
		c.restore();
	}
}

function stroke(c: Loom, colour: string, width: number) {
	c.strokeStyle = colour;
	c.lineWidth = width;
	c.stroke();
}

function leaf(c: Loom, x: number, y: number, angle: number, size: number, fill: string, vein: string) {
	c.save();
	c.translate(x, y);
	c.rotate(angle);
	c.scale(size, size);
	c.beginPath();
	c.moveTo(0, 0);
	c.bezierCurveTo(0.16, -0.34, 0.65, -0.28, 1, 0);
	c.bezierCurveTo(0.63, 0.07, 0.38, 0.49, 0, 0);
	c.fillStyle = fill;
	c.fill();
	c.beginPath();
	c.moveTo(0.06, 0.02);
	c.quadraticCurveTo(0.55, -0.04, 0.86, 0);
	stroke(c, vein, 0.056);
	c.restore();
}

function flower(c: Loom, x: number, y: number, r: number, petals: number, face: string, shadow: string, pollen: string) {
	c.save();
	c.translate(x, y);
	c.scale(r, r);
	for (let i = 0; i < petals; i++) {
		c.rotate(tau / petals);
		c.beginPath();
		c.moveTo(0, 0);
		c.bezierCurveTo(-0.45, -0.38, -0.29, -0.94, -0.12, -0.88);
		c.quadraticCurveTo(0, -1.13, 0.13, -0.9);
		c.bezierCurveTo(0.42, -0.97, 0.21, -0.33, 0, 0);
		c.fillStyle = face;
		c.fill();
		stroke(c, shadow, 0.05);
		c.beginPath();
		c.moveTo(0, -0.73);
		c.quadraticCurveTo(-0.1, -0.49, 0, -0.24);
		stroke(c, pollen, 0.046);
	}
	c.beginPath();
	c.arc(0, 0, 0.24, 0, tau);
	c.fillStyle = pollen;
	c.fill();
	stroke(c, shadow, 0.065);
	c.restore();
}

const indigo = '#213e4b', madder = '#983f32', wheat = '#c4a165', blue = '#51777b';
const claret = '#773e40', parchment = '#d5bf97', sage = '#677258';

function ushakMedallion(c: Loom, x: number, rx: number, ry: number) {
	c.save();
	c.translate(x, 500);
	c.scale(rx, ry);
	// The stepped serrations and four elongated tips give the border its knotted silhouette.
	const contour = new Path2D();
	for (let i = 0; i < 128; i++) {
		const angle = tau * i / 128;
		const r = 0.87 + 0.1 * Math.cos(4 * angle) + 0.05 * Math.cos(32 * angle);
		const px = Math.cos(angle) * r, py = Math.sin(angle) * r;
		if (i === 0) contour.moveTo(px, py);
		else contour.lineTo(px, py);
	}
	contour.closePath();
	c.fillStyle = indigo;
	c.fill(contour);
	c.strokeStyle = wheat;
	c.lineWidth = 0.018;
	c.stroke(contour);
	c.scale(0.92, 0.92);
	c.strokeStyle = blue;
	c.stroke(contour);
	for (let i = 0; i < 12; i++) {
		c.save();
		c.rotate(tau * i / 12);
		c.beginPath();
		c.moveTo(0.16, 0);
		c.bezierCurveTo(0.39, -0.19, 0.7, 0.16, 0.79, 0);
		stroke(c, wheat, 0.012);
		leaf(c, 0.43, -0.01, -0.91, 0.22, blue, wheat);
		leaf(c, 0.55, 0.04, 0.92, 0.18, madder, wheat);
		flower(c, 0.76, 0, 0.1, 5, i % 2 ? wheat : madder, indigo, wheat);
		c.restore();
	}
	flower(c, 0, 0, 0.29, 8, madder, wheat, wheat);
	c.restore();
}

// Original interpretation of the repeat and abruptly cropped end medallions at Hardwick, NT 1129800.
export function hardwickUshak(c: Loom, w: number, h: number) {
	const length = 1000 * w / h;
	c.save();
	c.scale(h / 1000, h / 1000);
	bands(c, length, [[0, indigo], [6, wheat], [10, madder], [22, wheat], [25, indigo],
		[103, wheat], [107, madder], [120, wheat], [124, indigo], [128, madder]]);
	for (const inset of [16, 113]) borders(c, length, inset, span => {
		const count = Math.max(1, Math.round(span / 17)), step = span / count;
		for (let i = 0; i < count; i++) leaf(c, i * step, 2, -0.37, step, wheat, indigo);
	});
	borders(c, length, 64, span => {
		const count = Math.max(2, 2 * Math.round(span / 125)), step = span / count;
		for (let i = 0; i < count; i++) {
			const x = step * i;
			c.beginPath();
			c.moveTo(x, 0);
			c.bezierCurveTo(x + step * 0.28, -25, x + step * 0.69, 25, x + step, 0);
			stroke(c, wheat, 2.7);
			leaf(c, x + step * 0.43, -2, -0.91, 24, blue, wheat);
			leaf(c, x + step * 0.55, 3, 0.89, 20, blue, wheat);
			flower(c, x, 0, 27, i % 2 ? 6 : 8, i % 2 ? madder : wheat, indigo, '#d3b67e');
		}
	});
	c.beginPath();
	c.rect(128, 128, length - 256, 744);
	c.clip();
	for (let row = 0; row < 8; row++) {
		const y = 145 + row * 102;
		for (let x = 100 - (row % 2) * 68; x < length; x += 136) {
			c.beginPath();
			c.moveTo(x, y);
			c.bezierCurveTo(x + 43, y - 65, x + 75, y + 58, x + 136, y);
			stroke(c, '#663b33', 3.5);
			leaf(c, x + 50, y - 9, -0.9, 28, '#af7647', madder);
			leaf(c, x + 78, y + 11, 1, 24, blue, indigo);
			flower(c, x + 12, y - 10, 12, 5, wheat, madder, indigo);
			// Split palmettes in the interstices of neighbouring vine scrolls.
			c.save();
			c.translate(x + 67, y + 48);
			for (const dir of [-1, 1]) {
				c.save();
				c.scale(dir, 1);
				c.beginPath();
				c.moveTo(0, 12);
				c.bezierCurveTo(12, 5, 32, -3, 26, -16);
				c.bezierCurveTo(19, -23, 10, -12, 17, -8);
				stroke(c, '#b97848', 3);
				leaf(c, 6, 5, -0.97, 16, '#78433a', wheat);
				c.restore();
			}
			flower(c, 0, -9, 8, 6, '#ae7854', madder, wheat);
			c.restore();
		}
	}
	const pitch = (length - 185) / 2, radius = Math.min(355, pitch * 0.41);
	for (let i = -1; i < 2; i++) ushakMedallion(c, length * 0.48 + i * pitch, radius, 252);
	c.restore();
}

function bouquet(c: Loom, x: number, y: number, angle: number, scale: number) {
	c.save();
	c.translate(x, y);
	c.rotate(angle);
	c.scale(scale, scale);
	for (const [dx, dy, size, kind] of [[-45, -42, 15, 0], [40, -54, 18, 1], [-22, -82, 20, 1],
		[15, -99, 15, 2], [0, -58, 24, 0], [27, -27, 13, 2]] as const) {
		c.beginPath();
		c.moveTo(-4, 9);
		c.quadraticCurveTo(dx * 0.52, dy * 0.3, dx, dy);
		stroke(c, sage, 3.8);
		leaf(c, dx * 0.34, dy * 0.33, dx < 0 ? -2.59 : -0.62, 23, sage, parchment);
		flower(c, dx, dy, size, kind === 2 ? 6 : 8, (['#ac6863', '#be9674', '#81928e'] as const)[kind], claret, '#dfc495');
	}
	c.restore();
}

// The red guilloche and scattered floral sprays follow the design vocabulary of Blickling, NT 355718.
export function blicklingAxminster(c: Loom, w: number, h: number) {
	const length = 1000 * w / h;
	c.save();
	c.scale(h / 1000, h / 1000);
	bands(c, length, [[0, claret], [8, wheat], [15, '#694b41'], [20, parchment], [27, claret],
		[103, parchment], [109, '#7a6651'], [117, wheat], [125, '#bdab87']]);
	borders(c, length, 65, span => {
		const count = Math.max(2, Math.round(span / 74)), step = span / count;
		for (let i = 0; i < count; i++) {
			const x = i * step;
			for (const sign of [-1, 1]) {
				c.beginPath();
				c.moveTo(x, 0);
				c.bezierCurveTo(x + step * 0.2, sign * 33, x + step * 0.8, sign * 33, x + step, 0);
				stroke(c, '#653c39', 10);
				stroke(c, '#cb9b75', 6);
				stroke(c, '#e1c098', 1.8);
			}
			flower(c, x + step / 2, 0, 13, 8, '#b98169', claret, parchment);
		}
		flower(c, 0, 0, 26, 10, wheat, claret, parchment);
	});
	const cx = length / 2, rx = (length - 292) / 2, ry = 353;
	// A scalloped oval garland with leaves following its tangent. Swags are punctuated by small nosegays.
	const points = 192;
	function garland(t: number): [number, number] {
		const r = 0.86 + 0.1 * Math.cos(8 * t);
		return [cx + rx * r * Math.cos(t), 500 + ry * r * Math.sin(t)];
	}
	c.beginPath();
	for (let i = 0; i <= points; i++) {
		const [x, y] = garland(i * tau / points);
		if (i === 0) c.moveTo(x, y);
		else c.lineTo(x, y);
	}
	c.closePath();
	stroke(c, '#8d735c', 6);
	stroke(c, sage, 3);
	for (let i = 0; i < points; i++) {
		const [x, y] = garland(i * tau / points), [nx, ny] = garland((i + 1) * tau / points);
		const angle = Math.atan2(ny - y, nx - x);
		leaf(c, x, y, angle + (i % 2 ? 0.86 : -0.86), 16, sage, '#a8a47b');
		if (i % 8 === 0) flower(c, x, y, i % 24 === 0 ? 19 : 10, 7, '#b87870', claret, parchment);
	}
	for (const dir of [-1, 1]) {
		const x = cx + dir * rx * 0.58;
		// Acanthus scrolls bracket the circular bosses, with leaves on both sides of each stem.
		for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
			c.save();
			c.translate(x, 500);
			c.scale(sx, sy);
			c.beginPath();
			c.moveTo(15, 59);
			c.bezierCurveTo(57, 120, 142, 119, 144, 76);
			c.bezierCurveTo(144, 45, 103, 48, 111, 75);
			c.quadraticCurveTo(118, 87, 126, 79);
			stroke(c, '#a88b63', 8);
			stroke(c, '#e0cda9', 3);
			leaf(c, 61, 97, -0.18, 37, '#9b986f', parchment);
			leaf(c, 84, 104, 0.93, 28, '#a69b73', parchment);
			flower(c, 125, 79, 11, 6, '#b78473', claret, parchment);
			c.restore();
		}
		flower(c, x, 500, 81, 14, '#c39e79', '#7c6658', parchment);
		flower(c, x, 500, 52, 11, '#a96c66', claret, parchment);
		flower(c, x, 500, 26, 8, '#858d78', '#625c4b', wheat);
		bouquet(c, cx - dir * 4, 500 + dir * 19, dir > 0 ? 0.18 : Math.PI + 0.18, 1.35);
		for (const side of [-1, 1]) {
			bouquet(c, cx + dir * (rx - 59), 500 + side * 289, Math.atan2(dir, -side), 0.73);
			bouquet(c, cx + dir * rx * 0.25, 500 + side * 162, Math.atan2(-dir, side), 0.59);
		}
	}
	flower(c, cx, 500, 30, 9, '#b57871', claret, parchment);
	c.restore();
}
