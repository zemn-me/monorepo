import * as T from 'three';
import { soundsLike } from './contact-material.js';

// Dimensions match the millimetre coordinate system of the mortice fitting:
// +Y projects from the door and +Z points up.
export function buildDoorDoily() {
	const textile = new T.Group();
	textile.name = 'Crochet door doily';
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = 512;
	const c = canvas.getContext('2d')!;
	c.translate(256, 256);
	c.lineCap = c.lineJoin = 'round';
	const repeats = 16;
	const sector = (2 * Math.PI) / repeats;
	// Closed rounds support the open petals and join them to the scalloped hem.
	function round(radius: number, scallop: number, width: number) {
		c.beginPath();
		for (let i = 0; i <= 384; i++) {
			const a = (i * Math.PI) / 192,
				r = radius + scallop * Math.cos(repeats * a);
			const x = r * Math.sin(a),
				y = -r * Math.cos(a);
			if (i === 0) c.moveTo(x, y);
			else c.lineTo(x, y);
		}
		c.closePath();
		c.lineWidth = width;
		c.stroke();
	}
	c.strokeStyle = '#ecdbb8';
	for (const r of [9, 16, 23, 30, 38]) round(r, 0, 6);
	for (const r of [95, 103, 111, 148, 156]) round(r, 0, 5);
	for (const r of [191, 199, 207, 215]) round(r, 12, 5);
	for (let i = 0; i < repeats; i++) {
		c.save();
		c.rotate(i * sector);
		for (const [inner, outer, span] of [
			[37, 95, 13],
			[111, 148, 19],
			[156, 203, 28],
		] as const) {
			c.beginPath();
			c.moveTo(0, -inner);
			c.bezierCurveTo(-span, -inner - 12, -span, -outer + 8, 0, -outer);
			c.bezierCurveTo(span, -outer + 8, span, -inner - 12, 0, -inner);
			c.lineWidth = 6;
			c.stroke();
		}
		c.beginPath();
		c.arc(0, -231, 6, 0, 2 * Math.PI);
		c.lineWidth = 4;
		c.stroke();
		c.restore();
	}
	const lace = new T.CanvasTexture(canvas);
	lace.colorSpace = T.SRGBColorSpace;
	lace.anisotropy = 4;
	const cotton = soundsLike(
		new T.MeshStandardMaterial({
			map: lace,
			side: T.DoubleSide,
			alphaTest: 0.38,
			roughness: 1,
		}),
		'fabric'
	);
	const geometry = new T.PlaneGeometry(108, 108, 28, 28);
	const positions = geometry.getAttribute('position');
	for (let i = 0; i < positions.count; i++) {
		const x = positions.getX(i),
			z = positions.getY(i);
		const gather = Math.max(0, z / 54);
		positions.setXYZ(
			i,
			x * (1 - 0.27 * gather),
			24 + 2.4 * Math.cos(x / 8 + z / 35) + 2 * gather,
			z - 107
		);
	}
	geometry.computeVertexNormals();
	textile.add(new T.Mesh(geometry, cotton));
	// The doubled hanging cord bears on the neck behind the grip and passes
	// through the uppermost picot (the tiny loop at the edge of the crochet).
	const cord = new T.CatmullRomCurve3(
		[
			[-1, 26, -58],
			[-7, 23, -32],
			[-9, 21, -3],
			[-7, 21, 5],
			[0, 21, 8.6],
			[7, 21, 5],
			[9, 21, -3],
			[6, 24, -32],
			[1, 26, -58],
		].map(([x, y, z]) => new T.Vector3(x, y, z))
	);
	textile.add(
		new T.Mesh(
			new T.TubeGeometry(cord, 56, 0.85, 6, false),
			soundsLike(
				new T.MeshStandardMaterial({ color: 0xd7c5a2, roughness: 1 }),
				'fabric'
			)
		)
	);
	return textile;
}
