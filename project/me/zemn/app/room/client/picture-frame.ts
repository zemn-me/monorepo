import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// Profile coordinates run from the sight edge out to the back edge of the rail.
// The mitres share corner positions; each rail's grain follows its own length.
export function pictureFrame(
	workshop: SceneWorkshop,
	mount: T.Group,
	w: number,
	h: number,
	breadth: number,
	floral: boolean
) {
	const oak = workshop.dark.clone();
	oak.color.setHex(0xb69a75);
	oak.roughness = 0.58;
	oak.bumpMap = oak.map;
	oak.bumpScale = 0.00055;
	const gold = workshop.mat(0xb29052, { metalness: 0.64, roughness: 0.43 });
	const rails = [
		[0, 0.019],
		[0.04, 0.024],
		[0.085, 0.025],
		[0.12, 0.021],
		[0.17, 0.023],
		[0.22, 0.026],
		[0.28, 0.025],
		[0.34, 0.02],
		[0.47, 0.015],
		[0.62, 0.014],
		[0.75, 0.017],
		[0.85, 0.024],
		[0.91, 0.028],
		[0.96, 0.028],
		[1, 0.025],
		[1, -0.033],
	] as const;
	const geo = new T.BufferGeometry(),
		pos: number[] = [],
		uv: number[] = [],
		woodFaces: number[] = [],
		giltFaces: number[] = [];
	const corners = [
		[-1, -1],
		[1, -1],
		[1, 1],
		[-1, 1],
	] as const;
	for (let side = 0; side < 4; side++) {
		const [ax, ay] = corners[side]!,
			[bx, by] = corners[(side + 1) % 4]!;
		const sections = 24;
		for (let k = 0; k < rails.length - 1; k++) {
			const indices = k < 3 || k === 12 ? giltFaces : woodFaces;
			const offset = pos.length / 3;
			for (let j = 0; j <= sections; j++) {
				const t = j / sections,
					sx = ax + (bx - ax) * t,
					sy = ay + (by - ay) * t;
				for (const [fraction, z] of [rails[k]!, rails[k + 1]!]) {
					const inset = breadth * fraction;
					const scallop = floral
						? 0.016 * Math.sin(t * Math.PI) ** 0.8 * fraction ** 3
						: 0;
					pos.push(
						sx * (w / 2 + inset) - (ax === bx ? sx * scallop : 0),
						sy * (h / 2 + inset) - (ay === by ? sy * scallop : 0),
						z
					);
					uv.push(
						t * (ay === by ? w : h) * 1.8 + side * 0.17,
						inset * 3 + side * 0.19
					);
				}
				if (j < sections) {
					const p = offset + 2 * j;
					indices.push(p, p + 1, p + 2, p + 1, p + 3, p + 2);
				}
			}
		}
	}
	geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
	geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
	geo.setIndex([...woodFaces, ...giltFaces]);
	geo.addGroup(0, woodFaces.length, 0);
	geo.addGroup(woodFaces.length, giltFaces.length, 1);
	geo.computeVertexNormals();
	mount.add(new T.Mesh(geo, [oak, gold]));
	if (floral) {
		// Bent leaves rise off the corner block and taper along both rails.
		const points: number[] = [],
			leafIndices: number[] = [];
		for (let j = 0; j <= 12; j++) {
			const t = j / 12,
				width =
					0.01 *
					Math.sin(Math.PI * t) ** 0.8 *
					(1 + 0.16 * Math.cos(t * 6 * Math.PI));
			for (const k of [-1, 0, 1])
				points.push(
					0.008 * t * t + k * width,
					0.039 * t,
					0.002 +
						Math.sin(Math.PI * t) * (0.009 - 0.006 * Math.abs(k))
				);
			if (j < 12)
				for (let k = 0; k < 2; k++) {
					const n = j * 3 + k;
					leafIndices.push(n, n + 1, n + 3, n + 1, n + 4, n + 3);
				}
		}
		const carving = new T.BufferGeometry();
		carving.setAttribute(
			'position',
			new T.Float32BufferAttribute(points, 3)
		);
		carving.setIndex(leafIndices);
		carving.computeVertexNormals();
		const carved = workshop.mat(0x603d27, {
			roughness: 0.59,
			side: T.DoubleSide,
		});
		const bud = new T.SphereGeometry(1, 16, 12);
		const leaves: T.Matrix4[] = [],
			veins: T.Matrix4[] = [],
			blocks: T.Matrix4[] = [],
			centres: T.Matrix4[] = [];
		for (const [sx, sy] of corners) {
			const x = sx * (w / 2 + breadth * 0.73),
				y = sy * (h / 2 + breadth * 0.73);
			const boss = new T.Mesh(bud, carved);
			boss.position.set(x, y, 0.028);
			boss.scale.set(0.03, 0.029, 0.009);
			boss.updateMatrix();
			blocks.push(boss.matrix);
			for (let j = 0; j < 8; j++) {
				const petal = new T.Mesh(carving, carved);
				petal.position.set(x, y, 0.036);
				petal.rotation.z = (j * Math.PI) / 4 + 0.19;
				petal.scale.set(0.81, 0.65, 1);
				petal.updateMatrix();
				leaves.push(petal.matrix);
			}
			const centre = new T.Mesh(bud, gold);
			centre.position.set(x, y, 0.042);
			centre.scale.set(0.005, 0.005, 0.0035);
			centre.updateMatrix();
			centres.push(centre.matrix);
			for (const [dx, dy] of [
				[-sx, 0],
				[0, -sy],
			] as const)
				for (let j = 0; j < 4; j++) {
					const sprig = new T.Mesh(carving, carved);
					sprig.position.set(
						x + dx * (0.009 + j * 0.013),
						y + dy * (0.009 + j * 0.013),
						0.028 - j * 0.0015
					);
					sprig.rotation.z =
						Math.atan2(-dx, dy) + (j % 2 ? 0.39 : -0.39);
					sprig.scale.set(0.95, 1 - j * 0.1, 1);
					sprig.updateMatrix();
					leaves.push(sprig.matrix);
					if (j === 1 || j === 3) {
						const vein = new T.Mesh(carving, gold);
						vein.position.copy(sprig.position);
						vein.position.z += 0.0028;
						vein.rotation.copy(sprig.rotation);
						vein.scale.set(0.17, 0.71 - j * 0.08, 1);
						vein.updateMatrix();
						veins.push(vein.matrix);
					}
				}
		}
		for (const [geometry, material, matrices] of [
			[carving, carved, leaves],
			[carving, gold, veins],
			[bud, carved, blocks],
			[bud, gold, centres],
		] as const) {
			const relief = new T.InstancedMesh(
				geometry,
				material,
				matrices.length
			);
			matrices.forEach((matrix, i) => relief.setMatrixAt(i, matrix));
			mount.add(relief);
		}
	}
	const glass = new T.Mesh(
		new T.PlaneGeometry(w, h),
		new T.MeshPhysicalMaterial({
			color: 0xffffff,
			transparent: true,
			opacity: 0.038,
			roughness: 0.11,
			clearcoat: 1,
			depthWrite: false,
		})
	);
	glass.position.z = 0.018;
	mount.add(glass);
}
