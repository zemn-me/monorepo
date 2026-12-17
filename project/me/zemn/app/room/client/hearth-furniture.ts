import * as T from 'three';
import { soundsLike } from './contact-material.js';
import type { SceneWorkshop } from './scene-workshop.js';

// Run the same cabinetmaker's cutter round all four mitred returns. The
// section starts at the bed mould, rolls out through the ogee and ends in a lip.
export function cabinetCornice(width: number, depth: number, height: number, projection: number) {
	const section = [
		[0, 0], [0.13, 0], [0.17, 0.22], [0.22, 0.31],
		[0.28, 0.32], [0.33, 0.24], [0.39, 0.21], [0.49, 0.25],
		[0.57, 0.36], [0.65, 0.59], [0.69, 0.71], [0.71, 0.83],
		[0.76, 0.84], [0.79, 0.98], [0.86, 1], [0.96, 1], [1, 0.89],
	] as const;
	const corners = [[-1,-1], [-1,1], [1,1], [1,-1]] as const;
	const vertices: number[] = [], uv: number[] = [], faces: number[] = [], colours: number[] = [];
	// From each point on the cutter profile, integrate the sky hidden by the lip above it.
	const exposure = section.map(([rise, out], i) => {
		let horizon = 0;
		for (const [higher, lip] of section.slice(i + 1))
			horizon = Math.max(horizon, Math.atan2((lip - out) * projection, (higher - rise) * height));
		return 1 - 0.48 * Math.sin(horizon);
	});
	for (const [side, [ax, az]] of corners.entries()) {
		const [bx, bz] = corners[(side + 1) % 4]!;
		const start = vertices.length / 3;
		for (const [i, [rise, out]] of section.entries()) {
			for (const [sx, sz] of [[ax, az], [bx, bz]] as const) {
				const xx = sx * (width / 2 + out * projection);
				const zz = sz * (depth / 2 + out * projection);
				colours.push(exposure[i]!, exposure[i]!, exposure[i]!);
				vertices.push(xx, rise * height, zz);
				uv.push((ax === bx ? zz : xx) * 0.7 + side * 0.13, rise * height + side * 0.24);
			}
			const k = start + i * 2;
			if (i + 1 < section.length) faces.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
		}
	}
	// Separate the horizontal cap so its normal stays flat at the rolled lip.
	const top = vertices.length / 3;
	for (const [sx, sz] of corners) {
		const xx = sx * (width / 2 + 0.89 * projection), zz = sz * (depth / 2 + 0.89 * projection);
		vertices.push(xx, height, zz);
		colours.push(1, 1, 1);
		uv.push(xx * 0.7, zz * 0.7);
	}
	faces.push(top, top + 1, top + 2, top, top + 2, top + 3);
	const underside = vertices.length / 3;
	for (const [sx, sz] of corners) {
		vertices.push(sx * width / 2, 0, sz * depth / 2);
		colours.push(0.64, 0.64, 0.64);
		uv.push(sx * width * 0.35, sz * depth * 0.35);
	}
	faces.push(underside, underside + 2, underside + 1, underside, underside + 3, underside + 2);
	const geometry = new T.BufferGeometry();
	geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
	geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
	geometry.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
	geometry.setIndex(faces);
	geometry.computeVertexNormals();
	return geometry;
}

// Burnished implements and an ash tray, after the Hadden fire irons at Edinburgh.
export function furnishHearth(w: SceneWorkshop, x: number, front: number) {
	const iron = soundsLike(
		w.mat(0x55514c, { metalness: 0.42, roughness: 0.54 }),
		'metal'
	);
	const copper = soundsLike(
		w.mat(0xffffff, {
			metalness: 0.64,
			roughness: 0.46,
			vertexColors: true,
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
		courses = 26,
		points: number[] = [], colours: number[] = [],
		indices: number[] = [];
	const bright = new T.Color(0xbc8058), oxide = new T.Color(0x493e37);
	const mix = new T.Color();
	// Copper is kept bright on the rolled shoulders. Blacking and bruises
	// accumulate around the foot, in the hammered hollows and below the lip.
	for (let row = 0; row <= courses; row++) {
		const h = row / courses;
		for (let i = 0; i < n; i++) {
			const a = 2 * Math.PI * i / n, c = Math.cos(a), s = Math.sin(a);
			const hollow = Math.sin(i * 2.89 + row * 1.79) * Math.cos(i * 1.1 - row * 2.32);
			const dent = 0.0014 * hollow * Math.sin(h * Math.PI);
			const tarnish = T.MathUtils.clamp(0.36 + 0.32 * Math.cos(3 * a + 6 * h)
				+ 0.13 * hollow + 0.27 * (1 - h) ** 4
				+ 0.17 * Math.sin(5 * a - h * 20), 0, 1);
			points.push((0.1 + 0.045 * h + dent) * c,
				0.012 + (0.22 + 0.071 * c) * h, (0.092 + 0.033 * h + dent) * s);
			mix.copy(bright).lerp(oxide, tarnish);
			colours.push(mix.r, mix.g, mix.b);
			if (row < courses) {
				const k = row * n + i, j = row * n + (i + 1) % n;
				indices.push(k, k + n, j, k + n, j + n, j);
			}
		}
	}
	const rolledCopper = soundsLike(w.mat(0xa77354, { metalness: 0.72, roughness: 0.34 }), 'metal');
	const shell = new T.BufferGeometry();
	shell.setAttribute('position', new T.Float32BufferAttribute(points, 3));
	shell.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
	shell.setIndex(indices);
	shell.computeVertexNormals();
	w.mesh(shell, copper, hod, floor, center);
	w.solid(
		w.cylinder,
		rolledCopper,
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
					...(points.slice(3 * (courses * n + i), 3 * (courses * n + i) + 3) as [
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
		rolledCopper,
		hod,
		floor,
		center
	);
	// A reinforcing bead protects the foot and a line of rivets closes the sheet.
	const bead = w.torus(hod, floor + 0.027, center, 0.103, 0.0038, Math.PI / 2, 0, 0, rolledCopper);
	bead.scale.y = 0.91;
	for (let i = 0; i < 6; i++) {
		const h = (i + 0.5) / 6, yaw = -1.04;
		w.ball(rolledCopper, hod + Math.cos(yaw) * (0.101 + 0.045 * h),
			floor + 0.012 + h * (0.22 + 0.071 * Math.cos(yaw)),
			center + Math.sin(yaw) * (0.093 + 0.033 * h), 0.0038, 0.0038, 0.0038);
	}
	for (const side of [-1, 1]) {
		w.ball(rolledCopper, hod, floor + 0.211, center + side * 0.122, 0.018, 0.026, 0.005);
		w.ball(iron, hod, floor + 0.211, center + side * 0.128, 0.008, 0.008, 0.004);
	}
	const coal = [0x282829, 0x353436, 0x424146].map(tint =>
		w.mat(tint, { roughness: 0.48, flatShading: true }));
	const chunk = new T.IcosahedronGeometry(1, 1);
	for (let i = 0; i < 36; i++) {
		const a = i * 2.4,
			r = 0.093 * Math.sqrt(i / 36);
		w.solid(
			chunk,
			coal[i % coal.length]!,
			hod + r * Math.cos(a),
			floor +
				0.184 +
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
