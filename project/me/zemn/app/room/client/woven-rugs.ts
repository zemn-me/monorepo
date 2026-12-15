type Loom = CanvasRenderingContext2D;

function rosette(c: Loom, x: number, y: number, r: number, petals: string) {
	c.save();
	c.translate(x, y);
	for (let i = 0; i < 8; i++) {
		c.rotate(Math.PI / 4);
		c.fillStyle = petals;
		c.beginPath();
		c.ellipse(0, -r * 0.55, r * 0.23, r * 0.46, 0, 0, Math.PI * 2);
		c.fill();
	}
	c.fillStyle = '#bc9051';
	c.beginPath();
	c.arc(0, 0, r * 0.3, 0, Math.PI * 2);
	c.fill();
	c.restore();
}

export function domeMedallion(c: Loom, w: number, h: number) {
	const indigo = '#293e4b',
		ivory = '#cfb78f',
		madder = '#803f40';
	for (const [inset, colour] of [
		[0, indigo],
		[0.009, ivory],
		[0.016, madder],
		[0.026, '#a78659'],
		[0.032, indigo],
		[0.093, '#b99869'],
		[0.102, madder],
		[0.113, ivory],
	] as const) {
		const d = inset * w;
		c.fillStyle = colour;
		c.fillRect(d, d, w - 2 * d, h - 2 * d);
	}
	const border = 0.062 * w;
	for (const x of [border, w - border])
		for (let i = 0; i <= 20; i++)
			rosette(
				c,
				x,
				border + (i * (h - 2 * border)) / 20,
				w * 0.023,
				ivory
			);
	for (const y of [border, h - border])
		for (let i = 1; i < 12; i++)
			rosette(
				c,
				border + (i * (w - 2 * border)) / 12,
				y,
				w * 0.023,
				ivory
			);
	// Mirror each climbing stem so the field balances around the medallion.
	for (const side of [-1, 1])
		for (const end of [-1, 1]) {
			c.save();
			c.translate(w / 2, h / 2);
			c.scale(side, end);
			for (let i = 0; i < 4; i++) {
				const x = w * (0.046 + i * 0.089),
					stride = h * 0.059;
				c.strokeStyle = '#62715d';
				c.lineWidth = w * 0.003;
				for (let j = 0; j < 7; j++) {
					const y = j * stride,
						bend = (j % 2 === 0 ? 1 : -1) * w * 0.032;
					c.beginPath();
					c.moveTo(x, y);
					c.quadraticCurveTo(
						x + 2 * bend,
						y + stride / 2,
						x,
						y + stride
					);
					c.stroke();
					rosette(
						c,
						x + bend,
						y + stride / 2,
						w * 0.015,
						j % 2 === 0 ? madder : indigo
					);
				}
			}
			c.restore();
		}
	c.save();
	c.translate(w / 2, h / 2);
	// A gonbad medallion echoes the radial coffers seen looking up into a dome.
	const radius = w * 0.35;
	const sectors = 24;
	const ringColours = [madder, '#466467', indigo, '#866c4c', indigo];
	c.fillStyle = indigo;
	c.beginPath();
	c.arc(0, 0, radius * 1.03, 0, Math.PI * 2);
	c.fill();
	for (const [ring, colour] of ringColours.entries()) {
		const outer = radius * (1 - ring * 0.17),
			inner = outer - radius * 0.17;
		const halfAngle = Math.PI / sectors;
		for (let i = 0; i < sectors; i++) {
			c.save();
			c.rotate((2 * i + (ring % 2)) * halfAngle);
			c.beginPath();
			c.moveTo(0, -outer);
			c.quadraticCurveTo(
				outer * halfAngle * 1.3,
				-(inner + outer) / 2,
				0,
				-inner
			);
			c.quadraticCurveTo(
				-outer * halfAngle * 1.3,
				-(inner + outer) / 2,
				0,
				-outer
			);
			c.fillStyle = colour;
			c.fill();
			c.strokeStyle = '#c7a46d';
			c.lineWidth = w * 0.0026;
			c.stroke();
			c.restore();
		}
	}
	rosette(c, 0, 0, radius * 0.19, ivory);
	for (const end of [-1, 1]) {
		for (let i = 0; i < 3; i++)
			rosette(
				c,
				0,
				end * (radius * 1.1 + i * w * 0.047),
				w * (0.033 - i * 0.006),
				madder
			);
	}
	c.restore();
}

export function oaxacanFlatweave(c: Loom, w: number, h: number) {
	const chalk = '#d4bfa0',
		charcoal = '#393638',
		red = '#985441',
		ochre = '#be8957';
	c.fillStyle = red;
	c.fillRect(0, 0, w, h);
	for (const side of [-1, 1]) {
		c.save();
		c.translate(side === 1 ? 0 : w, 0);
		c.scale(side, 1);
		for (const [x, width, colour] of [
			[0, 0.014, charcoal],
			[0.017, 0.009, chalk],
			[0.034, 0.044, ochre],
			[0.083, 0.012, charcoal],
			[0.103, 0.008, chalk],
			[0.122, 0.025, charcoal],
		] as const) {
			c.fillStyle = colour;
			c.fillRect(x * w, 0, width * w, h);
		}
		c.restore();
	}
	const step = w * 0.014;
	for (const centre of [0.285, 0.5, 0.715]) {
		for (let row = -7; row <= 7; row++) {
			const span = 7 - Math.abs(row);
			for (const [inset, colour] of [
				[0, charcoal],
				[2, chalk],
				[4, ochre],
				[6, red],
			] as const) {
				if (span < inset) continue;
				const width = (2 * (span - inset) + 1) * step;
				c.fillStyle = colour;
				c.fillRect(
					centre * w - width / 2,
					h / 2 + (row - 0.5) * step,
					width,
					step + 0.5
				);
			}
		}
	}
}

export function weave(c: Loom, w: number, h: number) {
	const cloth = c.getImageData(0, 0, w, h);
	let seed = 3721;
	for (let y = 0; y < h; y++) {
		const weft =
			1 +
			0.033 * Math.cos(y * Math.PI * 0.93) +
			0.017 * Math.sin(y * 0.29);
		for (let x = 0; x < w; x++) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			const yarn =
				weft +
				0.025 * Math.cos(x * Math.PI * 0.76) +
				0.11 * (seed / 4294967296 - 0.5);
			const offset = 4 * (y * w + x);
			for (let channel = 0; channel < 3; channel++)
				cloth.data[offset + channel] =
					cloth.data[offset + channel]! * yarn;
		}
	}
	c.putImageData(cloth, 0, 0);
}
