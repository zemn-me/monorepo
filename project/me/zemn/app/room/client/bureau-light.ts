import { electricFittings } from './period-bulbs.js';
import { bureauTop, bureauX, bureauZ, shell, skirtingProjection } from './room-dimensions.js';
import { connectAppliance } from './light-switch.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildBureauLight(
	workshop: SceneWorkshop,
	targets: T.Object3D[]
) {
	const { scene, mat, brass, black, sphere, mesh, torus } = workshop;
	// A weighted standard carries the swing arm above the plotting table.
	const joint = (x: number, y: number, z: number, r: number) => {
		const part = mesh(sphere, brass, x, y, z);
		part.scale.setScalar(r);
		return part;
	};
	function tubeBetween(
		a: T.Vector3,
		b: T.Vector3,
		r: number,
		material: T.Material
	) {
		const delta = b.clone().sub(a),
			mid = a.clone().lerp(b, 0.5);
		const part = mesh(
			new T.CylinderGeometry(r, r, delta.length(), 20),
			material,
			mid.x,
			mid.y,
			mid.z
		);
		part.quaternion.setFromUnitVectors(
			new T.Vector3(0, 1, 0),
			delta.normalize()
		);
		return part;
	}
	const A = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
	const bracket = A(bureauX + 0.185, 1.18, bureauZ - 0.47),
		elbow = A(bureauX - 0.04, 1.18, bureauZ - 0.54),
		socket = A(bureauX - 0.14, 1.22, bureauZ - 0.26);
	const foot = A(bracket.x, bureauTop, bracket.z);
	// A cast, weighted foot has a rolled skirt, a domed shoulder and a
	// threaded neck for the upright. Wax and oxide collect in its rebates.
	const profile = [
		[0,0,0.48], [0.076,0,0.48], [0.080,0.002,0.70], [0.082,0.005,1],
		[0.082,0.008,0.90], [0.079,0.010,0.68], [0.077,0.011,0.54],
		[0.077,0.014,0.85], [0.075,0.016,1], [0.071,0.017,0.94],
		[0.066,0.022,0.93], [0.055,0.029,0.95], [0.043,0.032,0.96],
		[0.029,0.034,0.82], [0.024,0.037,0.70], [0.023,0.040,0.90],
		[0.026,0.042,1], [0.026,0.045,0.91], [0.022,0.047,0.77],
		[0.020,0.051,0.90], [0.020,0.061,0.97], [0.017,0.063,0.83], [0,0.063,0.78],
	] as const;
	const casting = new T.LatheGeometry(profile.map(([r,h]) => new T.Vector2(r,h)), 72);
	const finish: number[] = [];
	for (let j = 0; j < casting.getAttribute('position').count; j++) {
		const tone = profile[j % profile.length]![2];
		finish.push(tone, tone * (0.89 + 0.11*tone), tone * (0.80 + 0.20*tone));
	}
	casting.setAttribute('color', new T.Float32BufferAttribute(finish, 3));
	const agedBrass = brass.clone();
	agedBrass.color.setHex(0xb39058);
	agedBrass.vertexColors = true;
	agedBrass.roughness = 0.34;
	const base = mesh(casting, agedBrass, foot.x, foot.y, foot.z);
	tubeBetween(A(foot.x, foot.y + 0.061, foot.z), bracket, 0.013, brass);
	tubeBetween(bracket, A(bureauX + 0.071, 1.105, bracket.z), 0.012, brass);
	tubeBetween(bracket, elbow, 0.011, brass);
	tubeBetween(elbow, socket, 0.01, brass);
	joint(...(elbow.toArray() as [number, number, number]), 0.024);
	joint(...(socket.toArray() as [number, number, number]), 0.023);
	const axis = A(0.045, -0.35, 0.17).normalize(),
		down = A(0, -1, 0);
	const hoodTop = socket.clone().addScaledVector(axis, 0.034);
	tubeBetween(socket, hoodTop, 0.024, brass);
	const reflector = mat(0x586054, {
		metalness: 0.42,
		roughness: 0.32,
		side: T.DoubleSide,
	});
	const lining = mat(0xf0ddb5, { roughness: 0.43, side: T.DoubleSide });
	function bell(material: T.Material, inset: number) {
		const contour: [number, number][] = [
			[0.025, 0],
			[0.041, 0.013],
			[0.057, 0.041],
			[0.091, 0.073],
			[0.104, 0.083],
			[0.104, 0.089],
		];
		const geo = new T.LatheGeometry(
			contour.map(
				([radius, depth]) => new T.Vector2(radius - inset, -depth)
			),
			48
		);
		const part = mesh(
			geo,
			material,
			...(hoodTop.toArray() as [number, number, number])
		);
		part.quaternion.setFromUnitVectors(down, axis);
	}
	bell(reflector, 0);
	bell(lining, 0.002);
	const lip = hoodTop.clone().addScaledVector(axis, 0.088),
		rim = torus(
			...(lip.toArray() as [number, number, number]),
			0.104,
			0.003,
			0,
			0,
			0
		);
	rim.quaternion.setFromUnitVectors(A(0, 0, 1), axis);
	const glass = mat(0xf4d5a1, {
		emissive: 0xffcf9d,
		emissiveIntensity: 0.48,
	});
	glass.userData.lampHousing=true;
	glass.userData.optics='opal';
	const globe = mesh(
		sphere,
		glass,
		...(hoodTop.clone().addScaledVector(axis, 0.052).toArray() as [
			number,
			number,
			number,
		])
	);
	globe.scale.set(0.037, 0.03, 0.037);
	globe.castShadow = false;
	const bureauLamp = new T.SpotLight(
		0xffcf9d,
		electricFittings.bureau.intensity,
		0,
		Math.PI * 0.37,
		0.6,
		2
	);
	bureauLamp.name = 'Bureau light';
	bureauLamp.position.copy(lip).addScaledVector(axis, 0.006);
	bureauLamp.castShadow = true;
	bureauLamp.shadow.mapSize.set(512, 512);
	bureauLamp.shadow.camera.near = 0.025;
	bureauLamp.shadow.camera.far = 8;
	bureauLamp.shadow.bias = -0.0002;
	bureauLamp.target.position.copy(lip).add(axis);
	// The open reflector returns a small fraction of the bulb's output onto
	// the cabinet and the bracket itself.
	const spill = new T.PointLight(0xffd5a8, electricFittings.bureauSpill.intensity, 2.1, 2);
	spill.position.copy(lip).addScaledVector(axis, 0.05);
	scene.add(bureauLamp, bureauLamp.target, spill);
	const bureauKnob = tubeBetween(
		A(bureauX + 0.09, 1.105, bureauZ - 0.47),
		A(bureauX + 0.047, 1.105, bureauZ - 0.47),
		0.025,
		black
	);
	const lever = tubeBetween(
		A(bureauX + 0.041, 1.105, bureauZ - 0.49),
		A(bureauX + 0.041, 1.105, bureauZ - 0.45),
		0.008,
		brass
	);
	for (const o of [bureauKnob, lever]) {
		o.userData.action = 'bureau-light';
		targets.push(o);
	}
	// Cross the curtain track below the hem, directly behind the table.
	// The long run is held against the skirting above the rug.
	const skirtingX = shell.west - skirtingProjection;
	const cableHeight = 0.065;
	const outletZ = bureauZ + 1.78;
	const staple = new T.TorusGeometry(0.012, 0.0014, 5, 12, Math.PI);
	staple.rotateZ(Math.PI / 2);
	const clips = new T.InstancedMesh(staple, brass, 5);
	for (let i = 0; i < clips.count; i++) {
		const z = T.MathUtils.lerp(foot.z, outletZ, (i + 0.5) / clips.count);
		clips.setMatrixAt(i, new T.Matrix4().makeTranslation(skirtingX + 0.007, cableHeight, z));
	}
	scene.add(clips);
	const switchPower = connectAppliance(workshop, targets, {
		socket: { name: 'Bureau lamp socket', wall: 'west', along: outletZ, height: 0.45 },
		device: base,
		inlet: [0.080, 0.007, 0],
		via: plug => [
			[bureauX + 0.40, 0.761, foot.z],
			[bureauX + 0.45, 0.71, foot.z],
			[bureauX + 0.46, 0.0135, foot.z],
			[skirtingX - 0.09, 0.0135, foot.z],
			[skirtingX, cableHeight, foot.z],
			[skirtingX, cableHeight, plug.z],
			[skirtingX, 0.12, plug.z],
			[plug.x, 0.18, plug.z],
		],
		setPowered(on) {
			bureauLamp.intensity = on ? electricFittings.bureau.intensity : 0;
			glass.emissiveIntensity = on ? 0.48 : 0;
			spill.intensity = on ? electricFittings.bureauSpill.intensity : 0;
		},
	});
	function switchBureau() {
		switchPower();
		lever.rotateX(Math.PI / 2);
	}
	return { bureauLamp, switchBureau };
}
