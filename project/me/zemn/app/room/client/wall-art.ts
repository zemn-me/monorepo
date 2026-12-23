import { hangAnniversaryPlate } from './anniversary-plate.js';
import { noteFor } from './furniture-notes.js';
import { inscriptionLanguage } from './language.js';
import { chimneyBreast, shell } from './room-dimensions.js';
import { mountPhotograph, pictureFrame } from './picture-frame.js';
import { hangFromRail } from './picture-rail.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function hangWallArt(workshop: SceneWorkshop, arms: HTMLImageElement, highgate: T.Texture<HTMLImageElement>, cat: T.Texture<HTMLImageElement>, fresco: T.Texture<HTMLImageElement>) {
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

	function hangPrint(kind: 'highgate' | 'highgateCat' | 'pompeii', texture: T.Texture<HTMLImageElement>,
		x: number, z: number, wall: 'chimney' | 'east', width: number) {
		return workshop.furniture.record(kind, () => {
			const mount = new T.Group();
			mount.position.set(x, 1.62, z);
			mount.rotation.y = wall === 'east' ? Math.PI / 2 : Math.PI;
			workshop.scene.add(mount);
			const caption = noteFor(kind).title[inscriptionLanguage(workshop.languages) === 'zh' ? 1 : 0];
			mount.name = caption;
			const { sightW, outerH, print } = mountPhotograph(workshop, mount, texture, width, kind === 'pompeii' ? 'ebony' : 'ruled', caption);
			hangFromRail(workshop, mount, wall, [-1, 1].map(side =>
				new T.Vector3(side * sightW * 0.4, outerH / 2 + 0.003, -0.012)));
			return print;
		});
	}
	hangPrint('highgate', highgate, chimneyBreast.x, shell.north - chimneyBreast.projection - 0.037, 'chimney', 0.58);
	hangPrint('pompeii', fresco, shell.east + 0.037, 3.55, 'east', 0.41);
	const catWidth = 0.51 * cat.image.width / cat.image.height;
	const catPrint = hangPrint('highgateCat', cat, shell.east + 0.037, 2.65, 'east', catWidth);

	workshop.furniture.record('anniversaryPlate', () => hangAnniversaryPlate(workshop));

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
	// The black-and-white SVG is the heraldic pattern. Use the same impression
	// for the pigments and their finish so even the small counterchanged eyes align.
	function impression(ink: readonly number[], field: readonly number[]) {
		const canvas = document.createElement('canvas');
		canvas.width = arms.width;
		canvas.height = arms.height;
		const ctx = canvas.getContext('2d')!;
		ctx.drawImage(arms, 0, 0);
		const raster = ctx.getImageData(0, 0, canvas.width, canvas.height);
		for (let i = 0; i < raster.data.length; i += 4) {
			const coverage = raster.data[i]! / 255;
			for (let channel = 0; channel < 3; channel++)
				raster.data[i + channel] = T.MathUtils.lerp(ink[channel]!, field[channel]!, coverage);
		}
		ctx.putImageData(raster, 0, 0);
		return canvas;
	}
	function stamp(ctx: CanvasRenderingContext2D, w: number, h: number, image: HTMLCanvasElement) {
		const width = w * 0.69;
		ctx.drawImage(image, (w - width) / 2, h * 0.12, width, width * image.height / image.width);
	}
	let pigment: HTMLCanvasElement | undefined, varnish: HTMLCanvasElement | undefined;
	const face = surface(600, 760, (ctx, w, h) => {
		const grain: unknown = dark.map?.image;
		if (!(grain instanceof HTMLImageElement))
			throw new Error('Missing armorial wood grain');
		ctx.drawImage(grain, 0, 0, w, h);
		ctx.fillStyle = 'rgba(65, 31, 12, 0.30)';
		ctx.fillRect(0, 0, w, h);
		stamp(ctx, w, h, pigment ??= impression([21, 20, 18], [232, 181, 68]));
	}).texture;
	// Three reads roughness from green and metalness from blue, both linear.
	// Gold powder in a binder still scatters some diffuse light. The black
	// enamel and the surrounding oak have dielectric highlights.
	const finish = surface(600, 760, (ctx, w, h) => {
		ctx.fillStyle = 'rgb(0,166,0)';
		ctx.fillRect(0, 0, w, h);
		stamp(ctx, w, h, varnish ??= impression([0, 128, 0], [0, 65, 195]));
	}).texture;
	finish.colorSpace = T.NoColorSpace;
	const uv = carving.getAttribute('uv'),
		pos = carving.getAttribute('position');
	for (let i = 0; i < pos.count; i++)
		uv.setXY(i, 0.5 + pos.getX(i) / width, 0.5 + pos.getY(i) / height);
	const plaque = mesh(
		carving,
		mat(0xffffff, { map: face, roughness: 1, metalness: 1, roughnessMap: finish, metalnessMap: finish }),
		shell.east + 0.35,
		1.72,
		shell.south + 0.003
	);
	plaque.name = 'Shadwell armorial plaque';
	hangFromRail(workshop, plaque, 'south', [
		new T.Vector3(0, height / 2 + 0.003, 0.0025),
	]);
	return catPrint;
}
