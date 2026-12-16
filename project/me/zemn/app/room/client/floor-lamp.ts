import { panelFieldDepth, shell } from './room-dimensions.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { lampFlex, wallSwitch } from './light-switch.js';

export const floorLampBase = { x: shell.east + 0.57, z: 0.94, halfX: 0.19, halfZ: 0.19 };

export function buildFloorLamp(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	electric: number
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
	mesh(
		new T.LatheGeometry(
			profile.map(([r, h]) => new T.Vector2(r, h)),
			48
		),
		brass,
		x,
		0,
		z
	).name = 'Brass standard lamp';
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
	const opal = mat(0xf4dfbd, {
		roughness: 0.38,
		side: T.DoubleSide,
		emissive: 0xffca85,
		emissiveIntensity: 0.48,
	});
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
	head.add(
		new T.Mesh(
			new T.LatheGeometry(
				contour.map(([r, h]) => new T.Vector2(r, h)),
				48
			),
			opal
		)
	);
	const holder = new T.Mesh(
		new T.CylinderGeometry(0.028, 0.035, 0.05, 32),
		brass
	);
	holder.position.y = -0.015;
	head.add(holder);
	const lamp = new T.SpotLight(0xffcf9d, electric * 0.74, 4, 1.03, 0.88, 2);
	lamp.name = 'Sofa floor lamp';
	lamp.position.copy(socket).addScaledVector(axis, 0.165);
	lamp.target.position.copy(lap);
	const spill = new T.PointLight(0xffd7a6, electric * 0.17, 3, 2);
	spill.position.copy(socket).addScaledVector(axis, 0.13);
	scene.add(lamp, lamp.target, spill);
	let socketOn = true,
		lampOn = true;
	function update() {
		const on = socketOn && lampOn;
		lamp.intensity = on ? electric * 0.74 : 0;
		spill.intensity = on ? electric * 0.17 : 0;
		opal.emissiveIntensity = on ? 0.48 : 0;
	}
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
			lampOn = !lampOn;
			grip.rotation.x = lampOn ? 0 : Math.PI / 2;
			update();
		};
		targets.push(part);
	}
	finishLamp();
	const plug = wallSwitch(
		workshop,
		targets,
		scene,
		[shell.east + panelFieldDepth, 0.31, 0.87],
		Math.PI / 2,
		'Floor lamp socket',
		on => {
			socketOn = on;
			update();
		},
		true
	);
	lampFlex(workshop, [
		[x - 0.14, 0.036, z],
		[x - 0.18, 0.016, z + 0.012],
		[shell.east + 0.27, 0.013, 1.03],
		[shell.east + 0.16, 0.014, 1.09],
		[shell.east + 0.13, 0.046, 1.07],
		[plug[0] + 0.012, 0.2, plug[2]],
		plug,
	]);
	return lamp;
}
