import { seededRandom } from '#root/ts/math/random/seeded.js';
import { indexSurface, joinPlacedGeometry, type PlacedGeometry } from './rigid-parts.js';
import { paintedSurface } from './painted-surface.js';
import { recordFurniture } from './furniture-plates.js';
import { roomText } from './language.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const bindingColours = [
	'#584239',
	'#3e5043',
	'#334451',
	'#79523d',
	'#654049',
	'#8c7551',
];

// The study's shared exposure maps a one-candlepower source to this renderer intensity.
export const intensityPerCandlepower = 0.085;

export function createSceneWorkshop(
	scene: T.Scene,
	oak: T.Texture,
	plaster: T.Texture,
	hide: T.Texture,
	languages: readonly string[] = ['en-GB'],
	upholstery?: { normal: T.Texture; roughness: T.Texture }
) {
	const furniture = recordFurniture(scene);
	const uploadedPaint = new Set<T.CanvasTexture>();
	function surface(...args: Parameters<typeof paintedSurface>) {
		const result = paintedSurface(...args);
		const {texture} = result;
		texture.onUpdate = () => { uploadedPaint.add(texture); };
		texture.addEventListener('dispose', () => { uploadedPaint.delete(texture); });
		return result;
	}
	function releasePaintedTextures() {
		// Resizing the canvas later disposes its GPU storage. Detach the old
		// renderer's disposal listener while its context is still lost.
		for (const texture of uploadedPaint) texture.dispose();
	}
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
	const green = mat(0xffffff, { map: plaster, roughness: 0.95 }),
		panelGreen = mat(0x516859),
		cream = mat(0xe5dac3),
		paper = mat(0xf3e4c3);
	// Carry the same painted surface over every masonry section around an opening.
	green.onBeforeCompile = shader => {
		shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
#include <uv_vertex>
#ifdef USE_MAP
vec4 plasterPoint = vec4(position, 1.0);
#ifdef USE_INSTANCING
	plasterPoint = instanceMatrix * plasterPoint;
#endif
plasterPoint = modelMatrix * plasterPoint;
vMapUv = (abs(normal.y) > 0.5 ? plasterPoint.xz :
          vec2(plasterPoint.x + plasterPoint.z, plasterPoint.y)) / 2.4;
#endif
`);
	};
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
	// Every individual furniture board samples a fresh area of veneer.
	let boardIndex = 0;
	function boardGeometry(w: number, h: number, d: number, alongScale = 0.65, acrossScale = 0.70) {
		const sizes = [w, h, d], radius = Math.min(0.0025, 0.09 * Math.min(w, h, d));
		const geometry = new RoundedBoxGeometry(w, h, d, 1, radius);
		const uv = geometry.getAttribute('uv'), pos = geometry.getAttribute('position');
		boardIndex++;
		const off = (boardIndex * 0.381966) % 1, offsetY = (boardIndex * 0.618034) % 1;
		// RoundedBoxGeometry supplies distinct groups for the six faces. Cut
		// each face from the board in metres, including its eased arrises.
		for (const group of geometry.groups) {
			const face = Math.floor((group.materialIndex ?? 0) / 2);
			const [along, across] = [0, 1, 2].filter(axis => axis !== face)
				.sort((a, b) => sizes[b]! - sizes[a]!);
			for (let i = group.start; i < group.start + group.count; i++) {
				uv.setXY(i, off + pos.getComponent(i, along!) * alongScale,
					offsetY + pos.getComponent(i, across!) * acrossScale);
			}
		}
		geometry.scale(1 / w, 1 / h, 1 / d);
		indexSurface(geometry);
		return geometry;
	}
	// Alternate cuts in static runs so neighbouring slats have different
	// grain while repeated boards can still be submitted as instances.
	const stock = new Map<string, { cuts: T.BufferGeometry[]; next: number }>();
	function staticBoard(w: number, h: number, d: number) {
		const key = [w, h, d].join(',');
		let size = stock.get(key);
		if (!size) {
			size = { cuts: [], next: 0 };
			stock.set(key, size);
		}
		const cut = size.cuts[size.next] ??= boardGeometry(w, h, d);
		size.next = (size.next + 1) % 3;
		return cut;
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
				m.map === oak ? staticBoard(w, h, d) : cube,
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
	function mesh<G extends T.BufferGeometry, M extends T.Material>(
		geo: G,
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
	const rand = seededRandom(211);
	function finishStaticMeshes() {
		// Static repeated meshes share draw calls, including book bindings and mouldings.
		const singleBoards = new Map<T.Material, PlacedGeometry[]>();
		for (const [geo, materials] of batches)
			for (const [m, matrices] of materials) {
				if (geo instanceof RoundedBoxGeometry && matrices.length === 1) {
					let boards = singleBoards.get(m);
					if (!boards) singleBoards.set(m, boards = []);
					boards.push({geometry:geo, matrix:matrices[0]!});
					continue;
				}
				const inst = new T.InstancedMesh(geo, m, matrices.length);
				matrices.forEach((matrix, i) => inst.setMatrixAt(i, matrix));
				scene.add(inst);
			}
		for (const [finish, boards] of singleBoards) {
			const joined = boards.length > 1 && joinPlacedGeometry(boards);
			if (joined) {
				scene.add(new T.Mesh(joined,finish));
				continue;
			}
			for (const board of boards) {
				const mesh = new T.InstancedMesh(board.geometry,finish,1);
				mesh.setMatrixAt(0,board.matrix);
				scene.add(mesh);
			}
		}
		stock.clear();
		batches.clear();
		scene.traverse(o => {
			if (o instanceof T.Mesh && !o.userData.emitsLight) {
				o.castShadow = o.userData.castsShadow !== false;
				o.receiveShadow = true;
			}
		});
	}
	return {
		furniture,
		hide,
		upholstery,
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
		releasePaintedTextures,
		picture,
		rand,
		finishStaticMeshes,
	};
}

export type SceneWorkshop = ReturnType<typeof createSceneWorkshop>;
