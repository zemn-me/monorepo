import { knitMantelStocking } from './mantel-stockings.js';
import { cabinetCornice, furnishHearth } from './hearth-furniture.js';
import { fireSurface } from './fire-surfaces.js';
import type { HearthDraught } from './wind.js';
import * as T from 'three';
import { buildGrateFire } from './grate-fire.js';
import { intensityPerCandlepower } from './period-bulbs.js';
import type { SceneWorkshop } from './scene-workshop.js';
import { railTop } from './picture-rail.js';
import { chimneyBreast, flue, shell } from './room-dimensions.js';
import { soundsLike } from './contact-material.js';

// Against the blind north wall, clear of the door, its wiring and both desks.
export const hearthFootprint = {
	x: chimneyBreast.x,
	z: shell.north - 0.43,
	halfX: 0.73,
	halfZ: 0.43,
};

export function buildHearth(w: SceneWorkshop, targets: T.Object3D[] = []) {
	const { x } = hearthFootprint,
		back = shell.north;
	const masonry = fireSurface('masonry').skin;
	const slate = w.mat(0x6b6866, {
		map: masonry,
		bumpMap: masonry,
		bumpScale: 0.002,
		roughness: 0.91,
	});
	const iron = soundsLike(
		w.mat(0x545552, { metalness: 0.26, roughness: 0.56 }),
		'metal'
	);
	const polishedIron = soundsLike(
		w.mat(0x71706a, { metalness: 0.31, roughness: 0.4 }),
		'metal'
	);
	const glaze = [0x58766b, 0x60796c, 0x4a6c64].map(tint =>
		w.mat(tint, { roughness: 0.26, bumpMap: masonry, bumpScale: 0.00035 }));
	const stalk = w.mat(0xb39d68, { roughness: 0.32 });
	const reliefOval = new T.SphereGeometry(1, 10, 6);
	const petal = w.mat(0xdcc9a3, { roughness: 0.29 });
	const oak = w.timber.clone(), fumedOak = w.dark.clone();
	oak.color.setHex(0xe6c999);
	// Wax rubbed smooth on the projecting arms and crest of the settle.
	const rubbed = soundsLike(new T.MeshPhysicalMaterial({
		color: oak.color, map: oak.map, roughness: 0.32,
		clearcoat: 0.62, clearcoatRoughness: 0.21,
	}), 'wood');
	oak.roughness = 0.39;
	oak.bumpMap = fumedOak.bumpMap = oak.map;
	oak.bumpScale = fumedOak.bumpScale = 0.00019;
	fumedOak.color.setHex(0x8a8171);
	fumedOak.roughness = 0.34;
	const lintel = 0.85, shaftBase = 1.12;
	// A hollow breast leaves an open throat behind the mantel.
	const upperHeight = shell.ceiling - lintel;
	const faceZ = back - chimneyBreast.projection + 0.017;
	w.box(w.green, x, (shell.ceiling + shaftBase) / 2, faceZ,
		chimneyBreast.width, shell.ceiling - shaftBase, 0.034);
	const cheekWidth = (chimneyBreast.width - 0.70) / 2;
	for (const side of [-1, 1])
		w.box(w.green, x + side * (0.35 + cheekWidth / 2), (shaftBase + lintel) / 2, faceZ,
			cheekWidth, shaftBase - lintel, 0.034);
	for (const side of [-1, 1])
		w.box(w.green, x + side * (chimneyBreast.width / 2 - 0.07),
			lintel + upperHeight / 2, back - 0.13, 0.14, upperHeight, 0.34);
	for (const side of [-1, 1])
		w.box(
			w.green,
			x + side * (chimneyBreast.width / 2 - 0.14),
			lintel / 2,
			back - 0.145,
			0.28,
			lintel,
			0.38
		);
	w.box(w.cream, x, railTop - 0.023, back - chimneyBreast.projection - 0.009, 1.29, 0.046, 0.02);
	for (const side of [-1, 1]) {
		w.box(
			w.cream,
			x + side * 0.635,
			railTop - 0.023,
			back - 0.165,
			0.02,
			0.046,
			0.34
		);
	}
	// Ash lightens the stone immediately in front of the grate. The lip of
	// the scuttle and the companion tray cut light off at the raised slate.
	const slab = new T.BoxGeometry(2 * hearthFootprint.halfX, 0.046,
		2 * hearthFootprint.halfZ, 68, 1, 38);
	const positions = slab.getAttribute('position'), normals = slab.getAttribute('normal');
	const colours = [];
	for (let i = 0; i < positions.count; i++) {
		const dx = positions.getX(i), dz = positions.getZ(i) - 0.07;
		const hodEdge = Math.hypot((dx + 0.56) / 0.103, (dz + 0.32) / 0.094);
		const trayEdge = Math.max(Math.abs(dx - 0.55) / 0.125, Math.abs(dz + 0.24) / 0.08);
		const top = normals.getY(i) > 0.5;
		const contact = top ? 0.44 + 0.56 * T.MathUtils.smoothstep(Math.min(hodEdge, trayEdge), 0.9, 1.38) : 0.76;
		const ash = top ? 0.15 * Math.exp(-((dx / 0.30) ** 2 + ((dz + 0.17) / 0.095) ** 2)) : 0;
		colours.push(contact + ash, contact + ash, contact + ash);
	}
	slab.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
	slate.vertexColors = true;
	w.mesh(slab, slate, x, 0.023, hearthFootprint.z);
	const front = back - 0.36;
	const mortar = w.mat(0x322b26, { roughness: 1 });
	const firebricks = Array.from({ length: 7 }, (_, i) =>
		w.mat(new T.Color(0x74564a).multiplyScalar(0.27 + i * 0.125), {
			map: masonry,
			bumpMap: masonry,
			bumpScale: 0.0016,
			roughness: 0.99,
		})
	);
	const firebackZ = back - 0.043, firebackTop = 0.671;
	w.box(mortar, x, (firebackTop + 0.04) / 2, firebackZ + 0.014, 0.72, firebackTop - 0.04, 0.025);
	// A cast-iron lintel lines the reveal below the painted chimney breast.
	w.box(iron, x, lintel + 0.026, front + 0.008, 0.706, 0.066, 0.082);
	// The back of the smoke chamber starts lower than the lintel so the sloping
	// masonry and the opening above it can both be seen from below the grate.
	const shaftHeight = shell.ceiling + 0.12 - shaftBase;
	const gather = new T.BufferGeometry();
	const lining: number[] = [], faces: number[] = [], liningColours: number[] = [], uv: number[] = [];
	const bottom = [
		new T.Vector3(-0.34, lintel, front - 0.018), new T.Vector3(0.34, lintel, front - 0.018),
		new T.Vector3(0.34, firebackTop, firebackZ), new T.Vector3(-0.34, firebackTop, firebackZ),
	];
	const top = [
		new T.Vector3(-flue.halfWidth, shaftBase, flue.z - flue.halfDepth),
		new T.Vector3(flue.halfWidth, shaftBase, flue.z - flue.halfDepth),
		new T.Vector3(flue.halfWidth, shaftBase, flue.z + flue.halfDepth),
		new T.Vector3(-flue.halfWidth, shaftBase, flue.z + flue.halfDepth),
	];
	for (let side = 0; side < 4; side++) {
		const next = (side + 1) % 4;
		const inward = bottom[next]!.clone().sub(bottom[side]!);
		inward.set(-inward.z, 0, inward.x).normalize();
		function panel(left: number, right: number, low: number, high: number, brick: boolean) {
			const start = lining.length / 3;
			for (const [u, v] of [[left, low], [right, low], [right, high], [left, high]] as const) {
				const p = bottom[side]!.clone().lerp(bottom[next]!, u)
					.lerp(top[side]!.clone().lerp(top[next]!, u), v);
				// The brick faces stand two millimetres proud of the recessed joints.
				if (brick) p.addScaledVector(inward, 0.002);
				lining.push(p.x, p.y, p.z);
				uv.push(2 * (side % 2 ? p.z : p.x), 2 * p.y);
				const soot = 1 - 0.72 * v;
				const tint = new T.Color(brick ? 0x9d7362 : 0x504944).multiplyScalar(soot);
				liningColours.push(tint.r, tint.g, tint.b);
			}
			faces.push(start, start + 1, start + 2, start, start + 2, start + 3);
		}
		for (let row = 0; row < 5; row++) {
			const count = side % 2 ? 2 : 4, offset = (row % 2) * 0.5;
			for (let column = -1; column < count; column++) {
				const left = Math.max(0, (column + offset) / count);
				const right = Math.min(1, (column + 1 + offset) / count);
				if (right <= left) continue;
				panel(left, right, row / 5, (row + 1) / 5, false);
				panel(left + 0.004, right - 0.004, (row + 0.028) / 5, (row + 0.972) / 5, true);
			}
		}
	}
	gather.setAttribute('position', new T.Float32BufferAttribute(lining, 3));
	gather.setAttribute('color', new T.Float32BufferAttribute(liningColours, 3));
	gather.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
	gather.setIndex(faces);
	gather.computeVertexNormals();
	w.mesh(gather, w.mat(0xffffff, { map: masonry, vertexColors: true, roughness: 1 }), x, 0, 0);
	const shaftY = shaftBase + shaftHeight / 2;
	for (const side of [-1, 1]) {
		w.box(mortar, x + side * (flue.halfWidth + 0.013), shaftY, flue.z,
			0.026, shaftHeight, 2 * flue.halfDepth);
		w.box(mortar, x, shaftY, flue.z + side * (flue.halfDepth + 0.009),
			2 * flue.halfWidth + 0.052, shaftHeight, 0.018);
	}
	for (let row = 0; row < 8; row++) {
		for (let column = -2; column <= 2; column++) {
			const left = Math.max(
				-0.35,
				(column - (row % 2) / 2) * 0.18 - 0.088
			);
			const right = Math.min(
				0.35,
				(column - (row % 2) / 2) * 0.18 + 0.088
			);
			if (right > left)
				w.box(
					firebricks[
						Math.min(
							6,
							Math.floor(
								1 +
									4 *
										Math.min(
											1,
											Math.abs(column) * 0.36 +
												(9 - row) * 0.09
										) +
									(1 + Math.sin(row * 9 + column * 5)) * 0.68
							)
						)
					]!,
					x + (left + right) / 2,
					0.087 + 0.078 * row,
					firebackZ,
					right - left,
					0.074,
					0.012
				);
		}
	}
	for (const side of [-1, 1])
		w.box(iron, x + side * 0.35, 0.45, (front - 0.055 + firebackZ) / 2,
			0.024, 0.82, firebackZ - front + 0.055);
	const finishMantel = w.furniture.begin('mantel');
	for (const side of [-1, 1]) {
		const jamb = x + side * 0.565;
		w.box(w.dark, jamb, 0.51, front - 0.03, 0.158, 0.93, 0.13);
		w.box(w.trim, jamb, 0.127, front - 0.047, 0.185, 0.16, 0.15);
		w.mesh(cabinetCornice(0.157, 0.13, 0.066, 0.016),
			w.trim, jamb, 0.843, front - 0.035);
		w.mesh(cabinetCornice(0.173, 0.14, 0.025, 0.008),
			w.trim, jamb, 0.204, front - 0.043);
		// Stopped reeds leave plain shoulders where the pilaster meets its blocks.
		for (const offset of [-0.041, 0, 0.041])
			w.solid(w.cylinder, w.trim, jamb + offset, 0.539, front - 0.094,
				0.009, 0.582, 0.006);
		// A moulded sprig on each glazed spacer forms a repeating floral jamb.
		const tileX = x + side * 0.413;
		for (let i = 0; i < 6; i++) {
			const tileY = 0.114 + i * 0.133;
			w.box(
				glaze[(i + (side > 0 ? 1 : 0)) % 3]!,
				tileX,
				tileY,
				front - 0.037,
				0.132,
				0.129,
				0.012
			);
			w.box(stalk, tileX, tileY - 0.015, front - 0.044, 0.0025, 0.087, 0.002);
			for (const direction of [-1, 1]) {
				w.solid(reliefOval, stalk, tileX + direction * 0.012, tileY - 0.018, front - 0.045,
					0.007, 0.018, 0.002, 0, 0, -direction * 0.75);
				w.solid(reliefOval, petal, tileX + direction * 0.01, tileY + 0.026, front - 0.045,
					0.008, 0.018, 0.003, 0, 0, -direction * 0.49);
			}
			w.solid(reliefOval, petal, tileX, tileY + 0.029, front - 0.046, 0.006, 0.021, 0.002);
		}
	}
	w.box(fumedOak, x, 0.98, front - 0.033, 1.3, 0.18, 0.14);
	w.mesh(cabinetCornice(1.3, 0.14, 0.072, 0.055),
		w.trim, x, 1.047, front - 0.039);
	w.box(w.trim, x, 0.915, front - 0.106, 1.273, 0.011, 0.013);
	// The chamberstick sits at the settle end of the mantel, with its handle facing the seat.
	const shelfY = 1.047 + 0.072, shelfZ = front - 0.044;
	const pewter = soundsLike(w.mat(0xaaa79e, {metalness: 0.78, roughness: 0.38}), 'metal');
	const wax = w.mat(0xe7d7af);
	const chamberstick = new T.LatheGeometry([
		[0, 0], [0.034, 0], [0.055, 0.008], [0.064, 0.021], [0.063, 0.025],
		[0.059, 0.023], [0.052, 0.013], [0.017, 0.007], [0.012, 0.014],
		[0.009, 0.043], [0.017, 0.05], [0.02, 0.069], [0.022, 0.073],
		[0.012, 0.074], [0.011, 0.058],
	].map(([r, y]) => new T.Vector2(r, y)), 36);
	const flame = new T.LatheGeometry([
		new T.Vector2(0, 0), new T.Vector2(0.003, 0.0015), new T.Vector2(0.0042, 0.006),
		new T.Vector2(0.0036, 0.012), new T.Vector2(0.0018, 0.018), new T.Vector2(0, 0.025),
	], 16);
	// A cool base at the wick gives way to luminous soot and an amber tip.
	const flameBands = [0x5474ae, 0xe69748, 0xffcb76, 0xffe2a2, 0xffbf67, 0xe88026].map(tint => new T.Color(tint));
	const flameColours = [], flameUV = flame.getAttribute('uv');
	for (let i = 0; i < flameUV.count; i++) {
		const band = flameBands[Math.round(flameUV.getY(i) * (flameBands.length - 1))]!;
		flameColours.push(band.r, band.g, band.b);
	}
	flame.setAttribute('color', new T.Float32BufferAttribute(flameColours, 3));
	const flameGlow = new T.MeshBasicMaterial({ vertexColors: true, color: new T.Color(4, 4, 4) });
	const candleX = x + 0.48;
	const candleHolder=w.mesh(chamberstick, pewter, candleX, shelfY, shelfZ);
	w.torus(candleX + 0.06, shelfY + 0.033, shelfZ, 0.021, 0.0035, 0, 0, 0, pewter);
	w.disc(wax, candleX, shelfY + 0.115, shelfZ, 0.011, 0.092);
	w.disc(w.black, candleX, shelfY + 0.164, shelfZ, 0.0012, 0.006);
	const tip = w.mesh(flame, flameGlow, candleX, shelfY + 0.165, shelfZ);
	tip.name = 'Mantel candle flame';
	tip.userData.emitsLight = true;
	const candlelight = new T.PointLight(0xffb968, intensityPerCandlepower, 1.1);
	candlelight.name = 'Mantel candlelight';
	candlelight.position.set(candleX, tip.position.y + 0.008, shelfZ);
	w.scene.add(candlelight);
	let candleOutput=candlelight.intensity;
	candleHolder.userData.pressSwitch=()=>{
		if(tip.visible) candleOutput=candlelight.intensity;
		tip.visible=!tip.visible;
		candlelight.intensity=tip.visible ? candleOutput : 0;
	};
	targets.push(candleHolder);
	finishMantel();
	const finishSettle = w.furniture.begin('settle');
	// A fitted fireside settle fills the recess between the breast and the return wall.
	const settleLeft = x + hearthFootprint.halfX + 0.012;
	const settleRight = shell.west - 0.095;
	const span = settleRight - settleLeft, seatX = (settleRight + settleLeft) / 2;
	const seatZ = back - 0.36;
	for (const side of [-1, 1]) {
		const end = seatX + side * (span / 2 - 0.02);
		// Stiles carry the load to the floor, leaving daylight beneath the end panel.
		for (const dz of [-0.174, 0.174]) {
			w.box(fumedOak, end, 0.224, seatZ + dz, 0.048, 0.448, 0.049);
			w.box(oak, end, 0.044, seatZ + dz, 0.055, 0.088, 0.056);
		}
		w.box(oak, end, 0.258, seatZ, 0.034, 0.28, 0.316);
		w.box(fumedOak, end, 0.13, seatZ, 0.041, 0.04, 0.327);
		w.box(oak, end, 0.57, seatZ + 0.065, 0.043, 0.29, 0.225);
		w.box(rubbed, end, 0.716, seatZ + 0.051, 0.061, 0.035, 0.27);
		// A half-round bead catches the window along the hand rest.
		w.solid(w.cylinder, rubbed, end, 0.731, seatZ + 0.051,
			0.029, 0.264, 0.009, Math.PI / 2, 0, 0);
	}
	w.box(fumedOak, seatX, 0.366, seatZ - 0.162, span - 0.08, 0.096, 0.039);
	const backZ = seatZ + 0.185;
	// Two framed oak panels with their grain across the rails and up the fields.
	for (const side of [-1, 1]) {
		const panelX = seatX + side * span * 0.241;
		w.box(oak, panelX, 0.661, backZ + 0.003, span * 0.435, 0.344, 0.024);
		w.box(fumedOak, seatX + side * (span / 2 - 0.025), 0.659, backZ, 0.05, 0.429, 0.043);
		for (const edge of [-1, 1]) {
			w.box(w.trim, panelX + edge * (span * 0.216 - 0.008), 0.662, backZ - 0.01,
				0.016, 0.341, 0.014);
			w.box(w.trim, panelX, 0.662 + edge * 0.164, backZ - 0.011,
				span * 0.402, 0.014, 0.014);
		}
	}
	w.box(fumedOak, seatX, 0.659, backZ, 0.043, 0.429, 0.043);
	for (const y of [0.475, 0.848])
		w.box(fumedOak, seatX, y, backZ, span - 0.101, 0.042, 0.043);
	w.box(rubbed, seatX, 0.875, backZ, span, 0.045, 0.058);
	w.solid(w.cylinder, rubbed, seatX, 0.888, backZ - 0.028,
		0.009, span - 0.006, 0.009, 0, 0, Math.PI / 2);
	w.box(oak, seatX, 0.438, seatZ, span, 0.042, 0.43);
	// The loose squab fits between the stiles. Four stitched depressions pull
	// the ticking into the filling while the front edge keeps its soft crown.
	const cover = new T.SphereGeometry(1, 96, 48);
	const vertices = cover.getAttribute('position');
	const signedRoot = (v: number) => Math.sign(v) * Math.abs(v) ** 0.48;
	const clothUV = cover.getAttribute('uv');
	const brocade = w.surface(256, 256, (c, width, height) => {
		c.scale(width / 256, height / 256);
		c.fillStyle = '#733e43';
		c.fillRect(0, 0, 256, 256);
		// A half-drop repeat of willow sprigs, woven in two shades of silk.
		for (let row = -1; row <= 2; row++) for (let col = -1; col <= 2; col++) {
			c.save();
			c.translate(col * 128 + (row & 1) * 64, row * 128);
			c.strokeStyle = '#b69469';
			c.lineWidth = 2.5;
			c.beginPath();
			c.moveTo(-13, 55);
			c.bezierCurveTo(24, 13, -20, -13, 12, -52);
			c.stroke();
			for (const [x, y, side] of [[-2, 35, 1], [2, 19, -1], [0, 3, 1], [-1, -12, -1], [2, -29, 1]] as const) {
				c.fillStyle = side === 1 ? '#b49b72' : '#989775';
				c.beginPath();
				c.moveTo(x, y);
				c.quadraticCurveTo(x + side * 4, y - 15, x + side * 24, y - 20);
				c.quadraticCurveTo(x + side * 17, y - 3, x, y);
				c.fill();
			}
			c.restore();
		}
		c.fillStyle = 'rgba(240,220,193,0.07)';
		for (let y = 0; y < 256; y += 3) c.fillRect(0, y, 256, 1);
	}).texture;
	brocade.wrapS = brocade.wrapT = T.RepeatWrapping;
	for (let i = 0; i < vertices.count; i++) {
		const px = signedRoot(vertices.getX(i)) * (span - 0.096) / 2;
		const pz = signedRoot(vertices.getZ(i)) * 0.185;
		const crown = signedRoot(vertices.getY(i));
		const tuft = Math.exp(-(((Math.abs(px) - 0.14) / 0.035) ** 2
			+ ((Math.abs(pz) - 0.085) / 0.031) ** 2));
		vertices.setXYZ(i, px, crown * 0.041 - 0.014 * Math.max(0, crown) * tuft, pz);
		clothUV.setXY(i, px / 0.19, (pz + crown * 0.015) / 0.19);
	}
	cover.computeVertexNormals();
	const seat = w.mesh(cover, soundsLike(new T.MeshPhysicalMaterial({
		map: brocade, roughness: 0.59, bumpMap: brocade, bumpScale: 0.00023,
		sheen: 0.52, sheenColor: 0xd6a973, sheenRoughness: 0.55,
	}), 'fabric'),
		seatX, 0.499, seatZ - 0.028);
	seat.name = 'Fireside settle cushion';
	seat.userData.action = 'sit';
	seat.userData.seat = { x: seatX, z: seatZ, angle: 0, lookAt: new T.Vector3(x, 1.2, 0) };
	targets.push(seat);
	finishSettle();
	const summerFront = new T.Group();
	summerFront.name = 'Cast-iron summer front';
	w.scene.add(summerFront);
	function relief(
		material: T.Material,
		dx: number,
		y: number,
		depth: number,
		width: number,
		height: number,
		thickness: number,
		rotation = 0
	) {
		const part = new T.Mesh(w.cube, material);
		part.position.set(x + dx, y, front - depth);
		part.scale.set(width, height, thickness);
		part.rotation.z = rotation;
		summerFront.add(part);
	}
	relief(iron, 0, 0.449, 0.042, 0.677, 0.79, 0.02);
	for (const dx of [-0.306, 0.306])
		relief(polishedIron, dx, 0.45, 0.056, 0.014, 0.735, 0.01);
	for (let i = 0; i < 9; i++) {
		const angle = (i - 4) * 0.295;
		relief(
			polishedIron,
			Math.sin(angle) * 0.145,
			0.38 + Math.cos(angle) * 0.145,
			0.058,
			0.012,
			0.29,
			0.009,
			-angle
		);
	}
	const boss = new T.Mesh(w.sphere, polishedIron);
	boss.position.set(x, 0.385, front - 0.062);
	boss.scale.set(0.047, 0.03, 0.014);
	summerFront.add(boss);
	w.furniture.record('irons', () => furnishHearth(w, x, front));
	let candleTime = 0;
	const fire = buildGrateFire(w, x, front, targets);
	let stockings: T.Group | undefined;
	return {
		showStockings(visible: boolean, initials: string) {
			if (visible) stockings ??= knitMantelStocking(w, initials, x, shelfY - 0.04, front - 0.172);
			if (stockings) stockings.visible = visible;
		},
		position: fire.position,
		slate,
		settle: { x: seatX, z: seatZ, halfX: span / 2 + 0.1, halfZ: 0.33 },
		advance(lit: boolean, dt: number, draught: HearthDraught) {
			candleTime += dt;
			const flutter = 0.045 * Math.sin(candleTime * 8.3)
				+ 0.027 * Math.sin(candleTime * 13.7);
			tip.rotation.set(draught.leanZ + flutter, 0, -draught.leanX + 0.4 * flutter);
			tip.scale.y = 1 + flutter;
			candlelight.intensity = tip.visible ? intensityPerCandlepower * (1 + 0.6 * flutter) : 0;
			const strength = fire.advance(lit, dt, draught);
			summerFront.visible = !lit && strength === 0;
			return strength;
		},
	};
}
