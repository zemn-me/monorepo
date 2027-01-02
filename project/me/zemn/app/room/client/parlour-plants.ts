import type { Wind } from './wind.js';
import { shell } from './room-dimensions.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

function leafSurface() {
	const vertices: number[] = [],
		uv: number[] = [],
		indices: number[] = [];
	function ribbon(
		rows: number,
		point: (t: number, side: number) => number[],
		columns = 2
	) {
		const offset = vertices.length / 3;
		for (let i = 0; i <= rows; i++) {
			for (let col = 0; col <= columns; col++) {
				const side = 2 * col / columns - 1;
				vertices.push(...point(i / rows, side));
				uv.push((side + 1) / 2, i / rows);
			}
			if (i === rows) continue;
			for (let j = 0; j < columns; j++) {
				const a = offset + (columns + 1) * i + j, b = a + columns + 1;
				indices.push(a, b, a + 1, a + 1, b, b + 1);
			}
		}
	}
	function geometry() {
		const g = new T.BufferGeometry();
		g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
		g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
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
		const stalk = 0.15 + 0.09 * (0.5 + 0.5 * Math.sin(phase));
		const u = Math.max(0, (t - stalk) / (1 - stalk));
		const width =
			0.0028 * (1 - t) + (0.048 + 0.016 * Math.cos(phase)) * Math.pow(Math.sin(Math.PI * u), 0.73);
		const twist = 0.3 + 0.7 * Math.sin(phase) + u * (0.8 + Math.cos(phase));
		const margin = Math.abs(side);
		const asymmetry = 1 + 0.09 * side * Math.sin(phase + 6 * t);
		const localWidth = side * width * asymmetry;
		const curl = width * (0.36 * side * side + 0.09 * margin ** 4 * Math.sin(17 * u + phase)
			+ 0.035 * Math.cos(7 * Math.PI * side)) * Math.sin(Math.PI * u);
		return [
			localWidth * Math.cos(twist) - curl * Math.sin(twist) + 0.023 * Math.sin(phase + 2 * t) * t * t,
			height * (1.58 * t - (0.65 + 0.15 * Math.sin(phase)) * t ** 3) - width * margin * 0.25,
			reach * t ** 1.8 + localWidth * Math.sin(twist) + curl * Math.cos(twist),
		];
	}, 10);
	return geometry();
}

// Chamaedorea elegans carries narrow, long-tipped pinnae beyond a bare
// petiole. Successive leaves rise in the crown as the older ones arch out.
function palmFrond(length: number, phase: number, maturity: number) {
	const { ribbon, geometry } = leafSurface();
	const reach = length * (0.52 + 0.48 * maturity);
	const lift = length * (1.53 - 0.55 * maturity);
	const sag = length * (0.61 + 0.66 * maturity);
	const drift = length * 0.13 * Math.sin(phase);
	const midrib = (t: number) => [
		drift * t * t, lift * t - sag * t ** 2, reach * t,
	] as const;
	ribbon(16, (t, side) => {
		const [x, y, z] = midrib(t);
		const radius = 0.0034 * (1 - t) ** 0.8;
		return [x + side * radius, y + (1 - side * side) * radius, z];
	});
	const pairs = 7 + Math.round(2 * (1 + Math.sin(phase * 2)));
	for (let pair = 0; pair < pairs; pair++) {
		const rank = pair / (pairs - 1);
		for (const sign of [-1, 1]) {
			const seed = phase * 3 + pair * 2.399 + sign * 1.93;
			const t = 0.24 + 0.70 * rank + (0.009 * sign + 0.010 * Math.sin(seed));
			const [x, y, z] = midrib(t);
			const span = length * (0.21 + 0.17 * Math.sin(Math.PI * rank) - 0.12 * rank)
				* (1 + 0.13 * Math.cos(seed));
			const sweep = 0.35 + 0.76 * rank + 0.16 * Math.sin(seed);
			const droop = 0.22 + 0.36 * maturity + 0.19 * Math.cos(seed * 1.7);
			const roll = 0.34 * Math.cos(seed + phase);
			const halfWidth = span * (0.072 + 0.014 * Math.sin(seed));
			ribbon(9, (u, side) => {
				// The widest part is below the middle. A shallow channel opens
				// into a flatter, twisting blade before the tip falls away.
				const width = halfWidth * Math.sin(Math.PI * u ** 0.76) ** 0.83;
				const turn = roll + 0.54 * u * Math.sin(seed + 0.8);
				const edge = side * width;
				const along = sweep * u + 0.18 * u * u;
				const bow = 0.24 * Math.sin(Math.PI * u) - droop * u ** 1.7;
				return [
					x + sign * (span * u - sweep * edge * 0.54),
					y + span * (bow + along * (lift - 2 * sag * t) / length * 0.50)
						+ edge * Math.sin(turn) + side * side * width * (0.13 - 0.21 * u),
					z + span * along + edge * Math.cos(turn),
				];
			});
		}
	}
	return geometry();
}

