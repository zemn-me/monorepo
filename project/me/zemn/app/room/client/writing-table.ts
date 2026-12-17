import { bureauTop as writingTop, bureauX, bureauZ } from './room-dimensions.js';
import { layBoxwoodRule } from './correspondence.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

function fitOakTop(workshop: SceneWorkshop, waxedOak: T.MeshStandardMaterial) {
	// Three edge-jointed oak boards. The outside arris is hand-eased,
	// particularly where the draughtsman's forearms rest beside the sheet.
	const edges = [-0.435, -0.145, 0.17, 0.435];
	const grid = new T.BoxGeometry(1, 1, 1, 12, 4, 36);
	const coordinates = grid.getAttribute('position'), face = grid.getAttribute('normal');
	const positions: number[] = [], normals: number[] = [], uvs: number[] = [], colours: number[] = [], triangles: number[] = [];
	for (let board = 0; board < edges.length - 1; board++) {
		const left = edges[board]!, right = edges[board + 1]!, width = right - left, centre = (left + right) / 2;
		const pithX = -width - 0.12, pithY = -0.12, topY = 0.036 - pithY;
		const vertices = new Map<number, number>();
		for (let i = 0; i < coordinates.count; i++) {
			// The internal edges carry two UV cuts on one continuous surface.
			// Only the two outermost planks have exposed long-edge faces.
			if ((face.getX(i) > 0 && board < edges.length - 2) || (face.getX(i) < 0 && board > 0)) continue;
			const u = coordinates.getX(i), v = coordinates.getY(i), w = coordinates.getZ(i);
			const x = u === -0.5 ? left : u === 0.5 ? right : centre + u * (width - 0.024) * 12 / 10;
			const y = Math.abs(v) === 0.5 ? Math.sign(v) * 0.036 : v * 0.048 * 2;
			const z = Math.abs(w) === 0.5 ? Math.sign(w) * 1.09 : w * 2.156 * 36 / 34;
			const forearms = Math.exp(-(((z + 0.22) / 0.20) ** 2))
				+ 0.76 * Math.exp(-(((z - 0.27) / 0.16) ** 2));
			const wear = forearms * Math.exp(-(((x - edges[0]!) / 0.095) ** 2));
			const radius = 0.005 + 0.006 * wear;
			const innerX = T.MathUtils.clamp(x, edges[0]! + radius, edges[3]! - radius);
			const innerY = T.MathUtils.clamp(y, -0.036 + radius, 0.036 - radius);
			const innerZ = T.MathUtils.clamp(z, -1.09 + radius, 1.09 - radius);
			const dx = x - innerX, dy = y - innerY, dz = z - innerZ, length = Math.hypot(dx, dy, dz);
			const nx = dx / length, ny = dy / length, nz = dz / length;
			const px = innerX + radius*nx, py = innerY + radius*ny, pz = innerZ + radius*nz;
			vertices.set(i, positions.length / 3);
			positions.push(px, py, pz);
			normals.push(nx, ny, nz);
			// Carry the surface rings through the thickness of the sawn board.
			// Each cylindrical ring meets the top face at ringX. Holding Z fixed
			// across a cut end exposes that cross-section instead of stretched fibres.
			const radialX = px - centre - pithX, radialY = py - pithY;
			const ringX = pithX + Math.sqrt(radialX*radialX + radialY*radialY - topY*topY);
			uvs.push(board * 0.381966 + ringX * 0.70, board * 0.618034 + pz * 0.65);
			const contact = wear * T.MathUtils.smoothstep(y, -0.018, 0.029);
			const tone = 0.83 + board * 0.045 - 0.13 * (1 - T.MathUtils.smoothstep(y, -0.030, 0.016));
			colours.push(tone + 0.60*contact, tone + 0.67*contact, tone + 0.46*contact);
		}
		for (const corner of grid.index!.array) {
			const vertex = vertices.get(corner);
			if (vertex !== undefined) triangles.push(vertex);
		}
	}
	const top = new T.BufferGeometry();
	top.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
	top.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
	top.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
	top.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
	top.setIndex(triangles);
	workshop.solid(top, waxedOak, bureauX, writingTop - 0.036, bureauZ, 1, 1, 1);
}

