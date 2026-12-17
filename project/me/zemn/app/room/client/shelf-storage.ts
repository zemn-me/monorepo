import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

// The overhanging edge of each leaf cuts skylight to the lower part of the
// neighbouring cut edge. Retain that sub-millimetre shade inside each sheet.
export function paperLeaf(cube: T.BoxGeometry) {
	const leaf = cube.clone(), pos = leaf.getAttribute('position'), normal = leaf.getAttribute('normal');
	const colour: number[] = [];
	for (let i = 0; i < pos.count; i++) {
		const up = normal.getY(i);
		const light = up > 0.5 ? 1 : up < -0.5 ? 0.55 : pos.getY(i) > 0 ? 0.92 : 0.53;
		colour.push(light, light, light);
	}
	leaf.setAttribute('color', new T.Float32BufferAttribute(colour, 3));
	return leaf;
}

// Correspondence and packing supplies for the study's writing and plotting tables.
export function furnishStorageBay(w: SceneWorkshop, slot: number, x: number, y: number, front: number) {
	const z = front - 0.145;
	const { box, solid, disc, cylinder, paper, leather, dark, timber, trim } = w;

	if (![0, 2, 3].includes(slot)) return;
	const contact = new T.MeshBasicMaterial({
		map: w.surface(96, 96, c => {
			const shade = c.createRadialGradient(48, 48, 12, 48, 48, 48);
			shade.addColorStop(0, 'rgba(23,12,7,0.70)');
			shade.addColorStop(0.72, 'rgba(23,12,7,0.38)');
			shade.addColorStop(1, 'rgba(23,12,7,0)');
			c.fillStyle = shade;
			c.fillRect(0, 0, 96, 96);
		}).texture,
		transparent: true, depthWrite: false,
	});
	function contactShadow(cx: number, base: number, width: number, depth: number) {
		const shadow = w.mesh(new T.PlaneGeometry(width, depth), contact, cx, base + 0.00025, z);
		shadow.rotation.x = -Math.PI / 2;
	}
	function cord(points: readonly (readonly [number, number, number])[], radius: number, material: T.MeshStandardMaterial) {
		const curve = new T.CatmullRomCurve3(points.map(([cx, cy, cz]) => new T.Vector3(cx, cy, cz)));
		w.mesh(new T.TubeGeometry(curve, points.length * 4, radius, 6, false), material, 0, 0, 0);
	}
	function tiedPacket(dx: number, base: number, width: number, sheets: number, offset: number) {
		const height = sheets * 0.00145, depth = width * 0.7, cx = x + dx;
		const leaf = paperLeaf(w.cube);
		const stock = [0xe6d9bb, 0xd9cba9, 0xf0e6cc, 0xe5d5b4].map(tint => {
			const sheet = paper.clone();
			sheet.color.setHex(tint);
			sheet.vertexColors = true;
			return sheet;
		});
		contactShadow(cx, base, width * 1.4, depth * 1.5);
		for (let i = 0; i < sheets; i++) {
			const jog = Math.sin(i * 7.3 + offset);
			solid(leaf, stock[i % stock.length]!, cx + 0.0031 * jog, base + height * (i + 0.5) / sheets,
				z + 0.0024 * Math.cos(i + offset), width - 0.002 * (i % 4), height / sheets,
				depth - 0.002 * (i % 3), 0, 0.018 * jog);
		}
		const top = base + height, linen = w.mat(0xa78d63, { roughness: 0.96 });
		const envelope = paper.clone();
		envelope.color.setHex(0xffffff);
		envelope.map = w.surface(288, 192, c => {
			c.fillStyle = sheets > 18 ? '#e9dcc1' : '#dfc9a8';
			c.fillRect(0, 0, 288, 192);
			for (let i = 0; i < 192; i += 3) {
				c.fillStyle = 'rgba(108,86,50,0.035)';
				c.fillRect(0, i, 288, 0.7);
			}
			c.strokeStyle = '#c3af8e';
			c.lineWidth = 1.5;
			c.beginPath();
			c.moveTo(0, 192);
			c.lineTo(112, 94);
			c.moveTo(288, 192);
			c.lineTo(176, 94);
			c.moveTo(0, 0);
			c.lineTo(137, 112);
			c.quadraticCurveTo(144, 118, 151, 112);
			c.lineTo(288, 0);
			c.stroke();
		}).texture;
		const flap = w.mesh(new T.PlaneGeometry(width - 0.004, depth - 0.005), envelope,
			cx + 0.0031 * Math.sin((sheets - 1) * 7.3 + offset), top + 0.0001, z + 0.0024 * Math.cos(sheets - 1 + offset));
		flap.rotation.order = 'YXZ';
		flap.rotation.set(-Math.PI / 2, 0.018 * Math.sin((sheets - 1) * 7.3 + offset), 0);
		// The two turns meet in a slipped bow on the uppermost envelope.
		const knotX = cx + width * 0.16 * Math.sin(offset), knotZ = z + depth * 0.15 * Math.cos(offset);
		for (const [endX, endZ] of [[0, depth / 2], [width / 2, 0]] as const) {
			const midX = endX ? cx : knotX, midZ = endZ ? z : knotZ;
			cord([
				[midX - endX, base + 0.002, midZ - endZ],
				[midX - endX, top - 0.002, midZ - endZ],
				[midX - endX * 0.96, top + 0.001, midZ - endZ * 0.96],
				[knotX, top + 0.0012, knotZ],
				[midX + endX * 0.96, top + 0.001, midZ + endZ * 0.96],
				[midX + endX, top - 0.002, midZ + endZ],
				[midX + endX, base + 0.002, midZ + endZ],
			], 0.00125, linen);
		}
		for (const side of [-1, 1]) {
			cord([[knotX, top + 0.003, knotZ], [knotX + side * 0.013, top + 0.006, knotZ - 0.008],
				[knotX + side * 0.022, top + 0.004, knotZ - 0.004], [knotX, top + 0.003, knotZ],
				[knotX - side * 0.016, top + 0.002, knotZ + 0.011 + side * 0.006]], 0.0012, linen);
		}
	}

	function mapRoll(dx: number, base: number, length: number, radius: number) {
		const centre = x + dx;
		contactShadow(centre, base, length * 1.22, radius * 3.1);
		for (const side of [-1, 1])
			box(timber, centre, base + radius * 0.15, z + side * radius * 0.85,
				length * 0.72, radius * 0.3, 0.014);
		const wrapper = paper.clone();
		wrapper.color.setHex(0xffffff);
		wrapper.map = w.surface(384, 256, c => {
			c.fillStyle = '#dfcea7';
			c.fillRect(0, 0, 384, 256);
			for (let row = 0; row < 256; row += 4) {
				c.fillStyle = 'rgba(122,93,54,0.045)';
				c.fillRect(0, row, 384, 0.7);
			}
			// A pasted-on docket follows the curved surface of the folded survey.
			c.save();
			c.translate(48, 128);
			c.rotate(Math.PI / 2);
			c.fillStyle = '#ece0bc';
			c.fillRect(-49, -14, 98, 28);
			c.strokeStyle = '#998964';
			c.strokeRect(-47, -12, 94, 24);
			c.font = 'italic 14px Georgia, serif';
			c.textAlign = 'center';
			c.fillStyle = '#514b3e';
			c.fillText(w.text('Garden survey'), 0, 5, 92);
			c.restore();
		}).texture;
		const roll = new T.CylinderGeometry(radius, radius, length, 64, 1, true);
		const wrap = w.mesh(roll, wrapper, centre, base + radius, z);
		wrap.rotation.z = Math.PI / 2;
		for (const side of [-1, 1]) {
			solid(cylinder, leather, centre + side * length * 0.28, base + radius, z,
				radius + 0.001, 0.012, radius + 0.001, 0, 0, Math.PI / 2);
			const end = centre + side * (length / 2 - 0.0005);
			solid(cylinder, paper, end, base + radius, z, radius, 0.001, radius, 0, 0, Math.PI / 2);
			solid(cylinder, dark, end + side * 0.0007, base + radius, z,
				radius * 0.23, 0.001, radius * 0.23, 0, 0, Math.PI / 2);
			const edge = Array.from({ length: 96 }, (_, i) => {
				const fraction = i / 95, a = fraction * 12 * Math.PI;
				const r = radius * (0.23 + fraction * 0.76);
				return new T.Vector3(0, Math.cos(a) * r, Math.sin(a) * r);
			});
			w.mesh(new T.TubeGeometry(new T.CatmullRomCurve3(edge), 144, 0.00048, 4, false),
				w.mat(0xb8a782), end + side * 0.00065, base + radius, z);
		}
	}

	function spool(dx: number, height: number, radius: number) {
		const centre = x + dx;
		contactShadow(centre, y, radius * 2.8, radius * 2.8);
		disc(timber, centre, y + 0.005, z, radius, 0.010);
		const thread = w.mat(height > 0.12 ? 0x597176 : 0x9d7956, { roughness: 0.95 });
		const core = thread.clone();
		core.color.multiplyScalar(0.7);
		const barrel = radius * 0.77, windingHeight = height - 0.022;
		solid(cylinder, core, centre, y + height / 2, z, barrel, windingHeight + 0.003, barrel);
		const turns = Math.ceil(windingHeight / 0.0026);
		const coils = Array.from({ length: turns * 10 + 1 }, (_, i) => {
			const a = i * Math.PI / 5, t = i / (turns * 10);
			const r = barrel + 0.001 + 0.0006 * Math.sin(a * 0.07);
			return new T.Vector3(r * Math.cos(a), t * windingHeight, r * Math.sin(a));
		});
		w.mesh(new T.TubeGeometry(new T.CatmullRomCurve3(coils), turns * 12, 0.00145, 5, false),
			thread, centre, y + 0.011, z);
		cord([[centre + barrel, y + height - 0.011, z], [centre + barrel * 0.8, y + height * 0.81, z + barrel * 0.7],
			[centre + barrel * 0.3, y + height * 0.54, z + barrel], [centre - barrel * 0.16, y + height * 0.39, z + barrel * 1.04]],
			0.00145, thread);
		disc(timber, centre, y + height - 0.005, z, radius, 0.010);
		disc(dark, centre, y + height + 0.0005, z, radius * 0.17, 0.001);
	}

	switch (slot) {
		case 0: tiedPacket(-0.047, y, 0.23, 21, 4); break;
		case 2: spool(-0.055, 0.124, 0.052); break;
		case 3: mapRoll(0.018, y, 0.375, 0.052); break;
	}
}
