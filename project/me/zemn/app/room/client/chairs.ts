import { batchRigidParts } from './rigid-parts.js';
import { needleworkSeat } from './needlework-seat.js';
import { soundsLike } from './contact-material.js';
import { bureauX, bureauZ, shell } from './room-dimensions.js';
import { placeSofa } from './sofa.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function placeChairs(workshop: SceneWorkshop, targets: T.Object3D[], veneer = workshop.timber.map) {
	const { scene, leather, boardGeometry } = workshop;
	// Two seats face their own work surfaces, with a clear approach from the door.
	const seats = [workshop.furniture.record('sofa', () => placeSofa(workshop, targets))];
	function chair(x: number, z: number, angle: number, desk: boolean) {
		const finish = workshop.furniture.begin(desk ? 'deskChair' : 'bureauChair');
		const timber = workshop.timber.clone();
		timber.map = veneer;
		timber.color.setHex(desk ? 0xb7a791 : 0xd8c8a4);
		timber.roughness = desk ? 0.46 : 0.54;
		const rubbed = timber.clone();
		rubbed.vertexColors = true;
		rubbed.roughness = 0.37;
		const joint = timber.clone();
		joint.color.multiplyScalar(0.68);
		joint.roughness = 0.61;
		const chair = new T.Group();
		chair.position.set(x, 0, z);
		chair.rotation.y = angle;
		scene.add(chair);
		function part(
			g: T.BufferGeometry,
			m: T.Material,
			px: number,
			py: number,
			pz: number,
			w: number,
			h: number,
			d: number,
			tilt = 0
		) {
			const o = new T.Mesh(g, m);
			o.position.set(px, py, pz);
			o.scale.set(w, h, d);
			o.rotation.x = tilt;
			chair.add(o);
			return o;
		}
		const wood = (
			px: number,
			py: number,
			pz: number,
			w: number,
			h: number,
			d: number,
			tilt = 0
		) => part(boardGeometry(w, h, d), timber, px, py, pz, w, h, d, tilt);
		const bottom = 0.445;
		// Four rails carry the drop-in seat. The shoulder of each tenon
		// stops against its post, with a small reveal below the pad.
		for (const side of [-1, 1]) {
			wood(0, bottom, side * 0.193, 0.424, 0.053, 0.031);
			wood(side * 0.209, bottom, 0, 0.029, 0.055, 0.385);
		}
		// A drop-in upholstered seat follows the rails and narrows at the
		// back. The shallow crown is carried across the whole seat.
		const outline = new T.Shape();
		outline.moveTo(-0.202, -0.202);
		outline.quadraticCurveTo(0, -0.222, 0.202, -0.202);
		outline.quadraticCurveTo(0.224, -0.198, 0.219, -0.17);
		outline.lineTo(0.193, 0.17);
		outline.quadraticCurveTo(0.19, 0.192, 0.17, 0.192);
		outline.lineTo(-0.17, 0.192);
		outline.quadraticCurveTo(-0.19, 0.192, -0.193, 0.17);
		outline.lineTo(-0.219, -0.17);
		outline.quadraticCurveTo(-0.224, -0.198, -0.202, -0.202);
		const perimeter = outline.getSpacedPoints(112).slice(0, -1);
		const vertices: number[] = [], uv: number[] = [], triangles: number[] = [], colours: number[] = [];
		// The horsehair is built up behind the front edge. Hide wraps under
		// the slip-seat frame; the tack line and the corner gathers sit below the roll.
		const sections = Array.from({ length: 29 }, (_, i) => {
			const radius = 0.008 + 0.958 * i / 28;
			return [radius, (desk ? 0.071 : 0.048) * Math.sqrt(1 - radius ** (desk ? 4.4 : 2.8))] as const;
		});
		sections.push([0.985,0.018], [0.997,0.011], [1,0.006], [0.992,0.001],
			[0.969,-0.003], [0.951,-0.005]);
		const hand = desk ? 1 : -1;
		for (const [radius, rise] of sections) {
			for (const edge of perimeter) {
				const px = edge.x * radius, pz = edge.y * radius, sx = px * hand;
				const hollow = Math.exp(-((sx - 0.021) ** 2 / 0.0063 + (pz - 0.017) ** 2 / 0.0073));
				const crown = T.MathUtils.smoothstep(rise, 0.003, 0.035);
				let crease = 0;
				// A few long pulls lead from the front corners and rear shoulders
				// into the worn hollow. The raised lip catches grazing window light.
				for (const [cx, cz, yaw] of [[-0.146,-0.135,0.68],[-0.144,-0.159,0.41],
					[0.139,-0.129,-0.73],[0.144,0.128,0.6],[-0.103,0.145,-0.55]] as const) {
					const dx = sx - cx, dz = pz - cz;
					const along = (dx*Math.cos(yaw) + dz*Math.sin(yaw)) / 0.079;
					const across = (-dx*Math.sin(yaw) + dz*Math.cos(yaw) - 0.012*along*along) / 0.009;
					crease += Math.exp(-1.6*along*along) *
						(0.0055*Math.exp(-0.40*(across-1.1)**2) - 0.0095*Math.exp(-across*across));
				}
				const wrap = 1 - crown;
				const corner = T.MathUtils.smoothstep(Math.abs(px),0.11,0.19) *
					T.MathUtils.smoothstep(Math.abs(pz),0.11,0.18);
				const pucker = wrap * corner * (0.003 + 0.003 * Math.cos(260*(px + hand*0.7*pz)));
				const index = vertices.length / 3, next = index % perimeter.length === perimeter.length - 1
					? index + 1 - perimeter.length : index + 1;
				vertices.push(px - Math.sign(px)*pucker, rise + crown * (desk ? crease - 0.043*hollow : 0.25*crease - 0.015*hollow),
					pz - Math.sign(pz)*pucker);
				if (desk) uv.push(px / 0.09, (pz + 0.7 * rise) / 0.09);
				else uv.push(0.5 + px / 0.445, 0.5 - pz / 0.445);
				const worn = crown * (0.19 + 0.55*hollow + 0.16*Math.exp(-((pz+0.145)**2)/0.002)) +
					crease*12;
				const shade = 0.86 - 0.25 * wrap;
				colours.push(shade + worn, shade + worn*1.24, shade + worn*1.15);
				if (index >= perimeter.length) triangles.push(index - perimeter.length, next, index,
					index - perimeter.length, next - perimeter.length, next);
			}
		}
		for (let i = 1; i < perimeter.length - 1; i++) triangles.push(0, i + 1, i);
		const upholstery = new T.BufferGeometry();
		upholstery.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
		upholstery.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
		upholstery.setAttribute('color', new T.Float32BufferAttribute(colours, 3));
		upholstery.setIndex(triangles);
		upholstery.computeVertexNormals();
		const upholsteryHide = leather.clone();
		upholsteryHide.color.setHex(desk ? 0x704536 : 0xffffff);
		upholsteryHide.vertexColors = true;
		upholsteryHide.roughness = 0.70;
		if (!desk) {
			upholsteryHide.map = needleworkSeat(workshop);
			upholsteryHide.roughness = 0.94;
			soundsLike(upholsteryHide, 'fabric');
		} else if (workshop.upholstery) {
			upholsteryHide.normalMap = workshop.upholstery.normal;
			upholsteryHide.normalScale.setScalar(0.73);
			upholsteryHide.roughnessMap = workshop.upholstery.roughness;
		} else {
			upholsteryHide.bumpMap = workshop.hide;
			upholsteryHide.bumpScale = 0.00038;
		}
		const pad = part(upholstery, upholsteryHide, 0, 0.475, 0, 1, 1, 1);
		pad.userData.action = 'sit';
		pad.userData.seat = {
			x,
			z,
			angle,
			lookAt: desk
				? new T.Vector3(0.04, 1.03, -0.64)
				: new T.Vector3(shell.west, 1.48, bureauZ + 0.03),
		};
		targets.push(pad);
		seats.push({ x, z, halfX: 0.29, halfZ: 0.28 });
		for (const dx of [-0.197, 0.197]) {
			const spindle = new T.LatheGeometry(
				[[0.014, 0], [0.017, 0.009], [0.015, 0.035], [0.019, 0.22],
				 [0.021, 0.31], [0.018, 0.33], [0.024, 0.346], [0.024, bottom]]
					.map(([r, y]) => new T.Vector2(r, y)), 18);
			const pos = spindle.getAttribute('position'), uv = spindle.getAttribute('uv');
			const spindleColours: number[] = [];
			for (let i = 0; i < pos.count; i++) {
				const h = pos.getY(i);
				uv.setXY(i, h * 0.65, dx + (pos.getX(i) + pos.getZ(i) * 0.6) * 0.7);
				const wax = 0.72 + 0.28 * T.MathUtils.smoothstep(h, 0.01, 0.085)
					- 0.2 * Math.exp(-(((h - 0.33) / 0.012) ** 2));
				spindleColours.push(wax, wax, wax);
			}
			spindle.setAttribute('color', new T.Float32BufferAttribute(spindleColours, 3));
			part(spindle, rubbed, dx, 0, -0.173, 1, 1, 1);
			// The hind leg and back post are cut in one sweep. Its square
			// section at the seat gives the side rail a proper mortise.
			const upright = new T.BoxGeometry(1, 1, 1, 6, 36, 6);
			const posts = upright.getAttribute('position'), grain = upright.getAttribute('uv');
			const postColours: number[] = [];
			for (let i = 0; i < posts.count; i++) {
				const y = (posts.getY(i) + 0.5) * 0.955;
				const above = Math.max(0, (y - bottom) / (0.955 - bottom));
				const below = Math.max(0, 1 - y / bottom);
				const side = posts.getX(i), face = posts.getZ(i);
				const soften = Math.max(1, (Math.abs(2 * side) ** 5 + Math.abs(2 * face) ** 5) ** 0.2);
				const x = side * (0.041 - 0.015 * below - 0.014 * above) / soften;
				const depth = face * (0.043 - 0.016 * below - 0.017 * above) / soften;
				const sweep = 0.044 * below ** 1.6 + 0.032 * above ** 1.7;
				posts.setXYZ(i, x + Math.sign(dx) * 0.012 * below, y, depth + sweep);
				grain.setXY(i, y * 0.65 + dx, (x + depth) * 0.7 + dx);
				const jointShade = 0.37 * Math.exp(-(((y - bottom) / 0.055) ** 2))
					+ 0.25 * Math.exp(-(((y - 0.239) / 0.035) ** 2));
				const palm = 0.51 * T.MathUtils.smoothstep(y, 0.81, 0.95)
					* (0.72 + 0.28 * Math.sin(y * 56 + face * 2));
				postColours.push(0.94 + palm - jointShade, 0.90 + palm * 1.18 - jointShade,
					0.84 + palm * 1.08 - jointShade);
			}
			upright.setAttribute('color', new T.Float32BufferAttribute(postColours, 3));
			upright.computeVertexNormals();
			part(upright, rubbed, dx, 0, 0.177, 1, 1, 1);
			wood(dx, 0.239, 0.005, 0.022, 0.035, 0.35);
			const peg = new T.CylinderGeometry(0.0047, 0.0047, 0.003, 14);
			for (const y of [0.442, 0.711, 0.816, 0.934]) {
				const above = Math.max(0, (y - bottom) / (0.955 - bottom));
				const depth = 0.177 + 0.032 * above ** 1.7 + (0.043 - 0.017 * above) / 2;
				part(peg, joint, dx, y, depth, 1, 1, 1, Math.PI / 2);
			}
		}
		// The ladderback's plain horizontal slats bow across the sitter's
		// shoulders. Subdivide the long edges so the bend continues through
		// the centre of the rail as well as the ends.
		for (const [y, height] of [[0.711, 0.036], [0.816, 0.041], [0.924, 0.052]] as const) {
			const rail = new T.BoxGeometry(0.401, height, 0.022, 28, 4, 4);
			const pos = rail.attributes.position!, tex = rail.attributes.uv!, railColours: number[] = [];
			for (let i = 0; i < pos.count; i++) {
				const x = pos.getX(i), h = pos.getY(i), d = pos.getZ(i);
				const bow = 1 - (x / 0.201) ** 2;
				const round = (Math.abs(h / (height / 2)) ** 4 + Math.abs(d / 0.011) ** 4) ** 0.25;
				pos.setXYZ(i, x, h / Math.max(1, round) + (y > 0.9 ? 0.023 : 0.012) * bow,
					d / Math.max(1, round) + 0.032 * bow + 0.06 * h);
				tex.setXY(i, 0.65 * x + y, 0.70 * (h + d) + y);
				// The crest is where a hand pulls the chair back from the desk.
				// The finish survives at the shoulders sheltered by the stiles.
				const hand = y > 0.9 ? 0.72 * Math.exp(-(((x - 0.028) / 0.121) ** 2)) : 0.16;
				const high = T.MathUtils.smoothstep(h / height, -0.4, 0.48);
				const shadow = 0.31 * T.MathUtils.smoothstep(Math.abs(x), 0.145, 0.196);
				const burnish = hand * (0.35 + 0.65 * high) + high * 0.12;
				railColours.push(0.96 + burnish - shadow, 0.91 + burnish * 1.17 - shadow,
					0.86 + burnish * 1.08 - shadow);
			}
			rail.setAttribute('color', new T.Float32BufferAttribute(railColours, 3));
			rail.computeVertexNormals();
			part(rail, rubbed, 0, y, 0.177 + 0.06 * (y - 0.478), 1, 1, 1);
		}
		wood(0, 0.25, 0.177, 0.4, 0.03, 0.025);
		// Keep each different rail and leg independently bounded for drawer clearance.
		batchRigidParts(chair, false);
		finish();
	}
	chair(0.03, 0.26, 0, true);
	chair(bureauX - 0.84, bureauZ + 0.03, -Math.PI / 2, false);
	return seats;
}
