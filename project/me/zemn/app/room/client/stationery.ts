import type { SceneWorkshop } from './scene-workshop.js';
import * as T from 'three';

// A tapered willow basket, with each horizontal ribbon crossing the uprights
// on alternating sides. Gather all the strips into one draw call.
export function wastepaperBasket({surface}: SceneWorkshop) {
	const basket = new T.Group();
	basket.name = 'Willow wastepaper basket';
	const positions: number[] = [],
		indices: number[] = [],
		colours: number[] = [];
	const stakes = 32,
		rows = 26,
		height = 0.34;
	function vertex(angle: number, y: number, relief: number, colour: T.Color) {
		const radius = 0.12 + (0.05 * y) / height + relief;
		positions.push(
			radius * Math.cos(angle),
			y,
			0.85 * radius * Math.sin(angle)
		);
		colours.push(colour.r, colour.g, colour.b);
	}
	function ribbon(segments: number, addPair: (t: number) => void) {
		const first = positions.length / 3;
		for (let i = 0; i <= segments; i++) {
			addPair(i / segments);
			if (i === segments) break;
			const k = first + 2 * i;
			indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
		}
	}
	const willow = new T.Color(0xb18a5d);
	for (let row = 0; row < rows; row++) {
		const y = (height * (row + 0.5)) / rows;
		const colour = willow
			.clone()
			.multiplyScalar(0.84 + 0.16 * Math.cos(2.4 * row));
		ribbon(stakes * 4, t => {
			const a = t * Math.PI * 2;
			const relief = 0.0028 * Math.cos((a * stakes) / 2 + row * Math.PI);
			const sag = 0.0015 * Math.sin(a * 3 + row * 0.16);
			vertex(a, y - 0.006 + sag, relief, colour);
			vertex(a, y + 0.006 + sag, relief, colour);
		});
	}
	for (let i = 0; i < stakes; i++) {
		const a = (i * Math.PI * 2) / stakes;
		ribbon(rows, t => {
			vertex(a - 0.019, t * height, 0, willow);
			vertex(a + 0.019, t * height, 0, willow);
		});
	}
	const geometry = new T.BufferGeometry();
	geometry.setAttribute(
		'position',
		new T.Float32BufferAttribute(positions, 3)
	);
	geometry.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
	geometry.setIndex(indices);
	geometry.computeVertexNormals();
	basket.add(
		new T.Mesh(
			geometry,
			new T.MeshStandardMaterial({
				vertexColors: true,
				side: T.DoubleSide,
				roughness: 0.95,
			})
		)
	);
	const binding = new T.MeshStandardMaterial({
		color: 0x987143,
		roughness: 0.92,
	});
	for (const [y, radius] of [
		[0.008, 0.122],
		[height - 0.008, 0.169],
		[height, 0.17],
	] as const) {
		const rim = new T.Mesh(
			new T.TorusGeometry(radius, 0.005, 6, 64),
			binding
		);
		rim.position.y = y;
		rim.rotation.x = Math.PI / 2;
		rim.scale.y = 0.85;
		basket.add(rim);
	}
	const base = new T.Mesh(
		new T.CylinderGeometry(0.12, 0.117, 0.01, 40),
		binding
	);
	base.position.y = 0.006;
	base.scale.z = 0.85;
	basket.add(base);
	// Creased drafts retain stiff facets between pinches and dog-eared corners.
	const draft = surface(256, 320, (c, width, height) => {
		c.fillStyle = '#e1dac7';
		c.fillRect(0, 0, width, height);
		c.strokeStyle = 'rgba(55,55,60,.58)';
		c.lineWidth = 1.2;
		for (let line = 0; line < 8; line++) {
			const y = 47 + 16 * line, end = 138 + (line * 37) % 72;
			c.beginPath();
			c.moveTo(24, y);
			for (let x = 24; x < end; x += 4) {
				const k = x * 0.71 + line;
				c.quadraticCurveTo(x + 1, y - 4 - 3 * Math.cos(k), x + 4, y + Math.sin(k));
			}
			c.stroke();
		}
		c.beginPath();
		c.moveTo(22, 79); c.lineTo(197, 77); c.stroke();
	}).texture;
	const paper = new T.MeshStandardMaterial({
		map: draft, side: T.DoubleSide, roughness: 0.95,
	});
	// A fist draws the edges of a sheet toward the palm. The paper buckles
	// into a pocket, leaving a narrow opening and several rounded ridges.
	// Lay each wad on a different side so the exposed edges settle together.
	for (const [x, y, z, radius, phase, tilt] of [
		[-0.054, 0.293, -0.043, 0.055, 0.62, 1.02],
		[0.042, 0.294, 0.021, 0.051, 2.71, -0.74],
		[-0.041, 0.300, 0.049, 0.042, 4.13, 1.93],
	] as const) {
		const sheet = new T.PlaneGeometry(1, 1, 36, 24);
		const points = sheet.getAttribute('position');
		for (let i = 0; i < points.count; i++) {
			const u = points.getX(i), v = points.getY(i);
			const turn = 2 * Math.PI * (0.93 * u + 0.10 * v) + phase;
			const latitude = 2.38 * v + 0.18 * Math.sin(turn * 2 - phase);
			const pinch = 4 * turn + 2.9 * v + 0.8 * Math.sin(3 * v + turn);
			const tucked = Math.exp(-((Math.sin(pinch) / 0.28) ** 2));
			const crossCrease = 3 * latitude - 1.4 * turn + phase;
			const hollow = 0.24 * tucked + 0.12 * Math.exp(-((Math.sin(crossCrease) / 0.34) ** 2));
			const rim = Math.cos(latitude) * (1 - hollow + 0.08 * Math.sin(3 * turn - phase));
			// A free corner springs back after the fingers release it.
			const corner = T.MathUtils.smoothstep(u, 0.18, 0.5) *
				T.MathUtils.smoothstep(v, 0.08, 0.5);
			points.setXYZ(i, radius * (rim * Math.cos(turn) + 0.42 * corner),
				radius * (0.66 * Math.sin(latitude) + 0.09 * Math.sin(pinch + latitude) + 0.30 * corner),
				radius * (rim * Math.sin(turn) + 0.22 * corner));
		}
		sheet.computeVertexNormals();
		// The visible drafts rest on earlier ones down to the willow base.
		// Each layer turns as the basket fills and compresses the sheets below.
		const scraps = new T.InstancedMesh(sheet, paper, 4);
		const pose = new T.Object3D();
		for (let layer = 0; layer < scraps.count; layer++) {
			const twist = (3 - layer) * 1.87;
			pose.position.set(x * Math.cos(twist) - z * Math.sin(twist),
				0.044 + layer * (y - 0.044) / 3,
				x * Math.sin(twist) + z * Math.cos(twist));
			pose.rotation.set(tilt, phase + twist, 0.43 * tilt);
			pose.scale.set(1 + (3 - layer) * 0.07, 0.92, 1);
			pose.updateMatrix();
			scraps.setMatrixAt(layer, pose.matrix);
		}
		basket.add(scraps);
	}
	return basket;
}

