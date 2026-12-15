import { buildTassel } from './tassel.js';
import { fitCabinetCircuit } from './cabinet-circuit.js';
import { diaryPages } from './appointment-diary.js';
import { edition, type BookSpread } from './book-layout.js';
import type { CalendarEvent } from '#root/project/me/zemn/app/availability/ical.js';
import { cabinetInstruments } from './cabinet-instruments.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export interface DrawerAccess {
	visitor(): string | undefined;
	appointments(): Promise<readonly CalendarEvent[]>;
	zone(): string;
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
	// At the side of the bow the brass curves along the shaft axis. The
	// cord passes through the eye and settles on that same rail in either position.
	const suspension = new T.Group();
	suspension.position.set(-0.013, 0, bow.position.z);
	key.add(suspension);
	const tassel = buildTassel(6.2, {
		silk: 0x305c50, shadow: 0x193c37, braid: 0xb08642, twist: 0xd5b875, accent: 0x557965,
	});
	tassel.name = 'Passementerie key tassel';
	tassel.rotation.x = -Math.PI / 2;
	tassel.scale.setScalar(0.00054);
	suspension.add(tassel);
	const diary = new T.Mesh(workshop.cube, leather);
	diary.name = 'Appointment diary';
	diary.position.set(-0.222, -0.042, -0.18);
	diary.rotation.x = -Math.PI / 2;
	diary.scale.set(0.145, 0.19, 0.018);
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
		new T.PlaneGeometry(0.91, 0.34),
		mat(0xffffff, { map: title.texture })
	);
	label.position.z = 0.51;
	diary.add(label);
	const message = (line: string): BookSpread[] => [{ label: text('Appointments'), pages: [[line], []] }];
	const pending = message(text('Consulting the calendar…'));
	function bind(spreads: BookSpread[]) {
		return { ...edition(spreads, 'hardcover'), spreads, width: 0.145, height: 0.19,
			trimWidth: 0.14, trimHeight: 0.185, depth: 0.018, grams: 210 };
	}
	let generation = 0;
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
			generation++;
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
		if (!turned) {
			diary.visible = false;
			delete diary.userData.edition;
		}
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
		diary.visible = turned;
		sync();
	}
	for (const part of [plate, keyhole, shaft, bow, tassel]) {
		part.userData.pressSwitch = turn;
		targets.push(part);
	}
	diary.userData.body = diary;
	diary.userData.canRead = () => unlocked() && drawer.open;
	diary.userData.openDiary = () => {
		if (!unlocked() || !drawer.open || drawer.travel <= 0) return false;
		const request = ++generation;
		diary.userData.edition = bind(pending);
		const update = (spreads: BookSpread[]) => {
			if (request === generation && diary.userData.canRead())
				diary.userData.edition = bind(spreads);
		};
		void access.appointments().then(events =>
			update(diaryPages(events, access.zone(), workshop.languages))
		).catch(() => update(message(text('Calendar unavailable. Reopen to retry.'))));
		return true;
	};
	targets.push(diary);
	sync();
	return { sync, unlocked, instruments };
}
