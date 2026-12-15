import * as T from 'three';
import { soundsLike } from './contact-material.js';
import type { SceneWorkshop } from './scene-workshop.js';

// Burnished implements and an ash tray, after the Hadden fire irons at Edinburgh.
export function furnishHearth(w: SceneWorkshop, x: number, front: number) {
	const iron = soundsLike(
		w.mat(0x55514c, { metalness: 0.42, roughness: 0.54 }),
		'metal'
	);
	const copper = soundsLike(
		w.mat(0x955337, {
			metalness: 0.48,
			roughness: 0.61,
			side: T.DoubleSide,
		}),
		'metal'
	);
	const z = front - 0.24,
		stand = x + 0.55,
		floor = 0.046;
	function rod(
		x1: number,
		y1: number,
		z1: number,
		x2: number,
		y2: number,
		z2: number,
		r: number,
		material = iron
	) {
		const delta = new T.Vector3(x2 - x1, y2 - y1, z2 - z1);
		const angles = new T.Euler().setFromQuaternion(
			new T.Quaternion().setFromUnitVectors(
				new T.Vector3(0, 1, 0),
				delta.clone().normalize()
			)
		);
		w.solid(
			w.cylinder,
			material,
			(x1 + x2) / 2,
			(y1 + y2) / 2,
			(z1 + z2) / 2,
			r,
			delta.length(),
			r,
			angles.x,
			angles.y,
			angles.z
		);
	}
	w.box(iron, stand, floor + 0.01, z, 0.25, 0.02, 0.16);
	for (const side of [-1, 1])
		w.box(iron, stand + side * 0.12, floor + 0.023, z, 0.008, 0.022, 0.16);
	rod(stand, 0.06, z + 0.043, stand, 0.6, z + 0.043, 0.009);
	w.ball(w.brass, stand, 0.611, z + 0.043, 0.016, 0.019, 0.016);
	rod(
		stand - 0.105,
		0.535,
		z + 0.043,
		stand + 0.105,
		0.535,
		z + 0.043,
		0.006
	);
	for (const [i, dx] of [-0.082, 0, 0.081].entries()) {
		const at = stand + dx,
			depth = z - 0.022;
		// Two forward pins cradle each flared handle just beneath its shoulder.
		for (const k of [-1, 1])
			rod(
				at + k * 0.009,
				0.535,
				z + 0.043,
				at + k * 0.009,
				0.535,
				depth - 0.011,
				0.004
			);
		w.disc(w.brass, at, 0.542, depth, 0.014, 0.01);
		w.ball(w.brass, at, 0.565, depth, 0.009, 0.026, 0.009);
		w.ball(w.brass, at, 0.591, depth, 0.013, 0.009, 0.013);
		if (i === 2) {
			rod(at, 0.54, depth, at, 0.47, depth, 0.005);
			for (const side of [-1, 1]) {
				rod(at, 0.47, depth, at + side * 0.025, 0.19, depth, 0.004);
				rod(
					at + side * 0.025,
					0.19,
					depth,
					at + side * 0.014,
					0.113,
					depth - 0.006,
					0.004
				);
				w.ball(
					iron,
					at + side * 0.014,
					0.111,
					depth - 0.006,
					0.009,
					0.013,
					0.007
				);
			}
		} else {
			rod(at, 0.54, depth, at, 0.165, depth, 0.005);
			if (i === 0) {
				rod(at, 0.165, depth, at, 0.094, depth, 0.005);
				rod(at, 0.11, depth, at + 0.027, 0.132, depth, 0.005);
			} else {
				w.box(iron, at, 0.131, depth, 0.062, 0.077, 0.005, -0.19);
				for (const side of [-1, 1])
					w.box(
						iron,
						at + side * 0.029,
						0.13,
						depth - 0.006,
						0.004,
						0.075,
						0.015,
						-0.19
					);
			}
		}
	}
	// Open copper coal hod. The high lip pours towards the grate.
	const hod = x - 0.56,
		center = front - 0.32,
		n = 48,
		points: number[] = [],
		indices: number[] = [];
	for (const top of [false, true])
		for (let i = 0; i < n; i++) {
			const a = (2 * Math.PI * i) / n,
				c = Math.cos(a),
				s = Math.sin(a);
			points.push(
				(top ? 0.145 : 0.1) * c,
				top ? 0.232 + 0.071 * c : 0.012,
				(top ? 0.125 : 0.092) * s
			);
		}
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		indices.push(i, n + i, j, n + i, n + j, j);
	}
	const shell = new T.BufferGeometry();
	shell.setAttribute('position', new T.Float32BufferAttribute(points, 3));
	shell.setIndex(indices);
	shell.computeVertexNormals();
	w.mesh(shell, copper, hod, floor, center);
	w.solid(
		w.cylinder,
		copper,
		hod,
		floor + 0.009,
		center,
		0.103,
		0.018,
		0.094
	);
	const arc = new T.CatmullRomCurve3(
		Array.from({ length: 19 }, (_, i) => {
			const a = (Math.PI * i) / 18;
			return new T.Vector3(
				0,
				0.211 + 0.145 * Math.sin(a),
				0.125 * Math.cos(a)
			);
		})
	);
	w.mesh(
		new T.TubeGeometry(arc, 24, 0.005, 8, false),
		iron,
		hod,
		floor,
		center
	);
	const rim = new T.CatmullRomCurve3(
		Array.from(
			{ length: n },
			(_, i) =>
				new T.Vector3(
					...(points.slice(3 * (n + i), 3 * (n + i) + 3) as [
						number,
						number,
						number,
					])
				)
		),
		true
	);
	w.mesh(
		new T.TubeGeometry(rim, n, 0.004, 8, true),
		copper,
		hod,
		floor,
		center
	);
	const coal = w.mat(0x302e2a, { roughness: 0.94 });
	const chunk = new T.IcosahedronGeometry(1, 1);
	for (let i = 0; i < 36; i++) {
		const a = i * 2.4,
			r = 0.093 * Math.sqrt(i / 36);
		w.solid(
			chunk,
			coal,
			hod + r * Math.cos(a),
			floor +
				0.164 +
				(0.04 * Math.cos(a) * r) / 0.093 -
				(0.027 * r) / 0.093,
			center + 0.86 * r * Math.sin(a),
			0.031,
			0.023,
			0.028,
			i * 0.7,
			i * 0.5,
			i
		);
	}
}
