import { batchRigidParts } from './rigid-parts.js';
import * as T from 'three';
import { soundsLike } from './contact-material.js';
import type { SceneWorkshop } from './scene-workshop.js';

// Harp Gallery no. 42935, a signed H. G. McFaddin No. 8734. The upright
// setting is 9 in across by 13½ in high. Its two ball joints sit behind
// the glass: the lip overhangs the paper, with its lower edge towards the writer.
const shadeSections = [
	// Height above the front lip, half width, rear and front edges.
	[0, 0.1143, -0.005, 0.127],
	[0.006, 0.114, -0.004, 0.125],
	[0.029, 0.1125, -0.0005, 0.118],
	[0.055, 0.1098, 0.005, 0.108],
	[0.073, 0.1065, 0.012, 0.100],
	[0.083, 0.1028, 0.020, 0.094],
	[0.090, 0.098, 0.026, 0.089],
	[0.095, 0.093, 0.033, 0.083],
	[0.0986, 0.086, 0.040, 0.076],
	[0.1006, 0.078, 0.048, 0.069],
	[0.101, 0.068, 0.057, 0.061],
] as const;

function casedGlass() {
	const position: number[] = [], uv: number[] = [], index: number[] = [];
	const geometry = new T.BufferGeometry();
	const count = 72, rings = shadeSections.length;
	for (const inside of [false, true]) {
		const start = position.length / 3;
		for (const [h, halfWidth, back, front] of shadeSections) {
			for (let j = 0; j < count; j++) {
				const theta = 2 * Math.PI * j / count;
				const rounded = (v: number) => Math.sign(v) * Math.abs(v) ** 0.44;
				const x = rounded(Math.cos(theta)), z = rounded(Math.sin(theta));
				const depth = (front - back) / 2;
				// The rear brass clamp raises the back rim. This pitch dies out at the crown.
				const y = 0.242 + h + (1 - z) * 0.014 * (1 - h / 0.101);
				position.push(
					x * (halfWidth - (inside ? 0.002 : 0)),
					y - (inside ? 0.002 * h / 0.101 : 0),
					(front + back) / 2 + z * depth * (inside ? 0.963 : 1)
				);
				uv.push(0.5 + x * halfWidth / 0.2286, h / 0.101);
			}
		}
		const first = index.length;
		function triangle(a: number, b: number, c: number) {
			index.push(start + a, start + (inside ? c : b), start + (inside ? b : c));
		}
		for (let k = 0; k < rings - 1; k++)
			for (let j = 0; j < count; j++) {
				const a = k * count + j, b = k * count + (j + 1) % count;
				triangle(a, a + count, b);
				triangle(b, a + count, b + count);
			}
		const top = (rings - 1) * count;
		for (let j = 1; j < count - 1; j++) triangle(top, top + j + 1, top + j);
		geometry.addGroup(first, index.length - first, inside ? 1 : 0);
	}
	const lip = index.length, inner = rings * count;
	for (let j = 0; j < count; j++) {
		const next = (j + 1) % count;
		index.push(j, next, j + inner, next, next + inner, j + inner);
	}
	geometry.addGroup(lip, index.length - lip, 1);
	geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3));
	geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
	geometry.setIndex(index);
	geometry.computeVertexNormals();
	return geometry;
}

