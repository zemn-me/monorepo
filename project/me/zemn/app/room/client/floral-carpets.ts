// Original drawings. All motifs use one scale in both axes, measured in
// thousandths of the carpet's short side. Only the repeat spacing varies.
type Loom = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const outlines = new Map<string, Path2D>();
const ink = '#3e3831', flax = '#e4c894', ochre = '#c79b50';
const sage = '#909666', myrtle = '#526953', indigo = '#364c59';
const coral = '#d78975', rose = '#ac5b56', claret = '#753b3f';

function path(d: string) {
	let p = outlines.get(d);
	if (!p) {
		p = new Path2D(d);
		outlines.set(d, p);
	}
	return p;
}

function stitch(c: Loom, d: string, color: string, width: number) {
	c.strokeStyle = color;
	c.lineWidth = width;
	c.stroke(path(d));
}

function shape(c: Loom, d: string, color: string) {
	c.fillStyle = color;
	c.fill(path(d));
	stitch(c, d, ink, 1.3);
}

function at(c: Loom, x: number, y: number, angle: number, size: number, draw: () => void) {
	c.save();
	c.translate(x, y);
	c.rotate(angle);
	c.scale(size, size);
	draw();
	c.restore();
}

function dot(c: Loom, x: number, y: number, r: number, dye: string) {
	c.fillStyle = dye;
	c.beginPath();
	c.arc(x, y, r, 0, 2 * Math.PI);
	c.fill();
}

function leaf(c: Loom, x: number, y: number, angle: number, size: number, dye = sage) {
	at(c, x, y, angle, size, () => {
		shape(c, 'M0 0 Q-17 -8 -12 -24 L-9 -22 Q-13 -32 -3 -44 Q9 -32 11 -21 L8 -22 Q12 -7 0 0 Z', dye);
		stitch(c, 'M0 -1 Q-3 -16 -3 -37 M-2 -14 L-9 -21 M-3 -22 L3 -29', flax, 1.4);
	});
}

function blossom(c: Loom, x: number, y: number, r: number, dye: string) {
	at(c, x, y, 0, r / 20, () => {
		for (let i = 0; i < 6; i++) {
			c.rotate(Math.PI / 3);
			shape(c, 'M0 -2 Q-10 -5 -10 -13 Q-11 -20 -4 -19 Q0 -23 4 -19 Q12 -19 9 -12 Q8 -5 0 -2 Z', dye);
			stitch(c, 'M0 -5 Q-4 -9 -3 -13', flax, 1.2);
		}
		dot(c, 0, 0, 6, ink);
		dot(c, 0, 0, 4.5, ochre);
		dot(c, -1, -1, 1.2, flax);
	});
}

function lotus(c: Loom, x: number, y: number, angle: number, size: number) {
	at(c, x, y, angle, size, () => {
		for (const a of [-1, 1, -0.59, 0.59, 0]) {
			at(c, 0, 2, a, 1 - Math.abs(a) * 0.24, () => {
				shape(c, 'M0 0 C-16 -9 -18 -25 -7 -38 Q-2 -44 0 -55 Q4 -46 10 -40 C20 -24 13 -9 0 0 Z', Math.abs(a) === 1 ? sage : flax);
				shape(c, 'M0 -5 Q-14 -24 -1 -40 Q10 -24 0 -5 Z', Math.abs(a) === 1 ? myrtle : coral);
				stitch(c, 'M0 -10 Q-4 -21 -1 -32', claret, 1.6);
			});
		}
		shape(c, 'M-22 -7 Q-8 -8 0 -1 Q10 -8 22 -7 Q14 1 2 6 L0 13 L-3 6 Q-14 1 -22 -7 Z', sage);
	});
}

function frames(c: Loom, length: number, colors: readonly (readonly [number, string])[]) {
	for (const [inset, dye] of colors) {
		c.fillStyle = dye;
		c.fillRect(inset, inset, length - 2 * inset, 1000 - 2 * inset);
	}
}

