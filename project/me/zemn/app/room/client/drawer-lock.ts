import { cabinetInstruments } from './cabinet-instruments.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export interface DrawerAccess {
	visitor(): string | undefined;
	openAppointments(): void;
}

export function fitDrawerLock(
	workshop: SceneWorkshop,
	drawer: { drawer: T.Group; open: boolean; travel: number },
	targets: T.Object3D[],
	access: DrawerAccess
) {
	const { brass, black, leather, mat, surface, text } = workshop;
	const lock = new T.Group();
	lock.position.set(0.135, 0.012, 0.018);
	drawer.drawer.add(lock);
	const plate = new T.Mesh(
		new T.CylinderGeometry(0.023, 0.023, 0.004, 28),
		brass
	);
	plate.rotation.x = Math.PI / 2;
	plate.scale.x = 0.77;
	lock.add(plate);
	const keyhole = new T.Mesh(
		new T.ShapeGeometry(
			new T.Shape()
				.moveTo(-0.004, -0.01)
				.lineTo(0.004, -0.01)
				.lineTo(0.002, 0.001)
				.absarc(0, 0.005, 0.005, -Math.PI / 3, (4 * Math.PI) / 3, false)
				.closePath()
		),
		black
	);
	keyhole.position.z = 0.0023;
	lock.add(keyhole);
	const key = new T.Group();
	key.name = 'Drawer key';
	lock.add(key);
	const shaft = new T.Mesh(
		new T.CylinderGeometry(0.003, 0.003, 0.039, 12),
		brass
	);
	shaft.rotation.x = Math.PI / 2;
	shaft.position.z = 0.0195;
	const bow = new T.Mesh(new T.TorusGeometry(0.013, 0.003, 10, 28), brass);
	bow.rotation.x = Math.PI / 2;
	bow.scale.y = 0.8;
	bow.position.z = 0.047;
	key.add(shaft, bow);
	const diary = new T.Mesh(new T.BoxGeometry(0.145, 0.018, 0.19), leather);
	diary.name = 'Appointment diary';
	diary.position.set(-0.222, -0.042, -0.18);
	drawer.drawer.add(diary);
	const title = surface(384, 180, (c, w, h) => {
		c.fillStyle = '#71443a';
		c.fillRect(0, 0, w, h);
		c.strokeStyle = c.fillStyle = '#e1cb8c';
		c.strokeRect(6, 6, w - 12, h - 12);
		c.font = '38px Georgia';
		c.textAlign = 'center';
		c.fillText(text('Appointments'), w / 2, h / 2 + 12, w - 22);
	});
	const label = new T.Mesh(
		new T.PlaneGeometry(0.132, 0.064),
		mat(0xffffff, { map: title.texture })
	);
	label.rotation.x = -Math.PI / 2;
	label.position.y = 0.0094;
	diary.add(label);
	let holder: string | undefined;
	let turned = false;
	const instruments = cabinetInstruments(
		workshop,
		targets,
		() => unlocked() && drawer.open && drawer.travel > 0.24
	);
	drawer.drawer.add(instruments.panel);
	function sync() {
		const visitor = access.visitor();
		if (holder !== visitor) {
			holder = visitor;
			turned = false;
			drawer.open = false;
		}
		key.visible = holder !== undefined;
		key.rotation.z = turned ? Math.PI / 2 : 0;
		diary.visible = turned;
		instruments.panel.visible = turned;
		if (
			!turned &&
			(instruments.time.value !== 'Local' ||
				instruments.sky.value !== 'Local' ||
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
	for (const part of [plate, keyhole, shaft, bow]) {
		part.userData.pressSwitch = turn;
		targets.push(part);
	}
	for (const part of [diary, label]) {
		part.userData.openAppointments = () => {
			if (unlocked() && drawer.open && drawer.travel > 0)
				access.openAppointments();
		};
		targets.push(part);
	}
	sync();
	return { sync, unlocked, instruments };
}
