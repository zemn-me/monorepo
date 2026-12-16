import type { Wind } from './wind.js';
import { shell } from './room-dimensions.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

function leafSurface() {
	const vertices: number[] = [],
		indices: number[] = [];
	function ribbon(
		rows: number,
		point: (t: number, side: number) => number[]
	) {
		const offset = vertices.length / 3;
		for (let i = 0; i <= rows; i++) {
			for (const side of [-1, 0, 1])
				vertices.push(...point(i / rows, side));
			if (i === rows) continue;
			for (let j = 0; j < 2; j++) {
				const a = offset + 3 * i + j;
				indices.push(a, a + 3, a + 1, a + 1, a + 3, a + 4);
			}
		}
	}
	function geometry() {
		const g = new T.BufferGeometry();
		g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
		g.setIndex(indices);
		g.computeVertexNormals();
		return g;
	}
	return { ribbon, geometry };
}

// Each aspidistra leaf rises on a separate stalk from the rhizome.
function aspidistraLeaf(height: number, reach: number, phase: number) {
	const { ribbon, geometry } = leafSurface();
	ribbon(28, (t, side) => {
		const u = Math.max(0, (t - 0.26) / 0.74);
		const width =
			0.002 * (1 - t) + 0.058 * Math.pow(Math.sin(Math.PI * u), 0.85);
		return [
			side * width + 0.014 * Math.sin(phase) * t * t,
			height * (1.5 * t - 0.58 * t ** 3) - Math.abs(side) * width * 0.22,
			reach * t ** 1.8 + side * width * 0.2 * Math.sin(phase + t),
		];
	});
	return geometry();
}

// A feather palm has separate, folded leaflets along each arching rachis.
function palmFrond(length: number, phase: number) {
	const { ribbon, geometry } = leafSurface();
	const height = (t: number) => length * (1.45 * t - 1.29 * t * t);
	ribbon(22, (t, side) => [
		side * (0.0032 - 0.0028 * t),
		height(t) + (side === 0 ? 0.001 : 0),
		length * t,
	]);
	for (let pair = 0; pair < 13; pair++)
		for (const sign of [-1, 1]) {
			const t = 0.14 + pair * 0.063 + (sign + 1) * 0.007;
			const span =
				length *
				(0.09 + 0.27 * Math.sin(Math.PI * t)) *
				(0.95 + 0.05 * Math.sin(pair + phase));
			ribbon(7, (u, side) => {
				const blade =
					length * 0.018 * Math.pow(Math.sin(Math.PI * u), 0.72);
				return [
					sign * span * u,
					height(t) +
						span * (0.28 * Math.sin(Math.PI * u) - 0.33 * u * u) -
						Math.abs(side) * blade * 0.52,
					length * t + span * (0.43 * u + 0.4 * u * u) + side * blade,
				];
			});
		}
	return geometry();
}

