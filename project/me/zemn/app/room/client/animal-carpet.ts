// Draw in the original loom coordinates so the borders, field and pile
// register together at every backing-store resolution.
export function animalCarpet(
	c: CanvasRenderingContext2D,
	w: number,
	h: number
) {
	const width = 1536,
		height = 1128,
		border = 125;
	const crimson = '#823d37',
		dark = '#394644',
		gold = '#be955e',
		cream = '#c9b68b';
	c.save();
	c.scale(w / width, h / height);
	const petal = new Path2D(
		'M0 0 Q-.48 -.48 -.16 -.81 L0 -1.13 .16 -.81 Q.48 -.48 0 0Z'
	);
	const flank = new Path2D(
		'M-24 0Q-14 -13 2 -7Q12 -4 17 -16L22 -31L29 -34L36 -32L39 -29L33 -26L27 -26L24 -13Q21 1 12 4L19 10L25 22L22 23L15 13L3 8L-5 8L-18 19L-27 19L-28 17L-19 15L-12 5L-21 9L-30 19L-35 20L-35 18L-32 16L-24 2L-31 -2L-34 -7Q-27 -6 -24 0Z'
	);
	const antlers = new Path2D(
		'M23 -30L18 -41L16 -50M19 -40L12 -44M18 -42L22 -49M26 -33L25 -44L29 -50M25 -42L31 -45M23 -31L17 -35L20 -29'
	);
	const markings = new Path2D('M-17 -2Q-5 -7 3 -4M-13 1L-10 0M-5 -2L-2 -3');
	const stem = new Path2D(
		'M0 0Q-6 -28 5 -51Q12 -65 8 -77M0 -18Q-20 -18 -20 -38M2 -41Q22 -42 24 -58'
	);
	const leaves = new Path2D(
		'M-1 -10Q-21 -14 -18 -25Q-6 -23 -1 -10M2 -31Q8 -48 18 -45Q17 -35 2 -31M5 -53Q-9 -62 -6 -68Q5 -65 5 -53'
	);
	const vine = new Path2D(
		'M0 0 Q42 4 63 56 T126 116 M63 56 Q45 79 28 78 M63 56 Q77 38 95 39'
	);
	const buds = new Path2D(
		'M29 79q7 -19 20 -17q-7 12 -20 17M94 39q-6 17 -19 15q6 -12 19 -15'
	);

	function flower(
		x: number,
		y: number,
		size: number,
		angle: number,
		colour: string
	) {
		c.save();
		c.translate(x, y);
		c.rotate((angle * Math.PI) / 180);
		c.scale(size, size);
		c.strokeStyle = dark;
		c.lineWidth = 0.035;
		c.fillStyle = colour;
		for (let i = 0; i < 8; i++) {
			c.fill(petal);
			c.stroke(petal);
			c.rotate(Math.PI / 4);
		}
		c.beginPath();
		c.arc(0, 0, 0.22, 0, 2 * Math.PI);
		c.fillStyle = gold;
		c.fill();
		c.stroke();
		c.restore();
	}

	function deer(x: number, y: number, mirrored: boolean) {
		c.save();
		c.translate(x, y);
		c.scale(mirrored ? -0.67 : 0.67, 0.67);
		c.fillStyle = '#ba9a68';
		c.strokeStyle = '#493f32';
		c.lineWidth = 1.4;
		c.lineJoin = 'round';
		c.fill(flank);
		c.stroke(flank);
		c.stroke(antlers);
		c.strokeStyle = '#d8bd85';
		c.stroke(markings);
		c.beginPath();
		c.arc(29, -31, 1, 0, 2 * Math.PI);
		c.fillStyle = '#493f32';
		c.fill();
		c.restore();
	}

	function sprig(x: number, y: number, angle: number, scale: number) {
		c.save();
		c.translate(x, y);
		c.rotate((angle * Math.PI) / 180);
		c.scale(scale, scale);
		c.strokeStyle = gold;
		c.lineWidth = 1.8;
		c.stroke(stem);
		c.fillStyle = '#798475';
		c.strokeStyle = '#483f36';
		c.lineWidth = 1;
		c.fill(leaves);
		c.stroke(leaves);
		c.restore();
	}
	for (const [inset, colour] of [
		[0, crimson],
		[7, gold],
		[12, dark],
		[24, cream],
		[30, crimson],
		[35, dark],
		[91, crimson],
		[96, cream],
		[103, dark],
		[117, gold],
		[123, crimson],
	] as const) {
		c.fillStyle = colour;
		c.fillRect(inset, inset, width - 2 * inset, height - 2 * inset);
	}
	for (const side of [-1, 1]) {
		const y = side < 0 ? 63 : height - 63,
			x = side < 0 ? 63 : width - 63;
		for (let i = 1; i < 53; i++) {
			const bx = 63 + (i * (width - 126)) / 53;
			sprig(bx, y + 8, side * 81, 0.34);
			flower(bx, y + side * 38, 4.5, 0, dark);
		}
		for (let i = 1; i < 39; i++)
			sprig(x + 5, 63 + (i * (height - 126)) / 39, side * 10, 0.28);
		for (let i = 0; i < 27; i++)
			flower(
				63 + (i * (width - 126)) / 26,
				y,
				i % 2 ? 12 : 21,
				22.5,
				i % 2 ? cream : gold
			);
		for (let i = 1; i < 19; i++)
			flower(
				x,
				63 + (i * (height - 126)) / 19,
				i % 2 ? 12 : 21,
				0,
				i % 2 ? cream : gold
			);
	}

	c.save();
	c.beginPath();
	c.rect(border, border, width - 2 * border, height - 2 * border);
	c.clip();
	for (let row = -1; row < 9; row++)
		for (let col = -1; col < 12; col++) {
			const x = border + (col + (row & 1) * 0.5) * 126,
				y = border + row * 116;
			c.save();
			c.translate(x, y);
			c.lineWidth = 2.2;
			c.strokeStyle = gold;
			c.stroke(vine);
			c.fillStyle = '#849078';
			c.fill(buds);
			c.restore();
			sprig(x + 16, y + 12, 118, 0.65);
			sprig(x + 57, y + 52, -55, 0.6);
			sprig(x + 98, y + 91, 28, 0.62);
			if ((col + row) % 3 === 0) deer(x + 36, y + 74, (col & 1) === 0);
			else flower(x + 36, y + 72, 14, 12, '#ada36f');
			flower(x, y, 19, row * 15, cream);
			flower(x + 64, y + 57, 10, 22.5, '#a88064');
		}
	c.restore();
	const cx = width / 2,
		cy = height / 2;
	for (const [radius, fill] of [
		[170, gold],
		[162, dark],
		[138, cream],
		[130, crimson],
		[94, dark],
	] as const) {
		c.beginPath();
		for (let i = 0; i < 64; i++) {
			const angle = (i * Math.PI) / 32,
				r = radius * (0.94 + 0.06 * Math.cos(8 * angle));
			c.lineTo(cx + 1.27 * r * Math.cos(angle), cy + r * Math.sin(angle));
		}
		c.closePath();
		c.fillStyle = fill;
		c.fill();
	}
	for (let i = 0; i < 12; i++)
		flower(
			cx + 131 * Math.cos((i * Math.PI) / 6),
			cy + 100 * Math.sin((i * Math.PI) / 6),
			11,
			i * 30,
			cream
		);
	flower(cx, cy, 65, 22.5, gold);

	// Across the whole cloth, fine warp shadows cross rows of unevenly dyed wool.
	c.fillStyle = 'rgba(28,18,14,0.07)';
	for (let x = 0; x < width; x += 3.6) c.fillRect(x, 0, 1.4, height);
	for (let y = 0; y < height; y += 4.6) {
		c.fillStyle = `rgba(244,218,178,${0.04 + 0.018 * Math.sin(y * 0.037)})`;
		c.fillRect(0, y, width, 1.5);
	}
	c.restore();
}
