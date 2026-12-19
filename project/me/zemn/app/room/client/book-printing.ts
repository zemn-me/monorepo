import type { BookSpread } from './book-layout.js';
import { wrap } from './book-layout.js';

// All fixed-size inscriptions are at least as large as the index details.
export const detailTypePixels = 22;
export const directoryTypePixels = 27;

export interface PrintedLink {
	label: string;
	x: number;
	y: number;
	width: number;
	height?: number;
	href?: string;
	folio?: number;
	shortcut?: boolean;
}

export function printBookMatter(
	c: CanvasRenderingContext2D,
	spread: BookSpread,
	index: number,
	drawEndpaper: () => void,
	links?: PrintedLink[],
	directorySize = directoryTypePixels,
) {
	let smallestType = detailTypePixels;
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
			c.font = '23px Georgia';
			c.fillText(String(2 * index + side), side ? x + 615 : x, 821);
		}
	}
	if (spread.endpaper) drawEndpaper();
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
			c.font = directorySize + 'px Georgia';
			const folios = row.targets.map(t => 2 * t + (row.side ?? 0));
			const fields = folios.map(f => c.measureText(String(f)).width + 20);
			const refWidth = fields.reduce((sum, w) => sum + w, 0);
			const textWidth = 632 - refWidth - 22;
			const lines = wrap(c, row.label, textWidth);
			const fontSize = Math.max(1, Math.min(directorySize, Math.floor(54 / lines.length)));
			smallestType = Math.min(smallestType, fontSize);
			c.font = fontSize + 'px Georgia';
			lines.forEach((line, j) =>
				c.fillText(line, x, y + j * (fontSize + 2), textWidth)
			);
			if (row.detail) {
				c.font = 'italic ' + detailTypePixels + 'px Georgia';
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
			c.font = directorySize + 'px Georgia';
			for (const [k, folio] of folios.entries()) {
				c.fillText(String(folio), refX, y);
				links?.push({
					label: row.label + ' · ' + folio,
					x: refX - 6,
					y: y - 30,
					width: fields[k]!,
					folio,
				});
				refX += fields[k]!;
			}
			links?.push({
				label: row.label,
				x,
				y: y - 30,
				width: textWidth,
				folio: folios[0]!,
			});
		});
	});
	c.restore();
	return spread.diary || spread.endpaper || spread.titleLeaf || spread.directory ? smallestType : undefined;
}
