import { CurtainMotion, type CurtainSound } from './curtain-motion.js';
import { shell, studyWindows, windowHead } from './room-dimensions.js';
import type { Wind } from './wind.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function hangCurtains(workshop: SceneWorkshop, targets: T.Object3D[], keyboardHost?: HTMLElement, sound?: CurtainSound) {
	const { mat, dark, brass, cylinder, cube, sphere, surface } = workshop;
	// The rods project far enough to let the hanging cloth clear the sill noses.
	const poleY = windowHead + 0.102, poleZ = 0.358, heading = poleY - 0.044;
	const ring = new T.TorusGeometry(0.029, 0.0035, 8, 32);
	const fabric=studyCurtainFabric(surface);
	const curtain = mat(0xffffff, {
		map: fabric,
		vertexColors: true,
		side: T.DoubleSide,
		roughness: 0.98,
	});
	soundsLike(curtain, 'drapery');
	curtain.userData.swatch='curtain';
	const sweptCloth: T.Box3[] = [];
	const switches = keyboardHost?.ownerDocument.createElement('div');
	if (switches) {
		switches.dataset.roomFittings = '';
		keyboardHost!.append(switches);
	}
	const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
	const windows = studyWindows.map(window => {
		let closed = false, travel = 0, pressure = 0, phase = 0;
		const button = switches?.ownerDocument.createElement('button');
		function toggle() {
			closed = !closed;
			motion.pull(closed, !!reducedMotion?.matches, frame.localToWorld(new T.Vector3(0,poleY,poleZ)), sound);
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
		const slides: { parked: number; drawn: number }[] = [];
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
			const geometry = new T.PlaneGeometry(1, 1, 70, 40);
			const positions = geometry.getAttribute('position'),
				uv = geometry.getAttribute('uv');
			const drawn = geometry.clone();
			const extended = drawn.getAttribute('position');
			const colours = new Float32Array(positions.count * 3);
			for (let i = 0; i < positions.count; i++) {
				const u = side > 0 ? uv.getX(i) : 1 - uv.getX(i),
					drop = 1 - uv.getY(i);
				const hand = side * (across ? 1 : 2.4);
				const release = 1 - (1 - drop) ** 3;
				const waist = Math.sin(Math.PI * drop);
				const fan = Math.sin(Math.PI * u);
				// The stitched heading keeps five bays on their hooks. Below it
				// the narrow tucks open out and the longer folds lean past them.
				const drift = 0.43 * Math.sin(8 * u + hand + 2.2 * drop) +
					0.25 * Math.sin(3.8 * u - hand - 3.6 * drop);
				const angle = 2 * Math.PI * (pleats * u + release * drift);
				const loop = (1 - Math.cos(angle)) / 2;
				const tuck = loop * (0.68 + 0.32 * Math.cos(2 * angle));
				const roll = (1 - Math.cos(angle / 2 + 0.45 * Math.sin(5 * u + hand))) / 2;
				const strength = 0.5 + 0.5 * Math.sin(9 * u + hand + 2 * drop);
				const relief = (1 - release) * tuck +
					release * (0.68 * roll + (0.08 + 0.22 * strength) * loop);
				// The leading edge swings back under the heading, then flares
				// again where the extra cloth in the turned hem holds it open.
				const spread = width + (side > 0 ? 0.13 : 0.11) * drop ** 1.4;
				const sweep = (0.077 + 0.015 * Math.sin(hand)) * waist;
				const x = outer + side * (u * spread - sweep * (0.27 + 0.73 * u) +
					0.045 * release * fan * Math.sin(6 * u + hand + 3 * drop));
				const headingSag = 0.014 * (1 - Math.cos(2 * Math.PI * pleats * u)) / 2;
				const hemLift = 0.024 * roll + 0.005 * Math.sin(9 * u + hand);
				const y = heading + drop * (hem - heading) -
					headingSag * (1 - drop) ** 5 + hemLift * drop ** 4;
				const hemTurn = Math.max(0, 1 - (1 - drop) / 0.045);
				const z = poleZ - 0.016 + 0.104 * relief +
					0.008 * release * Math.sin(6 * u + hand + 3 * drop) + 0.006 * hemTurn;
				positions.setXYZ(i, x, y, z);
				// The leading edges meet when drawn. The stretched heading and
				// the long rolls retain some fullness even across the glazing.
				extended.setXYZ(i, outer * (1 - u), y, poleZ - 0.016 + 0.037 * relief);
				const shade = 0.69 + 0.31 * relief;
				colours.set([shade, shade, shade], i * 3);
			}
			geometry.setAttribute('color', new T.BufferAttribute(colours, 3));
			geometry.computeVertexNormals();
			geometry.applyMatrix4(frame.matrix);
			drawn.computeVertexNormals();
			drawn.applyMatrix4(frame.matrix);
			const billowed = geometry.clone();
			const blown = billowed.getAttribute('position');
			for (let i = 0; i < blown.count; i++) {
				const drop = 1 - uv.getY(i);
				const lift = drop * drop * (0.084 + 0.028 * Math.sin(7 * uv.getX(i) + side));
				blown.setXYZ(i, positions.getX(i) + Math.sin(window.yaw) * lift,
					positions.getY(i) + 0.14 * lift, positions.getZ(i) + Math.cos(window.yaw) * lift);
			}
			billowed.computeVertexNormals();
			geometry.morphAttributes.position = [extended, blown];
			geometry.morphAttributes.normal = [drawn.getAttribute('normal') as T.BufferAttribute, billowed.getAttribute('normal') as T.BufferAttribute];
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
				slides.push({ parked, drawn: outer * (1 - i / pleats) - side * 0.006 * i / pleats });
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
		// Both lengths of curtain run along the same rod. Submit the
		// brass carriers together in each eye, reflection and shadow pass.
		const loops = new T.InstancedMesh(ring, brass, slides.length);
		const hooks = new T.InstancedMesh(cube, brass, slides.length);
		frame.add(loops, hooks);
		workshop.scene.add(frame);
		const loopPose = new T.Object3D(), hookPose = new T.Object3D();
		loopPose.rotation.y = Math.PI / 2;
		hookPose.rotation.x = Math.PI / 4;
		hookPose.scale.set(0.004, 0.023, 0.004);
		function placeCarriers(travel: number) {
			slides.forEach(({parked, drawn}, index) => {
				const x = T.MathUtils.lerp(parked, drawn, travel);
				loopPose.position.set(x, poleY, poleZ);
				hookPose.position.set(x, poleY - 0.036, poleZ - 0.009);
				loopPose.updateMatrix();
				hookPose.updateMatrix();
				loops.setMatrixAt(index, loopPose.matrix);
				hooks.setMatrixAt(index, hookPose.matrix);
			});
			for (const hardware of [loops, hooks]) {
				hardware.instanceMatrix.needsUpdate = true;
				hardware.computeBoundingSphere();
			}
		}
		placeCarriers(0);
		const motion=new CurtainMotion(Math.max(...slides.map(s => Math.abs(s.drawn-s.parked))), heading-hem);
		return (dt: number, wind: Wind, area: number) => {
			const still = reducedMotion?.matches;
			if (still) pressure = 0;
			else {
				const incident = wind.x * Math.sin(window.yaw) + wind.z * Math.cos(window.yaw);
				pressure += (Math.tanh(Math.max(0, incident) * area) - pressure) * -Math.expm1(-3 * dt);
				phase += dt * 2.8;
			}
			panels.forEach((panel, i) => {
				panel.morphTargetInfluences![1] = pressure * (0.76 + 0.24 * Math.sin(phase + i * 1.7));
			});
			motion.aim(Number(closed),still);
			if (travel !== Number(closed)) motion.step(dt);
			const next=motion.value;
			if (next !== travel) {
				travel = next;
				const t = travel;
				for (const panel of panels) panel.morphTargetInfluences![0] = t;
				placeCarriers(t);
			}
			return travel * window.width;
		};
	});
	const uncovered: number[] = studyWindows.map(window => window.width);
	const advance = (dt: number, wind: Wind = {x: 0, z: 0}, vents: readonly {openArea: number}[] = []) => {
		windows.forEach((advance,i) => {
			uncovered[i] = studyWindows[i]!.width - advance(dt,wind,vents[i]?.openArea ?? 0);
		});
		return uncovered;
	};
	return Object.assign(advance, {
		disconnect: () => switches?.remove(),
		blocksVisitor: (x: number, z: number) => sweptCloth.some(({ min, max }) =>
			x >= min.x && x <= max.x && z >= min.z && z <= max.z),
	});
}

export function studyCurtainFabric(surface:SceneWorkshop['surface']) {
	return surface(384, 896, (c, w, h) => {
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
}