export function buildEmeralite(w: SceneWorkshop, targets: T.Object3D[], x: number, z: number) {
	const lamp = new T.Group();
	lamp.name = 'Emeralite No. 8734';
	lamp.position.set(x, 0.868, z);
	w.scene.add(lamp);
	const brass = soundsLike(w.mat(0xb59a5c, { metalness: 0.65, roughness: 0.34 }), 'metal');
	function part(geometry: T.BufferGeometry, material: T.Material | T.Material[], x: number, y: number, z: number) {
		const object = new T.Mesh(geometry, material);
		object.position.set(x, y, z);
		lamp.add(object);
		return object;
	}
	function turned(profile: [number, number][], x = 0, y = 0, z = 0) {
		return part(new T.LatheGeometry(profile.map(([r, h]) => new T.Vector2(r, h)), 80), brass, x, y, z);
	}
	turned([
		[0, 0], [0.090, 0], [0.094, 0.002], [0.096, 0.005],
		[0.096, 0.007], [0.0935, 0.009], [0.092, 0.011],
		[0.093, 0.013], [0.092, 0.015], [0.089, 0.016],
		[0.088, 0.020], [0.082, 0.023], [0.069, 0.027], [0.054, 0.029], [0, 0.029],
	]);
	// Stamped gadroons converge on the raised boss above the weighted foot.
	const boss = new T.LatheGeometry([
		[0.057, 0.027], [0.056, 0.030], [0.050, 0.031],
		[0.042, 0.034], [0.032, 0.040], [0.025, 0.047],
		[0.020, 0.050], [0.015, 0.052], [0.013, 0.053],
	].map(([r, h]) => new T.Vector2(r, h)), 224);
	const vertices = boss.getAttribute('position');
	for (let i = 0; i < vertices.count; i++) {
		const px = vertices.getX(i), pz = vertices.getZ(i);
		const h = vertices.getY(i), t = T.MathUtils.clamp((h - 0.027) / 0.026, 0, 1);
		const relief = Math.sin(Math.PI * t) * (0.5 + 0.5 * Math.cos(22 * Math.atan2(px, pz) + t)) ** 2;
		vertices.setY(i, h + 0.0037 * relief);
	}
	boss.computeVertexNormals();
	part(boss, brass, 0, 0, 0);
	turned([[0.014, 0.051], [0.016, 0.053], [0.016, 0.056], [0.011, 0.059], [0.010, 0.067]]);
	const stemZ = -0.024;
	turned([
		[0.007, 0.069], [0.009, 0.073], [0.008, 0.077], [0.0054, 0.081],
		[0.0051, 0.257], [0.008, 0.259], [0.008, 0.262], [0.006, 0.264], [0.006, 0.27],
	], 0, 0, stemZ);
	function joint(y: number, z: number, screwSide: number) {
		const ball = part(w.sphere, brass, 0, y, z);
		ball.scale.setScalar(0.013);
		const pivot = part(new T.CylinderGeometry(0.005, 0.005, 0.024, 16), brass, 0, y, z + 0.012);
		pivot.rotation.x = Math.PI / 2;
		for (const s of [-1, 1]) {
			const ear = part(w.sphere, brass, screwSide * 0.015, y + s * 0.0045, z);
			ear.scale.set(0.0058, 0.0022, 0.0028);
			ear.rotation.z = s * screwSide * 0.40;
		}
	}
	joint(0.073, 0, 1);
	joint(0.272, stemZ, -1);
	const lowerAxle = part(new T.CylinderGeometry(0.006, 0.006, -stemZ, 20), brass, 0, 0.073, stemZ / 2);
	lowerAxle.rotation.x = Math.PI / 2;
	// A rear channel holds the lower back of the glass and returns around each end.
	const carrier = new T.CatmullRomCurve3([
		[-0.110, 0.258, 0.028], [-0.109, 0.260, 0.010],
		[-0.098, 0.265, -0.001], [-0.074, 0.266, -0.004],
		[0, 0.266, -0.004], [0.074, 0.266, -0.004],
		[0.098, 0.265, -0.001], [0.109, 0.260, 0.010], [0.110, 0.258, 0.028],
	].map(([px, py, pz]) => new T.Vector3(px, py, pz)));
	const strap = new T.Shape();
	strap.moveTo(-0.0016, -0.0045); strap.lineTo(0.0016, -0.0045);
	strap.lineTo(0.0016, 0.0045); strap.lineTo(-0.0016, 0.0045);
	strap.closePath();
	part(new T.ExtrudeGeometry(strap, { extrudePath: carrier, steps: 48, bevelEnabled: false }), brass, 0, 0, 0);
	const glow = w.surface(96, 48, (c, width, height) => {
		c.fillStyle = '#454545'; c.fillRect(0, 0, width, height);
		c.scale(width, height);
		const diffuse = c.createRadialGradient(0.53, 0.53, 0.04, 0.53, 0.53, 0.57);
		diffuse.addColorStop(0, 'white'); diffuse.addColorStop(1, '#454545');
		c.fillStyle = diffuse; c.fillRect(0, 0, 1, 1);
	}).texture;
	const green = soundsLike(new T.MeshPhysicalMaterial({
		color: 0x064c42, roughness: 0.19, clearcoat: 1, clearcoatRoughness: 0.105,
		emissive: 0x10a384, emissiveMap: glow,
	}), 'glass');
	const opal = soundsLike(w.mat(0xf1eee3, { roughness: 0.24, emissive: 0xffdcad }), 'glass');
	const shade = part(casedGlass(), [green, opal], 0, 0, 0);
	shade.name = 'Emeralite cased glass';
	const socket = part(new T.CylinderGeometry(0.014, 0.014, 0.035, 24), brass, -0.077, 0.273, 0.044);
	socket.rotation.z = Math.PI / 2;
	const bulb = w.mat(0xffe9c7, { emissive: 0xffce91 });
	green.userData.lampHousing=true;
	green.userData.optics='green';
	opal.userData.lampHousing=true;
	opal.userData.optics='opal';
	bulb.userData.lampHousing=true;
	bulb.userData.optics='emitter';
	const envelope = part(w.sphere, bulb, -0.016, 0.273, 0.044);
	envelope.scale.set(0.050, 0.019, 0.019);
	const chain = new T.Group();
	chain.position.set(-0.079, 0.267, 0.046);
	lamp.add(chain);
	const chainLength = 0.064;
	const cord = new T.Mesh(new T.CylinderGeometry(0.00065, 0.00065, chainLength, 6), brass);
	cord.position.y = -chainLength / 2;
	chain.add(cord);
	for (let i = 0; i < 14; i++) {
		const bead = new T.Mesh(w.sphere, brass);
		bead.scale.setScalar(0.0015);
		bead.position.y = -i * chainLength / 14;
		chain.add(bead);
	}
	const pull = new T.Mesh(new T.LatheGeometry([
		[0, -0.010], [0.0033, -0.010], [0.0038, -0.008], [0.0026, -0.002], [0.0014, 0],
	].map(([r, h]) => new T.Vector2(r, h)), 20), brass);
	pull.position.y = -chainLength;
	chain.add(pull);
	// The narrow pull needs a finger-sized pick area on a touch screen.
	const grip = new T.Mesh(new T.CapsuleGeometry(0.014, 0.060, 4, 8), new T.MeshBasicMaterial({ visible: false }));
	grip.position.y = -0.042;
	chain.add(grip);
	grip.userData.action = 'lamp';
	targets.push(grip);
	function setLit(lit: boolean) {
		green.emissiveIntensity = lit ? 0.76 : 0;
		opal.emissiveIntensity = lit ? 0.48 : 0;
		bulb.emissiveIntensity = lit ? 0.48 : 0;
	}
	batchRigidParts(chain);
	batchRigidParts(lamp);
	setLit(true);
	return { lamp, chain, setLit };
}
