type Loom = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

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

// Qom gonbad: the ribs open out from a round floral boss to the rectangular
// field. Draw in units of the short side so the boss and guard widths stay true.
export function domeMedallion(c: Loom, w: number, h: number) {
	const length = h / w,
		ink = '#343831',
		gold = '#b49262',
		silk = '#d7bf91',
		olive = '#5b624d',
		rose = '#956555';
	c.save();
	c.scale(w, w);
	for (const [d, color] of [
		[0, '#845333'],
		[0.009, gold],
		[0.016, ink],
		[0.02, silk],
		[0.044, ink],
		[0.048, gold],
		[0.145, ink],
		[0.15, silk],
		[0.175, ink],
	] as const) {
		c.fillStyle = color;
		c.fillRect(d, d, 1 - 2 * d, length - 2 * d);
	}
	// Opposed rows of pointed cartouches turn the corners of the main border.
	function border(span: number, inset: number, depth: number, pitch: number) {
		const count = Math.round((span - 2 * inset) / pitch),
			step = (span - 2 * inset) / count;
		for (let i = 0; i < count; i++) {
			c.save();
			c.translate(inset + (i + 0.5) * step, inset);
			c.beginPath();
			c.moveTo(-step * 0.48, 0);
			c.lineTo(-step * 0.48, depth * 0.6);
			c.quadraticCurveTo(-step * 0.41, depth * 0.78, 0, depth);
			c.quadraticCurveTo(
				step * 0.41,
				depth * 0.78,
				step * 0.48,
				depth * 0.6
			);
			c.lineTo(step * 0.48, 0);
			c.fillStyle = silk;
			c.fill();
			c.strokeStyle = ink;
			c.lineWidth = 0.002;
			c.stroke();
			rosette(c, 0, depth * 0.49, Math.min(depth, step) * 0.28, gold);
			c.restore();
		}
	}
	for (const [x, y, angle, span] of [
		[0, 0, 0, 1],
		[1, 0, Math.PI / 2, length],
		[1, length, Math.PI, 1],
		[0, length, -Math.PI / 2, length],
	] as const) {
		c.save();
		c.translate(x, y);
		c.rotate(angle);
		border(span, 0.049, 0.091, 0.073);
		border(span, 0.021, 0.021, 0.016);
		border(span, 0.152, 0.018, 0.016);
		c.restore();
	}
	c.translate(0.5, length / 2);
	const halfX = 0.324,
		halfY = length / 2 - 0.176,
		boss = 0.145;
	c.save();
	c.beginPath();
	c.rect(-halfX, -halfY, halfX * 2, halfY * 2);
	c.clip();
	const sectors = 48,
		angleStep = (2 * Math.PI) / sectors;
	function radius(angle: number, ring: number) {
		const rim = Math.min(
			halfX / Math.abs(Math.cos(angle)),
			halfY / Math.abs(Math.sin(angle))
		);
		return (
			boss +
			((rim - boss) * (Math.exp(ring * 0.1) - 1)) / (Math.exp(1) - 1)
		);
	}
	for (let ring = 0; ring <= 10; ring++) {
		for (let i = 0; i < sectors; i++) {
			const a = (i + (ring % 2) * 0.5) * angleStep,
				inner = radius(a, ring - 1),
				outer = radius(a, ring + 1),
				middle = radius(a, ring);
			const width = middle * Math.sin(angleStep * 0.5) * 0.94;
			c.save();
			c.rotate(a);
			c.beginPath();
			c.moveTo(inner, 0);
			c.quadraticCurveTo(middle, -width * 1.8, outer, 0);
			c.quadraticCurveTo(middle, width * 1.8, inner, 0);
			c.fillStyle = (i + ring) % 3 === 0 ? '#c3ad81' : '#aa946e';
			c.fill();
			c.strokeStyle = olive;
			c.lineWidth = 0.0023;
			c.stroke();
			rosette(
				c,
				middle,
				0,
				Math.min(width * 0.57, (outer - inner) * 0.19),
				ring % 3 === 0 ? rose : silk
			);
			c.restore();
		}
	}
	c.restore();
	for (const [r, color] of [
		[1.05, ink],
		[1.014, silk],
		[0.969, gold],
	] as const) {
		c.beginPath();
		c.arc(0, 0, boss * r, 0, 2 * Math.PI);
		c.fillStyle = color;
		c.fill();
	}
	for (let ring = 1; ring <= 4; ring++)
		for (let i = 0; i < ring * 7; i++) {
			const a = (2 * Math.PI * i) / (ring * 7) + ring * 0.36,
				r = boss * ring * 0.212;
			rosette(
				c,
				r * Math.cos(a),
				r * Math.sin(a),
				boss * 0.105,
				ring % 2 ? silk : olive
			);
		}
	rosette(c, 0, 0, boss * 0.15, rose);
	c.restore();
}