function borders(c: Loom, length: number, garden: boolean) {
	const offset = 78;
	for (const [x, y, span, angle] of [
		[offset, offset, length - 2 * offset, 0],
		[length - offset, offset, 1000 - 2 * offset, Math.PI / 2],
		[length - offset, 1000 - offset, length - 2 * offset, Math.PI],
		[offset, 1000 - offset, 1000 - 2 * offset, -Math.PI / 2],
	] as const) {
		at(c, x, y, angle, 1, () => {
			const n = Math.max(1, Math.round(span / (garden ? 95 : 106)));
			const step = span / n;
			for (let i = 0; i < n; i++) {
				at(c, i * step, 0, 0, 1, () => {
					c.beginPath();
					c.moveTo(0, 0);
					c.bezierCurveTo(step * 0.35, -62, step * 0.65, 62, step, 0);
					c.strokeStyle = ochre;
					c.lineWidth = 3.4;
					c.stroke();
					leaf(c, step * 0.30, -14, -1.1, 0.56);
					leaf(c, step * 0.74, 17, 1.95, 0.55, '#718474');
					blossom(c, step / 2, 0, garden ? 18 : 23, garden ? flax : coral);
					if (garden) lotus(c, step * 0.04, -1, Math.PI, 0.33);
				});
			}
			blossom(c, 0, 0, 29, garden ? coral : rose);
			for (const depth of [-56, 55]) {
				const knots = Math.max(1, Math.round(span / 17));
				for (let i = 0; i < knots; i++) {
					at(c, i * span / knots, depth, 0, 1, () => {
						shape(c, 'M-7 0 L0 -4 L7 0 L0 4 Z', i % 2 ? ochre : flax);
					});
				}
			}
		});
	}
}

function begin(c: Loom, h: number) {
	c.save();
	c.scale(h / 1000, h / 1000);
	c.lineJoin = 'round';
	c.lineCap = 'round';
}

function field(c: Loom, length: number) {
	c.beginPath();
	c.rect(145, 145, length - 290, 710);
	c.clip();
}

// Scarlet field with opposed lotus fans and flowering stems, after the
// colour and border arrangement of the Stourhead carpet (NT 732971).
export function stourheadLotus(c: Loom, w: number, h: number) {
	const length = 1000 * w / h;
	begin(c, h);
	frames(c, length, [[0, ink], [5, ochre], [11, claret], [17, indigo], [28, flax],
		[32, claret], [37, '#a2525c'], [119, claret], [124, flax], [128, indigo],
		[139, ochre], [144, '#973e39']]);
	borders(c, length, false);
	field(c, length);
	const count = Math.max(1, Math.round((length - 290) / 255));
	const repeat = (length - 290) / count;
	for (let i = -1; i <= count; i++) {
		const x = 145 + (i + 0.5) * repeat;
		for (const side of [-1, 1]) {
			at(c, x, 500, side < 0 ? Math.PI : 0, 1, () => {
				const vine = 'M0 0 C-74 -60 77 -94 7 -166 C-39 -210 -45 -260 0 -305';
				stitch(c, vine, ink, 6);
				stitch(c, vine, ochre, 3.2);
				stitch(c, 'M9 -91 C38 -113 59 -97 51 -73 M7 -166 C42 -165 61 -193 49 -217 M-22 -221 C-48 -229 -66 -209 -57 -194', ochre, 2.5);
				lotus(c, 0, -298, 0.4, 1.04);
				lotus(c, 49, -217, -0.34, 0.69);
				blossom(c, 51, -73, 19, coral);
				blossom(c, -57, -194, 17, flax);
				leaf(c, -14, -37, -0.85, 1);
				leaf(c, 25, -113, 0.86, 0.87, '#718978');
				leaf(c, -14, -194, -1.28, 0.95);
				leaf(c, -30, -249, -0.55, 0.86, '#718978');
				at(c, repeat * 0.5, -136, 0.28, 0.8, () => {
					stitch(c, 'M-12 58 Q16 34 0 0 Q-12 -29 9 -51 M-2 32 Q-28 23 -22 7 M-4 -16 Q21 -15 23 -31', ochre, 2.7);
					leaf(c, -5, 46, -0.9, 0.55);
					leaf(c, -4, -16, -0.95, 0.53);
					blossom(c, -22, 7, 10, coral);
					blossom(c, 23, -31, 9, ochre);
					lotus(c, 9, -51, 0.45, 0.37);
				});
				leaf(c, repeat * 0.5, -280, -0.88, 0.47);
				blossom(c, repeat * 0.5, -296, 13, ochre);
				lotus(c, repeat * 0.5, -26, Math.PI, 0.44);
			});
		}
		blossom(c, x, 500, 26, flax);
	}
	c.restore();
}

