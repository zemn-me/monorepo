import { cabinetKey } from './cabinet-key.js';
import { fitCabinetCircuit } from './cabinet-circuit.js';
import { cabinetInstruments } from './cabinet-instruments.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export interface DrawerAccess {
	visitor(): string | undefined;
}

export function fitDrawerLock(
	workshop: SceneWorkshop,
	drawer: { drawer: T.Group; open: boolean; travel: number },
	targets: T.Object3D[],
	access: DrawerAccess
) {
	const { lock, key, suspension, plate, keyhole, parts } = cabinetKey(workshop, 'Drawer key');
	lock.position.set(0.135, 0.012, 0.018);
	drawer.drawer.add(lock);
	let holder: string | undefined;
	let turned = false;
	const instruments = cabinetInstruments(
		workshop,
		targets,
		() => unlocked() && drawer.open && drawer.travel > 0.24
	);
	drawer.drawer.add(instruments.panel);
	fitCabinetCircuit(workshop, drawer.drawer, instruments.panel);
	function sync() {
		const visitor = access.visitor();
		if (holder !== visitor) {
			holder = visitor;
			turned = false;
			drawer.open = false;
		}
		key.visible = holder !== undefined;
		for (const part of [plate, keyhole]) {
			if (key.visible) delete part.userData.drawer;
			else part.userData.drawer = 1;
		}
		key.rotation.z = turned ? Math.PI / 2 : 0;
		suspension.rotation.z = -key.rotation.z;
		instruments.panel.visible = turned;
		if (
			!turned &&
			(instruments.time.value !== 'Local' ||
				instruments.sky.value !== 'Local' ||
				instruments.season.value !== 'Local' ||
				instruments.travel.value !== 'Study')
		)
			instruments.reset();
	}
	function unlocked() {
		sync();
		return turned;
	}
	function turn() {
		sync();
		if (!key.visible || drawer.open || drawer.travel > 0) return;
		turned = !turned;
		sync();
	}
	for (const part of parts) {
		part.userData.pressSwitch = turn;
		targets.push(part);
	}
	sync();
	return { sync, unlocked, instruments };
}
