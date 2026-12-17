import { batchRigidParts } from './rigid-parts.js';
import { soundsLike } from './contact-material.js';
import { shell } from './room-dimensions.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// Keep the box UV islands for the grain, but share shading normals where the
// rounded faces meet. The UV seams are not seams in the hide itself.
function smoothHide(geometry: T.BufferGeometry) {
	geometry.computeVertexNormals();
	const p = geometry.attributes.position!, n = geometry.attributes.normal!;
	const joined = new Map<string, T.Vector3>();
	const at: T.Vector3[] = [];
	const normal = new T.Vector3();
	for (let i = 0; i < p.count; i++) {
		const key = [p.getX(i), p.getY(i), p.getZ(i)].map(v => Math.round(v * 1e6)).join(',');
		let sum = joined.get(key);
		if (!sum) { sum = new T.Vector3(); joined.set(key, sum); }
		sum.add(normal.fromBufferAttribute(n, i));
		at.push(sum);
	}
	for (const sum of joined.values()) sum.normalize();
	for (let i = 0; i < n.count; i++) {
		const sum = at[i]!;
		n.setXYZ(i, sum.x, sum.y, sum.z);
	}
	return geometry;
}

// A flex line has a narrow trough and a rounded lip on one side. Its two ends
// disappear as the hide flattens. Dimensions are metres on the laid-out panel.
function flexLine(across: number, along: number, slope: number, bow: number, reach: number, width: number) {
	const t = along / reach;
	if (Math.abs(t) >= 1) return 0;
	const d = (across - along * slope - bow * t * t) / width;
	if (Math.abs(d) > 5) return 0;
	return (1 - t * t) ** 2 * (0.72 * Math.exp(-(((d - 1.4) / 1.4) ** 2)) - Math.exp(-d * d));
}

// Tool the normals using the shallow flex lines, then put the leather back on
// its original envelope so the piping, draped wool and seat pick faces still fit.
function finishWornHide(geometry: T.BufferGeometry, relief: Float32Array) {
	const p = geometry.attributes.position!, heights = new Float32Array(p.count);
	for (let i = 0; i < p.count; i++) {
		heights[i] = p.getY(i);
		p.setY(i, heights[i]! + relief[i]!);
	}
	smoothHide(geometry);
	for (let i = 0; i < p.count; i++) p.setY(i, heights[i]!);
}

// The stuffed seat settles under the sitter and gathers against the arm.
// The throw and the boxing seam follow the same displaced leather surface.
function seatSurface(x: number, y: number, z: number, other = false) {
	const top = Math.max(0, y / 0.0865);
	const seatX = other ? -0.055 : 0.038, seatZ = other ? -0.032 : 0.048;
	const hollow = Math.exp(-((x-seatX)**2 / 0.030 + (z-seatZ)**2 / 0.025));
	// Loose hide gathers in short, nearly parallel folds against the back
	// boxing. They bow with the seated hollow and die out before the crown.
	const back = other ? -z : z, across = other ? -x : x;
	const gathered = Math.exp(-(((across - (other ? 0.14 : -0.09)) / 0.18)**2));
	const drift = 0.035*Math.sin(6*across + (other ? 1.2 : 0)) + 0.023*across;
	let folds = 0;
	for (const [along, strength] of [[0.242,0.010],[0.277,0.0065]] as const) {
		const d = (back - along - drift) / 0.013;
		folds += gathered * strength * (0.69*Math.exp(-0.48*(d-1.15)**2)-Math.exp(-d*d));
	}
	// Compression against the arm presses one long oblique crease in from
	// the edge. Its lips gather only where the panel meets the raised welt.
	// Each pad's local +X edge faces its arm after the left pad is rotated.
	const inward = 0.398 - x;
	const mouth = (back + (other ? 0.095 : 0.155) - 0.28*inward -
		0.022*Math.sin(inward*13)) / 0.014;
	folds += Math.exp(-((inward/0.132)**2)) *
		(0.005*Math.exp(-0.46*(mouth-1.2)**2)-0.011*Math.exp(-mouth*mouth));
	// Slack on the sat-in pad buckles across the front of the hollow; the
	// opposing edge of each crease sits proud where the hide doubles back.
	const pleat = (distance: number, width: number) =>
		0.58 * Math.exp(-(((distance + width * 1.3) / (width * 1.2)) ** 2))
		- Math.exp(-((distance / width) ** 2));
	// One cushion has shifted against the neighbouring pad, the other
	// crowds the arm. The sewn corners take most of the excess hide.
	const fromSide = other ? x + 0.404 : 0.404 - x;
	const cornerFold = (root: number, slope: number, reach: number, depth: number) => {
		const taper = Math.exp(-((fromSide / reach) ** 2));
		const line = root + slope * fromSide + 0.095 * fromSide ** 2;
		return depth * taper * pleat(back - line, 0.008 + 0.009 * taper);
	};
	folds += other
		? cornerFold(-0.226,0.48,0.20,0.012) + cornerFold(-0.267,0.23,0.11,0.006)
		: cornerFold(-0.194,0.33,0.18,0.010) + cornerFold(-0.261,0.60,0.085,0.007);
	// Short diagonal draws run back from the front welt. Their shoulders
	// break up the long highlight where the seat turns down over the rail.
	const fromFront = back + 0.335;
	const draw = (root: number, slope: number, reach: number) =>
		Math.exp(-((fromFront / reach) ** 2)) *
		pleat(across - root - slope * fromFront - 0.8 * fromFront ** 2, 0.016);
	folds += other
		? 0.008 * draw(-0.19, 0.62, 0.16) + 0.005 * draw(0.14, -0.42, 0.10)
		: 0.006 * draw(-0.25, 0.74, 0.11) + 0.009 * draw(0.09, -0.51, 0.17);
	// The outer pad is pushed back into the arm. The inner pad has slipped
	// forward: a shorter, doubled wrinkle leaves the dividing seam instead.
	if (other) {
		folds += 0.010 * flexLine(back + 0.102, across + 0.198, -0.56, -0.032, 0.165, 0.014)
			+ 0.006 * flexLine(back + 0.055, across + 0.252, -0.27, -0.013, 0.094, 0.009);
	} else {
		folds += 0.013 * flexLine(back - 0.111, across - 0.18, 0.46, 0.048, 0.19, 0.016)
			+ 0.008 * flexLine(across - 0.22, back + 0.175, -0.61, 0.029, 0.103, 0.012);
	}
	const lip = 0.007 * Math.exp(-((back+0.224)**2/0.007 + (across-0.04)**2/0.046));

	return {
		height: y + top * (folds + lip - (other ? 0.024 : 0.016) * hollow),
		foldHeight: top * (folds + lip),
		crown: top,
	};
}