// A folded acanthus leaf. The recurved lobes and contrasting underside
// keep the silhouette legible after the weave downsamples in the room.
function acanthus(c: Loom, x: number, y: number, angle: number, size: number, dye: string) {
	at(c, x, y, angle, size, () => {
		shape(c, 'M0 0 Q-18 -4 -26 -20 Q-19 -19 -14 -20 Q-32 -29 -29 -47 Q-21 -39 -16 -40 Q-31 -55 -24 -70 Q-17 -59 -13 -60 Q-20 -82 -5 -93 Q-4 -79 3 -77 Q6 -94 26 -102 Q14 -83 17 -71 Q24 -78 30 -76 Q28 -58 15 -47 Q25 -52 31 -50 Q26 -32 11 -23 Q22 -25 24 -22 Q15 -7 0 0 Z', dye);
		shape(c, 'M0 -1 Q1 -24 -5 -41 Q-12 -66 18 -92 Q-1 -66 2 -49 Q10 -23 0 -1 Z', '#79958b');
		stitch(c, 'M0 -1 Q4 -22 -3 -44 Q-10 -64 19 -94 M-2 -22 Q-14 -27 -22 -36 M-4 -43 Q-14 -48 -20 -59 M0 -30 Q15 -37 23 -45 M-2 -55 Q11 -59 17 -69', flax, 1.6);
	});
}

// Blue ground and a madder flowering border refer to the 1890 Hammersmith
// carpet at Wightwick (NT 1289677). Serpentine sprigs interleave in half drop.
export function hammersmithGarden(c: Loom, w: number, h: number) {
	const length = 1000 * w / h;
	begin(c, h);
	frames(c, length, [[0, indigo], [6, ochre], [11, claret], [16, myrtle],
		[28, flax], [32, ink], [36, '#944d4b'], [120, ink], [125, flax],
		[129, myrtle], [138, ochre], [142, ink], [145, '#35586b']]);
	borders(c, length, true);
	field(c, length);
	// Each fork joins the next two forks. The broad leaves follow the rising
	// diagonals; the returning branches carry smaller serrated leaves and berries.
	const halfStep = 119, rise = 155;
	for (let j = -1; j <= 5; j++) {
		const stagger = j % 2 === 0 ? 0 : halfStep;
		for (let i = -1; i <= Math.ceil((length - 290) / (2 * halfStep)); i++) {
			const x = 145 + 2 * halfStep * i + stagger;
			const y = 145 + j * rise;
			at(c, x, y, 0, 1, () => {
				const main = 'M0 0 C12 -42 70 -30 76 -73 C82 -105 90 -130 119 -155';
				const fork = 'M0 0 C-38 -10 -28 -53 -55 -81 C-74 -100 -115 -104 -119 -155';
				stitch(c, main, ink, 10);
				stitch(c, main, sage, 6);
				stitch(c, fork, ink, 8);
				stitch(c, fork, '#94a17c', 4.8);
				stitch(c, 'M47 -39 Q42 -67 14 -79 M77 -87 Q105 -77 124 -97 M-45 -66 Q-22 -68 -19 -95 M-88 -106 Q-87 -130 -65 -143', sage, 3.5);

				acanthus(c, 29, -30, -0.65, 0.93, '#a9ad78');
				acanthus(c, 83, -105, 0.84, 0.70, '#839579');
				leaf(c, -25, -27, -1.4, 0.95, '#79958b');
				leaf(c, -42, -67, 0.35, 0.78, '#94a17c');
				leaf(c, -82, -102, -1.32, 0.96, '#839579');
				leaf(c, -97, -119, 0.32, 0.58, '#94a17c');
				leaf(c, 110, -85, 1.85, 0.54);
				blossom(c, 124, -97, 15, rose);
				blossom(c, -65, -143, 11, flax);
				blossom(c, -19, -95, 12, coral);
				blossom(c, 0, 0, 23, (i + j) % 2 === 0 ? coral : flax);
			});
		}
	}
	c.restore();
}

