import type { createBookHandling } from './book-handling.js';
import type { RoomProfile } from './entry.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import type { CatalogueEntry } from './entry.js';
import { wrap, leafCaliper } from './book-layout.js';

export function buildArchiveFolio(
	workshop: SceneWorkshop,
	archive: CatalogueEntry[],
	initialYear: string,
	profile: RoomProfile,
	targets: T.Object3D[]
) {
	const { mat, dark, leather, box, mesh, surface } = workshop;
	const page = surface(1536, 864, () => {}),
		angle = -1.17;
	const folioX = 0.04,
		folioY = 1.018,
		folioZ = -0.64;
	box(leather, folioX, folioY - 0.027, folioZ, 0.99, 0.588, 0.048, angle);
	// The sloping folio rests on a lectern with solid triangular cheeks.
	for (const x of [-0.32, 0.4]) {
		const cheek = new T.Shape();
		cheek.moveTo(-0.22, 0);
		cheek.lineTo(0.22, 0);
		cheek.lineTo(-0.22, 0.185);
		cheek.closePath();
		const rest = mesh(
			new T.ExtrudeGeometry(cheek, { depth: 0.026, bevelEnabled: false }),
			dark,
			x,
			0.872,
			-0.64
		);
		rest.rotation.y = -Math.PI / 2;
	}
	const measure = document.createElement('canvas').getContext('2d');
	if (!measure) throw new Error('Canvas 2D is unavailable');
	measure.font = '39px Georgia';
	const folioOffsets = [0];
	for (const entry of archive) {
		const parts = Math.max(
			1,
			Math.ceil(
				wrap(measure, entry.description || entry.title, 648).length / 10
			)
		);
		folioOffsets.push(folioOffsets[folioOffsets.length - 1]! + parts);
	}
	const folioLeaves = folioOffsets[archive.length]!,
		folioDepth = folioLeaves * leafCaliper;
	// Each gathering bows away from the sewn spine and tapers toward its fore-edge.
	function paperSurface(layer: number) {
		const geo = new T.PlaneGeometry(0.955, 0.55, 64, 8),
			pos = geo.getAttribute('position');
		for (let i = 0; i < pos.count; i++) {
			const x = pos.getX(i),
				y = pos.getY(i),
				u = Math.abs(x) / 0.4775;
			const arch = 0.066 * (1 - Math.exp(-u * 11)) * (1 - u * 0.86);
			pos.setXYZ(
				i,
				x * (0.989 + 0.011 * layer),
				y * (0.992 + 0.008 * layer),
				layer * (arch + folioDepth) +
					0.003 * Math.sin(y * 7 + x * 3) * u * layer
			);
		}
		geo.computeVertexNormals();
		return geo;
	}
	const visibleGatherings = Math.min(22, folioLeaves);
	for (let i = 0; i < visibleGatherings; i++) {
		const leaf = mesh(
			paperSurface(i / visibleGatherings),
			soundsLike(mat(i % 4 === 0 ? 0xd3c7a9 : 0xe0d3ae), 'paper'),
			folioX,
			folioY + 0.013,
			folioZ + 0.012
		);
		leaf.rotation.x = angle;
	}
	const book = mesh(
		paperSurface(1),
		soundsLike(
			mat(0xffffff, { map: page.texture, roughness: 0.94 }),
			'paper'
		),
		folioX,
		folioY + 0.013,
		folioZ + 0.012
	);
	book.rotation.x = angle;
	targets.push(book);
	let index = Math.max(
			0,
			archive.findIndex(e => e.year === initialYear)
		),
		part = 0,
		pageCount = 1;
	function printBook() {
		const c = page.ctx,
			e = archive[index];
		if (!e) return;
		c.fillStyle = '#f2e6c9';
		c.fillRect(0, 0, 1536, 864);
		const fold = c.createLinearGradient(650, 0, 809, 0);
		fold.addColorStop(0, '#f2e6c9');
		fold.addColorStop(0.67, '#deceac');
		fold.addColorStop(0.74, '#ad9979');
		fold.addColorStop(0.78, '#e2d2af');
		fold.addColorStop(1, '#f2e6c9');
		c.fillStyle = fold;
		c.fillRect(650, 0, 159, 864);
		c.fillStyle = '#675438';
		c.font = '27px monospace';
		c.fillText(profile.author.toUpperCase(), 62, 82);
		c.fillText(profile.host.toUpperCase() + '  /  ARCHIVE', 818, 82);
		c.strokeStyle = '#a78b62';
		for (const x of [62, 818]) {
			c.beginPath();
			c.moveTo(x, 110);
			c.lineTo(x + 650, 110);
			c.stroke();
		}
		c.fillStyle = '#54372c';
		c.font = 'italic 38px Georgia';
		c.fillText(e.month + ' ' + e.year, 62, 205);
		c.fillStyle = '#282a24';
		let size = 66,
			titleLines;
		do {
			c.font = size + 'px Georgia';
			titleLines = wrap(c, e.title, 648);
			if (titleLines.length * size * 1.13 < 415) break;
			size -= 4;
		} while (size > 28);
		titleLines.forEach((l, i) => c.fillText(l, 62, 318 + i * size * 1.13));
		c.font = '39px Georgia';
		const lines = wrap(c, e.description || e.title, 648),
			per = 10;
		pageCount = Math.max(1, Math.ceil(lines.length / per));
		part = Math.max(0, Math.min(part, pageCount - 1));
		lines
			.slice(part * per, (part + 1) * per)
			.forEach((l, i) => c.fillText(l, 818, 201 + i * 49));
		c.fillStyle = '#745d42';
		c.font = '25px monospace';
		c.fillText('ENTRY ' + (index + 1) + ' / ' + archive.length, 62, 717);
		if (pageCount > 1)
			c.fillText('PAGE ' + (part + 1) + ' / ' + pageCount, 818, 717);
		c.font = 'italic 24px Georgia';
		c.textAlign = 'right';
		c.fillText(String(2 * (folioOffsets[index]! + part) + 2), 1468, 799);
		c.textAlign = 'left';
		c.fillText(String(2 * (folioOffsets[index]! + part) + 1), 62, 799);
		page.texture.needsUpdate = true;
	}
	printBook();
	function turnPage(
		direction: number,
		turnPaper: ReturnType<typeof createBookHandling>['turnPaper']
	) {
		const next = index + direction;
		if (direction > 0 && part + 1 < pageCount) part++;
		else if (direction < 0 && part > 0) part--;
		else if (next >= 0 && next < archive.length) {
			index = next;
			part = direction > 0 ? 0 : Infinity;
		} else return;
		turnPaper(book, page.ctx.canvas, 0.955, 0.55, direction);
		printBook();
	}
	return { book, turnPage };
}
