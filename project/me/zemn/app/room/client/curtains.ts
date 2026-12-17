import { shell, studyWindows, windowHead } from './room-dimensions.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function hangCurtains(workshop: SceneWorkshop, targets: T.Object3D[], keyboardHost?: HTMLElement) {
	const { mat, dark, brass, cylinder, cube, sphere, surface } = workshop;
	// The rods project far enough to let the hanging cloth clear the sill noses.
	const poleY = windowHead + 0.102, poleZ = 0.358, heading = poleY - 0.044;
	const ring = new T.TorusGeometry(0.029, 0.0035, 8, 32);
	const fabric = surface(384, 896, (c, w, h) => {
		c.fillStyle = '#ae7957';
		c.fillRect(0, 0, w, h);
		// Small sprigs woven into the ground rather than printed as a contrasting border.
		c.strokeStyle = 'rgba(92,48,35,0.24)';
		c.fillStyle = 'rgba(224,179,121,0.19)';
		c.lineWidth = 1.1;
		for (let row = -1; row < 25; row++) {
			for (let col = -1; col < 11; col++) {
				const x = 40 * col + (row % 2) * 20,
					y = row * 38;
				c.beginPath();
				c.moveTo(x - 4, y + 9);
				c.quadraticCurveTo(x + 5, y + 1, x + 1, y - 10);
				c.stroke();
				for (const [dx, dy, angle] of [
					[-2, 2, 0.48],
					[4, -3, -0.58],
					[-1, -8, 0.68],
				] as const) {
					c.beginPath();
					c.ellipse(x + dx, y + dy, 4, 1.6, angle, 0, Math.PI * 2);
					c.fill();
				}
			}
		}
		for (let x = 0; x < w; x += 2) {
			c.fillStyle =
				x % 6 ? 'rgba(255,236,203,.045)' : 'rgba(62,35,24,.07)';
			c.fillRect(x, 0, 1, h);
		}
		for (let y = 0; y < h; y += 3) {
			c.fillStyle = 'rgba(68,34,23,.055)';
			c.fillRect(0, y, w, 1);
		}
		c.fillStyle = 'rgba(83,48,34,.25)';
		for (const y of [17, 19, h - 23]) c.fillRect(0, y, w, 1);
		for (const x of [4, w - 5]) c.fillRect(x, 0, 1, h);
	}).texture;
	const curtain = mat(0xffffff, {
		map: fabric,
		vertexColors: true,
		side: T.DoubleSide,
		roughness: 0.98,
	});
	soundsLike(curtain, 'drapery');
	const sweptCloth: T.Box3[] = [];
	const switches = keyboardHost?.ownerDocument.createElement('div');
	if (switches) {
		switches.dataset.curtainControls = '';
		keyboardHost!.append(switches);
	}
	const windows = studyWindows.map(window => {
		let closed = false, travel = 0;
		const button = switches?.ownerDocument.createElement('button');
		function toggle() {
			closed = !closed;
			button?.setAttribute('aria-pressed', String(closed));
		}
		if (button) {
			button.type = 'button';
			button.textContent = workshop.text(window.wall === 'south' ? 'South window curtains' : 'West window curtains');
			button.setAttribute('aria-pressed', 'false');
			button.addEventListener('click', toggle);
			switches!.append(button);
		}
		const panels: T.Mesh[] = [];
		const slides: { ring: T.Group; parked: number; drawn: number }[] = [];
		const across = window.wall === 'south';
		const leftSpace = across ? window.x - shell.east : window.z - shell.south;
		const rightSpace = across ? shell.west - window.x : shell.north - window.z;
		const poleLeft = -Math.min(window.width / 2 + 0.22, leftSpace - 0.12);
		const poleRight = Math.min(window.width / 2 + 0.22, rightSpace - 0.12);
		const frame = new T.Object3D();
		frame.position.set(window.x, 0, window.z);
		frame.rotation.y = window.yaw;
		frame.updateMatrix();
		const part = new T.Object3D();
		const gather = window.wall === 'west' ? 0.022 : 0;
		function solid(geo: T.BufferGeometry, material: T.MeshStandardMaterial, x: number,
			y: number, z: number, w: number, h: number, d: number, rx = 0, ry = 0, rz = 0) {
			part.position.set(x, y, z).applyMatrix4(frame.matrix);
			part.rotation.set(rx, ry, rz);
			part.quaternion.premultiply(frame.quaternion);
			workshop.solid(geo, material, part.position.x, part.position.y, part.position.z,
				w, h, d, part.rotation.x, part.rotation.y, part.rotation.z);
		}
		// Park the front pair over the edges of the glazing, leaving the wall beside it for furniture.
		const endSpace = across ? 0.19 : 0.078;
		const hem = 0.024;
		for (const [outer, side, width] of [
			[poleLeft + endSpace, 1, 0.26 + gather],
			[poleRight - endSpace, -1, 0.245 - gather],
		] as const) {
			const pleats = 5;
			const geometry = new T.PlaneGeometry(1, 1, 104, 44);
			const positions = geometry.getAttribute('position'),
				uv = geometry.getAttribute('uv');
			const drawn = geometry.clone();
			const extended = drawn.getAttribute('position');
			const colours = new Float32Array(positions.count * 3);
			for (let i = 0; i < positions.count; i++) {
				const u = side > 0 ? uv.getX(i) : 1 - uv.getX(i),
					drop = 1 - uv.getY(i);
				// At the heading each pinch hangs from a ring. Further down, neighbouring
				// pleats fall into broad rolls; the doubled hem spreads and weighs them down.
				const release = Math.sin((drop * Math.PI) / 2);
				const wave = Math.PI * 2 * pleats * u;
				const phase =
					wave +
					release *
						(1.2 * Math.sin(5 * u + side + 2 * drop) +
							0.55 * Math.sin(13 * u - 3 * drop));
				const pinch = (1 - Math.cos(phase)) / 2;
				const roll =
					(1 -
						Math.cos(
							Math.PI *
								2 *
								(2.65 * u +
									0.17 * Math.sin(4 * u + side + 1.7 * drop) +
									0.07 * side)
						)) /
					2;
				const prominence = 0.5 + 0.5 * Math.sin(12 * u + side);
				const narrow = (1 - 0.84 * release) * pinch;
				const broad = release * (0.52 + 0.48 * prominence) * roll;
				const fold = narrow + broad;
				const hemTurn = Math.exp(-(((1 - drop) / 0.026) ** 2));
				const z =
					poleZ -
					0.016 +
					0.097 * narrow +
					0.066 * broad +
					0.004 * hemTurn +
					0.005 * release * Math.sin(9 * u + side);
				const bias = Math.sin(Math.PI * drop);
				const lead = side > 0 ? 0.067 : 0.041;
				const x =
					outer +
					side *
						(u * (width + (side > 0 ? 0.065 : 0.058) * drop) -
							lead * bias * (0.3 + 0.7 * u) +
							0.022 * release * Math.sin(7 * u + 2.5 * drop + side));
				const sag = (0.011 * (1 - Math.cos(wave))) / 2;
				const y =
					heading +
					drop * (hem - heading) -
					sag * (1 - drop) ** 5 +
					drop ** 3 * (0.006 * Math.sin(8 * u + side) + 0.004 * roll);
				positions.setXYZ(i, x, y, z);
				// The outside edge stays put. The leading edges meet along the
				// drop; folds retain a shallow relief when the fabric is spread.
				extended.setXYZ(i, outer * (1 - u), y,
					poleZ - 0.016 + (1 - 0.58 * release) * pinch * 0.036);
				// Ambient occlusion between the compressed folds; direct light still
				// follows the cloth normals as the weather and room lighting change.
				const shade = 0.69 + 0.31 * Math.min(1, fold);
				colours.set([shade, shade, shade], i * 3);
			}
			geometry.setAttribute('color', new T.BufferAttribute(colours, 3));
			geometry.computeVertexNormals();
			geometry.applyMatrix4(frame.matrix);
			drawn.computeVertexNormals();
			drawn.applyMatrix4(frame.matrix);
			geometry.morphAttributes.position = [extended];
			geometry.morphAttributes.normal = [drawn.getAttribute('normal') as T.BufferAttribute];
			// Absolute morph bounds enclose both the parked and drawn cloth.
			geometry.computeBoundingBox();
			sweptCloth.push(geometry.boundingBox!.clone().expandByScalar(0.12));
			const panel = workshop.mesh(geometry, curtain, 0, 0, 0);
			panel.name = 'Drawn window curtain';
			panel.castShadow = panel.receiveShadow = true;
			panel.userData.toggleCurtain = toggle;
			panels.push(panel);
			targets.push(panel);
			for (let i = 0; i <= pleats; i++) {
				const parked = outer + side * width * i / pleats;
				const carrier = new T.Group();
				carrier.position.set(parked, poleY, poleZ).applyMatrix4(frame.matrix);
				carrier.quaternion.copy(frame.quaternion);
				const loop = new T.Mesh(ring, brass);
				loop.rotation.y = Math.PI / 2;
				const hook = new T.Mesh(cube, brass);
				hook.position.set(0, -0.036, -0.009);
				hook.scale.set(0.004, 0.023, 0.004);
				hook.rotation.x = Math.PI / 4;
				carrier.add(loop, hook);
				workshop.scene.add(carrier);
				slides.push({ ring: carrier, parked, drawn: outer * (1 - i / pleats) - side * 0.006 * i / pleats });
			}
		}
		solid(
			cylinder,
			dark,
			(poleLeft + poleRight) / 2,
			poleY,
			poleZ,
			0.021,
			poleRight - poleLeft,
			0.021,
			0,
			0,
			Math.PI / 2
		);
		for (const [x, side] of [
			[poleLeft, -1],
			[poleRight, 1],
		] as const) {
			solid(
				cylinder,
				brass,
				x,
				poleY,
				poleZ,
				0.024,
				0.021,
				0.024,
				0,
				0,
				Math.PI / 2
			);
			solid(sphere, dark, x + side * 0.032, poleY, poleZ, 0.032, 0.038, 0.038);
		}
		for (const bracketX of [poleLeft + 0.048, poleRight - 0.048]) {
			solid(cylinder, brass, bracketX, poleY - 0.044, poleZ, 0.009, 0.056, 0.009);
			solid(
				cylinder,
				brass,
				bracketX,
				poleY - 0.068,
				0.013,
				0.035,
				0.018,
				0.035,
				Math.PI / 2
			);
			solid(
				cylinder,
				brass,
				bracketX,
				poleY - 0.068,
				(poleZ + 0.01) / 2,
				0.009,
				poleZ - 0.01,
				0.009,
				Math.PI / 2
			);
		}
		return (dt: number) => {
			const next = T.MathUtils.clamp(travel + (closed ? dt : -dt) / 0.85, 0, 1);
			if (next !== travel) {
				travel = next;
				const t = travel * travel * (3 - 2 * travel);
				for (const panel of panels) panel.morphTargetInfluences![0] = t;
				for (const slide of slides) {
					const x = T.MathUtils.lerp(slide.parked, slide.drawn, t);
					slide.ring.position.set(x, poleY, poleZ).applyMatrix4(frame.matrix);
				}
			}
			return travel * travel * (3 - 2 * travel) * window.width;
		};
	});
	const totalWidth = studyWindows.reduce((sum, window) => sum + window.width, 0);
	return {
		disconnect: () => switches?.remove(),
		advance: (dt: number) => 1 - windows.reduce((sum, advance) => sum + advance(dt), 0) / totalWidth,
		blocksVisitor: (x: number, z: number) => sweptCloth.some(({ min, max }) =>
			x >= min.x && x <= max.x && z >= min.z && z <= max.z),
	};
}