// A working survey sits beside the globe: the wing, orchard gate and path
// are recognizable on the paper and through the south sash.
export function gardenSurvey({ surface, picture, box, mat }: SceneWorkshop) {
	const plan = surface(680, 880, (c, w, h) => {
		c.fillStyle = '#d9caa4';
		c.fillRect(0, 0, w, h);
		c.strokeStyle = '#adb3a1';
		c.lineWidth = 0.75;
		for (let x = 24; x < w - 20; x += 16) {
			c.beginPath();
			c.moveTo(x, 25);
			c.lineTo(x, h - 24);
			c.stroke();
		}
		for (let y = 25; y < h - 20; y += 16) {
			c.beginPath();
			c.moveTo(24, y);
			c.lineTo(w - 20, y);
			c.stroke();
		}
		c.translate(32, 40);
		c.strokeStyle = '#59584b';
		c.lineWidth = 3;
		c.strokeRect(62, 14, 176, 102);
		c.strokeRect(62, 116, 70, 74);
		for (let i = 0; i < 4; i++) c.strokeRect(132 + i * 9, 143, 9, 32);
		for (const dx of [-9, 9]) {
			c.beginPath();
			c.moveTo(166, 154 + dx);
			c.bezierCurveTo(285, 150 + dx, 284 + dx, 295, 284 + dx, 371);
			c.bezierCurveTo(280 + dx, 497, 442 + dx, 540, 440 + dx, 635);
			c.stroke();
		}
		c.beginPath();
		c.moveTo(46, 371);
		c.lineTo(266, 371);
		c.moveTo(302, 371);
		c.lineTo(565, 371);
		c.stroke();
		for (const [x, y, r] of [
			[128, 482, 36],
			[168, 579, 42],
			[514, 457, 32],
			[536, 563, 45],
			[242, 680, 36],
		]) {
			c.beginPath();
			c.arc(x!, y!, r!, 0, Math.PI * 2);
			c.stroke();
			c.fillRect(x! - 2, y! - 2, 4, 4);
		}
		c.strokeStyle = '#754634';
		c.fillStyle = '#674431';
		c.lineWidth = 2;
		c.setLineDash([7, 5]);
		c.beginPath();
		c.moveTo(190, 116);
		c.lineTo(284, 371);
		c.lineTo(514, 457);
		c.stroke();
		c.setLineDash([]);
		c.font = 'italic 24px Georgia';
		c.fillText('1 : 200', 410, 55);
		c.fillText('A', 193, 109);
		c.fillText('B', 302, 365);
		c.fillText('C', 525, 451);
		c.font = 'italic 21px Georgia';
		c.fillText('AB   9·6 m', 66, 762);
		c.fillText('BC', 241, 763);
	}).texture;
	const sheet = picture(
		-0.28,
		0.8695,
		-0.58,
		0.245,
		0.317,
		plan,
		-Math.PI / 2
	);
	sheet.rotateZ(-0.11);
	const pencil = mat(0x815c35);
	box(pencil, -0.124, 0.873, -0.56, 0.008, 0.007, 0.157, 0, 0.34, 0);
}
