import { letterFrontBoard } from './book-binding.js';
import * as T from 'three';
import type { GetCallboxEventsSuccessResponse } from '#root/project/me/zemn/hook/useZemnMeApi.js';
import type { CalendarEvent } from '#root/project/me/zemn/app/availability/ical.js';
import { diaryPages } from './appointment-diary.js';
import type { JournalInventory } from './journal-volume.js';
import { cabinetBinding, type CabinetVolume } from './cupboard-layout.js';
import { edition, type BookSpread } from './book-layout.js';
import { cabinetKey } from './cabinet-key.js';
import type { DrawerAccess } from './drawer-lock.js';
import type { SceneWorkshop } from './scene-workshop.js';

export interface RegisterAccess extends DrawerAccess {
	journal: JournalInventory | undefined;
	canReadJournal(owner: string): boolean;
	journalDay(at: string): Promise<readonly { recordedAt: string; title: string; pages: string[][] }[]>;
	appointments(): Promise<readonly CalendarEvent[]>;
	zone(): string;
	canReadLog(): boolean;
	keyEvents(cursor?: string): Promise<GetCallboxEventsSuccessResponse>;
}

export function fitRegisterCabinet(w: SceneWorkshop, targets: T.Object3D[], access: RegisterAccess,
	x: number, bottom: number, front: number, width: number, height: number, volumes: readonly { book: CabinetVolume; offset: number }[]) {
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
	function register(volume: CabinetVolume, offset: number) {
		const journal = typeof volume === 'string' ? undefined : volume;
		const dates = journal && new Intl.DateTimeFormat(w.languages, { timeZone: journal.zone, dateStyle: 'medium' });
		const range = dates && journal ? dates.formatRange(new Date(journal.days[0]!), new Date(journal.days.at(-1)!)) : '';
		const title = typeof volume === 'string' ? w.text(volume) : w.text('Journal');
		const log = volume === 'Key register';
		const book = new T.Mesh(w.cube, log ? w.dark : w.leather);
		book.name = journal ? title + ' · ' + range : log ? 'Key register' : 'Appointment diary';
		const { depth, spineOut, width: displayedWidth, reach } = cabinetBinding(volume);
		const height = 0.19, foreEdge = front - 0.024;
		book.scale.set(displayedWidth, height, reach);
		book.position.set(x + offset, bottom + height / 2, foreEdge - reach / 2);
		book.userData.shelved = true;
		book.userData.spineOut = spineOut;
		book.userData.body = book;
		// A brass divider supports the binding and stays behind its lettered edge.
		w.box(w.brass, x + offset - displayedWidth / 2 - 0.001, bottom + 0.055,
			foreEdge - 0.082, 0.002, 0.11, 0.10);
		const density = 4096;
		const { texture } = w.surface(Math.ceil(displayedWidth * density), Math.ceil(height * density), (c, width, h) => {
			c.fillStyle = log ? '#30453f' : '#71443a';
			c.fillRect(0, 0, width, h);
			c.strokeStyle = c.fillStyle = '#efdbab';
			for (const y of [0.045, 0.055, 0.945, 0.955])
				c.fillRect(width * 0.1, h * y, width * 0.8, 2);
			c.translate(width / 2, h / 2);
			if (spineOut) c.rotate(Math.PI / 2);
			const length = (spineOut ? h : width) * 0.85;
			const typeSize = Math.min(46, (spineOut ? width : h) * 0.69);
			c.textAlign = 'center';
			c.textBaseline = 'middle';
			c.font = 'bold ' + typeSize + 'px Georgia';
			c.fillText(range ? title + ' · ' + range : title, 0, 0, length);
		});
		const label = new T.Mesh(new T.PlaneGeometry(1, 1), w.mat(0xffffff, { map: texture }));
		label.position.z = 0.5 + 0.0001 / reach;
		book.add(label);
		if (spineOut) book.userData.coverMaterial = letterFrontBoard(w, book, book.name);
		w.scene.add(book);
		targets.push(book);
		let enabled = false, generation = 0;
		let cursor: string | undefined, pending = false;
		let pages: BookSpread[] = [];
		let nextDay = 0;
		function clear() {
			generation++;
			nextDay = 0;
			pages = [];
			cursor = undefined;
			pending = false;
			delete book.userData.edition;
		}
		function readable() {
			return !!owner && access.visitor() === owner && open && angle > 1.3 && (!log || access.canReadLog())
				&& (!journal || (owner === journal.owner && access.canReadJournal(owner)));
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
		const message = (line: string): BookSpread => ({ label: title, pages: [[line], []] });
		function bind(spreads: BookSpread[]) {
			const id = journal ? `journal/${journal.owner}/${journal.days[0]}` : `register/${volume}`;
			book.userData.edition = { ...edition(id, spreads, 'hardcover'), ...(journal && { pages: journal.pages + 4 }), width: 0.145,
				height: 0.19, trimWidth: 0.14, trimHeight: 0.185, depth,
				grams: journal ? (Math.ceil(journal.pages / 2) + 2) * 0.14 * 0.185 * 85 + 0.005 * 0.145 * 0.19 * 700000 : 210 };
		}
		async function load() {
			const request = generation;
			pending = true;
			try {
				if (journal) {
					const at = journal.days[nextDay]!;
					const entries = await access.journalDay(at);
					if (request !== generation || !readable()) return;
					const stamp = new Intl.DateTimeFormat(w.languages, { timeZone: journal.zone, dateStyle: 'long' });
					const date = stamp.format(new Date(at));
					for (const entry of [...entries].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt))) {
						const label = [date, entry.title].filter(Boolean).join(' · ');
						for (let i = 0; i < entry.pages.length; i += 2)
							pages.push({ label, pages: entry.pages.slice(i, i + 2) });
					}
					if (!entries.length) pages.push(message(date));
					nextDay++;
					bind(nextDay < journal.days.length ? [...pages, message(w.text('Reading journal…'))] : [...pages]);
				} else if (log) {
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
						pages.push({ diary: true, label: title + ' · ' + zone,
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
					if (journal) nextDay = journal.days.length;
					bind([message(w.text(journal ? 'Journal unavailable. Reopen to retry.' : log ? 'Key history unavailable. Reopen to retry.' : 'Calendar unavailable. Reopen to retry.'))]);
				}
			} finally {
				if (request === generation) pending = false;
			}
		}
		book.userData.openRegister = () => {
			if (!readable()) return false;
			clear();
			bind([message(w.text(journal ? 'Reading journal…' : log ? 'Reading key history…' : 'Consulting the calendar…'))]);
			void load();
			return true;
		};
		book.userData.readRegisterPage = (index: number) => {
			if (readable() && (cursor || (journal && nextDay < journal.days.length)) && !pending && index === pages.length + 1) void load();
		};
		return update;
	}
	const books = volumes.map(({ book, offset }) => register(book, offset));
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