const backrest = { width: 2.06, height: 0.49, depth: 0.30, exponent: 0.47 };

// Staggered twine ties compress the horsehair against the webbed frame.
// Between ties the hide floats over the padding. The short, rolled pleats
// radiate from the buttons, with the deeper return on the lower pair.
const buttonRows = [-1, 0, 1].map(row =>
	Array.from({length: 7}, (_, col) => {
		const phase = row * 3.6 + col * 2.3;
		return {
			x: (col - 3) * 0.273 + row % 2 * 0.115 + 0.012 * Math.sin(phase),
			y: row * 0.134 - 0.008 + 0.010 * Math.cos(phase * 1.3),
			bias: Math.sin(phase * 1.7 + 0.8),
			tension: 0.85 + 0.15 * Math.cos(phase),
		};
	})
);
const backButtons = buttonRows.flat();
// Where the ties take up the surplus hide, a short second fold opens
// alongside the main pleat. Adjacent button pockets pull at different angles.
const gathers = backButtons.flatMap(tie =>
	[-1, 1].map(side => {
		const angle = side * (0.74 + 0.23 * tie.bias);
		return { tie, ux: Math.sin(angle), uy: Math.cos(angle),
			length: 0.063 + 0.019 * side * tie.bias, side };
	})
);
const seams = buttonRows.flatMap(row => row.slice(1).map((right, i) => ({left: row[i]!, right})));
// Cut each diagonal pleat between the actual ties. One lip overlaps the
// next panel of hide, bowing further where the tie has taken up slack.
const pleats = buttonRows.slice(1).flatMap((upper, row) =>
	upper.flatMap(tie => buttonRows[row]!.filter(lower => Math.abs(lower.x - tie.x) < 0.21)
		.map(lower => {
			const dx = lower.x - tie.x, dy = lower.y - tie.y;
			const length = Math.hypot(dx, dy);
			return { tie, length, ux: dx / length, uy: dy / length, slack: (1 + lower.bias) / 2 };
		}))
);