// Brown-ground Axminster with red and blue flowers, after Berrington Hall
// (NT 618155.1). An ogee trellis cradles alternating cabbage roses and
// cornflowers, with three increasingly tight turns of petals in each rose.
function cabbageRose(c: Loom, x: number, y: number, size: number) {
	at(c, x, y, 0.23, size, () => {
		for (const [scale, dye] of [[1, '#ae5554'], [0.68, '#cd7468'], [0.38, '#e5987a']] as const) {
			at(c, 0, 0, scale * 4, scale, () => {
				for (let i = 0; i < 5; i++) {
					c.rotate(2 * Math.PI / 5);
					shape(c, 'M-7 -2 Q-21 -9 -18 -19 Q-11 -26 -3 -23 Q4 -28 12 -22 Q19 -14 12 -7 Q3 -14 -7 -2 Z', dye);
					stitch(c, 'M-12 -17 Q-8 -21 -2 -19 Q4 -22 9 -18', '#efab8a', 1.5);
				}
			});
		}
		dot(c, 0, 0, 3, claret);
	});
}

function cornflower(c: Loom, x: number, y: number, size: number) {
	at(c, x, y, 0, size, () => {
		for (let i = 0; i < 7; i++) {
			c.rotate(2 * Math.PI / 7);
			shape(c, 'M-2 -3 Q-9 -12 -8 -23 L-3 -20 L0 -28 L3 -21 L8 -24 Q10 -14 2 -3 Z', '#829eae');
			stitch(c, 'M0 -6 L-3 -17 M1 -9 L3 -17', '#405c78', 1.5);
		}
		dot(c, 0, 0, 6, indigo);
		dot(c, 0, 0, 3.4, ochre);
	});
}

export function berringtonFlowers(c: Loom, w: number, h: number) {
	const length = 1000 * w / h;
	begin(c, h);
	frames(c, length, [[0, ink], [6, ochre], [11, '#70464b'], [22, flax],
		[27, indigo], [31, claret], [36, '#586779'], [91, ink], [96, ochre],
		[101, '#924e4e'], [108, flax], [112, '#685043']]);
	const offset = 63;
	for (const [x, y, span, angle] of [
		[offset, offset, length - 2 * offset, 0],
		[length - offset, offset, 1000 - 2 * offset, Math.PI / 2],
		[length - offset, 1000 - offset, length - 2 * offset, Math.PI],
		[offset, 1000 - offset, 1000 - 2 * offset, -Math.PI / 2],
	] as const) {
		at(c, x, y, angle, 1, () => {
			const n = Math.max(1, Math.round(span / 63));
			const step = span / n;
			for (let i = 0; i < n; i++) {
				at(c, i * step, 0, 0, 1, () => {
					for (const side of [-1, 1]) {
						c.beginPath();
						c.moveTo(0, 0);
						c.quadraticCurveTo(step * 0.5, side * 41, step, 0);
						c.lineWidth = 2.4;
						c.strokeStyle = ochre;
						c.stroke();
					}
					leaf(c, 5, 3, 1.98, 0.40);
					blossom(c, step / 2, -1, 13, coral);
				});
			}
			cabbageRose(c, 0, 0, 0.83);
		});
	}
	c.beginPath();
	c.rect(112, 112, length - 224, 776);
	c.clip();
	const step = 155, rise = 72;
	for (let row = -1; row < 13; row++) {
		const y = 112 + row * rise;
		for (let col = -1; col <= Math.ceil((length - 224) / step); col++) {
			const x = 112 + (col + (row % 2 === 0 ? 0 : 0.5)) * step;
			at(c, x, y, 0, 1, () => {
				for (const side of [-1, 1]) {
					c.save();
					c.scale(side, 1);
					const vine = 'M0 0 C27 4 20 33 42 37 S73 54 77.5 72';
					stitch(c, vine, ink, 4.5);
					stitch(c, vine, '#a99b70', 2.5);
					stitch(c, 'M37 35 Q19 25 26 17 Q34 12 33 22', '#b99a73', 2);
					leaf(c, 54, 42, 0.88, 0.4, '#84927b');
					c.restore();
				}
				if ((row + col) % 2 === 0) cabbageRose(c, 0, 1, 0.89);
				else cornflower(c, 0, 0, 0.76);
				blossom(c, 0, 37, 6, ochre);
			});
		}
	}
	c.restore();
}
