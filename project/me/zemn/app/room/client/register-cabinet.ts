import * as T from 'three';
import type { GetCallboxEventsSuccessResponse } from '#root/project/me/zemn/hook/useZemnMeApi.js';
import type { CalendarEvent } from '#root/project/me/zemn/app/availability/ical.js';
import { diaryPages } from './appointment-diary.js';
import { edition, type BookSpread } from './book-layout.js';
import { cabinetKey } from './cabinet-key.js';
import type { DrawerAccess } from './drawer-lock.js';
import type { SceneWorkshop } from './scene-workshop.js';

export interface RegisterAccess extends DrawerAccess {
	appointments(): Promise<readonly CalendarEvent[]>;
	zone(): string;
	canReadLog(): boolean;
	keyEvents(cursor?: string): Promise<GetCallboxEventsSuccessResponse>;
}

export function fitRegisterCabinet(w: SceneWorkshop, targets: T.Object3D[], access: RegisterAccess,
	x: number, bottom: number, front: number, width: number, height: number) {
	const group = new T.Group();
	group.name = 'Register cabinet';
	group.position.set(x, bottom, front);
	w.scene.add(group);
	let owner = access.visitor(), open = false, angle = 0;
	const doors: T.Group[] = [];
	function toggle() {
		sync();
		if (!owner) return false;
		open = !open;
		return true;
	}
	const { lock, key, suspension } = cabinetKey(w, 'Register cabinet key');
	for (const side of [-1, 1]) {
		const hinge = new T.Group();
		hinge.position.x = side * (width / 2 - 0.002);
		group.add(hinge);
		doors.push(hinge);
		const span = width / 2 - 0.004, mid = -side * span / 2;
		const door = new T.Mesh(w.cube, w.timber);
		door.scale.set(span, height - 0.005, 0.018);
		door.position.set(mid, height / 2, 0);
		hinge.add(door);
		const field = new T.Mesh(w.cube, w.trim);
		field.scale.set(span - 0.052, height - 0.055, 0.009);
		field.position.set(mid, height / 2, 0.012);
		hinge.add(field);
		if (side === 1) {
			hinge.add(lock);
			lock.position.set(-span + 0.042, height / 2, 0.017);
		}
		hinge.traverse(part => {
			if (part instanceof T.Mesh) {
				part.userData.toggleCabinet = toggle;
				targets.push(part);
			}
		});
	}
	function register(title: 'Appointments' | 'Key register', offset: number) {
		const log = title === 'Key register';
		const book = new T.Mesh(w.cube, log ? w.dark : w.leather);
		book.name = log ? 'Key register' : 'Appointment diary';
		book.scale.set(0.145, 0.19, 0.018);
		book.position.set(x + offset, bottom + 0.096, front - 0.092);
		// A shallow oak display stand supports each cover from behind.
		w.box(w.trim, x + offset, bottom + 0.006, front - 0.112, 0.16, 0.012, 0.09);
		w.box(w.timber, x + offset, bottom + 0.068, front - 0.108, 0.10, 0.124, 0.014);
		book.position.y += 0.012;
		book.userData.shelved = true;
		book.userData.body = book;
		const { texture } = w.surface(480, 200, (c, width, h) => {
			c.fillStyle = log ? '#30453f' : '#71443a';
			c.fillRect(0, 0, width, h);
			c.strokeStyle = c.fillStyle = '#dfc68c';
			c.strokeRect(7, 7, width - 14, h - 14);
			c.textAlign = 'center';
			c.font = '50px Georgia';
			c.fillText(w.text(title), width / 2, h / 2 + 16, width - 26);
		});
		const label = new T.Mesh(new T.PlaneGeometry(0.92, 0.34), w.mat(0xffffff, { map: texture }));
		label.position.z = 0.51;
		book.add(label);
		w.scene.add(book);
		targets.push(book);
		let enabled = false, generation = 0;
		let cursor: string | undefined, pending = false;
		let pages: BookSpread[] = [];
		function clear() {
			generation++;
			pages = [];
			cursor = undefined;
			pending = false;
			delete book.userData.edition;
		}
		function readable() {
			return !!owner && access.visitor() === owner && open && angle > 1.3 && (!log || access.canReadLog());
		}
		function update() {
			const allowed = readable();
			if (enabled !== allowed) {
				clear();
				enabled = allowed;
				book.visible = allowed;
			}
		}
		book.visible = false;
		book.userData.canRead = readable;
		book.userData.closeRegister = clear;
		const message = (line: string): BookSpread => ({ label: w.text(title), pages: [[line], []] });
		function bind(spreads: BookSpread[]) {
			book.userData.edition = { ...edition(spreads, 'hardcover'), spreads, width: 0.145,
				height: 0.19, trimWidth: 0.14, trimHeight: 0.185, depth: 0.018, grams: 210 };
		}
		async function load() {
			const request = generation;
			pending = true;
			try {
				if (log) {
					const batch = await access.keyEvents(cursor);
					if (request !== generation || !readable()) return;
					cursor = batch.nextCursor;
					const zone = access.zone();
					const stamp = new Intl.DateTimeFormat(w.languages, { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' });
					const lines = batch.events.map(event => {
						const name = [event.actorGivenName, event.actorFamilyName].filter(Boolean).join(' ') || event.actor;
						return [stamp.format(new Date(event.when)), name + ' · ' + w.text(event.action)];
					});
					for (let i = 0; i < lines.length; i += 10)
						pages.push({ diary: true, label: w.text(title) + ' · ' + zone,
							pages: [0, 5].map(n => ['', ...lines.slice(i+n, i+n+5).flat()]) });
					if (!pages.length && !cursor) pages.push(message(w.text('No key history yet.')));
					bind(cursor ? [...pages, message(w.text('Reading key history…'))] : [...pages]);
				} else {
					const events = await access.appointments();
					if (request === generation && readable()) bind(diaryPages(events, access.zone(), w.languages));
				}
			} catch {
				if (request === generation && readable()) {
					cursor = undefined;
					bind([message(w.text(log ? 'Key history unavailable. Reopen to retry.' : 'Calendar unavailable. Reopen to retry.'))]);
				}
			} finally {
				if (request === generation) pending = false;
			}
		}
		book.userData.openRegister = () => {
			if (!readable()) return false;
			clear();
			bind([message(w.text(log ? 'Reading key history…' : 'Consulting the calendar…'))]);
			void load();
			return true;
		};
		book.userData.readRegisterPage = (index: number) => {
			if (readable() && cursor && !pending && index === pages.length) void load();
		};
		return update;
	}
	const books = [register('Appointments', -0.11), register('Key register', 0.11)];
	function sync() {
		const visitor = access.visitor();
		if (visitor !== owner) {
			owner = visitor;
			open = false;
			angle = 0;
		}
		key.visible = !!owner;
		key.rotation.z = open ? Math.PI / 2 : 0;
		suspension.rotation.z = -key.rotation.z;
		for (const update of books) update();
	}
	sync();
	return (dt: number) => {
		sync();
		angle = T.MathUtils.damp(angle, open ? 1.75 : 0, 9, dt);
		doors[0]!.rotation.y = -angle;
		doors[1]!.rotation.y = angle;
	};
}
