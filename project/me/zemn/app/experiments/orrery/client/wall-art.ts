import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import * as assets from '../assets.js';

export async function hangWallArt(
	workshop: SceneWorkshop,
	loader: T.TextureLoader
) {
	const { mat, dark, brass, box, mesh, surface, picture, rand } = workshop;
	// Framed celestial print, drawn as an engraved polar chart on paper.
	const chart = surface(800, 1050, (c, w, h) => {
		c.fillStyle = '#eee1c3';
		c.fillRect(0, 0, w, h);
		c.strokeStyle = '#726746';
		c.lineWidth = 2;
		c.strokeRect(24, 24, w - 48, h - 48);
		c.textAlign = 'center';
		c.fillStyle = '#332f26';
		c.font = '46px Georgia';
		c.fillText('Astrological Chart', 400, 120);
		c.font = '18px monospace';
		c.fillText('Z E M N . M E   /   N O V E M B E R   2 0 2 6', 400, 170);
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
		for (let j = 0; j < 480; j++) {
			const a = rand() * Math.PI * 2,
				r = Math.sqrt(rand()) * 290;
			c.fillRect(
				r * Math.cos(a),
				r * Math.sin(a),
				2 + rand() * 2,
				2 + rand() * 2
			);
		}
		c.restore();
		c.font = 'italic 25px Georgia';
		c.fillText('Celestial bodies and orbital debris', 400, 937);
	}).texture;
	function frame(
		x: number,
		y: number,
		w: number,
		h: number,
		texture: T.Texture
	) {
		box(dark, x, y, -3.24, w + 0.095, h + 0.095, 0.085);
		box(brass, x, y, -3.19, w + 0.028, h + 0.028, 0.028);
		picture(x, y, -3.17, w, h, texture);
	}
	frame(0.73, 2.12, 0.6, 0.79, chart);
	const arms = await loader.loadAsync(assets.shield);
	arms.colorSpace = T.SRGBColorSpace;
	arms.anisotropy = 8;
	const shield = mesh(
		new T.PlaneGeometry(1.04, 1.02),
		mat(0xffffff, {
			map: arms,
			alphaTest: 0.5,
			roughness: 0.54,
			metalness: 0.18,
		}),
		-0.23,
		2.17,
		-3.204
	);
	const plaque = new T.Shape();
	plaque.moveTo(-0.51, 0.49);
	plaque.lineTo(0.51, 0.49);
	plaque.bezierCurveTo(0.51, 0.02, 0.39, -0.28, 0, -0.5);
	plaque.bezierCurveTo(-0.39, -0.28, -0.51, 0.02, -0.51, 0.49);
	mesh(
		new T.ExtrudeGeometry(plaque, {
			depth: 0.038,
			bevelEnabled: true,
			bevelSegments: 3,
			bevelSize: 0.012,
			bevelThickness: 0.009,
			curveSegments: 32,
		}),
		dark,
		-0.23,
		2.17,
		-3.266
	);
}
