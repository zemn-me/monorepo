import { bureauZ, shell } from './room-dimensions.js';
import { wallSwitch, lampFlex } from './light-switch.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildBureauLight(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	electric: number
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
	const bracket = A(shell.west - 0.295, 1.18, bureauZ - 0.47),
		elbow = A(shell.west - 0.52, 1.18, bureauZ - 0.54),
		socket = A(shell.west - 0.62, 1.22, bureauZ - 0.26);
	const foot = A(bracket.x, 0.766, bracket.z);
	tubeBetween(foot, A(foot.x, 0.79, foot.z), 0.08, brass);
	tubeBetween(A(foot.x, 0.79, foot.z), bracket, 0.015, brass);
	tubeBetween(bracket, A(shell.west - 0.409, 1.105, bracket.z), 0.012, brass);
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
		electric * 0.8,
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
	const spill = new T.PointLight(0xffd5a8, electric * 0.1, 2.1, 2);
	spill.position.copy(lip).addScaledVector(axis, 0.05);
	scene.add(bureauLamp, bureauLamp.target, spill);
	const bureauKnob = tubeBetween(
		A(shell.west - 0.39, 1.105, bureauZ - 0.47),
		A(shell.west - 0.433, 1.105, bureauZ - 0.47),
		0.025,
		black
	);
	const lever = tubeBetween(
		A(shell.west - 0.439, 1.105, bureauZ - 0.49),
		A(shell.west - 0.439, 1.105, bureauZ - 0.45),
		0.008,
		brass
	);
	for (const o of [bureauKnob, lever]) {
		o.userData.action = 'bureau-light';
		targets.push(o);
	}
	let knobOn = true;
	let supplyOn = true;
	const plug = wallSwitch(
		workshop,
		targets,
		scene,
		[shell.west, 0.45, bureauZ + 1.05],
		-Math.PI / 2,
		'Bureau lamp socket',
		on => {
			supplyOn = on;
			updateLight();
		},
		true
	);
	// The flex drops behind the top to a switched socket below the sill.
	lampFlex(workshop, [
		[foot.x, 0.775, foot.z],
		[shell.west - 0.061, 0.768, foot.z],
		[shell.west - 0.034, 0.71, foot.z],
		[shell.west - 0.029, 0.38, bureauZ + 0.42],
		[shell.west - 0.04, 0.34, bureauZ + 0.9],
		plug,
	]);
	function updateLight() {
		bureauLamp.intensity = knobOn && supplyOn ? electric * 0.8 : 0;
		glass.emissiveIntensity = bureauLamp.intensity ? 0.48 : 0;
		spill.intensity = bureauLamp.intensity ? electric * 0.1 : 0;
	}
	function switchBureau() {
		knobOn = !knobOn;
		updateLight();
		lever.rotateX(Math.PI / 2);
	}
	return { bureauLamp, switchBureau };
}