export function buildWritingTable(workshop: SceneWorkshop, hide: T.Texture, targets: T.Object3D[],
	oak = workshop.timber.map) {
	const {
		mat,
		trim,
		paper,
		brass,
		black,
		cylinder,
		solid,
		box,
		ball,
		disc,
		mesh,
		surface,
		picture,
	} = workshop;

	const waxedOak = soundsLike(mat(0xdfc09e, { map: oak, roughness: 0.57, vertexColors: true }), 'wood');
	waxedOak.onBeforeCompile = shader => {
		shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>',
			`#include <roughnessmap_fragment>
			roughnessFactor *= mix(1.10, 0.55, smoothstep(0.78, 1.32, vColor.r));`);
	};
	fitOakTop(workshop, waxedOak);
	// The two flat-file pedestals support the writing surface.
	for (const x of [bureauX - 0.33, bureauX + 0.33]) box(trim, x, 0.66, bureauZ, 0.045, 0.06, 2.0);
	const blotter = soundsLike(mat(0x525647, { map: hide }), 'leather');
	box(blotter, bureauX - 0.08, writingTop + 0.003, bureauZ + 0.03, 0.54, 0.006, 0.72);
	// A working plot with a ruled graticule, observation crosses and one corrected sight.
	const note = surface(960, 730, (c, w, h) => {
		c.fillStyle = '#e7dbb8';
		c.fillRect(0, 0, w, h);
		c.fillStyle = '#222820';
		c.font = 'bold 34px Georgia';
		c.fillText(workshop.text('Meridian observations'), 55, 65);
		c.font = 'italic 19px Georgia';
		c.fillText(workshop.text('Reduction of the afternoon sight'), 56, 96);
		c.strokeStyle = '#80765f';
		c.lineWidth = 2;
		for (let x = 65; x < 915; x += 42) {
			c.beginPath();
			c.moveTo(x, 121);
			c.lineTo(x, 584);
			c.stroke();
		}
		for (let y = 122; y < 592; y += 33) {
			c.beginPath();
			c.moveTo(64, y);
			c.lineTo(905, y);
			c.stroke();
		}
		c.strokeStyle = '#334238';
		c.lineWidth = 4;
		c.beginPath();
		c.moveTo(68, 521);
		c.bezierCurveTo(247, 352, 476, 144, 756, 216);
		c.stroke();
		c.strokeStyle = '#957451';
		c.setLineDash([7, 9]);
		c.beginPath();
		c.moveTo(500, 230);
		c.quadraticCurveTo(650, 164, 820, 240);
		c.stroke();
		c.setLineDash([]);
		c.font = 'italic 28px Georgia';
		c.fillStyle = '#363b32';
		for (const [x, y, t] of [
			[167, 429, 'I'],
			[344, 294, 'II'],
			[539, 213, 'III'],
			[747, 215, 'IV'],
		] as const) {
			c.beginPath();
			c.moveTo(x - 7, y);
			c.lineTo(x + 7, y);
			c.moveTo(x, y - 7);
			c.lineTo(x, y + 7);
			c.stroke();
			c.fillText(t, x + 12, y - 10);
		}
		c.font = 'italic bold 29px Georgia';
		c.fillText(workshop.text('Repeat the fourth sight before transcribing.'), 77, 642);
		c.font = '18px Georgia';
		c.fillText(workshop.text('FIELD SHEET   /   IV'), 700, 684);
	});
	const under = picture(
		bureauX - 0.08,
		writingTop + 0.009,
		bureauZ - 0.01,
		0.44,
		0.31,
		paper.map || note.texture,
		-Math.PI / 2
	);
	under.rotateZ(-1.43);
	const draft = picture(
		bureauX - 0.09,
		writingTop + 0.012,
		bureauZ + 0.03,
		0.443,
		0.314,
		note.texture,
		-Math.PI / 2
	);
	draft.rotateZ(-1.52);
	soundsLike(draft.material, 'paper');
	soundsLike(under.material, 'paper');
	draft.material.roughness = 1;
	draft.name = 'Meridian field sheet';
	layBoxwoodRule(workshop, draft, targets);
	under.name = 'Lower field sheet';
	const hinge = new T.Vector3(bureauX - 0.05, writingTop + 0.026, bureauZ + 0.11);
	for (const tip of [
		[bureauX - 0.143, writingTop + 0.014, bureauZ + 0.051],
		[bureauX - 0.116, writingTop + 0.014, bureauZ + 0.005],
	] as const) {
		const end = new T.Vector3(...tip),
			direction = end.clone().sub(hinge);
		const arm = mesh(
			new T.CylinderGeometry(0.004, 0.0014, direction.length(), 12),
			brass,
			0,
			0,
			0
		);
		arm.position.copy(hinge).add(end).multiplyScalar(0.5);
		arm.quaternion.setFromUnitVectors(
			new T.Vector3(0, 1, 0),
			direction.normalize()
		);
	}
	ball(brass, hinge.x, hinge.y, hinge.z, 0.012, 0.005, 0.012);
	const ink = mat(0x283c39, { roughness: 0.23 });
	box(ink, bureauX + 0.1, writingTop + 0.024, bureauZ + 0.327, 0.062, 0.048, 0.062);
	disc(brass, bureauX + 0.1, writingTop + 0.053, bureauZ + 0.327, 0.024, 0.014);
	disc(black, bureauX + 0.1, writingTop + 0.061, bureauZ + 0.327, 0.015, 0.003);
	solid(
		cylinder,
		black,
		bureauX - 0.11,
		writingTop + 0.012,
		bureauZ + 0.275,
		0.005,
		0.155,
		0.005,
		0,
		0,
		Math.PI / 2
	);
	solid(
		cylinder,
		brass,
		bureauX - 0.02,
		writingTop + 0.012,
		bureauZ + 0.275,
		0.005,
		0.025,
		0.005,
		0,
		0,
		Math.PI / 2
	);
}