function backTuft(x: number, y: number) {
	let shape = -0.022 * Math.exp(-(((y - 0.16) / 0.072) ** 2));
	let pin = 0;
	for (const button of backButtons) {
		const dx = x - button.x, dy = y - button.y;
		if (Math.abs(dx) > 0.175 || Math.abs(dy) > 0.16) continue;
		const well = Math.exp(-(((dx + button.bias * dy * 0.29) / 0.046) ** 2 + (dy / 0.039) ** 2));
		pin += well;
		shape += 0.064 * button.tension * well;
	}
	for (const {tie, length, ux, uy, slack} of pleats) {
		const dx = x - tie.x, dy = y - tie.y;
		const t = (dx * ux + dy * uy) / length;
		if (t <= 0 || t >= 1) continue;
		const arch = 4 * t * (1 - t);
		const across = (dy * ux - dx * uy) * Math.sign(ux)
			- arch * (0.006 + 0.023 * slack + 0.016 * tie.bias * t);
		if (Math.abs(across) > 0.09) continue;
		const width = 0.007 + 0.004 * arch;
		const tuck = Math.exp(-((across / width) ** 2));
		const roll = Math.exp(-(((across + width * 1.55) / (width * 1.45)) ** 2));
		shape += arch * (0.58 + 0.68 * slack) * (0.026 * tuck - 0.012 * roll);
	}
	for (const {tie, ux, uy, length, side} of gathers) {
		const dx = x - tie.x, dy = y - tie.y;
		const t = (dx * ux + dy * uy) / length;
		if (t <= 0 || t >= 1) continue;
		const across = (dx * uy - dy * ux) * side;
		const d = (across - 0.012 * t * t) / (0.004 + 0.004 * t);
		if (Math.abs(d) < 4) {
			const taper = 4 * t * (1 - t) ** 2;
			shape += taper * (0.015 * Math.exp(-d*d) - 0.008 * Math.exp(-((d-1.4)**2)));
		}
	}
	for (const {left, right} of seams) {
		const t = (x - left.x) / (right.x - left.x);
		if (t <= 0 || t >= 1) continue;
		const arc = 4 * t * (1 - t);
		const line = T.MathUtils.lerp(left.y, right.y, t) - arc * (0.012 + 0.006 * left.bias);
		const d = (y - line) / 0.006;
		if (Math.abs(d) < 4) shape += arc * (0.010 * Math.exp(-d*d) - 0.004 * Math.exp(-((d-1.6)**2)));
	}
	// Above the last row the seam continues over the crown. The loose
	// ends take up different lengths of hide as they turn over the rail.
	if (y > 0.09) for (const tie of buttonRows[2]!) {
		const rise = y - tie.y;
		if (rise <= 0 || rise > 0.14 || Math.abs(x - tie.x) > 0.13) continue;
		const run = rise * (0.49 + 0.38 * tie.bias) + 1.8 * rise ** 2;
		const d = (x - tie.x - run) / (0.012 + 0.038 * rise);
		const amount = T.MathUtils.smoothstep(rise, 0, 0.038) * tie.tension;
		shape += amount * (0.038 * Math.exp(-d*d) - 0.015 * Math.exp(-((d+1.4)**2)/2));
	}
	return {shape, pin};
}

function rollSurface(x: number, y: number, z: number) {
	const bearing = Math.atan2(y / 0.15, x / 0.165);
	const front = Math.exp(-(((z + 0.27) / 0.22) ** 2));
	const crown = Math.max(0, y / 0.15);
	// Elbow wear follows the inside edge. Puckers fan around the front
	// scroll where the end panel draws the longer piece of hide tight.
	const elbow = Math.exp(-((x + 0.045) ** 2 / 0.012 + (z + 0.11) ** 2 / 0.024));
	const compression = flexLine(z + 0.30, bearing * 0.15 - 0.19, 0.62, 0.038, 0.18, 0.016)
		+ 0.7 * flexLine(z + 0.17, bearing * 0.15 - 0.14, -0.36, 0.025, 0.12, 0.011);
	const gather = T.MathUtils.smoothstep(z, -0.443, -0.393) * front;
	const pinch = 1 + 0.058 * compression * gather;
	// The roll rises into the back and sweeps down toward the scroll,
	// carrying its welt, folded throw and compressed elbow patch with it.
	const sweep = 0.040 * T.MathUtils.smoothstep(-z, -0.26, 0.42);
	const drop = sweep + (0.032 * elbow + 0.006 * front) * crown;
	return {x: x * pinch, y: y * pinch - drop, burnish: crown * front * (0.52 + 0.48 * elbow), bearing};
}

