import { shell } from './room-dimensions.js';
import { entryLightSwitch, type EntryCircuit } from './light-switch.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildPanelLight(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	z: number,
	circuit: Extract<EntryCircuit, 'instruments' | 'accelerometer'>,
	mountHeight: number,
	focusHeight: number
) {
	const { brass, mat, scene } = workshop;
	const fixture = new T.Group();
	scene.add(fixture);
	// A shaded bracket light throws light back across the board and hides the
	// filament from a reader in the aisle.
	const mount = new T.Vector3(shell.west - 0.025, mountHeight, z);
	const socket = new T.Vector3(shell.west - 0.45, mountHeight + 0.055, z);
	const focus = new T.Vector3(shell.west - 0.11, focusHeight, z);
	const axis = focus.clone().sub(socket).normalize();
	const up = new T.Vector3(0, 1, 0);
	const backplate = new T.Mesh(
		new T.CylinderGeometry(0.055, 0.055, 0.05, 32),
		brass
	);
	backplate.rotation.z = Math.PI / 2;
	backplate.position.copy(mount);
	fixture.add(backplate);
	const arm = new T.Mesh(
		new T.CylinderGeometry(0.009, 0.009, mount.distanceTo(socket), 20),
		brass
	);
	arm.position.copy(mount).lerp(socket, 0.5);
	arm.quaternion.setFromUnitVectors(
		up,
		socket.clone().sub(mount).normalize()
	);
	fixture.add(arm);
	const shade = new T.Mesh(
		new T.CylinderGeometry(0.09, 0.028, 0.079, 40, 1, true),
		brass
	);
	shade.position.copy(socket).addScaledVector(axis, 0.04);
	shade.quaternion.setFromUnitVectors(up, axis);
	fixture.add(shade);
	const diffuser = new T.Mesh(
		new T.CircleGeometry(0.084, 48),
		mat(0xffe8c4, { emissive: 0xffdaa6, emissiveIntensity: 0.45 })
	);
	diffuser.position.copy(socket).addScaledVector(axis, 0.078);
	diffuser.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), axis);
	fixture.add(diffuser);
	const panelLight = new T.SpotLight(
		0xffdfb0,
		16 * 0.085 * 0.8,
		2,
		0.94,
		0.35
	);
	panelLight.position.copy(socket).addScaledVector(axis, 0.09);
	panelLight.target.position.copy(focus);
	fixture.add(panelLight, panelLight.target);
	const intensity = panelLight.intensity;
	entryLightSwitch(
		workshop,
		targets,
		fixture,
		circuit,
		on => {
			panelLight.intensity = on ? intensity : 0;
			diffuser.material.emissiveIntensity = on ? 0.45 : 0;
		}
	);
	return fixture;
}
