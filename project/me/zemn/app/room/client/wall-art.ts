import { doorway } from './doorway.js';
import { noteFor } from './furniture-notes.js';
import { inscriptionLanguage } from './language.js';
import { chimneyBreast, shell } from './room-dimensions.js';
import { mountPhotograph, pictureFrame } from './picture-frame.js';
import { hangFromRail } from './picture-rail.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function hangWallArt(workshop: SceneWorkshop, arms: HTMLImageElement, highgate: T.Texture<HTMLImageElement>, cat: T.Texture<HTMLImageElement>) {
	const { mat, dark, mesh, surface, picture, rand } = workshop;
	// Framed celestial print, drawn as an engraved polar chart on paper.
	const stars = Array.from({ length: 480 }, () => {
		const a = rand() * 2 * Math.PI, r = Math.sqrt(rand()) * 290;
		return [r * Math.cos(a), r * Math.sin(a), 2 + rand() * 2, 2 + rand() * 2] as const;
	});
	const chart = surface(800, 1050, (c, w, h) => {
		c.fillStyle = '#eee1c3';
		c.fillRect(0, 0, w, h);
		c.strokeStyle = '#726746';
		c.lineWidth = 2;
		c.strokeRect(24, 24, w - 48, h - 48);
		c.textAlign = 'center';
		c.fillStyle = '#332f26';
		c.font = '46px Georgia';
		c.fillText(workshop.text('Astrological Chart'), 400, 120);
		c.font = '18px monospace';
		c.fillText(
			'Z E M N . M E   /   ' +
				new Intl.DateTimeFormat(workshop.languages, {
					month: 'long',
					year: 'numeric',
					timeZone: 'UTC',
				}).format(Date.UTC(2026, 10, 1)),
			400,
			170
		);
		c.save();
		c.translate(400, 545);
		for (let j = 1; j <= 10; j++) {
			c.beginPath();
			c.arc(0, 0, j * 31, 0, Math.PI * 2);
			c.stroke();
		}
		for (let j = 0; j < 180; j++) {
			c.rotate(Math.PI / 90);
			c.beginPath();
			c.moveTo(j % 15 === 0 ? 25 : 299, 0);
			c.lineTo(315, 0);
			c.stroke();
		}
		for (const star of stars) c.fillRect(...star);
		c.restore();
		c.font = 'italic 25px Georgia';
		c.fillText(
			workshop.text('Celestial bodies and orbital debris'),
			400,
			937
		);
	}).texture;
	function frame(
		x: number,
		y: number,
		w: number,
		h: number,
		texture: T.Texture
	) {
		const mount = new T.Group();
		mount.position.set(x, y, -3.293);
		workshop.scene.add(mount);
		pictureFrame(workshop, mount, w, h, 0.036, false);
		picture(x, y, mount.position.z + 0.009, w + 0.001, h + 0.001, texture);
		hangFromRail(
			workshop,
			mount,
			'south',
			[-1, 1].map(
				side => new T.Vector3(side * w * 0.42, h / 2 + 0.025, -0.029)
			)
		);
	}
	frame(-2.03, 1.6, 0.6, 0.79, chart);

	function hangNorthPrint(kind: 'highgate' | 'highgateCat', texture: T.Texture<HTMLImageElement>,
		x: number, wall: 'chimney' | 'north', width: number) {
		workshop.furniture.record(kind, () => {
			const mount = new T.Group();
			const projection = wall === 'chimney' ? chimneyBreast.projection : 0;
			mount.position.set(x, 1.62, shell.north - projection - 0.037);
			mount.rotation.y = Math.PI;
			workshop.scene.add(mount);
			const caption = noteFor(kind).title[inscriptionLanguage(workshop.languages) === 'zh' ? 1 : 0];
			mount.name = caption;
			const { sightW, outerH } = mountPhotograph(workshop, mount, texture, width, 'ruled', caption);
			hangFromRail(workshop, mount, wall, [-1, 1].map(side =>
				new T.Vector3(side * sightW * 0.4, outerH / 2 + 0.003, -0.012)));
		});
	}
	hangNorthPrint('highgate', highgate, chimneyBreast.x, 'chimney', 0.58);
	// Centre the companion print in the open wall between the door and the corner.
	const outerCasing = doorway.x - doorway.casingWidth / 2;
	const catWidth = 0.51 * cat.image.width / cat.image.height;
	hangNorthPrint('highgateCat', cat, (shell.east + outerCasing) / 2, 'north', catWidth);

	// Baggott & Co., Oxford armorial shield, c. 1910–30, 19 × 15 cm.
	// https://www.bada.org/object/oak-shield-painted-armorial-crest
	const width = 0.15,
		height = 0.19,
		bevel = 0.002;
	const halfWidth = width / 2 - bevel,
		halfHeight = height / 2 - bevel;
	const outline = new T.Shape();
	outline.moveTo(-halfWidth, halfHeight);
	outline.lineTo(halfWidth, halfHeight);
	outline.lineTo(halfWidth, 0.019);
	outline.bezierCurveTo(halfWidth, -0.029, 0.047, -0.066, 0, -halfHeight);
	outline.bezierCurveTo(
		-0.047,
		-0.066,
		-halfWidth,
		-0.029,
		-halfWidth,
		0.019
	);
	outline.closePath();
	const carving = new T.ExtrudeGeometry(outline, {
		depth: 0.012,
		bevelEnabled: true,
		bevelSize: bevel,
		bevelThickness: bevel,
		bevelSegments: 2,
		curveSegments: 24,
	});
	// Map the timber and painted device onto the same continuous surface.
	const face = surface(600, 760, (ctx, w, h) => {
		const grain: unknown = dark.map?.image;
		if (!(grain instanceof HTMLImageElement))
			throw new Error('Missing armorial wood grain');
		ctx.drawImage(grain, 0, 0, w, h);
		ctx.fillStyle = 'rgba(65, 31, 12, 0.30)';
		ctx.fillRect(0, 0, w, h);
		const paintedWidth = w * 0.69;
		const paintedHeight = (paintedWidth * arms.height) / arms.width;
		ctx.drawImage(
			arms,
			(w - paintedWidth) / 2,
			h * 0.12,
			paintedWidth,
			paintedHeight
		);
	}).texture;
	face.anisotropy = 8;
	const uv = carving.getAttribute('uv'),
		pos = carving.getAttribute('position');
	for (let i = 0; i < pos.count; i++)
		uv.setXY(i, 0.5 + pos.getX(i) / width, 0.5 + pos.getY(i) / height);
	const plaque = mesh(
		carving,
		mat(0xffffff, { map: face, roughness: 0.65 }),
		shell.east + 0.35,
		1.72,
		shell.south + 0.003
	);
	plaque.name = 'Shadwell armorial plaque';
	hangFromRail(workshop, plaque, 'south', [
		new T.Vector3(0, height / 2 + 0.003, 0.0025),
	]);
}