// National Railway Museum, woollen travelling rug, 1978-527. A four-thread
// dark/light warp and weft in 2/2 twill produce the small houndstooth check.
function travellingRug(sofa: T.Group, workshop: SceneWorkshop) {
	const weave = workshop.surface(512, 512, (ctx, w, h) => {
		const tile = document.createElement('canvas');
		tile.width = tile.height = 16;
		const yarn = tile.getContext('2d')!;
		for (let weft = 0; weft < 8; weft++) {
			for (let warp = 0; warp < 8; warp++) {
				const upright = (warp + weft) % 4 < 2;
				const cream = (upright ? warp : weft) < 4;
				yarn.fillStyle = cream ? '#c4b58e' : '#444a30';
				yarn.fillRect(2 * warp, 2 * weft, 2, 2);
				yarn.fillStyle = 'rgba(30,25,20,.12)';
				yarn.fillRect(2 * warp, 2 * weft, upright ? 1 : 2, upright ? 2 : 1);
			}
		}
		ctx.fillStyle = ctx.createPattern(tile, 'repeat')!;
		ctx.fillRect(0, 0, w, h);
		ctx.strokeStyle = 'rgba(51,58,36,.72)';
		for (const [inset, width] of [[12, 7], [23, 3]] as const) {
			ctx.lineWidth = width;
			ctx.strokeRect(inset, inset, w - 2 * inset, h - 2 * inset);
		}
	}).texture;
	const wool = soundsLike(new T.MeshStandardMaterial({
		map: weave, roughness: 1, side: T.DoubleSide,
	}), 'fabric');
	const geometry = new T.PlaneGeometry(1, 1, 64, 26);
	const rug = new T.Mesh(geometry, wool);
	rug.name = 'Woollen travelling rug';
	rug.castShadow = rug.receiveShadow = true;
	sofa.add(rug);
	const tuftCount = 62;
	const fringe = new T.InstancedMesh(
		new T.CylinderGeometry(0.0009, 0.0014, 1, 5),
		soundsLike(new T.MeshStandardMaterial({color: 0xb1a486, roughness: 1}), 'fabric'),
		tuftCount * 4
	);
	fringe.castShadow = fringe.receiveShadow = true;
	rug.add(fringe);
	// The inner end rests on the cushion while the fringed end hangs over the arm.
	const profile = new T.SplineCurve([
		new T.Vector2(0.59, 0.518),
		new T.Vector2(0.723, 0.519),
		new T.Vector2(0.79, 0.64), new T.Vector2(0.778, 0.77),
		new T.Vector2(0.845, 0.857), new T.Vector2(0.946, 0.870),
		new T.Vector2(1.045, 0.854), new T.Vector2(1.107, 0.780),
		new T.Vector2(1.102, 0.654), new T.Vector2(1.083, 0.495),
	]);
	function cloth(u: number, v: number) {
		// The fold lies diagonally across the roll. Extra cloth hangs lower
		// at one selvage and gathers into flutes below the arm.
		const bias = (v - 0.5) * 0.21 + 0.027 * Math.sin(5 * v);
		const point = profile.getPointAt(T.MathUtils.clamp(u + bias * Math.sin(Math.PI * u), 0, 1));
		const fall = T.MathUtils.smoothstep(u, 0.72, 1);
		const pleat = Math.sin(v * 16 + 2.3 * u) + 0.32 * Math.sin(v * 32 - u);
		const ripple = Math.sin(v * 17 + u * 2) + 0.45 * Math.sin(v * 29 - u);
		// Oblique ridges fan from the point where the throw catches
		// on the crown. Their excess length opens into flutes at the hem.
		const phase = 3.1 * v - 0.76 * u + 0.14 * Math.sin(5 * u + 3 * v);
		const ridge = (0.5 + 0.5 * Math.cos(2 * Math.PI * phase)) ** 2;
		const slack = ridge * (0.012 + 0.019 * Math.sin(Math.PI * u) ** 2);
		const fabric = new T.Vector3(
			point.x + 0.003 * ripple + fall * (0.008 + 0.017 * pleat + 0.026 * ridge),
			point.y + slack + 0.004 * ripple - fall * (0.062 * v + 0.024 * Math.cos(8 * v)),
			-0.37 + v * 0.47 + 0.043 * Math.sin(3.8 * u + v) - fall * 0.019 * pleat
		);
		// Envelope of the rolled arm, taken at its widest section. Leave
		// cloth thickness and clearance for edges between mesh vertices.
		// Follow the loose seat to its actual crown as the rug settles.
		const seatSection = 1 - (Math.abs(fabric.x - 0.408) / 0.404) ** (2 / 0.38)
			- (Math.abs(fabric.z + 0.126) / 0.335) ** (2 / 0.38);
		if (seatSection > 0 && point.y < 0.59 && fabric.x < 0.82) {
			const seatY = 0.436 + seatSurface(fabric.x - 0.408, 0.0865 * seatSection ** (0.38 / 2), fabric.z + 0.126).height;
			fabric.y = T.MathUtils.lerp(seatY + 0.0045 + slack + 0.0022 * ripple, fabric.y,
				T.MathUtils.smoothstep(point.y, 0.522, 0.59));
		}
		const dx = fabric.x - 0.942, dy = fabric.y - 0.711;
		const exponent = 2 / 0.7;
		const section = (1 - Math.abs(fabric.z / 0.47) ** exponent) ** (1 / exponent);
		const radius = ((Math.abs(dx / 0.170) ** exponent +
			Math.abs(dy / 0.155) ** exponent) ** (1 / exponent)) / section;
		if (radius < 1 || dy > 0 && dx > -0.18 && dx < 0.18) {
			const settle = T.MathUtils.smoothstep(dy, 0, 0.055);
			const drape = Math.max(1, T.MathUtils.lerp(radius, 1 + slack / 0.16 + 0.008 * (ripple + 1.5), settle));
			const arm = rollSurface(dx * drape / radius, dy * drape / radius, fabric.z);
			fabric.x = 0.942 + arm.x;
			fabric.y = 0.711 + arm.y;
		}
		return fabric;
	}
	const position = geometry.attributes.position!, uv = geometry.attributes.uv!;
	for (let i = 0; i < position.count; i++) {
		const p = cloth(uv.getX(i), uv.getY(i));
		position.setXYZ(i, p.x, p.y, p.z);
	}
	position.needsUpdate = true;
	geometry.computeVertexNormals();
	geometry.computeBoundingSphere();
	const axis = new T.Vector3(0, 1, 0), pose = new T.Object3D();
	let instance = 0;
	function yarn(a: T.Vector3, b: T.Vector3) {
		const delta = b.clone().sub(a);
		pose.position.copy(a).lerp(b, 0.5);
		pose.scale.set(1, delta.length(), 1);
		pose.quaternion.setFromUnitVectors(axis, delta.normalize());
		pose.updateMatrix();
		fringe.setMatrixAt(instance++, pose.matrix);
	}
	for (const end of [0, 1]) {
		for (let i = 0; i < tuftCount; i++) {
			const group = Math.floor(i / 3);
			const u = (i + 0.18 * Math.sin(i * 4.6)) / (tuftCount - 1);
			const root = cloth(end, T.MathUtils.clamp(u, 0, 1));
			const length = 0.018 + 0.005 * Math.sin(group * 3.9) + 0.002 * Math.cos(i);
			const bend = end === 0 ? -length : -0.0025;
			const drop = end === 0 ? 0.0014 : length;
			const drift = 0.003 * Math.sin(group * 1.7) + (1 - i % 3) * 0.0018;
			const elbow = root.clone().add(new T.Vector3(bend * 0.72, -drop * 0.24, drift));
			const tip = root.clone().add(new T.Vector3(bend, -drop, drift * 1.25));
			yarn(root, elbow); yarn(elbow, tip);
		}
	}
	fringe.instanceMatrix.needsUpdate = true;
	fringe.computeBoundingSphere();
}