// Long axis runs along the bookcase. Each horizontal weft pass crosses the
// width, so nested chevrons, the toothed selvages and the end bars share a grid.
export function oaxacanFlatweave(c: Loom, w: number, h: number) {
	const ivory = '#dccbac',
		reds = ['#481323', '#7b2135', '#a63343', '#bc5050', '#d17a67'];
	const picks = 120,
		step = w / picks;
	c.fillStyle = ivory;
	c.fillRect(0, 0, w, h);
	for (let pick = 0; pick < picks; pick++) {
		const x = pick * step,
			end = Math.min(pick, picks - 1 - pick);
		const bar = (y: number, depth: number, color: string) => {
			c.fillStyle = color;
			c.fillRect(x, y, step + 0.3, depth);
		};
		if (end < 5) {
			bar(0, h, reds[[0, 2, 1, 3, 0][end]!]!);
			continue;
		}
		const tooth = ((4 - Math.abs((pick % 8) - 4)) * h) / 80 + h * 0.014;
		bar(0, tooth, reds[0]!);
		bar(h - tooth, tooth, reds[0]!);
	}
	// The shuttles reverse at staggered points on adjacent picks. Use small
	// lozenge-shaped colour joins to build the six interlocking diamonds.
	const field = w - 10 * step,
		repeat = field / 6,
		dx = repeat / 12,
		dy = h / 31;
	c.save();
	c.beginPath();
	c.rect(5 * step, 0, field, h);
	c.clip();
	for (let col = -1; col <= 74; col++)
		for (let row = -12; row <= 12; row++) {
			const x = col * dx,
				y = (row + (col % 2) * 0.5) * 2 * dy;
			const unit = x / repeat - 0.5;
			const nearest = Math.round(unit);
			const dist =
				Math.abs(unit - nearest) * 1.18 + Math.abs(y) / (0.34 * h);
			if (dist > 1) continue;
			const band = Math.min(4, Math.floor(dist * 5));
			const reverse =
				(nearest % 2 === 0) !== (y > 0 && x / repeat > nearest + 0.5);
			c.fillStyle = reds[reverse ? 4 - band : band]!;
			const cx = 5 * step + x,
				cy = h / 2 + y;
			c.beginPath();
			c.moveTo(cx - dx - 0.25, cy);
			c.lineTo(cx, cy - dy - 0.3);
			c.lineTo(cx + dx + 0.25, cy);
			c.lineTo(cx, cy + dy + 0.3);
			c.closePath();
			c.fill();
		}
	c.restore();
}

