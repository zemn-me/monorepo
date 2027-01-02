import { hingedLeaf, type HingeSound } from './house-door.js';
import { oakLeafMass } from './door-mechanics.js';
import { visitorLayer } from './visitor-layer.js';
import { closedCase, letterFrontBoard } from './book-binding.js';
import * as T from 'three';
import type { GetCallboxEventsSuccessResponse, journalWikiReader } from '#root/project/me/zemn/hook/useZemnMeApi.js';
import type { CalendarEvent } from '#root/project/me/zemn/app/availability/ical.js';
import { diaryPages } from './appointment-diary.js';
import { JournalInventoryChanged, sameJournalContents, journalSpreads, type Transcript, type JournalInventory, type JournalVolume } from './journal-volume.js';
import { indexedCabinetBook, titleLeaf, type CabinetIndexRow } from './book-matter.js';
import { cabinetBinding, type CabinetVolume } from './cupboard-layout.js';
import { edition, type BookSpread } from './book-layout.js';
import { cabinetKey } from './cabinet-key.js';
import type { DrawerAccess } from './drawer-lock.js';
import type { SceneWorkshop } from './scene-workshop.js';

export interface RegisterAccess extends DrawerAccess {
	journal: JournalInventory | undefined;
	readonly wiki?: ReturnType<typeof journalWikiReader> | undefined;
	canReadJournal(owner: string): boolean;
	refreshJournal(): void;
	journalRange(volume: JournalVolume, signal: AbortSignal): Promise<readonly Transcript[]>;
	appointments(signal: AbortSignal): Promise<readonly CalendarEvent[]>;
	zone(): string;
	logCredential(): object | undefined;
	keyEvents(cursor: string | undefined, signal: AbortSignal): Promise<GetCallboxEventsSuccessResponse>;
}