// The c.1880 English Chesterfield has a low rolled back and arms, deep buttoning,
// loose seat cushions and short turned feet. Local -Z is the front of the sofa.
export function placeSofa(workshop: SceneWorkshop, targets: T.Object3D[]) {
	const { scene, leather, dark, brass } = workshop;
	const sofa = new T.Group();
	sofa.name = 'Leather Chesterfield';
	sofa.position.set(shell.east + 0.6, 0, -0.4);
	sofa.rotation.y = -Math.PI / 2;
	scene.add(sofa);
	const hide = leather.clone();
	hide.color.setHex(0x765036);
	hide.roughness = 0.46;
	// The 64 grain cells in the swatch occupy about 9 cm of leather.
	// Draw the grain lightly over the dye; the grain isn't a printed motif.
	const grain = workshop.surface(512, 512, (ctx, w, h) => {
		ctx.fillStyle = '#f8f4ef';
		ctx.fillRect(0, 0, w, h);
		ctx.globalAlpha = 0.14;
		ctx.drawImage(workshop.hide.image as HTMLImageElement, 0, 0, w, h);
	}).texture;
	grain.wrapS = grain.wrapT = T.RepeatWrapping;
	hide.map = grain;
	if (workshop.upholstery) {
		const { normal, roughness } = workshop.upholstery;
		// Upholstery UVs span 9 cm. The generated hide pattern spans 40 cm.
		for (const map of [normal, roughness]) {
			map.wrapS = map.wrapT = T.RepeatWrapping;
			map.repeat.setScalar(0.09 / 0.40);
			map.anisotropy = 8;
		}
		hide.normalMap = normal;
		hide.normalScale.setScalar(0.64);
		hide.roughnessMap = roughness;
		hide.roughness = 0.76;
	} else {
		hide.bumpMap = workshop.hide;
	}
	hide.bumpScale = 0.00028;
	function part(
		geometry: T.BufferGeometry,
		material: T.Material,
		x: number,
		y: number,
		z: number
	) {
		const mesh = new T.Mesh(geometry, material);
		mesh.position.set(x, y, z);
		sofa.add(mesh);
		return mesh;
	}
	// A superellipsoid keeps the broad cushion faces gently crowned. Crossing
	// diagonal folds pinch the hide most deeply at the button intersections.
	function upholstery(
		w: number,
		h: number,
		d: number,
		power: number,
		tufted = false,
		panelSegments = 24,
		verticalSegments = 12,
		depthSegments = tufted ? 14 : panelSegments === 24 ? 16 : panelSegments
	) {
		const geometry = new T.BoxGeometry(
			2,
			2,
			2,
			tufted ? 192 : panelSegments,
			tufted ? 72 : verticalSegments,
			depthSegments
		);
		const points = geometry.attributes.position!;
		const colours: number[] = [];
		const exponent = 2 / power;
		for (let i = 0; i < points.count; i++) {
			const u = points.getX(i),
				v = points.getY(i),
				n = points.getZ(i);
			const radius =
				(Math.abs(u) ** exponent +
					Math.abs(v) ** exponent +
					Math.abs(n) ** exponent) **
				(1 / exponent);
			let x = ((u / radius) * w) / 2;
			let y = ((v / radius) * h) / 2;
			let z = ((n / radius) * d) / 2;
			if (tufted && z < -0.015) {
				const tuft = backTuft(x,y), face = T.MathUtils.smoothstep(-z,0.015,0.10);
				z += face*tuft.shape;
				// Shoulder contact strips dye from the swollen faces. Crease
				// interiors and the far end of the back retain their finish.
				const height = y - 0.055 + 0.029 * Math.sin(8 * x);
				const shoulders = Math.exp(-(((x + 0.43) / 0.30) ** 2))
					+ 0.63 * Math.exp(-(((x - 0.39) / 0.23) ** 2));
				const mottling = 0.74 + 0.18 * Math.sin(28*x + 1.8*Math.sin(22*y))
					+ 0.11 * Math.cos(57*y + 3*Math.sin(11*x));
				const relief = 1 - T.MathUtils.smoothstep(tuft.shape, -0.017, 0.034);
				const rubbed = face * relief * shoulders * mottling * Math.exp(-((height / 0.15) ** 2));
				const shade = 1 - face * (0.07 + 0.26 * tuft.pin + 3.2 * tuft.shape);
				colours.push(shade + 0.32*rubbed, shade + 0.29*rubbed, shade + 0.23*rubbed);
			} else if (tufted) colours.push(1,1,1);
			points.setXYZ(i, x, y, z);
			// Use physical dimensions on every panel and retain BoxGeometry's separate UV islands.
			const uv = geometry.attributes.uv!;
			if (geometry.attributes.normal!.getX(i)) uv.setXY(i, z / 0.09, y / 0.09);
			else if (geometry.attributes.normal!.getY(i)) uv.setXY(i, x / 0.09, z / 0.09);
			else uv.setXY(i, x / 0.09, y / 0.09);
		}
		if (tufted) geometry.setAttribute('color',new T.Float32BufferAttribute(colours,3));
		return geometry;
	}
	// Blind ties along the seat rail pull the upright boxing back under
	// the cushions. Their leather heads share the back-button instance batch.
	const rail = upholstery(2.08, 0.23, 0.91, 0.22, false, 64, 10, 4);
	const railTies = [-0.803, -0.592, -0.356, -0.148, 0.093, 0.318, 0.544, 0.788];
	function railTuck(x: number, y: number) {
		const tie = railTies.reduce((a, b) => Math.abs(x - a) < Math.abs(x - b) ? a : b);
		const dy = y - 0.033;
		const run = x - tie - dy * (0.26 + 0.42 * Math.sin(tie * 6));
		return 0.033 * Math.exp(-((run / 0.048) ** 2 + (dy / 0.043) ** 2))
			+ 0.017 * Math.exp(-((run / 0.019) ** 2 + (dy / 0.096) ** 2));
	}
	const railFace = rail.attributes.position!;
	for (let i = 0; i < railFace.count; i++) {
		const z = railFace.getZ(i);
		const tuck = railTuck(railFace.getX(i), railFace.getY(i));
		railFace.setZ(i, z + tuck * T.MathUtils.smoothstep(-z, 0.36, 0.45));
	}
	const railMesh = new T.Mesh(smoothHide(rail), hide);
	const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0,0,1));
	// Read the sewn face itself, including the interpolation across its
	// triangles, so the small heads and tacks retain contact with the hide.
	function railFront(x: number, y: number) {
		ray.ray.origin.set(x, y, -1);
		return ray.intersectObject(railMesh, false)[0]!.point.z;
	}
	// Flexed and rubbed high spots shed the grain's rough finish first;
	// protected returns retain the original pebbled surface.
	const polishedHide = hide.clone();
	polishedHide.vertexColors = true;
	polishedHide.onBeforeCompile = shader => {
		shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>',
			`#include <roughnessmap_fragment>
			roughnessFactor *= mix(1.08, 0.73, smoothstep(0.76, 1.22, vColor.r));`);
	};
	const {width, height, depth: thickness, exponent} = backrest;
	const back = part(smoothHide(upholstery(width, height, thickness, exponent, true)), polishedHide, 0, 0.625, 0.326);
	const button = new T.SphereGeometry(1, 12, 8);
	const buttonHide = hide.clone();
	buttonHide.color.setHex(0x593124);
	const buttonCentres: T.Vector3[] = [];
	for (const {x, y} of backButtons) {
		const shape = 1 - (Math.abs(x) * 2 / width) ** (2 / exponent)
			- (Math.abs(y) * 2 / height) ** (2 / exponent);
		const depth = thickness / 2 * shape ** (exponent / 2);
		const face = T.MathUtils.smoothstep(depth, 0.015, 0.10);
		buttonCentres.push(new T.Vector3(x, y, -depth + face * backTuft(x, y).shape - 0.006));
	}
	for (const x of railTies) {
		const y = 0.033;
		const z = railFront(x, y);
		buttonCentres.push(new T.Vector3(x, 0.265 + y - back.position.y, z - 0.007 - back.position.z));
	}
	const buttons = new T.InstancedMesh(button, buttonHide, buttonCentres.length);
	const buttonMatrix = new T.Matrix4().makeScale(0.014, 0.014, 0.008);
	buttonCentres.forEach((centre, i) => buttons.setMatrixAt(i, buttonMatrix.setPosition(centre)));
	back.add(buttons);
	const roll = upholstery(0.33, 0.3, 0.94, 0.7, false, 48, 32);
	const rollHide = hide.clone();
	rollHide.vertexColors = true;
	rollHide.onBeforeCompile = polishedHide.onBeforeCompile;
	const rollPoints = roll.attributes.position!;
	const rollColour: number[] = [];
	const rollRelief = new Float32Array(rollPoints.count);
	for (let i = 0; i < rollPoints.count; i++) {
		const x = rollPoints.getX(i), y = rollPoints.getY(i), z = rollPoints.getZ(i);
		const {x: px, y: py, burnish, bearing} = rollSurface(x, y, z);
		const r = Math.hypot(px / 0.165, py / 0.15);
		const front = T.MathUtils.smoothstep(-z, 0.39, 0.46);
		const swell = front * 0.012 * Math.exp(-3 * r * r);
		const radialFold = 0.5 + 0.5 * Math.cos(11 * bearing + 2.6 * r + 1.5 * Math.sin(3 * bearing));
		const gathers = front * 0.005 * radialFold ** 3 * Math.exp(-((r - 0.45) ** 2) / 0.061);
		rollPoints.setXYZ(i, px, py, z - swell + gathers);
		const dye = 0.07 * Math.sin(29 * z + 2 * Math.sin(3 * bearing))
			+ 0.026 * Math.cos(47 * z + 7 * bearing);
		// Leather pushed toward the front scroll buckles across the elbow.
		const flex = Math.max(0, y / 0.15) * (
			flexLine(z + 0.24, x + 0.015, 0.58, -0.029, 0.143, 0.009)
			+ 0.72 * flexLine(z + 0.18, x - 0.012, 0.30, -0.017, 0.106, 0.008)
			+ 0.84 * flexLine(z + 0.074, x + 0.026, -0.41, 0.031, 0.125, 0.012));
		rollRelief[i] = 0.0038 * flex;
		const rubbed = burnish * (0.80 + 2.5 * dye) + 0.30 * flex;
		rollColour.push(0.91 + 0.33 * rubbed + dye, 0.89 + 0.31 * rubbed + dye, 0.87 + 0.25 * rubbed + dye);
	}
	roll.setAttribute('color', new T.Float32BufferAttribute(rollColour, 3));
	finishWornHide(roll, rollRelief);
	// Welting sewn around the end panel defines the roll at the front.
	const endZ = -0.438;
	const endRadius = (1 - Math.abs(endZ / 0.47) ** (2 / 0.7)) ** (0.7 / 2);
	const rollEnd = Array.from({length: 72}, (_, i) => {
		const angle = i * Math.PI / 36;
		const axis = (v: number) => Math.sign(v) * Math.abs(v) ** 0.7 * endRadius;
		const edge = rollSurface(0.165 * axis(Math.cos(angle)), 0.15 * axis(Math.sin(angle)), endZ);
		return new T.Vector3(edge.x * 1.012, edge.y * 1.012, endZ - 0.002);
	});
	const rollWelt = new T.TubeGeometry(new T.CatmullRomCurve3(rollEnd, true), 80, 0.0042, 8, true);
	const cheek = smoothHide(upholstery(0.23, 0.46, 0.86, 0.34));
	const seal = hide.clone();
	seal.color.setHex(0x633824);
	seal.roughness = 0.39;
	function seatPad(other: boolean) {
		const cushion = upholstery(0.808, 0.173, 0.67, 0.38, false, 56);
		// The welt follows a horizontal section through the cushion's actual
		// superellipsoid, in the join between the top panel and boxing.
		const seamHeight = 0.050;
		const section = (1 - (seamHeight / 0.0865) ** (2 / 0.38)) ** (0.38 / 2);
		const seamPoints = Array.from({length: 96}, (_, i) => {
			const angle = (i + 0.5) * 2 * Math.PI / 96;
			const axis = (n: number) => Math.sign(n) * Math.abs(n) ** 0.38 * section;
			const x = 0.404 * axis(Math.cos(angle)), z = 0.335 * axis(Math.sin(angle));
			return new T.Vector3(x, seatSurface(x, seamHeight, z, other).height, z);
		});
		const welt = new T.TubeGeometry(new T.CatmullRomCurve3(seamPoints, true), 112, 0.004, 8, true);
		const cord = welt.attributes.position!;
		const weltColours: number[] = [];
		for (let i = 0; i < cord.count; i++) {
			const across = cord.getX(i) * (other ? -1 : 1);
			const back = cord.getZ(i) * (other ? -1 : 1);
			const frontEdge = T.MathUtils.smoothstep(-back, 0.26, 0.32);
			const scuff = frontEdge * (0.83 * Math.exp(-(((across + 0.19) / 0.11) ** 2))
				+ 0.57 * Math.exp(-(((across - 0.11) / 0.085) ** 2)));
			weltColours.push(0.83 + 0.36*scuff, 0.80 + 0.33*scuff, 0.78 + 0.25*scuff);
		}
		welt.setAttribute('color', new T.Float32BufferAttribute(weltColours, 3));
		const colour: number[] = [];
		const cushionPoints = cushion.attributes.position!;
		const relief = new Float32Array(cushionPoints.count);
		for (let i = 0; i < cushionPoints.count; i++) {
			const x = cushionPoints.getX(i), y = cushionPoints.getY(i), z = cushionPoints.getZ(i);
			const surface = seatSurface(x, y, z, other);
			const back = other ? -z : z;
			const across = other ? -x : x;
			cushionPoints.setY(i, surface.height);
			const dye = 0.072 * Math.sin(18 * x + 2.7 * Math.cos(15 * z))
				+ 0.031 * Math.sin(44 * z - 3.9 * Math.sin(24 * x))
				+ 0.019 * Math.cos(79 * x + 7.1 * Math.cos(41 * z));
			// Dye remains dark in the folds and at the arm joint. High spots
			// on the crown show the warmer ground through the polished hide.
			const fold = surface.crown * T.MathUtils.clamp(surface.foldHeight * 23, -0.32, 0.18);
			const joint = 1 - 0.23 * Math.exp(-((Math.abs(x) - 0.39) ** 2) / 0.0008);
			// Fine tension creases follow the larger folds towards the boxing.
			const u = across * (other ? -1 : 1), v = back + (other ? 0.024 : -0.016);
			const flex = surface.crown * (
				flexLine(u + 0.157, v + 0.215, 0.57, 0.045, 0.163, 0.012)
				+ 0.70 * flexLine(u + 0.100, v + 0.153, 0.96, 0.023, 0.090, 0.009)
				+ 0.88 * flexLine(v + 0.215, u - 0.138, -0.46, 0.028, 0.175, 0.011)
				+ 0.67 * flexLine(v + 0.076, u - 0.055, -0.22, 0.031, 0.132, 0.010));
			relief[i] = 0.0036 * flex;
			const edge = T.MathUtils.smoothstep(-back, 0.15, 0.32);
			const burnish = surface.crown * (0.07 + 0.10 * edge + 0.8 * dye)
				+ 0.32 * fold + 0.046 * flex;
			colour.push((0.94 + burnish) * joint,
				(0.91 + 0.91 * burnish) * joint,
				(0.88 + 0.79 * burnish) * joint);
		}
		cushion.setAttribute('color', new T.Float32BufferAttribute(colour, 3));
		finishWornHide(cushion, relief);
		return {cushion, welt};
	}
	// Blind-tacked hide on the cheek is closed by a row of aged brass heads.
	// Fit each head to the front of the cheek's rounded upholstery.
	const bronze = brass.clone();
	bronze.color.setHex(0xaf8550);
	bronze.roughness = 0.47;
	// The circa 1880 Wallington Chesterfield (NT 582679) closes its front
	// edge with brass studs. The row follows the rounded rail under the pads.
	const nailHead = new T.SphereGeometry(1, 8, 4, 0, 2 * Math.PI, 0, Math.PI / 2);
	nailHead.rotateX(-Math.PI / 2);
	const frontNails = new T.InstancedMesh(nailHead, bronze, 59);
	const nail = new T.Matrix4().makeScale(0.0048, 0.0048, 0.0028);
	for (let i = 0; i < frontNails.count; i++) {
		const x = (i - 29) * 0.033, y = 0.073;
		const z = railFront(x, y);
		frontNails.setMatrixAt(i, nail.setPosition(x, 0.265 + y, z - 0.001));
	}
	railMesh.position.y = 0.265;
	sofa.add(railMesh, frontNails);
	for (const side of [-1, 1]) {
		part(cheek, hide, side * 0.923, 0.485, -0.004);
		const cheeks: T.Vector3[] = [];
		for (let j = 0; j <= 12; j++) {
			const y = -0.133 + j * 0.023, x = 0.075 - 0.017 * Math.cos(j * Math.PI / 12);
			const z = -0.004 - 0.43 * (1 - (x / 0.115) ** (2 / 0.34)
				- (Math.abs(y) / 0.23) ** (2 / 0.34)) ** (0.34 / 2);
			part(button, bronze, side * (0.923 + x), 0.485 + y, z - 0.001).scale.set(0.006, 0.006, 0.003);
			cheeks.push(new T.Vector3(side * (0.923 + x), 0.485 + y, z));
		}
		const cheekCord = new T.TubeGeometry(new T.CatmullRomCurve3(cheeks), 22, 0.0032, 6, false);
		part(cheekCord, seal, 0, 0, 0);
		part(roll, rollHide, side * 0.942, 0.711, 0).scale.x = side;
		part(rollWelt, seal, side * 0.942, 0.711, 0).scale.x = side;
		const {cushion, welt} = seatPad(side < 0);
		const piping = part(welt, polishedHide, side * 0.408, 0.436, -0.126);
		const seat = part(cushion, polishedHide, side * 0.408, 0.436, -0.126);
		if (side < 0) seat.rotation.y = piping.rotation.y = Math.PI;
		const point = seat.getWorldPosition(new T.Vector3());
		const lookAt = new T.Vector3(-0.65, 1.16, -2.1);
		seat.userData.action = 'sit';
		seat.userData.seat = {
			x: point.x,
			z: point.z,
			lookAt,
			angle: Math.atan2(point.x - lookAt.x, point.z - lookAt.z),
		};
		targets.push(seat);
	}
	const profile = [
		[0.025, 0.026],
		[0.035, 0.043],
		[0.05, 0.075],
		[0.051, 0.09],
		[0.035, 0.11],
		[0.047, 0.13],
		[0.047, 0.17],
	];
	const foot = new T.LatheGeometry(
		profile.map(([r, y]) => new T.Vector2(r, y)),
		24
	);
	for (const x of [-0.89, 0.89])
		for (const z of [-0.35, 0.35]) {
			part(foot, dark, x, 0, z);
			part(button, brass, x, 0.024, z).scale.set(0.023, 0.022, 0.016);
		}
	travellingRug(sofa, workshop);
	batchRigidParts(sofa);
	const bounds = new T.Box3().setFromObject(sofa, true);
	const centre = bounds.getCenter(new T.Vector3());
	const size = bounds.getSize(new T.Vector3());
	return {
		x: centre.x,
		z: centre.z,
		halfX: size.x / 2 + 0.06,
		halfZ: size.z / 2 + 0.06,
	};
}
