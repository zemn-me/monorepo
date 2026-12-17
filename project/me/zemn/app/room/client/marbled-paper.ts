// Floating colour displaces the bath radially. A later drop compresses the
// edges of its neighbours into veins, so their outlines still fit together.
interface PigmentDrop {
	x: number;
	y: number;
	radius: number;
	colour: string;
	outline: Float32Array;
}

export function* marblePaper(
	c: CanvasRenderingContext2D,
	random: () => number,
	inks: readonly string[],
	combed: boolean
) {
	const width = 1536, height = 864;
	const margin = combed ? 170 : 65;
	const across = (combed ? 14 : 25) + Math.floor(random() * 8);
	const pitch = (width + 2 * margin) / across;
	const down = Math.ceil((height + 2 * margin) / pitch);
	const drops: PigmentDrop[] = [];

	function deposit(x: number, y: number, radius: number, colour: string) {
		const reach = radius * 6;
		for (const older of drops) {
			if (Math.abs(older.x - x) > reach + older.radius ||
				Math.abs(older.y - y) > reach + older.radius) continue;
			const ring = older.outline;
			for (let j = 0; j < ring.length; j += 2) {
				const dx = ring[j]! - x, dy = ring[j + 1]! - y;
				const d2 = dx * dx + dy * dy;
				if (d2 >= reach * reach || d2 < 0.0001) continue;
				const fade = 1 - d2 / (reach * reach);
				const push = (Math.sqrt(1 + radius * radius / d2) - 1) * fade * fade;
				ring[j] = x + dx * (1 + push);
				ring[j + 1] = y + dy * (1 + push);
			}
		}
		const ring = new Float32Array(radius < 9 ? 24 : 128);
		const phase = random() * Math.PI * 2;
		for (let j = 0; j < ring.length; j += 2) {
			const a = 2 * Math.PI * j / ring.length;
			const r = radius * (1 + 0.032 * Math.sin(3 * a + phase) + 0.022 * Math.cos(5 * a - phase));
			ring[j] = x + Math.cos(a) * r;
			ring[j + 1] = y + Math.sin(a) * r;
		}
		drops.push({ x, y, radius: radius * 2, colour, outline: ring });
	}

	// Scatter successive colours across the whole tray before laying the paper.
	const sites = Array.from({ length: across * down }, (_, i) => i);
	for (let i = sites.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[sites[i], sites[j]] = [sites[j]!, sites[i]!];
	}
	for (const site of sites) {
			yield;
		const x = (site % across + (combed ? random() : random() * 1.9 - 0.45)) * pitch - margin;
		const y = (Math.floor(site / across) + random()) * pitch - margin;
		const size = pitch * (combed ? 0.32 + 0.43 * random() : 0.23 + 0.65 * random());
		const choice = random();
		const body = choice < 0.48 ? inks[1]! : choice < 0.76 ? inks[2]! : inks[3]!;
		deposit(x, y, size * (0.32 + random() * 0.35), random() < 0.58 ? inks[4]! : inks[3]!);
		deposit(x + size * (random() - 0.5) * 0.35, y + size * (random() - 0.5) * 0.35, size, body);
		// A flick of the brush leaves a group of smaller satellite drops.
		const flecks = 3 + Math.floor(random() * 5);
		for (let i = 0; i < flecks; i++) {
			const angle = random() * Math.PI * 2;
			const reach = size * (0.28 + 0.86 * random());
			const speck = random() < 0.64 ? inks[2]! : inks[4]!;
			deposit(x + reach * Math.cos(angle), y + reach * Math.sin(angle),
				pitch * (0.012 + 0.084 * random() ** 2), speck);
		}
	}

	const phase = random() * Math.PI * 2;
	const teeth = 15 + 12 * random();
	const sweep = 43 + 38 * random();
	function point(x: number, y: number) {
		// Small currents in the size deform adjacent boundaries together.
		x += 8 * Math.sin(y / 35 + phase) + 5 * Math.sin(y / 16 + x / 71);
		y += 6 * Math.cos(x / 27 + phase) + 3 * Math.sin(x / 13 + y / 74);
		if (combed) {
			// A broad rake passes across the bath before a fine comb is drawn
			// along it. Each tooth pulls a narrow plume of floating colour.
			x += 40 * Math.sin(y / 31 + phase);
			const tooth = (x + 6 * Math.sin(y / 170 + phase)) / teeth;
			const distance = Math.abs(tooth - Math.round(tooth));
			y += sweep * (Math.exp(-6 * distance) - 0.3);
		} else {
			// A gentle stir before lifting the sheet draws out ribbons of colour
			// and distorts the round edges of the last brushloads.
			x += 21 * Math.sin(y / 25 + 1.2 * Math.sin(x / 64 + phase));
			y += 15 * Math.sin(x / 21 + 0.6 * Math.sin(y / 52 - phase));
		}
		c.lineTo(x, y);
	}

	c.fillStyle = inks[2]!;
	c.fillRect(0, 0, width, height);
	if (!combed) {
		// Streaks of the underlying bath show through the narrow spaces
		// between the floating islands, connecting their hairline veins.
		for (let y = -65; y < height + 65; y += 3 + random() * 5) {
			yield;
			c.beginPath();
			for (let x = -65; x <= width + 65; x += 5)
				point(x, y + 19 * Math.sin(x / 62 + y / 30 + phase) +
					6 * Math.sin(x / 26 - y / 61));
			c.strokeStyle = random() < 0.67 ? inks[1]! : inks[4]!;
			c.lineWidth = 0.45 + random() * 1.25;
			c.stroke();
		}
	}
	for (const drop of drops) {
			yield;
		const ring = drop.outline;
		c.fillStyle = drop.colour;
		c.beginPath();
		for (let j = 0; j < ring.length; j += 2) {
			const next = (j + 2) % ring.length;
			const x = ring[j]!, y = ring[j + 1]!;
			const dx = ring[next]! - x, dy = ring[next + 1]! - y;
			const segments = Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / (combed ? 2.2 : 7));
			for (let k = 0; k < segments; k++)
				point(x + dx * k / segments, y + dy * k / segments);
		}
		c.closePath();
		c.fill();
	}
}