export function fitRegisterCabinet(w: SceneWorkshop, targets: T.Object3D[], access: RegisterAccess,
	x: number, bottom: number, front: number, width: number, height: number, volumes: readonly { book: CabinetVolume; offset: number }[]) {
	const group = new T.Group();
	group.name = 'Register cabinet';
	group.position.set(x, bottom, front);
	w.scene.add(group);
	let activeJournal: JournalVolume | undefined;
	let owner: string | undefined;
	let turned = false, open = false, angle = 0;
	const doors: T.Group[] = [];
	function toggle() {
		sync();
		if (!owner || !turned) return false;
		open = !open;
		if (open && access.canReadJournal(owner) && !access.journal?.recordings.length) access.refreshJournal();
		for (const book of books) book.update();
		return true;
	}
	const { lock, key, setTurned, parts, plate, keyhole } = cabinetKey(w, 'Register cabinet key');
	function turnKey() {
		sync();
		if (!owner || open || angle > 0) return;
		turned = !turned;
		setTurned(turned);
	}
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
		for (const panel of [door, field]) {
			panel.userData.toggleCabinet = toggle;
			targets.push(panel);
		}
	}
	for (const part of parts) {
		part.userData.pressSwitch = turnKey;
		targets.push(part);
	}
	function register(volume: CabinetVolume, offset: number) {
		const journal = typeof volume === 'string' ? undefined : volume;
		const dates = journal && new Intl.DateTimeFormat(w.languages, { timeZone: journal.zone, dateStyle: 'medium' });
		const range = dates && journal ? dates.formatRange(new Date(journal.recordings[0]!.recordedAt), new Date(journal.recordings.at(-1)!.recordedAt)) : '';
		const title = typeof volume === 'string' ? w.text(volume) : w.text('Journal') + ' · ' + volume.number;
		const log = volume === 'Key register', wiki = volume === 'Diary wiki';
		const requiresCredential = log || wiki;
		const { format, spineOut, shelfWidth: displayedWidth, reach } = cabinetBinding(volume);
		const cloth = w.cloth[log ? 1 : 0]!;
		const book = new T.Mesh(closedCase(format, spineOut), [cloth, w.paper]);
		book.name = journal ? title + ' · ' + range : volume === 'Appointments' ? 'Appointment diary' : String(volume);
		const { height } = format;
		const foreEdge = front - 0.024;
		book.scale.set(displayedWidth, height, reach);
		book.position.set(x + offset, bottom + height / 2, foreEdge - reach / 2);
		book.userData.shelved = true;
		book.userData.spineOut = spineOut;
		book.userData.body = book;
		book.userData.printLayer = visitorLayer;
		// A brass divider supports the binding and stays behind its lettered edge.
		const divider = new T.Mesh(w.cube, w.brass);
		divider.position.set(offset + displayedWidth / 2 + 0.001, 0.055, -0.106);
		divider.scale.set(0.002, 0.11, 0.10);
		group.add(divider);
		divider.castShadow = divider.receiveShadow = true;
		book.castShadow = book.receiveShadow = true;
		function letterShelfLabel() {
			const density = 4096;
			const { texture } = w.surface(Math.ceil(displayedWidth * density), Math.ceil(height * density), (c, width, h) => {
				c.fillStyle = '#' + cloth.color.getHexString();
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
			label.layers.set(visitorLayer);
			label.position.z = 0.5 + 0.0001 / reach;
			label.castShadow = label.receiveShadow = true;
			book.add(label);
		}
		w.scene.add(book);
		targets.push(book);
		const shelfZ = book.position.z;
		let pickup: AbortController | undefined;
		let retired = false;
		let credential: object | undefined;
		const currentCredential = () => wiki ? access.wiki : access.logCredential();
		function clear() {
			if (activeJournal === journal) activeJournal = undefined;
			pickup?.abort();
			pickup = undefined;
			credential = undefined;
			book.position.z = shelfZ;
			delete book.userData.edition;
			delete book.userData.readRegisterPage;
		}
		function authorized() {
			return !retired && !!owner && access.visitor() === owner && (!requiresCredential || !!currentCredential())
				&& (!journal || (owner === journal.owner && access.canReadJournal(owner)));
		}
		function readable() {
			return authorized() && (!requiresCredential || !pickup || credential === currentCredential()) && open && angle > 1.3;
		}
		let stocked = false, accessible = false;
		function update() {
			const allowed = authorized();
			// Closed doors hide the lettering. Paint only the first time this tray is revealed.
			if (allowed && open && book.children.length === 0) letterShelfLabel();
			if (allowed !== stocked) {
				stocked = allowed;
				book.visible = divider.visible = allowed;
			}
			if (accessible && !readable()) clear();
			accessible = readable();
		}
		book.visible = divider.visible = false;
		book.userData.canRead = readable;
		book.userData.stocked = authorized;
		book.userData.closeRegister = clear;
		const message = (line: string): BookSpread => ({ label: title, pages: [[line], []] });
		function bind(spreads: BookSpread[]) {
			const id = journal ? 'journal/' + journal.recordings[0]!.id + '/' + journal.recordings[0]!.firstCharacter : 'register/' + title;
			const bound = edition(id, spreads, 'journal');
			book.userData.edition = { ...bound, ...format };
		}
		function indexed(contents: BookSpread[], rows: CabinetIndexRow[], subtitle: string) {
			const firstLine = contents[0]?.pages[0]?.[0];
			const entries = !rows.length && firstLine ? [{ label: firstLine, spread: 0 }] : rows;
			return indexedCabinetBook(titleLeaf(title, '', subtitle), w.text('Index'), contents, entries);
		}
		async function openHistory(signal: AbortSignal, current: () => boolean) {
			const zone = access.zone();
			const stamp = new Intl.DateTimeFormat(w.languages, { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' });
			const pages: BookSpread[] = [];
			const rows: CabinetIndexRow[] = [];
			async function load(cursor?: string) {
				delete book.userData.readRegisterPage;
				try {
					const batch = await access.keyEvents(cursor, signal);
					if (!current()) return false;
					const lines = batch.events.map(event => {
						const name = [event.actorGivenName, event.actorFamilyName].filter(Boolean).join(' ') || event.actor;
						return [stamp.format(new Date(event.when)), name + ' · ' + w.text(event.action)];
					});
					for (let i = 0; i < lines.length; i += 10) {
						const sides = [0, 5].map((offset, side) => {
							const events = lines.slice(i + offset, i + offset + 5);
							if (events.length) {
								const first = events[0]![0]!, last = events.at(-1)![0]!;
								rows.push({ label: first === last ? first : first + ' – ' + last, spread: pages.length, side });
							}
							return ['', ...events.flat()];
						});
						pages.push({ diary: true, label: title + ' · ' + zone, pages: sides });
					}
					if (batch.nextCursor) {
						const loading: BookSpread = { ...message(w.text('Reading key history…')), loading: 'continuation' };
						const contents = indexed([...pages, loading], rows, zone);
						bind(contents);
						// Begin fetching six printed pages before the unbound leaves.
						const fetchAt = contents.indexOf(loading) - 3;
						book.userData.readRegisterPage = (index: number) => {
							if (current() && index >= fetchAt) return load(batch.nextCursor);
						};
					} else bind(indexed(pages.length ? pages : [message(w.text('No key history yet.'))], rows, zone));
				} catch (error) {
					if (!current()) return false;
					if (error instanceof DOMException && error.name === 'NotAllowedError') {
						clear();
						return false;
					}
					bind(indexed([...pages, message(w.text('Key history unavailable. Reopen to retry.'))], rows, zone));
				}
				return true;
			}
			return load();
		}
		book.userData.openRegister = async () => {
			if (!readable()) return false;
			clear();
			accessible = true;
			activeJournal = journal;
			credential = requiresCredential ? currentCredential() : undefined;
			pickup = new AbortController();
			const { signal } = pickup;
			// Pull the selected binding forward while the complete volume is fetched.
			if (spineOut) book.userData.coverMaterial ??= letterFrontBoard(w, book, book.name);
			book.position.z = shelfZ + 0.035;
			const reader = owner;
			const current = () => !signal.aborted && reader === owner && readable();
			let spreads: BookSpread[];
			try {
				if (wiki) {
					const { openWikiBook } = await import('./wiki-book.js');
					if (!current() || !access.wiki) return false;
					const prefetch = await openWikiBook(access.wiki, signal, current, bind, clear, w.text, w.languages);
					if (!prefetch || !current()) return false;
					book.userData.readRegisterPage = prefetch;
					prefetch(0);
					return true;
				} else if (journal) {
					const entries = await access.journalRange(journal, signal);
					if (!current()) return false;
					spreads = journalSpreads(journal, entries, w.languages);
				} else if (log) return await openHistory(signal, current);
				else {
					const zone = access.zone();
					const pages = diaryPages(await access.appointments(signal), zone, w.languages);
					const rows: CabinetIndexRow[] = [];
					for (const [spread, opening] of pages.entries()) {
						for (const [side, page] of opening.pages.entries()) {
							const day = page[0];
							if (day && day !== rows.at(-1)?.label) rows.push({ label: day, spread, side });
						}
					}
					spreads = indexed(pages, rows, zone);
				}
			} catch (error) {
				if (!current()) return false;
				activeJournal = undefined;
				if (wiki && error instanceof DOMException && error.name === 'NotAllowedError') {
					clear();
					return false;
				}
				if (error instanceof JournalInventoryChanged) {
					clear();
					access.refreshJournal();
					return false;
				}
				spreads = indexed([message(w.text(wiki ? 'Wiki unavailable. Reopen to retry.' : journal ? 'Journal unavailable. Reopen to retry.' : log ? 'Key history unavailable. Reopen to retry.' : 'Calendar unavailable. Reopen to retry.'))], [], range || access.zone());
			} finally {
				if (!signal.aborted) book.position.z = shelfZ;
			}
			if (!current()) return false;
			bind(spreads);
			return true;
		};
		return { journal, update, moveTo(offset: number) {
			book.position.x = x + offset;
			divider.position.x = offset + displayedWidth / 2 + 0.001;
		}, remove() {
			retired = true;
			book.visible = false;
			clear();
			book.removeFromParent();
			book.geometry.dispose();
			divider.removeFromParent();
			targets.splice(targets.indexOf(book), 1);
			for (const face of book.children) {
				if (!(face instanceof T.Mesh)) continue;
				face.geometry.dispose();
				face.material.map.dispose();
				face.material.dispose();
			}
		} };
	}
	let books = volumes.map(({ book, offset }) => register(book, offset));
	function sync() {
		const visitor = access.visitor();
		if (visitor !== owner) {
			owner = visitor;
			turned = false;
			setTurned(false);
			open = false;
			for(const hinge of hinges) hinge.setOpen(false,true);
			angle = 0;
		}
		if (key.visible !== !!owner) {
			key.visible = !!owner;
			for (const part of [plate, keyhole]) {
				if (key.visible) delete part.userData.toggleCabinet;
				else part.userData.toggleCabinet = toggle;
			}
		}
		for (const book of books) book.update();
	}
	const span=width/2-.004;
	const hinges=doors.map((leaf,i)=>hingedLeaf(leaf,i===0 ? -1.75 : 1.75,{
		width:span,mass:oakLeafMass(span,height-.005,.018),pivotHeight:height/2,kind:'cupboard',material:'timber',
	}));
	sync();
	function advance(dt:number,sound?:HingeSound) {
		sync();
		for(const hinge of hinges) {
			hinge.setOpen(open);
			hinge.advance(dt,sound);
		}
		angle=1.75*(open ? Math.min : Math.max)(hinges[0]!.progress,hinges[1]!.progress);
	}
	return Object.assign(advance, {
		activeJournal: () => activeJournal,
		restock(places: typeof volumes, keep?: JournalVolume) {
			const held = keep && books.find(binding => binding.journal === keep);
			if (held && keep) {
				for (const binding of books) if (binding !== held) binding.remove();
				books = places.map(({ book, offset }) => {
					if (typeof book !== 'string' && sameJournalContents(keep, book)) {
						held.moveTo(offset);
						return held;
					}
					return register(book, offset);
				});
				sync();
				return;
			}
			for (const book of books) book.remove();
			books = places.map(({ book, offset }) => register(book, offset));
			advance(0);
		},
	});
}
