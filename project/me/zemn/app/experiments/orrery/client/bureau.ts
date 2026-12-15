import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import type { DrawerMotion } from './writing-desk.js';
// The bureau faces into the room. Within it, +x runs along the wall and +z toward the writer.
export function buildChartBureau({
	scene,
	clock,
	oak,
	brass,
	black,
	paper,
	mat,
	surface,
	boardGeometry,
	targets,
}: Pick<
	SceneWorkshop,
	'scene' | 'brass' | 'black' | 'paper' | 'mat' | 'surface' | 'boardGeometry'
> & {
	clock: T.Group;
	oak: T.Texture<HTMLImageElement>;
	targets: T.Object3D[];
}) {
	const cabinet = new T.Group();
	cabinet.position.set(3.74, 0, 0.16);
	cabinet.rotation.y = -Math.PI / 2;
	scene.add(cabinet);
	const finish = surface(1024, 1024, c => {
		c.drawImage(oak.image, 0, 0, 1024, 1024);
		c.globalCompositeOperation = 'multiply';
		c.fillStyle = '#976e52';
		c.fillRect(0, 0, 1024, 1024);
	}).texture;
	finish.wrapS = finish.wrapT = T.RepeatWrapping;
	const wood = mat(0xffffff, { map: finish, roughness: 0.41 }),
		line = mat(0x402e23),
		pearl = mat(0xd4ba88),
		felt = mat(0x253c35);
	function piece(
		g: T.BufferGeometry,
		m: T.Material,
		x: number,
		y: number,
		z: number,
		parent = cabinet
	) {
		const o = new T.Mesh(g, m);
		o.position.set(x, y, z);
		o.castShadow = o.receiveShadow = true;
		parent.add(o);
		return o;
	}
	function board(
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		d: number,
		m = wood,
		parent = cabinet
	) {
		const o = piece(boardGeometry(w, h, d), m, x, y, z, parent);
		o.scale.set(w, h, d);
		return o;
	}
	function plate(
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		texture: T.Texture,
		parent = cabinet
	) {
		return piece(
			new T.PlaneGeometry(w, h),
			mat(0xffffff, { map: texture, roughness: 0.42 }),
			x,
			y,
			z,
			parent
		);
	}
	function rod(
		a: number[],
		b: number[],
		r: number,
		m: T.Material,
		parent = cabinet
	) {
		const v = new T.Vector3(...a),
			dest = new T.Vector3(...b),
			delta = dest.clone().sub(v);
		const o = piece(
			new T.CylinderGeometry(r, r, delta.length(), 10),
			m,
			0,
			0,
			0,
			parent
		);
		o.position.copy(v.add(dest).multiplyScalar(0.5));
		o.quaternion.setFromUnitVectors(
			new T.Vector3(0, 1, 0),
			delta.normalize()
		);
		return o;
	}
	function bead(
		x: number,
		y: number,
		z: number,
		r: number,
		m: T.Material,
		parent = cabinet
	) {
		return piece(new T.SphereGeometry(r, 18, 12), m, x, y, z, parent);
	}
	// Raised centre and stepped shoulders form one continuous clock case.
	board(0, 1.48, 0.055, 2.21, 1.45, 0.09);
	for (const x of [-1.1, -0.43, 0.43, 1.1]) {
		const top = Math.abs(x) > 0.8 ? 2.24 : 2.48;
		board(x, (top + 0.75) / 2, 0.12, 0.083, top - 0.75, 0.14);
		for (const dx of [-0.025, 0.025])
			board(
				x + dx,
				(top + 0.8) / 2,
				0.194,
				0.005,
				top - 0.82,
				0.005,
				line
			);
		board(x, 1.23, 0.163, 0.097, 0.043, 0.095);
	}
	for (const x of [-0.766, 0.766]) {
		for (const [y, w, h, d] of [
			[2.18, 0.67, 0.07, 0.2],
			[2.235, 0.76, 0.043, 0.24],
			[1.31, 0.64, 0.047, 0.21],
		] as const)
			board(x, y, 0.12, w, h, d);
	}
	board(0, 1.83, 0.112, 0.83, 1.2, 0.115);
	const hood = new T.Shape();
	hood.moveTo(-0.46, 2.38);
	hood.lineTo(-0.46, 2.49);
	hood.bezierCurveTo(-0.26, 2.49, -0.21, 2.68, 0, 2.68);
	hood.bezierCurveTo(0.21, 2.68, 0.26, 2.49, 0.46, 2.49);
	hood.lineTo(0.46, 2.38);
	hood.closePath();
	piece(
		new T.ExtrudeGeometry(hood, {
			depth: 0.11,
			bevelEnabled: true,
			bevelSegments: 3,
			bevelSize: 0.013,
			bevelThickness: 0.012,
		}),
		wood,
		0,
		0,
		0.085
	);
	board(0, 2.4, 0.152, 0.94, 0.038, 0.16);
	for (const x of [-0.377, 0.377])
		board(x, 1.89, 0.177, 0.01, 0.91, 0.005, pearl);
	bead(0, 2.56, 0.21, 0.035, brass);
	clock.position.set(3.535, 1.99, 0.16);
	// Each door has a book-matched botanical stem crossed by arcs from an armillary sphere.
	function glass(reverse: boolean) {
		return surface(480, 660, (c, w, h) => {
			if (reverse) {
				c.translate(w, 0);
				c.scale(-1, 1);
			}
			const ground = c.createLinearGradient(0, 0, w, h);
			ground.addColorStop(0, '#8caba2');
			ground.addColorStop(0.4, '#aec3ad');
			ground.addColorStop(0.68, '#5e8a85');
			ground.addColorStop(1, '#365c60');
			c.fillStyle = ground;
			c.fillRect(0, 0, w, h);
			const paths = [];
			function cell(d: string, color: string) {
				const p = new Path2D(d);
				c.fillStyle = color;
				c.fill(p);
				paths.push(p);
			}
			cell('M0 443 Q190 425 480 118 L480 170 Q220 455 0 481Z', '#c68e4b');
			cell('M0 531 Q218 478 480 198 L480 213 Q221 511 0 549Z', '#d7bb78');
			cell(
				'M124 660 C136 480 172 339 286 199 C209 345 163 492 148 660Z',
				'#45635b'
			);
			cell('M173 443 Q85 427 74 332 Q158 353 173 443Z', '#81946e');
			cell('M208 358 Q263 275 348 264 Q299 347 208 358Z', '#adb080');
			cell('M263 235 Q223 193 248 140 Q282 176 263 235Z', '#a66f55');
			const orb = new Path2D();
			orb.arc(297, 166, 39, 0, Math.PI * 2);
			c.fillStyle = '#d5a05e';
			c.fill(orb);
			paths.push(orb);
			let n = 9161;
			const random = () => (n = (n * 16807) % 2147483647) / 2147483647;
			for (let i = 0; i < 14000; i++) {
				c.fillStyle =
					random() > 0.5
						? 'rgba(255,247,216,.085)'
						: 'rgba(32,54,50,.07)';
				c.fillRect(
					random() * w,
					random() * h,
					random() * 5 + 1,
					random() * 9 + 1
				);
			}
			c.strokeStyle = '#393c37';
			c.lineWidth = 5;
			paths.forEach(p => c.stroke(p));
			c.lineWidth = 4;
			for (const x of [19, 461]) {
				c.beginPath();
				c.moveTo(x, 0);
				c.lineTo(x, h);
				c.stroke();
			}
			for (const y of [24, 636]) {
				c.beginPath();
				c.moveTo(0, y);
				c.lineTo(w, y);
				c.stroke();
			}
		}).texture;
	}
	for (const sign of [-1, 1]) {
		const x = sign * 0.765;
		for (const dx of [-0.283, 0.283])
			board(x + dx, 1.747, 0.163, 0.036, 0.823, 0.069);
		for (const y of [1.352, 2.14]) board(x, y, 0.163, 0.6, 0.044, 0.069);
		plate(x, 1.746, 0.18, 0.532, 0.746, glass(sign > 0));
		for (const y of [1.46, 2.02])
			board(x + sign * 0.278, y, 0.2, 0.018, 0.06, 0.012, brass);
		bead(x - sign * 0.255, 1.54, 0.214, 0.016, brass);
	}
	// Open pigeonholes and folded letters in the shadow beneath the leafy glass.
	board(0, 0.997, 0.117, 2.14, 0.455, 0.045, wood);
	for (const y of [0.807, 1.061, 1.265])
		board(0, y, 0.191, 2.13, 0.023, 0.23);
	for (const x of [-1.055, -0.76, -0.47, 0.47, 0.76, 1.055])
		board(x, 1.035, 0.19, 0.026, 0.455, 0.23);
	for (const [i, x] of [-0.91, -0.6, 0.6, 0.91].entries()) {
		for (let k = 0; k < 2 + (i % 3); k++) {
			const slip = board(
				x,
				0.833 + k * 0.009,
				0.215,
				0.2,
				0.007,
				0.151,
				paper
			);
			slip.rotation.y = 0.025 * Math.sin(i * 3 + k);
		}
	}
	// A fan-shaped scale shares the clock case. Its brass pointer reads hours of sunlight.
	const scale = surface(820, 292, (c, w, h) => {
		c.fillStyle = '#252f2d';
		c.fillRect(0, 0, w, h);
		c.textAlign = 'center';
		c.fillStyle = '#e3d4a5';
		c.font = '28px Georgia';
		c.fillText('DURATION OF DAYLIGHT', 410, 44);
		c.strokeStyle = '#b69a65';
		c.lineWidth = 2;
		c.strokeRect(9, 9, w - 18, h - 18);
		for (let i = 0; i <= 24; i++) {
			const a = ((i - 12) * Math.PI) / 36,
				dx = Math.sin(a),
				dy = -Math.cos(a);
			c.beginPath();
			c.moveTo(410 + dx * 231, 325 + dy * 231);
			c.lineTo(
				410 + dx * (i % 3 ? 221 : 211),
				325 + dy * (i % 3 ? 221 : 211)
			);
			c.stroke();
			if (i % 6 === 0) {
				c.font = '25px Georgia';
				c.fillText(i + 'h', 410 + dx * 183, 330 + dy * 183);
			}
		}
	}).texture;
	plate(0, 1.445, 0.181, 0.68, 0.242, scale);
	const pivot = new T.Group();
	pivot.position.set(0, 1.445 + 0.121 - (325 * 0.68) / 820, 0.193);
	cabinet.add(pivot);
	board(0, 0.129, 0, 0.006, 0.125, 0.006, brass, pivot);
	bead(0, 0, 0, 0.013, brass, pivot);
	// Flat-file drawers flank a clear kneehole, with their chart rolls stored lengthwise.
	const drawers: {
		drawer: T.Group;
		bottom: T.Mesh;
		open: boolean;
		moving: boolean;
	}[] = [];
	for (const sign of [-1, 1]) {
		const x = sign * 0.824;
		for (const dx of [-0.215, 0.215])
			board(x + dx, 0.36, 0.32, 0.02, 0.68, 0.61);
		board(x, 0.36, 0.023, 0.43, 0.68, 0.026);
		for (const y of [0.15, 0.3, 0.45, 0.6])
			board(x, y, 0.3, 0.421, 0.014, 0.56);
		board(x, 0.046, 0.32, 0.49, 0.073, 0.65);
		for (let i = 0; i < 3; i++) {
			const drawer = new T.Group();
			drawer.position.set(x, 0.232 + 0.151 * i, 0.64);
			cabinet.add(drawer);
			const face = board(0, 0, 0.018, 0.443, 0.14, 0.032, wood, drawer);
			const bottom = board(
				0,
				-0.049,
				-0.145,
				0.402,
				0.014,
				0.29,
				felt,
				drawer
			);
			for (const dx of [-0.205, 0.205])
				board(dx, -0.009, -0.145, 0.014, 0.09, 0.29, wood, drawer);
			board(0, -0.026, -0.16, 0.34, 0.024, 0.23, paper, drawer);
			board(0, 0.009, 0.039, 0.102, 0.046, 0.009, brass, drawer);
			board(0, 0.009, 0.046, 0.078, 0.029, 0.004, paper, drawer);
			const handle = rod(
				[-0.042, -0.027, 0.059],
				[0.042, -0.027, 0.059],
				0.006,
				brass,
				drawer
			);
			for (const dx of [-0.042, 0.042])
				rod(
					[dx, -0.027, 0.031],
					[dx, -0.027, 0.059],
					0.005,
					brass,
					drawer
				);
			const record = { drawer, bottom, open: false, moving: false };
			drawers.push(record);
			for (const hit of [face, handle]) {
				hit.userData.chartDrawer = record;
				targets.push(hit);
			}
		}
	}
	return {
		setDaylight(latitude: number, declination: number) {
			const limit = Math.max(
				-1,
				Math.min(
					1,
					-Math.tan((latitude * Math.PI) / 180) *
						Math.tan(declination)
				)
			);
			const hours = (24 * Math.acos(limit)) / Math.PI;
			pivot.rotation.z = (-(hours - 12) * Math.PI) / 36;
			pivot.userData.daylightHours = hours;
		},
		animate(dt: number, drawerMotion: DrawerMotion) {
			for (const record of drawers) {
				const { drawer, open } = record,
					to = open ? 0.94 : 0.64;
				drawer.position.z +=
					Math.sign(to - drawer.position.z) *
					Math.min(Math.abs(to - drawer.position.z), dt * 0.75);
				const moving = drawer.position.z !== to;
				if (moving || record.moving)
					drawerMotion(record, moving, !open);
				record.moving = moving;
			}
		},
	};
}
