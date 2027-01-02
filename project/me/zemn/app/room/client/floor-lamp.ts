import { electricFittings } from './period-bulbs.js';
import { shell } from './room-dimensions.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { connectAppliance } from './light-switch.js';

export const floorLampBase = { x: shell.east + 0.57, z: 0.94, halfX: 0.19, halfZ: 0.19 };

export function buildFloorLamp(
	workshop: SceneWorkshop,
	targets: T.Object3D[]
) {
	const { scene, brass, black, mat, mesh } = workshop;
	const { x, z } = floorLampBase;
	const finishLamp = workshop.furniture.begin('floorLamp');
	const profile = [
		[0, 0.012],
		[0.157, 0.012],
		[0.16, 0.025],
		[0.151, 0.036],
		[0.143, 0.04],
		[0.14, 0.049],
		[0.112, 0.058],
		[0.073, 0.077],
		[0.046, 0.095],
		[0.048, 0.111],
		[0.036, 0.124],
		[0.022, 0.14],
		[0.016, 0.18],
		[0.016, 1.28],
		[0.026, 1.29],
		[0.026, 1.315],
		[0.014, 1.32],
		[0.012, 1.45],
	];
	const base = mesh(
		new T.LatheGeometry(
			profile.map(([r, h]) => new T.Vector2(r, h)),
			48
		),
		brass,
		x,
		0,
		z
	);
	base.name = 'Brass standard lamp';
	// The arm reaches back over the chair arm, leaving the base outside the sofa.
	const neck = new T.CatmullRomCurve3([
		new T.Vector3(x, 1.45, z),
		new T.Vector3(x, 1.58, z - 0.035),
		new T.Vector3(x + 0.04, 1.62, z - 0.19),
		new T.Vector3(x + 0.085, 1.57, z - 0.29),
	]);
	mesh(new T.TubeGeometry(neck, 32, 0.012, 12, false), brass, 0, 0, 0);
	const socket = neck.getPoint(1);
	const lap = new T.Vector3(shell.east + 0.87, 0.68, 0.06);
	const axis = lap.clone().sub(socket).normalize();
	const head = new T.Group();
	head.position.copy(socket);
	head.quaternion.setFromUnitVectors(new T.Vector3(0, -1, 0), axis);
	scene.add(head);
	const glow = workshop.surface(32, 128, (ctx, w, h) => {
		const falloff = ctx.createLinearGradient(0, 0, 0, h);
		for (const [at, tint] of [[0, '#8d7966'], [0.21, '#d8b797'], [0.54, '#fff4d4'],
			[0.83, '#d4ba97'], [1, '#b99c78']] as const) falloff.addColorStop(at, tint);
		ctx.fillStyle = falloff;
		ctx.fillRect(0, 0, w, h);
	}).texture;
	const opal = mat(0xd6cbb5, {
		emissiveMap: glow,
		roughness: 0.38,
		side: T.DoubleSide,
		emissive: 0xffca85,
		emissiveIntensity: 0.48,
	});
	opal.userData.lampHousing=true;
	opal.userData.optics='opal';
	const contour = [
		[0.031, -0.032],
		[0.048, -0.048],
		[0.072, -0.065],
		[0.101, -0.104],
		[0.143, -0.151],
		[0.148, -0.155],
		[0.146, -0.162],
		[0.14, -0.163],
	];
	const shade = new T.Mesh(
		new T.LatheGeometry(contour.map(([r, h]) => new T.Vector2(r, h)), 48),
		opal
	);
	shade.name = 'Reading lamp opal shade';
	head.add(shade);
	const holder = new T.Mesh(
		new T.LatheGeometry([
			[0.013, -0.026], [0.013, -0.037], [0.0114, -0.037],
			[0.0114, -0.04], [0.035, -0.04],
			[0.028, 0.01], [0, 0.01],
		].map(([r,h]) => new T.Vector2(r,h)), 32),
		brass
	);
	holder.name = 'Reading lamp holder';
	head.add(holder);
	// The 22 mm bayonet cap seats twelve millimetres into the holder.
	// Cap to pip is 80 mm; the bulb's maximum diameter is 55 mm.
	const bulb = new T.Group();
	bulb.name = 'Bayonet reading bulb';
	bulb.position.y = -0.028;
	head.add(bulb);
	const cap = new T.Mesh(new T.CylinderGeometry(0.0109,0.0109,0.019,32),brass);
	cap.position.y = -0.0095;
	bulb.add(cap);
	const pins = new T.Mesh(new T.CylinderGeometry(0.0011,0.0011,0.025,8),brass);
	pins.rotation.z = Math.PI / 2;
	pins.position.y = -0.0075;
	bulb.add(pins);
	const glass = mat(0xf8f2e7, {transparent:true, opacity:0.13, roughness:0.13, depthWrite:false});
	glass.userData.optics = 'glass';
	const envelope = new T.Mesh(new T.LatheGeometry([
		[0,-0.080],[0.0016,-0.079],[0.0028,-0.076],[0.009,-0.075],
		[0.017,-0.072],[0.0235,-0.066],[0.027,-0.059],[0.0275,-0.053],
		[0.026,-0.045],[0.022,-0.038],[0.016,-0.031],[0.012,-0.025],[0.0104,-0.019],
	].map(([r,h]) => new T.Vector2(r,h)),32),glass);
	envelope.name = 'Reading bulb envelope';
	bulb.add(envelope);

	// Two separate lead-in wires carry a spring of tungsten across the bulb.
	const coilCentre = -0.053, coilRadius = 0.0024, halfSpan = 0.009;
	const coilPoints = Array.from({length:57},(_,i) => {
		const t = i / 56, angle = t * 14 * Math.PI;
		return new T.Vector3((2*t-1)*halfSpan,coilCentre + coilRadius*Math.cos(angle),coilRadius*Math.sin(angle));
	});
	const tungsten = mat(0x38312a,{roughness:0.64,emissive:0xffb45c});
	tungsten.userData.lampHousing=true;
	tungsten.userData.optics='emitter';
	const coil = new T.Mesh(new T.TubeGeometry(new T.CatmullRomCurve3(coilPoints),84,0.00042,5,false),tungsten);
	coil.name = 'Reading bulb filament';
	bulb.add(coil);
	for (const side of [-1,1]) {
		const lead = new T.CatmullRomCurve3([
			new T.Vector3(side*0.003,-0.019,0),new T.Vector3(side*0.003,-0.032,0),
			new T.Vector3(side*halfSpan,-0.043,0),new T.Vector3(side*halfSpan,coilCentre+coilRadius,0),
		]);
		bulb.add(new T.Mesh(new T.TubeGeometry(lead,10,0.00048,5,false),black));
	}
	bulb.traverse(part => { if (part instanceof T.Mesh) part.userData.castsShadow = false; });
	const lamp = new T.SpotLight(0xffcf9d, electricFittings.floor.intensity, 4, 1.03, 0.88, 2);
	lamp.name = 'Sofa floor lamp';
	lamp.castShadow = true;
	lamp.shadow.mapSize.set(512, 512);
	lamp.shadow.camera.near = 0.04;
	lamp.shadow.normalBias = 0.001;
	lamp.position.copy(socket).addScaledVector(axis, -(bulb.position.y + coilCentre));
	lamp.target.position.copy(lap);
	const spill = new T.PointLight(0xffd7a6, electricFittings.floorSpill.intensity, 3, 2);
	spill.position.copy(socket).addScaledVector(axis, 0.13);
	scene.add(lamp, lamp.target, spill);
	const knob = mesh(
		new T.CylinderGeometry(0.023, 0.023, 0.038, 20),
		black,
		x + 0.023,
		1.3,
		z
	);
	knob.rotation.z = Math.PI / 2;
	knob.name = 'Floor lamp rotary switch';
	const grip = mesh(
		new T.BoxGeometry(0.012, 0.05, 0.014),
		brass,
		x + 0.044,
		1.3,
		z
	);
	for (const part of [knob, grip]) {
		part.userData.pressSwitch = () => {
			const lampOn = switchPower();
			grip.rotation.x = lampOn ? 0 : Math.PI / 2;
		};
		targets.push(part);
	}
	finishLamp();
	const switchPower = connectAppliance(workshop, targets, {
		socket: { name: 'Floor lamp socket', wall: 'east', along: 0.87, height: 0.31 },
		device: base,
		inlet: [-0.14, 0.036, 0],
		via: plug => [
			[x - 0.18, 0.016, z + 0.012],
			[shell.east + 0.27, 0.013, 1.03],
			[shell.east + 0.16, 0.014, 1.09],
			[shell.east + 0.13, 0.046, 1.07],
			[plug.x + 0.012, 0.2, plug.z],
		],
		setPowered(on) {
			lamp.intensity = on ? electricFittings.floor.intensity : 0;
			spill.intensity = on ? electricFittings.floorSpill.intensity : 0;
			opal.emissiveIntensity = on ? 0.48 : 0;
			tungsten.emissiveIntensity = on ? 4 : 0;
		},
	});
	return lamp;
}
