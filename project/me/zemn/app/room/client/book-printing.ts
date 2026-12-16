import type { BookSpread } from './book-layout.js';
import { wrap } from './book-layout.js';

export interface PrintedLink {
	x: number;
	y: number;
	width: number;
	href?: string;
	target?: number;
}

function printEndpaper(c: CanvasRenderingContext2D, back: boolean) {
	c.save();
	c.fillStyle = '#ddd0ab';
	c.fillRect(0, 0, 1536, 864);
	// A two-colour combed paste paper. Draw through the fold, inside the turn-ins.
	for (let y = -32; y < 896; y += 7) {
		c.beginPath();
		for (let x = 0; x <= 1536; x += 3) {
			const wave =
				y +
				8 * Math.sin(x / 45 + y / 63) +
				5 * Math.sin(x / 18 + y / 99) +
				3 * Math.sin(x / 87 - y / 55);
			if (x === 0) c.moveTo(x, wave);
			else c.lineTo(x, wave);
		}
		c.strokeStyle = y % 3 === 0 ? '#839180' : '#a69a79';
		c.lineWidth = y % 3 === 0 ? 2 : 0.9;
		c.stroke();
	}
	// The pastedown sits just inside the turned-in covering of the board.
	c.strokeStyle = '#685443';
	c.lineWidth = 10;
	c.strokeRect(back ? 773 : 5, 5, 758, 854);
	const fold = c.createLinearGradient(742, 0, 784, 0);
	fold.addColorStop(0, 'transparent');
	fold.addColorStop(0.58, '#483c2e55');
	fold.addColorStop(1, 'transparent');
	c.fillStyle = fold;
	c.fillRect(742, 0, 42, 864);
	c.restore();
}

export function printBookMatter(
	c: CanvasRenderingContext2D,
	spread: BookSpread,
	back: boolean,
	links?: PrintedLink[]
) {
	c.save();
	if (spread.diary) {
		for (const [side, page] of spread.pages.entries()) {
			const x = 58 + side * 768;
			c.textAlign = 'left';
			c.fillStyle = '#645742';
			c.font = '24px Georgia';
			c.fillText(spread.label, x, 68, 644);
			c.fillStyle = '#372c23';
			c.font = 'italic 44px Georgia';
			c.fillText(page[0] ?? '', x, 148, 644);
			for (let row = 0; row < 10; row++) {
				const y = 218 + row * 58;
				c.fillStyle = '#aaa391';
				c.fillRect(x, y + 8, 644, 1);
				c.fillStyle = '#293945';
				c.font = '32px Georgia';
				c.fillText(page[row + 1] ?? '', x + 8, y, 625);
			}
		}
	}
	if (spread.endpaper) printEndpaper(c, back);
	if (spread.titleLeaf) {
		const [title, subtitle, author] = spread.pages[1]!;
		c.textAlign = 'center';
		c.fillStyle = '#342f28';
		c.font = '52px Georgia';
		const lines = wrap(c, title!, 610);
		lines.forEach((line, i) => c.fillText(line, 1152, 252 + i * 60, 610));
		const y = 285 + lines.length * 60;
		c.strokeStyle = '#998357';
		c.beginPath();
		c.moveTo(1092, y);
		c.lineTo(1212, y);
		c.stroke();
		c.font = 'italic 29px Georgia';
		c.fillText(subtitle ?? '', 1152, y + 64, 620);
		c.font = '34px Georgia';
		c.fillText(author ?? '', 1152, y + 120, 630);
	}
	spread.directory?.forEach((rows, side) => {
		if (!rows.length) return;
		const x = side * 768 + 60;
		c.fillStyle = '#362e23';
		c.textAlign = 'center';
		c.font = '42px Georgia';
		c.fillText(spread.label, x + 320, 92);
		c.textAlign = 'left';
		rows.forEach((row, i) => {
			const y = 164 + i * 108;
			c.font = '27px Georgia';
			const folios = row.targets.map(t => String(2 * t));
			const fields = folios.map(f => c.measureText(f).width + 20);
			const refWidth = fields.reduce((sum, w) => sum + w, 0);
			const textWidth = 632 - refWidth - 22;
			const lines = wrap(c, row.label, textWidth);
			const fontSize = Math.min(27, Math.floor(54 / lines.length));
			c.font = fontSize + 'px Georgia';
			lines.forEach((line, j) =>
				c.fillText(line, x, y + j * (fontSize + 2), textWidth)
			);
			if (row.detail) {
				c.font = 'italic 22px Georgia';
				c.fillStyle = '#655748';
				c.fillText(
					row.detail,
					x,
					y + lines.length * (fontSize + 2),
					textWidth
				);
				c.fillStyle = '#362e23';
			}
			let refX = x + 640 - refWidth;
			c.font = '27px Georgia';
			for (const [k, t] of row.targets.entries()) {
				c.fillText(folios[k]!, refX, y);
				links?.push({
					x: refX - 6,
					y: y - 30,
					width: fields[k]!,
					target: t,
				});
				refX += fields[k]!;
			}
			links?.push({
				x,
				y: y - 30,
				width: textWidth,
				target: row.targets[0]!,
			});
		});
	});
	c.restore();
	return !!(spread.diary || spread.endpaper || spread.titleLeaf || spread.directory);
}