export function placeParlourPlants(
	{ scene, surface, mat, dark, furniture }: SceneWorkshop,
	outlet: T.Vector3
) {
	const decoration = surface(768, 256, (c, w, h) => {
		c.fillStyle = '#eee8d7';
		c.fillRect(0, 0, w, h);
		c.strokeStyle = '#254776';
		c.fillStyle = '#365b88';
		for (const y of [18, 26, 56, 207, 220, 232]) {
			c.lineWidth = y === 26 ? 6 : 3;
			c.beginPath();
			c.moveTo(0, y);
			c.lineTo(w, y);
			c.stroke();
		}
		for (let i = 0; i < 12; i++) {
			const x = i * 64 + 32,
				y = 131 + 19 * Math.sin((i * Math.PI) / 2);
			c.lineWidth = 2.8;
			c.beginPath();
			c.moveTo(x - 32, 163);
			c.quadraticCurveTo(x - 9, 171, x, y);
			c.quadraticCurveTo(x + 16, 139, x + 32, 163);
			c.stroke();
			for (let j = 0; j < 5; j++) {
				const a = (j * 2 * Math.PI) / 5;
				c.beginPath();
				c.ellipse(
					x + Math.sin(a) * 8,
					y + Math.cos(a) * 8,
					4,
					7,
					-a,
					0,
					2 * Math.PI
				);
				c.fill();
			}
			c.beginPath();
			c.ellipse(x - 11, y + 18, 10, 3, -0.65, 0, Math.PI * 2);
			c.fill();
		}
	}).texture;
	const glaze = mat(0xffffff, { map: decoration, roughness: 0.23 });
	const terracotta = mat(0xb56846, { roughness: 0.91 });
	const soil = mat(0x34291c);
	const stems = mat(0x66733e);
	const greens = [0x354d29, 0x445f32, 0x526e3b, 0x597443].map(color =>
		mat(color, { side: T.DoubleSide, roughness: 0.58 })
	);
	const stands = [
		{ x: 0.78, z: shell.south + 0.77, halfX: 0.3, halfZ: 0.3 },
		{ x: shell.east + 0.73, z: 1.46, halfX: 0.3, halfZ: 0.3 },
	];
	const foliage: {
		mesh: T.Mesh;
		stand: number;
		phase: number;
		exposure: number;
	}[] = [];
	function animateLeaf(mesh: T.Mesh, phase: number, length: number, stand: number) {
		const axial = mesh.position.z - outlet.z,
			lateral = Math.abs(mesh.position.x - outlet.x);
		const exposure =
			0.085 +
			(0.915 *
				Math.exp(
					(-lateral * lateral) / (0.5 + 0.18 * axial) ** 2
				)) /
				(1 + 0.16 * Math.max(0, axial));
		// Relative morphs let the GPU bend the tips in the jet direction
		// while the stem end stays anchored, including in shadow passes.
		const geometry = mesh.geometry;
		const positions = geometry.attributes.position!;
		const bend: number[] = [],
			crossBend: number[] = [],
			ripple: number[] = [],
			twist: number[] = [];
		for (let j = 0; j < positions.count; j++) {
			const z = positions.getZ(j),
				flex = (z / length) ** 2,
				edge = positions.getX(j) * 0.12;
			bend.push(
				-flex * Math.sin(phase),
				0,
				flex * Math.cos(phase)
			);
			crossBend.push(flex * Math.cos(phase), 0, flex * Math.sin(phase));
			ripple.push(0, edge * Math.cos(z * 11), 0);
			twist.push(0, edge * Math.sin(z * 11), 0);
		}
		geometry.morphTargetsRelative = true;
		geometry.morphAttributes.position = [bend, ripple, twist, crossBend].map(
			v => new T.Float32BufferAttribute(v, 3)
		);
		mesh.updateMorphTargets();
		foliage.push({ mesh, phase, exposure, stand });
	}
	function turned(
		profile: number[][],
		material: T.Material,
		x: number,
		y: number,
		z: number
	) {
		const g = new T.LatheGeometry(
			profile.map(([r, h]) => new T.Vector2(r, h)),
			40
		);
		const m = new T.Mesh(g, material);
		m.position.set(x, y, z);
		scene.add(m);
		return m;
	}
	stands.forEach(({ x, z }, i) => furniture.record(i === 0 ? 'aspidistra' : 'palm', () => {
		const library = i === 0;
		const top = library ? 0.73 : 0.61;
		const soilHeight = library ? 0.165 : 0.219;
		const soilRadius = library ? 0.174 : 0.148;
		turned(
			[
				[0, top - 0.043],
				[0.235, top - 0.043],
				[0.257, top - 0.027],
				[0.26, top - 0.009],
				[0.252, top],
				[0, top],
			],
			dark,
			x,
			0,
			z
		);
		for (let leg = 0; leg < 3; leg++) {
			const a = (leg * 2 * Math.PI) / 3 + 0.22;
			turned(
				[
					[0.021, 0.008],
					[0.029, 0.02],
					[0.019, 0.066],
					[0.026, top - 0.17],
					[0.039, top - 0.135],
					[0.028, top - 0.1],
					[0.032, top - 0.039],
				],
				dark,
				x + 0.18 * Math.cos(a),
				0,
				z + 0.18 * Math.sin(a)
			);
		}
		turned(
			library ? [
				[0, 0], [0.116, 0], [0.121, 0.012],
				[0.173, 0.151], [0.186, 0.155], [0.187, 0.181],
				[0.181, 0.188], [0.175, 0.184], [0.174, 0.16],
			] : [
				[0, 0],
				[0.115, 0],
				[0.12, 0.025],
				[0.14, 0.05],
				[0.163, 0.135],
				[0.163, 0.208],
				[0.154, 0.231],
				[0.167, 0.241],
				[0.167, 0.253],
				[0.148, 0.253],
				[0.148, 0.218],
			],
			library ? terracotta : glaze,
			x,
			top,
			z
		);
		turned(
			[
				[0, soilHeight],
				[soilRadius, soilHeight],
			],
			soil,
			x,
			top,
			z
		).material.side = T.DoubleSide;
		if (library) {
			for (let n = 0; n < 13; n++) {
				const phase = n * 2.4;
				const reach = 0.13 + 0.19 * (1 + Math.cos(n * 1.7)) / 2;
				const height = 0.32 + 0.24 * (1 + Math.sin(n * 2.1)) / 2;
				const leaf = new T.Mesh(
					aspidistraLeaf(height, reach, phase),
					greens[n % greens.length]
				);
				leaf.name = 'Aspidistra leaf';
				leaf.position.set(
					x + 0.07 * Math.cos(phase),
					top + soilHeight - 0.002,
					z + 0.07 * Math.sin(phase)
				);
				leaf.rotation.y = phase;
				scene.add(leaf);
				animateLeaf(leaf, phase, reach, i);
			}
			return;
		}
		for (let cane = 0; cane < 5; cane++) {
			const angle = cane * 2.4 + i,
				root = new T.Vector3(
					x + 0.051 * Math.cos(angle),
					top + soilHeight - 0.002,
					z + 0.051 * Math.sin(angle)
				);
			const crown = root
				.clone()
				.add(
					new T.Vector3(
						0.077 * Math.cos(angle),
						0.26 + 0.084 * cane,
						0.077 * Math.sin(angle)
					)
				);
			const stem = new T.Mesh(
				new T.CylinderGeometry(0.005, 0.008, crown.distanceTo(root), 8),
				stems
			);
			stem.position.copy(root).lerp(crown, 0.5);
			stem.quaternion.setFromUnitVectors(
				new T.Vector3(0, 1, 0),
				crown.clone().sub(root).normalize()
			);
			scene.add(stem);
			for (let f = 0; f < 5; f++) {
				const phase = angle + f * 2.399,
					length = 0.37 + 0.06 * (1 + Math.sin(phase * 2.2));
				const geometry = palmFrond(length, phase);
				const mesh = new T.Mesh(
					geometry,
					greens[(cane + f) % greens.length]
				);
				mesh.name = 'Parlour palm frond';
				mesh.position.copy(crown);
				mesh.rotation.y = phase;
				mesh.rotation.x = -0.12 * (f % 3);
				scene.add(mesh);
				animateLeaf(mesh, phase, length, i);
			}
		}
	}));
	let strength = 0,
		time = 0;
	return {
		stands,
		advance(load: number, dt: number, air: readonly Wind[]) {
			strength = T.MathUtils.damp(
				strength,
				load,
				load > strength ? 3 : 2,
				dt
			);
			if (load === 0 && strength < 0.001) strength = 0;
			time = (time + dt) % 10000;
			for (const { mesh, phase, exposure, stand } of foliage) {
				const weights = mesh.morphTargetInfluences!;
				const amplitude = strength * exposure;
				const sway =
					amplitude *
					(0.038 +
						0.035 * Math.sin(time * (4 + exposure) + phase) +
						0.013 * Math.sin(time * 9.2 + phase));
				const breeze = air[stand]!;
				const flex = 0.05 + 0.012 * Math.sin(time * 4 + phase);
				weights[0] = sway + flex * Math.tanh(breeze.z / 2);
				weights[3] = flex * Math.tanh(breeze.x / 2);
				weights[1] = amplitude * Math.sin(time * 12 + phase);
				weights[2] = amplitude * Math.cos(time * 12 + phase);
			}
		},
	};
}
