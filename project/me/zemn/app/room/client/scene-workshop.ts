import { recordFurniture } from './furniture-plates.js';
import { roomText } from './language.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';

const bindingColours = [
	'#584239',
	'#3e5043',
	'#334451',
	'#79523d',
	'#654049',
	'#8c7551',
];

export function createSceneWorkshop(
	scene: T.Scene,
	oak: T.Texture,
	plaster: T.Texture,
	hide: T.Texture,
	languages: readonly string[] = ['en-GB']
) {
	const furniture = recordFurniture(scene);
	const mat = (
		color: T.ColorRepresentation,
		params: T.MeshStandardMaterialParameters = {}
	) => new T.MeshStandardMaterial({ color, roughness: 0.72, ...params });
	const cloth = bindingColours.map(colour =>
		soundsLike(mat(colour), 'fabric')
	);
	const timber = mat(0xf3e2d0, { map: oak, roughness: 0.51 }),
		dark = mat(0xcfc1b3, { map: oak, roughness: 0.46 }),
		trim = mat(0xdfc7ac, { map: oak, roughness: 0.42 });
	for (const tex of [plaster, hide]) {
		tex.colorSpace = T.SRGBColorSpace;
		tex.wrapS = tex.wrapT = T.RepeatWrapping;
		tex.anisotropy = 8;
	}
	plaster.repeat.set(2, 1);
	const green = mat(0xffffff, { map: plaster, roughness: 0.95 }),
		panelGreen = mat(0x516859),
		cream = mat(0xe5dac3),
		paper = mat(0xf3e4c3);
	const brass = mat(0xc5a15f, { metalness: 0.78, roughness: 0.26 }),
		black = mat(0x302c25),
		leather = mat(0x853e28, { roughness: 0.49 });
	for (const m of [timber, dark, trim, panelGreen]) soundsLike(m, 'wood');
	for (const m of [green, cream]) soundsLike(m, 'plaster');
	soundsLike(brass, 'metal');
	soundsLike(leather, 'leather');
	soundsLike(paper, 'paper');
	const cube = new T.BoxGeometry(),
		sphere = new T.SphereGeometry(1, 32, 24),
		cylinder = new T.CylinderGeometry(1, 1, 1, 40);
	const batches = new Map<T.BufferGeometry, Map<T.Material, T.Matrix4[]>>(),
		transform = new T.Object3D();
	function solid(
		geo: T.BufferGeometry,
		m: T.MeshStandardMaterial,
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		d: number,
		rx = 0,
		ry = 0,
		rz = 0
	) {
		transform.position.set(x, y, z);
		transform.scale.set(w, h, d);
		transform.rotation.set(rx, ry, rz);
		transform.updateMatrix();
		furniture.add(geo, m, transform.matrix);
		if (!batches.has(geo)) batches.set(geo, new Map());
		const group = batches.get(geo)!;
		if (!group.has(m)) group.set(m, []);
		group.get(m)!.push(transform.matrix.clone());
	}
	// Cut faces from different parts of the veneer and run the grain along the board.
	let boardIndex = 0;
	function boardGeometry(w: number, h: number, d: number) {
		const geometry = cube.clone(),
			uv = geometry.getAttribute('uv'),
			pos = geometry.getAttribute('position');
		const sizes = [w, h, d],
			off = (++boardIndex * 0.381966) % 1,
			offsetY = (boardIndex * 0.618034) % 1;
		for (let i = 0; i < pos.count; i++) {
			const face = Math.floor(i / 8),
				axes = [0, 1, 2]
					.filter(a => a !== face)
					.sort((a, b) => sizes[b]! - sizes[a]!);
			const xyz = [pos.getX(i) * w, pos.getY(i) * h, pos.getZ(i) * d];
			uv.setXY(
				i,
				off + xyz[axes[0]!]! * 0.65,
				offsetY + xyz[axes[1]!]! * 0.7
			);
		}
		return geometry;
	}
	const box = (
			m: T.MeshStandardMaterial,
			x: number,
			y: number,
			z: number,
			w: number,
			h: number,
			d: number,
			...angles: number[]
		) =>
			solid(
				m.map === oak ? boardGeometry(w, h, d) : cube,
				m,
				x,
				y,
				z,
				w,
				h,
				d,
				...angles
			),
		ball = (
			m: T.MeshStandardMaterial,
			x: number,
			y: number,
			z: number,
			w: number,
			h: number,
			d: number
		) => solid(sphere, m, x, y, z, w, h, d),
		disc = (
			m: T.MeshStandardMaterial,
			x: number,
			y: number,
			z: number,
			r: number,
			h: number
		) => solid(cylinder, m, x, y, z, r, h, r);
	function mesh<M extends T.Material>(
		geo: T.BufferGeometry,
		m: M,
		x: number,
		y: number,
		z: number
	) {
		const o = new T.Mesh(geo, m);
		o.position.set(x, y, z);
		scene.add(o);
		return o;
	}
	function torus(
		x: number,
		y: number,
		z: number,
		r: number,
		tube: number,
		rx: number,
		ry: number,
		rz: number,
		m = brass
	) {
		const o = mesh(new T.TorusGeometry(r, tube, 12, 144), m, x, y, z);
		o.rotation.set(rx, ry, rz);
		return o;
	}
	function surface(
		w: number,
		h: number,
		paint: (
			ctx: CanvasRenderingContext2D,
			width: number,
			height: number
		) => void,
		pixelScale = 1
	) {
		const c = document.createElement('canvas');
		c.width = Math.round(w * pixelScale);
		c.height = Math.round(h * pixelScale);
		const ctx = c.getContext('2d');
		if (!ctx) throw new Error('Canvas 2D is unavailable');
		ctx.scale(c.width / w, c.height / h);
		paint(ctx, w, h);
		const texture = new T.CanvasTexture(c);
		texture.colorSpace = T.SRGBColorSpace;
		texture.anisotropy = 8;
		return { ctx, texture };
	}
	function picture(
		x: number,
		y: number,
		z: number,
		w: number,
		h: number,
		texture: T.Texture,
		angle = 0
	) {
		const o = mesh(
			new T.PlaneGeometry(w, h),
			mat(0xffffff, { map: texture }),
			x,
			y,
			z
		);
		o.rotation.x = angle;
		return o;
	}
	let seed = 211;
	function rand() {
		seed = (16807 * seed) % 2147483647;
		return seed / 2147483647;
	}
	function finishStaticMeshes() {
		// Static repeated meshes share draw calls, including book bindings and mouldings.
		for (const [geo, materials] of batches)
			for (const [m, matrices] of materials) {
				const inst = new T.InstancedMesh(geo, m, matrices.length);
				matrices.forEach((matrix, i) => inst.setMatrixAt(i, matrix));
				scene.add(inst);
			}
		scene.traverse(o => {
			if (o instanceof T.Mesh && !o.userData.emitsLight) {
				o.castShadow = true;
				o.receiveShadow = true;
			}
		});
	}
	return {
		furniture,
		hide,
		text: roomText(languages),
		languages,
		cloth,
		bindingColours,
		scene,
		mat,
		timber,
		dark,
		trim,
		green,
		panelGreen,
		cream,
		paper,
		brass,
		black,
		leather,
		cube,
		sphere,
		cylinder,
		solid,
		boardGeometry,
		box,
		ball,
		disc,
		mesh,
		torus,
		surface,
		picture,
		rand,
		finishStaticMeshes,
	};
}

export type SceneWorkshop = ReturnType<typeof createSceneWorkshop>;
