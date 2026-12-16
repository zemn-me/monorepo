type Random = () => number;

function* printSprigs(c: CanvasRenderingContext2D, random: Random, inks: readonly string[]) {
	// A single carved sprig repeats in half drop. The leaf veins are cuts in
	// the block, so they show the paper stock through the foliage impression.
	const step = 74 + random() * 28;
	const pitch = step * 1.13;
	const stem = new Path2D('M -13 38 C 20 13 -17 -5 10 -35 M 1 10 Q 12 7 19 -5 M -1 -4 Q -16 -4 -20 -19 M 1 -16 Q 13 -18 18 -27');
	const leaf = new Path2D('M0 0 C-5 -1 -8 -7 -7 -14 C-2 -12 3 -7 0 0 Z M-0.9 -2 C-2 -5 -4 -8 -5.4 -10.6 C-4 -7 -2.8 -3 -0.9 -2 Z');
	const leaves = [
		[-7, 29, -0.95], [-3, 22, 1.11], [0, 14, -0.78],
		[9, 6, 1.32], [16, 0, 0.55], [-7, -6, -1.0],
		[-16, -11, -0.64], [1, -17, -0.48], [10, -20, 1.23],
	] as const;
	const petals = 5 + Math.floor(random() * 3);
	const tilt = random() * 0.32 - 0.16;
	const ox = random() * step, oy = random() * pitch;
	const blossom = new Path2D('M 0 0 C -2.8 -2 -4.4 -5.5 -1.8 -7.8 Q -0.2 -8.8 1 -7.8 C 3 -5.8 2.8 -2.3 0 0 Z');
	c.lineCap = 'round';
	c.lineJoin = 'round';
	for (let row = -2; row * pitch < 970; row++) {
		for (let col = -2; col * step < 1650; col++) {
			yield;
			c.save();
			c.translate(ox + (col + (row & 1) / 2) * step, oy + row * pitch);
			c.rotate(tilt);
			const scale = step / 82;
			c.scale(scale, scale);
			c.globalAlpha = 0.70 + random() * 0.12;
			c.strokeStyle = inks[1]!;
			c.lineWidth = 1.15;
			c.stroke(stem);
			c.fillStyle = inks[1]!;
			for (const [x, y, a] of leaves) {
				c.save();
				c.translate(x, y);
				c.rotate(a);
				c.fill(leaf, 'evenodd');
				c.restore();
			}
			// The flower heads use a separate, slightly misregistered colour block.
			c.translate(random() * 0.9, random() * 0.7);
			for (const [x, y, size] of [[10, -35, 1], [-20, -19, 0.54], [19, -5, 0.68]] as const) {
				c.save();
				c.translate(x, y);
				c.scale(size, size);
				c.fillStyle = inks[2]!;
				for (let n = 0; n < petals; n++) {
					c.rotate(2 * Math.PI / petals);
					c.fill(blossom);
				}
				c.fillStyle = inks[3]!;
				c.beginPath();
				c.arc(0, 0, 1.9, 0, Math.PI * 2);
				c.fill();
				c.restore();
			}
			c.restore();
		}
	}
}

function* combPaste(c: CanvasRenderingContext2D, random: Random, inks: readonly string[]) {
	// Each sweep of the toothed tool clears an arch through a thin layer of
	// coloured starch. The following overlapping row buries the feet of the arch.
	const radius = 46 + random() * 33;
	const rise = radius * (0.9 + 0.36 * random());
	const advance = random() * 0.10 + 0.62;
	const teeth = 8 + Math.floor(random() * 5);
	const offset = random() * radius;
	c.fillStyle = inks[1]!;
	c.fillRect(0, 0, 1536, 864);
	for (let row = -1; row * rise * advance < 864 + rise; row++) {
		for (let col = -2; col * 2 * radius < 1536 + radius; col++) {
			yield;
			const x = offset + (col * 2 + (row & 1)) * radius + (random() - 0.5) * 0.07 * radius;
			const y = row * rise * advance + (random() - 0.5) * 0.10 * rise;
			c.save();
			c.translate(x, y);
			c.rotate((random() - 0.5) * 0.12);
			c.transform(1, 0, 0.03 + 0.16 * random(), rise / radius, 0, 0);
			c.beginPath();
			c.arc(0, 0, radius + 0.6, Math.PI, 2 * Math.PI);
			c.fillStyle = inks[1]!;
			c.fill();
			const width = radius / teeth;
			const pressurePeak = 0.38 + random() * 0.25;
			const drift = (random() - 0.5) * 0.13;
			for (let tooth = 1; tooth <= teeth; tooth++) {
				const r = (tooth - 0.37) * width;
				const opening = random() * 0.045;
				const release = 0.94 + random() * 0.06;
				const skips = random() < 0.12;
				const lift = 0.12 + random() * 0.69;
				const nib = width * (0.32 + 0.18 * random());
				function edge(t: number, side: number): [number, number] {
					const angle = Math.PI * (1 + t);
					const pressure = Math.sin(Math.PI * t) *
						(0.78 + 0.22 * Math.cos(2 * Math.PI * (t - pressurePeak)));
					const radial = r * (1 + drift * Math.sin(2 * angle)) +
						side * nib * (0.1 + 0.9 * pressure) / 2;
					return [radial * Math.cos(angle), radial * Math.sin(angle)];
				}
				const marks: [number, number][] = skips ? [[opening, lift], [lift + 0.055, release]] : [[opening, release]];
				for (const [from, to] of marks) {
					c.beginPath();
					c.moveTo(...edge(from, 1));
					for (let i = 1; i <= 24; i++) c.lineTo(...edge(from + (to - from) * i / 24, 1));
					for (let i = 24; i >= 0; i--) c.lineTo(...edge(from + (to - from) * i / 24, -1));
					c.closePath();
					c.fillStyle = inks[0]!;
					c.globalAlpha = 0.47 + random() * 0.24;
					c.fill();
				}
			}
			c.restore();
		}
	}
}

export function* printedPaper(
	c: CanvasRenderingContext2D, random: Random, inks: readonly string[], paste: boolean
) {
	c.save();
	if (paste) yield* combPaste(c, random, inks);
	else yield* printSprigs(c, random, inks);
	c.restore();
}