export function placeParlourPlants(
	{ scene, surface, mat, dark, timber, box, furniture }: SceneWorkshop,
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
	// Porous, unglazed clay darkens in a shallow band above the saucer.
	const firedClay = surface(240, 160, (ctx, width, height) => {
		const body = ctx.createLinearGradient(0, 0, 0, height);
		body.addColorStop(0, '#b87e62');
		body.addColorStop(0.65, '#b27759');
		body.addColorStop(0.88, '#985f48');
		body.addColorStop(1, '#855946');
		ctx.fillStyle = body;
		ctx.fillRect(0, 0, width, height);
		for (let i = 0; i < 1600; i++) {
			const px = i * 0.6180339887 % 1, py = i * 0.7548776662 % 1;
			ctx.fillStyle = i % 3 ? 'rgba(90,52,33,.10)' : 'rgba(246,213,164,.16)';
			ctx.fillRect(px * width, py * height, 0.7 + (i % 5) * 0.35, 0.9);
		}
	}).texture;
	glaze.userData.finish='ceramic';
	const terracotta = mat(0xffffff, { map: firedClay, roughness: 0.91 });
	const creamware = mat(0xe8e4d4, { roughness: 0.24 });
	const brownGlaze = mat(0x955c43, { roughness: 0.31 });
	const cobalt = mat(0x365783, { roughness: 0.25 });
	const compost = surface(256, 256, (c, w, h) => {
		c.fillStyle = '#493628';
		c.fillRect(0, 0, w, h);
		let state = 127;
		const random = () => {
			state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
			return state / 4294967296;
		};
		const clods = ['#33271c', '#4c3927', '#53402b', '#3c3024', '#5b4631'];
		// Humus collects in dark patches around the stalks. Shells of bark
		// and fine fibres sit on a mottled bed of different-sized aggregates.
		for (let i = 0; i < 940; i++) {
			const x = random() * w, y = random() * h;
			const r = 0.6 + 16 * random() ** 3;
			const tone = clods[Math.floor(random() * clods.length)]!;
			const patch = c.createRadialGradient(x - 0.18*r, y - 0.2*r, 0, x, y, r);
			patch.addColorStop(0, tone);
			patch.addColorStop(1, tone + '00');
			c.fillStyle = patch;
			c.fillRect(x-r, y-r, 2*r, 2*r);
		}
		for (let i = 0; i < 430; i++) {
			const x = random() * w, y = random() * h, r = 0.7 + 5 * random() ** 2;
			c.save(); c.translate(x, y); c.rotate(random() * Math.PI);
			c.fillStyle = i % 9 === 0 ? '#796347' : i % 3 === 0 ? '#5d4834' : '#34291f';
			c.beginPath(); c.moveTo(-r, 0); c.lineTo(-r * 0.28, -r * 0.43);
			c.lineTo(r, -r * 0.26); c.lineTo(r * 0.45, r * 0.38); c.closePath(); c.fill();
			c.restore();
		}
	}).texture;
	const soil = new T.MeshStandardMaterial({ roughness: 1, map: compost, vertexColors: true });
	const stems = mat(0x66733e);
	const blade = surface(96, 256, (c, w, h) => {
		const fold = c.createLinearGradient(0, 0, w, 0);
		fold.addColorStop(0, '#c0c8a0');
		fold.addColorStop(0.46, '#d6dec1');
		fold.addColorStop(0.50, '#e4e6bf');
		fold.addColorStop(0.54, '#d0d7b7');
		fold.addColorStop(1, '#c4cfad');
		c.fillStyle = fold;
		c.fillRect(0, 0, w, h);
		c.strokeStyle = 'rgba(114, 133, 88, 0.40)';
		c.lineWidth = 0.9;
		for (const side of [-1, 1]) {
			for (let i = 1; i <= 8; i++) {
				const offset = side * i * w / 18;
				c.beginPath();
				c.moveTo(w / 2 + offset, h);
				c.bezierCurveTo(w / 2 + offset * 0.86, h * 0.65,
					w / 2 + offset * 1.08, h * 0.25, w / 2 + offset * 0.81, 0);
				c.stroke();
			}
		}
	}).texture;
	const greens = [0x809558, 0x738f53, 0x68834d, 0x607e4b, 0x627b4a].map(color => {
		const material = mat(color, { map: blade, side: T.DoubleSide, roughness: 0.66 });
		material.userData.finish='foliage';
		// Light crossing a thin lamina picks up its pigment. Use the incident
		// light at the leaf, including shadow attenuation, in the existing pass.
		material.onBeforeCompile = shader => {
			shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>',
				T.ShaderChunk.lights_physical_pars_fragment.replace('vec3 irradiance = dotNL * directLight.color;', `
					float backLight = max(0.0, -dot(geometryNormal, directLight.direction));
					reflectedLight.directDiffuse += backLight * directLight.color
						* BRDF_Lambert(material.diffuseColor) * vec3(0.30, 0.43, 0.19);
					vec3 irradiance = dotNL * directLight.color;`));
		};
		return material;
	});
	const leafSkin = surface(160, 320, (c, w, h) => {
		const rib = c.createLinearGradient(0, 0, w, 0);
		for (const [at, tint] of [[0,'#93a278'],[0.19,'#adb68c'],[0.45,'#bec597'],
			[0.488,'#8f9e73'],[0.50,'#dadeac'],[0.517,'#a2b080'],[0.83,'#bcc399'],[1,'#9ba783']] as const)
			rib.addColorStop(at, tint);
		c.fillStyle = rib; c.fillRect(0, 0, w, h);
		for (const side of [-1, 1]) {
			for (let i = 1; i < 26; i++) {
				const u = i / 26, sweep = 0.055 * Math.sin(i * 1.9);
				const x = (0.5 + side * u * 0.487) * w;
				c.beginPath(); c.moveTo(x - side * w * 0.12 * u, h);
				c.bezierCurveTo(x - side * 0.03*w, 0.8*h, x + sweep*w, 0.38*h, x, 0);
				c.lineWidth = i % 4 === 0 ? 1.45 : 0.7;
				c.strokeStyle = i % 4 === 0 ? 'rgba(79,98,59,.58)' : 'rgba(235,239,181,.46)';
				c.stroke();
			}
		}
	}).texture;
	const leafGreens = [0x5e754b,0x546c42,0x677e4f,0x465f3c].map(color => {
		return new T.MeshPhysicalMaterial({ color, map: leafSkin, bumpMap: leafSkin, bumpScale: 0.0004,
			side: T.DoubleSide, roughness: 0.77, ior: 1.33, specularIntensity: 0.16 });
	});
	for(const leaf of leafGreens) leaf.userData.finish='foliage';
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
			material === dark ? 40 : 88
		);
		if (material === dark) {
			const pos = g.getAttribute('position'), uv = g.getAttribute('uv');
			const topBoard = profile[0]![0] === 0;
			for (let i = 0; i < pos.count; i++) {
				const along = topBoard ? pos.getX(i) : pos.getY(i);
				const across = topBoard ? pos.getZ(i) : pos.getX(i) + pos.getZ(i) * 0.32;
				uv.setXY(i, x * 0.17 + along * 0.65, z * 0.21 + across * 0.7);
			}
		}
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
		const tableRadius = library ? 0.435 / 2 : 0.255;
		if (library) {
			// A pegged oak jardinière stand. The shelf braces the four stiles
			// against racking under a heavy, freshly watered pot.
			const oak = timber.clone();
			oak.color.setHex(0xd8c39a);
			const width = tableRadius * 2;
			for (const side of [-1, 1]) {
				for (const cross of [-1, 1]) {
					const lx = x + side * 0.166, lz = z + cross * 0.166;
					box(oak, lx, (top - 0.029) / 2, lz, 0.036, top - 0.029, 0.036);
					for (const y of [0.19, top - 0.066]) {
						const pin = new T.Mesh(new T.CylinderGeometry(0.005, 0.005, 0.039, 12), dark);
						pin.rotation.x = Math.PI / 2;
						pin.position.set(lx, y, lz);
						scene.add(pin);
					}
				}
				for (const y of [0.19, top - 0.065]) {
					const height = y === 0.19 ? 0.032 : 0.07;
					box(oak, x, y, z + side * 0.166, 0.303, height, 0.021);
					box(oak, x + side * 0.166, y, z, 0.021, height, 0.303);
				}
			}
			for (let slat = -2; slat <= 2; slat++)
				box(oak, x + slat * 0.06, 0.209, z, 0.051, 0.014, 0.341);
			// Plank ends overhang the apron and four through posts.
			for (const side of [-1, 1])
				box(oak, x + side * width / 4, top - 0.0145, z, width / 2 - 0.0008, 0.029, width);
		} else {
			// A tilt-top tripod silhouette: one turned pillar, a block under
			// the top and three swept, dovetailed bracket feet.
			turned([[0, top - 0.032], [0.235, top - 0.032], [0.249, top - 0.029],
				[0.258, top - 0.021], [0.259, top - 0.016], [0.255, top - 0.013],
				[0.26, top - 0.008], [0.258, top - 0.003], [tableRadius, top], [0, top]],
				dark, x, 0, z);
			box(dark, x, top - 0.046, z, 0.24, 0.028, 0.157);
			turned([[0.032, 0.073], [0.049, 0.078], [0.057, 0.09], [0.059, 0.145],
				[0.055, 0.163], [0.05, 0.17], [0.055, 0.176], [0.054, 0.183],
				[0.042, 0.19], [0.036, 0.207], [0.041, 0.23], [0.057, 0.259],
				[0.062, 0.277], [0.062, 0.294], [0.056, 0.312], [0.041, 0.34],
				[0.031, 0.372], [0.027, 0.416], [0.027, 0.445], [0.032, 0.478],
				[0.042, 0.493], [0.048, 0.497], [0.048, 0.505], [0.041, 0.51],
				[0.044, 0.524], [0.06, 0.538], [0.069, top - 0.059]], dark, x, 0, z);
			const bracket = new T.Shape();
			bracket.moveTo(0.04, 0.153);
			bracket.bezierCurveTo(0.094, 0.148, 0.136, 0.075, 0.209, 0.058);
			bracket.bezierCurveTo(0.239, 0.053, 0.251, 0.032, 0.248, 0.004);
			bracket.lineTo(0.207, 0.004);
			bracket.bezierCurveTo(0.207, 0.04, 0.171, 0.052, 0.146, 0.062);
			bracket.bezierCurveTo(0.106, 0.081, 0.072, 0.086, 0.04, 0.086);
			bracket.closePath();
			const foot = new T.ExtrudeGeometry(bracket, { depth: 0.035, bevelThickness: 0.003,
				bevelSize: 0.003, bevelSegments: 3, curveSegments: 16 });
			foot.translate(0, 0, -0.0175);
			for (let j = 0; j < 3; j++) {
				const mesh = new T.Mesh(foot, dark);
				mesh.position.set(x, 0, z);
				mesh.rotation.y = j * Math.PI * 2 / 3 + 0.22;
				scene.add(mesh);
			}
		}
		// The glazed dish catches water through the hole in the pot. Three
		// raised pads leave the centre free to drain after a watering.
		const dishRadius = library ? 0.197 : 0.179;
		const footRadius = dishRadius - 0.031, lipHeight = 0.034;
		// Diffuse contact under the foot, and a wider penumbra on the room
		// side of the raised lip. Clip the footprint to the receiving wood.
		const footprint = surface(192, 192, (ctx, width, height) => {
			ctx.translate(width / 2, height / 2);
			ctx.scale(width / (2 * tableRadius), height / (2 * tableRadius));
			ctx.beginPath();
			if (library) {
				for (const side of [-1, 1])
					ctx.rect(side < 0 ? -tableRadius + 0.002 : 0.001, -tableRadius + 0.002,
						tableRadius - 0.003, 2 * tableRadius - 0.004);
			} else ctx.arc(0, 0, tableRadius - 0.001, 0, 2 * Math.PI);
			ctx.clip();
			const shadow = (dx: number, dz: number, inner: number, outer: number, opacity: number) => {
				const falloff = ctx.createRadialGradient(dx, dz, inner, dx, dz, outer);
				falloff.addColorStop(0, `rgba(0,0,0,${opacity})`);
				falloff.addColorStop(0.48, `rgba(0,0,0,${opacity * 0.54})`);
				falloff.addColorStop(1, 'rgba(0,0,0,0)');
				ctx.fillStyle = falloff;
				ctx.fillRect(-tableRadius, -tableRadius, 2 * tableRadius, 2 * tableRadius);
			};
			shadow(-lipHeight * 0.36, lipHeight * 0.63, footRadius, dishRadius + lipHeight * 1.65, 0.73);
			shadow(0, 0, footRadius, dishRadius + lipHeight * 0.35, 0.85);
		}).texture;
		// Depth-only passes also see this geometry. Bound it to the actual top.
		const topShape = library ? new T.PlaneGeometry(2 * tableRadius, 2 * tableRadius)
			: new T.CircleGeometry(tableRadius, 64);
		const penumbra = new T.Mesh(topShape,
			new T.MeshBasicMaterial({map: footprint, transparent: true, depthWrite: false}));
		penumbra.rotation.x = -Math.PI / 2;
		penumbra.position.set(x, top + 0.0003, z);
		scene.add(penumbra);
		const dishFloor = 0.009;
		const potBase = top + dishFloor + 0.009;
		const potFoot = library ? 0.116 : 0.115;
		const dishFinish = (library ? brownGlaze : creamware).clone();
		dishFinish.vertexColors = true;
		const dish = turned([
			[0, 0], [footRadius, 0], [dishRadius - 0.019, 0.004],
			[dishRadius, 0.028], [dishRadius, 0.033],
			[dishRadius - 0.005, lipHeight], [dishRadius - 0.009, 0.031],
			[dishRadius - 0.026, dishFloor], [potFoot + 0.022, dishFloor],
			[potFoot + 0.007, dishFloor], [potFoot, dishFloor], [0, dishFloor],
		], dishFinish, x, top, z);
		const points = dish.geometry.getAttribute('position');
		const occlusion: number[] = [];
		for (let j = 0; j < points.count; j++) {
			const y = points.getY(j), r = Math.hypot(points.getX(j), points.getZ(j));
			// The three drainage pads lift the pot only 9 mm above the dish.
			const shade = y < dishFloor - 0.001
				? 0.32 + 0.68 * T.MathUtils.smoothstep(r, footRadius, dishRadius)
				: 0.28 + 0.72 * T.MathUtils.smoothstep(r, potFoot, potFoot + 0.045);
			occlusion.push(shade, shade, shade);
		}
		dish.geometry.setAttribute('color', new T.Float32BufferAttribute(occlusion, 3));
		dish.name = library ? 'Glazed earthenware drip saucer' : 'Porcelain drip saucer';
		if (!library) {
			turned([[dishRadius + 0.0002, 0.029], [dishRadius + 0.0002, 0.031]],
				cobalt, x, top, z);
		}
		for (let j = 0; j < 3; j++) {
			const angle = j * 2 * Math.PI / 3;
			turned([[0.011, 0], [0.009, 0.009], [0, 0.009]],
				library ? brownGlaze : creamware,
				x + 0.09 * Math.cos(angle), top + dishFloor, z + 0.09 * Math.sin(angle));
		}
		turned(
			library ? [
				[0.009, 0.006], [0.009, 0], [potFoot, 0], [0.121, 0.012],
				[0.173, 0.151], [0.186, 0.155], [0.187, 0.181],
				[0.181, 0.188], [0.175, 0.184], [0.174, 0.16],
			] : [
				[0.009, 0.006],
				[0.009, 0],
				[potFoot, 0],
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
			potBase,
			z
		);
		// A shallow, irregular mound settles beneath the rim, leaving the
		// watering space open. The wall cuts diffuse light from its perimeter.
		const bed = new T.BufferGeometry();
		const bedPoints: number[] = [0, 0.009, 0], bedUV: number[] = [0.5, 0.5], bedIndex: number[] = [];
		const bedTint: number[] = [0.83,0.83,0.83];
		for (let ring = 1; ring <= 9; ring++) {
			const r = ring / 9;
			for (let j = 0; j < 48; j++) {
				const a = (j + (ring % 2) * 0.31) * Math.PI / 24, px = r*Math.cos(a), pz = r*Math.sin(a);
				const noise = Math.sin(j * 6.13 + ring * 12.93) * Math.cos(j * 2.31 - ring);
				const y = 0.009*(1-r*r) + 0.004*noise + 0.004*Math.sin(7*px - 2*pz);
				bedPoints.push(px*soilRadius, y, pz*soilRadius);
				bedUV.push(0.5 + 0.5*px, 0.5 + 0.5*pz);
				const tint = 0.95 - 0.31*r**5 + 0.08*noise;
				bedTint.push(tint,tint,tint);
				const k = 1 + (ring-1)*48+j, next = 1+(ring-1)*48+(j+1)%48;
				if (ring === 1) bedIndex.push(0,next,k);
				else bedIndex.push(k-48,next,k,next-48,next,k-48);
			}
		}
		bed.setAttribute('position', new T.Float32BufferAttribute(bedPoints,3));
		bed.setAttribute('uv', new T.Float32BufferAttribute(bedUV,2));
		bed.setAttribute('color', new T.Float32BufferAttribute(bedTint,3));
		bed.setIndex(bedIndex); bed.computeVertexNormals();
		const compostBed = new T.Mesh(bed, soil);
		compostBed.position.set(x, potBase + soilHeight, z);
		scene.add(compostBed);
		if (library) {
			for (let n = 0; n < 13; n++) {
				const phase = n * 2.4;
				const reach = 0.13 + 0.19 * (1 + Math.cos(n * 1.7)) / 2;
				const height = 0.32 + 0.24 * (1 + Math.sin(n * 2.1)) / 2;
				const leaf = new T.Mesh(
					aspidistraLeaf(height, reach, phase),
					leafGreens[n % leafGreens.length]
				);
				leaf.name = 'Aspidistra leaf';
				leaf.position.set(
					x + 0.07 * Math.cos(phase),
					potBase + soilHeight - 0.002,
					z + 0.07 * Math.sin(phase)
				);
				leaf.rotation.y = phase;
				scene.add(leaf);
				animateLeaf(leaf, phase, reach, i);
			}
			return;
		}
		for (let cane = 0; cane < 4; cane++) {
			const angle = cane * 2.4 + i,
				root = new T.Vector3(
					x + 0.051 * Math.cos(angle),
					potBase + soilHeight - 0.002,
					z + 0.051 * Math.sin(angle)
				);
			const crown = root
				.clone()
				.add(
					new T.Vector3(
						0.077 * Math.cos(angle),
						0.24 + 0.108 * cane,
						0.077 * Math.sin(angle)
					)
				);
			const stemLength = crown.distanceTo(root);
			const profile = [new T.Vector2(0.007, -stemLength / 2)];
			for (let node = 1; node <= 6; node++) {
				const h = stemLength * (node / 7 - 0.5);
				const r = 0.007 - 0.00022 * node;
				profile.push(new T.Vector2(r, h - 0.005), new T.Vector2(r + 0.0012, h),
					new T.Vector2(r, h + 0.0018));
			}
			profile.push(new T.Vector2(0.004, stemLength / 2), new T.Vector2(0, stemLength / 2));
			const stem = new T.Mesh(new T.LatheGeometry(profile, 8), stems);
			stem.position.copy(root).lerp(crown, 0.5);
			stem.quaternion.setFromUnitVectors(
				new T.Vector3(0, 1, 0),
				crown.clone().sub(root).normalize()
			);
			scene.add(stem);
			for (let f = 0; f < 5; f++) {
				const phase = angle + f * 2.399 + 0.16 * Math.sin(cane + 2 * f);
				const maturity = f / 4;
				const length = (0.29 + 0.105 * Math.sin(Math.PI * maturity) + 0.054 * maturity)
					* (1 + cane * 0.052 + 0.09 * Math.sin(phase * 1.7));
				const geometry = palmFrond(length, phase, maturity);
				const mesh = new T.Mesh(
					geometry,
					greens[f]
				);
				mesh.name = 'Parlour palm frond';
				mesh.position.copy(crown).lerp(root, maturity * 0.034 / stemLength);
				mesh.rotation.y = phase;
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