// Browns of Chester, NT 1151851. The wool field alternates squares and
// floral cartouches. Two patterned guards nest between the narrower borders.
export function hearthCartouches(c: Loom, w: number, h: number) {
	const ink = '#323341', madder = '#883f35', russet = '#ac6544';
	const cream = '#d7bf94', green = '#5e7254', blue = '#475d6a';
	const length = w / h;
	c.save();
	c.scale(h, h);
	let edge = 0;
	for (const [colour, width] of [
		[ink, 0.010], [cream, 0.007], [russet, 0.020], [ink, 0.007],
		[blue, 0.069], [cream, 0.009], [madder, 0.023],
	] as const) {
		c.fillStyle = colour;
		c.fillRect(edge, edge, length - 2 * edge, 1 - 2 * edge);
		if (width >= 0.02) {
			const inset = edge + width / 2;
			// Each border turns a whole repeat at the corners.
			for (let side = 0; side < 4; side++) {
				c.save();
				c.translate(side < 2 ? inset : length - inset, side % 3 === 0 ? inset : 1 - inset);
				c.rotate([0, -Math.PI / 2, Math.PI, Math.PI / 2][side]!);
				const run = (side % 2 === 0 ? length : 1) - 2 * inset;
				const repeats = Math.round(run / (width * 1.15));
				for (let j = 0; j < repeats; j++) {
					const x = run * (j + 0.5) / repeats;
					if (width > 0.05 && j % 2 === 0) rosette(c, x, 0, width * 0.39, cream);
					else {
						c.fillStyle = j % 2 ? green : cream;
						c.beginPath();
						c.ellipse(x, 0, width * 0.36, width * 0.14, j % 2 ? -0.58 : 0.58, 0, 2 * Math.PI);
						c.fill();
					}
				}
				c.restore();
			}
		}
		edge += width;
	}
	const field = 1 - edge * 2;
	c.fillStyle = madder;
	c.fillRect(edge, edge, length - 2 * edge, field);
	let rowTop = edge;
	for (const [fraction, square] of [[0.28, true], [0.44, false], [0.28, true]] as const) {
		const cell = field * fraction;
		const columns = Math.round((length - 2 * edge) / (cell * (square ? 1 : 1.52)));
		const pitch = (length - 2 * edge) / columns;
		for (let col = 0; col < columns; col++) {
			c.save();
			c.translate(edge + (col + 0.5) * pitch, rowTop + cell / 2);
			c.scale(pitch, cell);
			const corner = square ? 0.045 : 0.19;
			c.beginPath();
			const radius = 0.46;
			const flat = radius - corner;
			c.moveTo(-flat, -radius);
			c.lineTo(flat, -radius); c.lineTo(radius, -flat); c.lineTo(radius, flat);
			c.lineTo(flat, radius); c.lineTo(-flat, radius); c.lineTo(-radius, flat); c.lineTo(-radius, -flat);
			c.closePath();
			c.fillStyle = square ? (col % 2 ? blue : '#65674e') : (col % 2 ? '#915243' : blue);
			c.fill();
			c.strokeStyle = ink; c.lineWidth = 0.032; c.stroke();
			c.strokeStyle = '#c8a26c'; c.lineWidth = 0.010; c.stroke();
			// Four mirrored floral sprays join a small centre bloom to the panel corners.
			if (square && col % 2) c.rotate(Math.PI / 4);
			for (let stem = 0; stem < 4; stem++) {
				c.rotate(Math.PI / 2);
				c.strokeStyle = cream;
				c.lineWidth = 0.021; c.beginPath(); c.moveTo(0, -0.07);
				c.quadraticCurveTo(0.12, -0.10, 0.26, -0.25); c.stroke();
				for (const [x, y, angle] of [[0.11, -0.16, -1.3], [0.18, -0.14, 0.2], [0.22, -0.23, -1.1]] as const) {
					c.fillStyle = stem % 2 ? '#a4a076' : '#a5a88a';
					c.beginPath(); c.ellipse(x, y, 0.061, 0.025, angle, 0, 2 * Math.PI); c.fill();
				}
				rosette(c, 0.26, -0.25, 0.060, square ? russet : '#d9a183');
			}
			rosette(c, 0, 0, 0.135, square ? '#cfab78' : cream);
			c.restore();
		}
		rowTop += cell;
	}
	c.restore();
}

export function weave(c: Loom, w: number, h: number, flat: boolean) {
	const { width, height } = c.canvas;
	const cloth = c.getImageData(0, 0, width, height);
	let seed = 3721;
	for (let row = 0; row < height; row++)
		for (let col = 0; col < width; col++) {
			const x = col * w / width, y = row * h / height;
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
			const yarn = flat
				? 0.045 * Math.cos(x * 2.6) +
					0.018 * Math.sin(x * 0.18 + y * 0.02)
				: 0.018 * Math.cos(y * 2.1) +
					0.014 * Math.sin(y * 0.16 + x * 0.003);
			const gain = 1 + yarn + 0.095 * (seed / 4294967296 - 0.5),
				offset = 4 * (row * width + col);
			for (let k = 0; k < 3; k++)
				cloth.data[offset + k] = cloth.data[offset + k]! * gain;
		}
	c.putImageData(cloth, 0, 0);
}

export const studyPatterns = {domeRug:domeMedallion,flatweave:oaxacanFlatweave,hearthRug:hearthCartouches};
export type StudyRug = {pattern:keyof typeof studyPatterns, width:number, height:number, warp:number, weft:number};

export function paintStudyRug(c:Loom,{pattern,width,height,warp,weft}:StudyRug) {
	c.scale(width/warp,height/weft);
	studyPatterns[pattern](c,warp,weft);
	weave(c,warp,weft,pattern==='flatweave');
}
