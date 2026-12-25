import type { BookSpread } from './book-layout.js';
import { journalVolumes } from './journal-volume.js';
import { observeInstalledSolids } from './testing/installed-solids.js';
import { createBookHandling } from './book-handling.js';
import { fitRegisterCabinet } from './register-cabinet.js';
import { expect, test } from '@jest/globals';
import * as T from 'three';
import { buildHeatPump } from './heat-pump.js';
import { buildChartBureau } from './bureau.js';
import { placeChairs } from './chairs.js';
import { buildTerrestrialGlobe } from './globe.js';
import { createSceneWorkshop } from './scene-workshop.js';
import { buildWritingDesk } from './writing-desk.js';
import { buildWritingTable } from './writing-table.js';

const axes = ['x', 'y', 'z'] as const;
const tolerance = 0.0001;

function furniture(
	visitor: () => string | undefined = () => undefined,
	measure?: (geometry: T.BufferGeometry, matrix: T.Matrix4) => void
) {
	const scene = new T.Scene();
	const texture = new T.Texture<HTMLImageElement>();
	const workshop = createSceneWorkshop(
		scene,
		texture,
		new T.Texture(),
		new T.Texture()
	);
	if (measure) observeInstalledSolids(workshop, (geometry, _material, matrix) => measure(geometry, matrix));
	// Artwork does not change the dimensions of its substrate.
	workshop.surface = (width, height) => ({ width, height, redraw() {},
		texture: new T.CanvasTexture({} as HTMLCanvasElement),
	});
	const profile = { author: 'A', role: '', host: '', skills: '', email: '' };
	const targets: T.Object3D[] = [];
	const heatPump = buildHeatPump(workshop);
	const desk = buildWritingDesk(
		workshop,
		texture,
		profile,
		['2009'],
		targets,
		heatPump,
		{ visitor }
	);
	const bureau = buildChartBureau({
		...workshop,
		oak: texture,
		targets,
	});
	buildWritingTable(workshop, texture, targets);
	placeChairs(workshop, targets);
	const globe = buildTerrestrialGlobe({
		...workshop,
		land: { features: [] },
		climate: { latitude: 45, longitude: 25 },
	});
	const drawers: { drawer: T.Group; open: boolean }[] = [...desk.drawers];
	for (const target of targets) {
		const record = target.userData.chartDrawer;
		if (record && !drawers.includes(record)) drawers.push(record);
	}
	expect(drawers).toHaveLength(9);
	if (measure) {
		scene.updateMatrixWorld(true);
		scene.traverse(part => {
			if (!(part instanceof T.Mesh) || drawers.some(d => d.drawer.getObjectById(part.id))) return;
			if (part instanceof T.InstancedMesh) {
				const matrix = new T.Matrix4();
				for (let i = 0; i < part.count; i++) {
					part.getMatrixAt(i, matrix);
					measure(part.geometry, matrix.premultiply(part.matrixWorld));
				}
			} else measure(part.geometry, part.matrixWorld);
		});
	}
	workshop.finishStaticMeshes();
	return {
		workshop,
		scene,
		heatPump,
		drawers,
		desk,
		globe,
		targets,
		advance() {
			desk.animateDrawers(1 / 30, () => {});
			bureau.animate(1 / 30, () => {});
			scene.updateMatrixWorld(true);
		},
	};
}

test('the pocket timetable lifts out of the open drawer for reading and returns folded', () => {
	const { desk, targets, advance, workshop } = furniture();
	const drawer = desk.drawers[0]!;
	const cover = drawer.drawer.getObjectByName('Pocket railway timetable')!;
	const reader = createBookHandling(workshop, [], new T.Box3(), undefined,
		new T.PerspectiveCamera(), null, new T.Group(), new T.Object3D(), { clientHeight: 768 });
	expect(targets).toContain(cover);
	reader.openItem(cover, null);
	expect(reader.isReading).toBe(false);
	desk.setDrawerOpen(0, true);
	for (let i = 0; i < 30; i++) advance();
	const origin = cover.position.clone();
	reader.openItem(cover, null);
	const now = performance.now();
	reader.animate(now + 1000);
	reader.animate(now + 2000);
	expect(reader.isReading).toBe(true);
	expect(cover.visible).toBe(false);
	expect(reader.held.visible).toBe(true);
	expect(reader.spread.scale.x).toBeCloseTo(1);
	expect(cover.userData.edition.spreads[0].pages).toEqual([
		['00.15', '03.15', '06.15', '09.15'], ['12.15', '15.15', '18.15', '21.15'],
	]);
	reader.putDownBook();
	reader.animate(now + 3000);
	reader.animate(now + 4000);
	expect(reader.isReading).toBe(false);
	expect(cover.visible).toBe(true);
	expect(cover.position.equals(origin)).toBe(true);
});

function clearanceFixture() {
	const fixed: T.Box3[] = [];
	const fixedBoards: T.Box3[] = [];
	const room = furniture(undefined, (geometry, matrix) => {
		geometry.computeBoundingBox();
		const bounds = geometry.boundingBox!.clone().applyMatrix4(matrix);
		fixed.push(bounds);
		// Only axis-aligned boards have physical faces on all six bounding planes.
		if (geometry instanceof T.BoxGeometry && [0, 1, 2].every(i => {
			const direction = new T.Vector3().setFromMatrixColumn(matrix, i).normalize();
			return axes.some(k => Math.abs(direction[k]) > 1 - 1e-9);
		})) fixedBoards.push(bounds);
	});
	return { room, fixed, fixedBoards };
}

function overlaps(a: T.Box3, b: T.Box3, axis: 'x' | 'y' | 'z') {
	return (
		a.max[axis] > b.min[axis] + tolerance &&
		b.max[axis] > a.min[axis] + tolerance
	);
}

test('all nine drawers clear the furniture and one another while opening, reversing and closing', () => {
	const { room, fixed } = clearanceFixture();
	room.advance();
	const closed = room.drawers.map(d => d.drawer.position.z);
	for (const [open, frames] of [
		[true, 6],
		[false, 3],
		[true, 20],
		[false, 30],
	] as const) {
		room.drawers.forEach(d => {
			d.open = open;
		});
		for (let frame = 0; frame < frames; frame++) {
			room.advance();
			const moving = room.drawers.flatMap(({ drawer }, owner) =>
				drawer.children.map(child => ({
					owner,
					box: new T.Box3().setFromObject(child),
				}))
			);
			for (const { owner, box } of moving) {
				const collides = (other: T.Box3) =>
					axes.every(axis => overlaps(box, other, axis));
				const hit =
					fixed.find(collides) ??
					moving.find(m => m.owner !== owner && collides(m.box))?.box;
				if (hit)
					throw Error(
						`Drawer ${owner}, frame ${frame}: ${JSON.stringify(box)} intersects ${JSON.stringify(hit)}`
					);
			}
		}
		room.drawers.forEach((d, i) => {
			if (open) expect(d.drawer.position.z).toBeGreaterThan(closed[i]!);
			else if (frames === 30)
				expect(d.drawer.position.z).toBeCloseTo(closed[i]!, 6);
		});
	}
});

test('the six chart drawers retain both pick targets and their sound contact as the fittings move', () => {
	const room = furniture();
	const hits = room.targets.filter(target => target.userData.chartDrawer);
	expect(hits).toHaveLength(12);
	const contacts = new Map<T.Mesh,T.Vector3>();
	for (const hit of hits) {
		const { drawer, bottom } = hit.userData.chartDrawer;
		expect(hit.parent).toBe(drawer);
		expect(bottom.parent).toBe(drawer);
		expect(drawer.children.length).toBeLessThan(10);
		contacts.set(bottom,bottom.getWorldPosition(new T.Vector3()));
		hit.userData.chartDrawer.open = true;
	}
	expect(contacts.size).toBe(6);
	// At a tenth of a second the hand has started the pull, with most of it still to go.
	for (let i = 0; i < 3; i++) room.advance();
	for (const [bottom,closed] of contacts) {
		const fraction = bottom.getWorldPosition(new T.Vector3()).distanceTo(closed) / 0.24;
		expect(fraction).toBeGreaterThan(0.2);
		expect(fraction).toBeLessThan(0.4);
	}
});

test('drawer boards and cards clear overlapping depth planes throughout their travel', () => {
	const { room, fixedBoards } = clearanceFixture();
	room.advance();
	room.drawers.forEach(d => {
		d.open = true;
	});
	for (let frame = 0; frame < 21; frame++) {
		const boards = room.drawers.flatMap(d =>
			d.drawer.children
				.filter(
					m =>
						m instanceof T.Mesh &&
						(m.geometry instanceof T.BoxGeometry ||
							m.geometry instanceof T.PlaneGeometry)
				)
				.map(m => new T.Box3().setFromObject(m))
		);
		for (const [i, a] of boards.entries()) {
			for (const b of [...boards.slice(i + 1), ...fixedBoards]) {
				for (const axis of axes) {
					// Require an overlapping area; an edge or butt joint cannot flicker.
					if (
						!axes.every(
							k =>
								k === axis ||
								Math.min(a.max[k], b.max[k]) -
									Math.max(a.min[k], b.min[k]) >
									tolerance
						)
					)
						continue;
					for (const side of ['min', 'max'] as const) {
						if (Math.abs(a[side][axis] - b[side][axis]) < tolerance)
							throw Error(
								`Drawer face ${i} at frame ${frame}: coincident ${axis} faces at ${a[side][axis]}`
							);
					}
				}
			}
		}
		room.advance();
	}
});

test('the desk globe sits on the blotter and turns independently of its base', () => {
	const { globe, scene } = furniture();
	const blotter = scene.children.find(
		o =>
			o instanceof T.Mesh &&
			o.geometry instanceof T.PlaneGeometry &&
			o.rotation.x === -Math.PI / 2
	)!;
	const surface = new T.Box3().setFromObject(blotter);
	const bounds = new T.Box3().setFromObject(globe.stand, true);
	expect(bounds.min.y).toBeCloseTo(surface.max.y, 4);
	expect(bounds.min.x).toBeGreaterThan(surface.min.x);
	expect(bounds.max.x).toBeLessThan(surface.max.x);
	expect(bounds.min.z).toBeGreaterThan(surface.min.z);
	expect(bounds.max.z).toBeLessThan(surface.max.z);
	const pin = globe.pin.getWorldPosition(new T.Vector3());
	globe.spin(Math.PI / 2);
	expect(
		globe.pin.getWorldPosition(new T.Vector3()).distanceTo(pin)
	).toBeGreaterThan(0.05);
	expect(globe.stand.rotation.y).toBe(0.24);
});

test('cold lights the hearth independently of AC power and warm weather restores cooling', () => {
	const { drawers, heatPump, targets } = furniture();
	const remote = drawers[2]!.drawer.getObjectByName('Heat pump remote')!;
	const body = remote.getObjectByName('Power')!;
	expect(targets).toContain(body);
	expect(heatPump.update(12, 1)).toBe(0);
	expect(heatPump.fireLit).toBe(true);
	body.userData.pressSwitch();
	expect(heatPump.update(12, 1)).toBe(0);
	expect(heatPump.fireLit).toBe(true);
	expect(heatPump.update(30, 1)).toBe(0);
	expect(heatPump.fireLit).toBe(false);
	body.userData.pressSwitch();
	expect(heatPump.update(30, 1)).toBeGreaterThan(0);
});

test('raising the automatic setpoint to 30°C starts the pump in winter', () => {
	const { heatPump, drawers } = furniture();
	const remote = drawers[2]!.drawer.getObjectByName('Heat pump remote')!;
	const warmer = remote.getObjectByName('Temp +')!;
	expect(heatPump.update(12, 1)).toBe(0);
	expect(heatPump.fireLit).toBe(true);
	for (let i = 0; i < 8; i++) warmer.userData.pressSwitch();
	expect(heatPump.settings.temperature).toBe(30);
	expect(heatPump.update(12, 1)).toBeGreaterThan(0);
	expect(heatPump.fireLit).toBe(false);
	expect(heatPump.update(30, 1)).toBe(0);
});

test('the handset controls the setpoint, fan output, vane and shutoff timer', () => {
	const { heatPump, drawers, targets } = furniture();
	const remote = drawers[2]!.drawer.getObjectByName('Heat pump remote')!;
	function press(key: string) {
		const button = remote.getObjectByName(key)!;
		expect(targets).toContain(button);
		button.userData.pressSwitch();
	}
	press('Mode');
	expect(heatPump.update(22, 1)).toBe(0);
	press('Temp −');
	expect(heatPump.update(22, 1)).toBeGreaterThan(0);
	press('Temp +');
	expect(heatPump.update(22, 1)).toBe(0);
	press('Mode');
	expect(heatPump.update(10, 1)).toBeGreaterThan(0);
	expect(heatPump.fireLit).toBe(false);
	expect(heatPump.update(22, 1)).toBe(0);
	press('Mode');
	press('Fan');
	const low = heatPump.update(10, 1);
	expect(low).toBeGreaterThan(0);
	expect(heatPump.fireLit).toBe(true);
	press('Fan');
	const medium = heatPump.update(10, 1);
	expect(medium).toBeGreaterThan(low);
	press('Fan');
	expect(heatPump.update(10, 1)).toBeGreaterThan(medium);
	press('Power');
	expect(heatPump.update(10, 1)).toBe(0);
	expect(heatPump.fireLit).toBe(true);
	press('Power');
	press('Quiet');
	const quiet = heatPump.update(10, 1);
	expect(quiet).toBeGreaterThan(0);
	expect(quiet).toBeLessThan(low);
	expect(heatPump.fireLit).toBe(true);
	press('Swing');
	expect(heatPump.settings.swing).toBe(true);
	press('Timer');
	expect(heatPump.update(22, 3599)).toBeGreaterThan(0);
	expect(heatPump.update(22, 1)).toBe(0);
	expect(heatPump.settings.power).toBe(false);
});

test('the desk drawer requires its current visitor to turn the key', () => {
	let visitor: string | undefined;
	const room = furniture(() => visitor);
	const drawer = room.desk.drawers[1]!;
	const key = drawer.drawer.getObjectByName('Drawer key')!;
	const tassel = key.getObjectByName('Passementerie key tassel')!;
	const down = () => new T.Vector3(0, 0, -1).applyQuaternion(tassel.getWorldQuaternion(new T.Quaternion()));
	expect(room.desk.setDrawerOpen(1, true)).toBe('locked');
	expect(key.visible).toBe(false);
	expect(drawer.open).toBe(false);
	visitor = 'first visitor';
	room.advance();
	expect(key.visible).toBe(true);
	expect(room.desk.setDrawerOpen(1, true)).toBe('locked');
	expect(drawer.open).toBe(false);
	expect(down().y).toBeCloseTo(-1);
	tassel.userData.pressSwitch();
	expect(down().y).toBeCloseTo(-1);
	expect(room.desk.setDrawerOpen(1, true)).toBe('free');
	room.advance();
	expect(drawer.travel).toBeGreaterThan(0);
	visitor = 'second visitor';
	room.advance();
	expect(drawer.open).toBe(false);

	visitor = undefined;
	room.advance();
	expect(key.visible).toBe(false);
});

test('ending the visitor session resets a season selected on its own', () => {
	let visitor: string | undefined = 'visitor';
	const room = furniture(() => visitor);
	const drawer = room.desk.drawers[1]!.drawer;
	const season = room.desk.instruments.season;
	drawer.getObjectByName('Drawer key')!.children[0]!.userData.pressSwitch();
	room.desk.setDrawerOpen(1, true);
	for (let i = 0; i < 15; i++) room.advance();
	drawer.getObjectByName('Season selector')!.userData.pressSwitch();
	expect(season.value).toBe('Winter');

	visitor = undefined;
	room.advance();
	expect(season.value).toBe('Local');
});

test('cabinet controls require the open keyed drawer and reset when the visitor leaves', () => {
	let visitor: string | undefined = 'visitor';
	const room = furniture(() => visitor);
	const d = room.desk.drawers[1]!.drawer;
	const { time, sky, travel, dispatchedSeconds } = room.desk.instruments;
	const launched = 2000;
	const dispatch = () => d.getObjectByName('Dispatch train')!.userData.pressSwitch(performance.timeOrigin + launched);
	dispatch();
	expect(dispatchedSeconds(launched)).toBeUndefined();
	const press = (name: string) =>
		d.getObjectByName(name + ' selector')!.userData.pressSwitch();
	press('Passage');
	expect(travel.value).toBe('Study');
	d.getObjectByName('Drawer key')!.children[0]!.userData.pressSwitch();
	room.desk.setDrawerOpen(1, true);
	for (let i = 0; i < 15; i++) room.advance();
	press('Passage');
	press('Weather');
	press('Time');
	dispatch();
	expect(dispatchedSeconds(launched-8)).toBe(20.5);
	expect(dispatchedSeconds(launched+16)).toBeCloseTo(20.516,3);
	expect(dispatchedSeconds(launched+38000)).toBe(58.5);
	expect(dispatchedSeconds(launched+43200,t=>t<65)).toBeCloseTo(63.7);
	expect(dispatchedSeconds(launched+44700,t=>t<65)).toBeUndefined();
	expect([travel.value, sky.value, time.value]).toEqual([
		'Grounds',
		'Clear',
		'Noon',
	]);
	visitor = undefined;
	dispatch();
	expect(dispatchedSeconds(launched)).toBeUndefined();
	room.advance();
	expect([travel.value, sky.value, time.value]).toEqual([
		'Study',
		'Local',
		'Local',
	]);
});

test('the switchboard rests on the drawer floor and its contact shoes stay on the fixed rails', () => {
	const room = furniture(() => 'visitor');
	const d = room.desk.drawers[1]!;
	d.drawer.getObjectByName('Drawer key')!.children[0]!.userData.pressSwitch();
	room.desk.setDrawerOpen(1, true);
	const panel = d.drawer.getObjectByName('Cabinet of conditions')!;
	for (let frame = 0; frame < 16; frame++) {
		room.advance();
		const floor = new T.Box3().setFromObject(d.bottom);
		expect(new T.Box3().setFromObject(panel).min.y).toBeCloseTo(floor.max.y, 5);
		const rails = room.scene.children.filter(c => c.name === 'Cabinet contact rail');
		const shoes = d.drawer.children.filter(c => c.name === 'Drawer contact shoe');
		expect(shoes).toHaveLength(2);
		shoes.forEach((shoe, i) => {
			const moving = new T.Box3().setFromObject(shoe);
			const fixed = new T.Box3().setFromObject(rails[i]!);
			expect(moving.max.x).toBeCloseTo(fixed.min.x, 5);
			expect(moving.min.z).toBeGreaterThan(fixed.min.z);
			expect(moving.max.z).toBeLessThan(fixed.max.z);
		});
	}
});

test('the register cabinet guards both books and discards a late key-history response after logout', async () => {
	const room = furniture();
	const workshop = createSceneWorkshop(room.scene, new T.Texture(), new T.Texture(), new T.Texture());
	workshop.surface = (width, height) => ({ width, height, redraw() {}, texture: new T.CanvasTexture({} as HTMLCanvasElement) });
	let visitor: string | undefined, logs = false, appointments = 0;
	let credential = {};
	const cursors: (string | undefined)[] = [];
	let release = () => {};
	let continuationError: Error | undefined = Error('unavailable');
	const advance = fitRegisterCabinet(workshop, [], {
		journal: undefined, canReadJournal: () => false, refreshJournal() {}, journalRange: async () => [],
		visitor: () => visitor, logCredential: () => logs ? credential : undefined, zone: () => 'Europe/London',
		appointments: async () => { appointments++; return []; },
		keyEvents: async cursor => {
			cursors.push(cursor);
			if (cursor && continuationError) throw continuationError;
			if (cursor) await new Promise<void>(resolve => { release = resolve; });
			return { events: [{ id: 'sample', when: '2026-12-15T12:00:00Z', open: true,
				actor: 'Sample visitor', action: 'unlocked' }], nextCursor: cursor ? undefined : 'older' };
		},
	}, 0, 1, 0, 1.05, 0.28, [{ book: 'Appointments', offset: -0.11 }, { book: 'Key register', offset: 0.11 }]);
	const cabinet = room.scene.getObjectByName('Register cabinet')!;
	const pull = cabinet.children[0]!.children[0]!.userData.toggleCabinet;
	const diary = room.scene.getObjectByName('Appointment diary')!;
	const register = room.scene.getObjectByName('Key register')!;
	expect(pull()).toBe(false);
	expect(await register.userData.openRegister()).toBe(false);
	visitor = 'reader';
	advance(0);
	expect(diary.visible).toBe(true);
	expect(await diary.userData.openRegister()).toBe(false);
	const key = cabinet.getObjectByName('Register cabinet key')!;
	const turn = key.children[0]!.userData.pressSwitch;
	expect(pull()).toBe(false);
	turn();
	expect(key.rotation.z).toBeCloseTo(Math.PI / 2);
	expect(await diary.userData.openRegister()).toBe(false);
	expect(pull()).toBe(true);
	advance(1);
	turn();
	expect(key.rotation.z).toBeCloseTo(Math.PI / 2);
	expect(pull()).toBe(true);
	advance(0.1);
	turn();
	expect(key.rotation.z).toBeCloseTo(Math.PI / 2);
	advance(2);
	turn();
	expect(key.rotation.z).toBe(0);
	expect(pull()).toBe(false);
	turn();
	expect(pull()).toBe(true);
	advance(1); advance(1);
	expect(await diary.userData.openRegister()).toBe(true);
	expect(appointments).toBe(1);
	const diaryEdition = diary.userData.edition.spreads as BookSpread[];
	expect(diaryEdition[1]!.pages[1]![0]).toBe('Appointments');
	for (const row of diaryEdition.flatMap(spread => spread.directory?.flat() ?? []))
		expect(diaryEdition[row.targets[0]!]!.pages[row.side!]![0]).toBe(row.label);
	expect(await register.userData.openRegister()).toBe(false);
	expect(cursors).toEqual([]);
	logs = true;
	advance(0);
	expect(register.visible).toBe(true);
	expect(diary.userData.canRead()).toBe(true);
	expect(diary.userData.edition).toBeDefined();
	expect(await register.userData.openRegister()).toBe(true);
	expect(cursors).toEqual([undefined]);
	expect(register.userData.edition.spreads[1].pages[1][0]).toBe('Key register');
	expect(register.userData.edition.spreads[2].directory[0][0].targets).toEqual([3]);
	expect(register.userData.edition.spreads[3].pages.flat()).toContain('Sample visitor · unlocked');
	await register.userData.readRegisterPage(0);
	expect(cursors).toEqual([undefined]);
	await register.userData.readRegisterPage(1);
	expect(register.userData.edition.spreads[3].pages.flat()).toContain('Sample visitor · unlocked');
	expect(register.userData.edition.spreads[4].pages.flat()).toContain('Key history unavailable. Reopen to retry.');
	continuationError = new DOMException('HTTP 403', 'NotAllowedError');
	expect(await register.userData.openRegister()).toBe(true);
	const held = createBookHandling(workshop, [], new T.Box3(), undefined,
		new T.PerspectiveCamera(), null, new T.Group(), new T.Object3D(), { clientHeight: 768 });
	held.openItem(register, null);
	expect(held.isReading).toBe(true);
	expect(await register.userData.readRegisterPage(4)).toBe(false);
	held.animate(performance.now());
	expect(held.isReading).toBe(false);
	expect(register.userData.edition).toBeUndefined();
	continuationError = undefined;
	expect(await register.userData.openRegister()).toBe(true);
	const pending = register.userData.readRegisterPage(1);
	expect(cursors).toEqual([undefined, 'older', undefined, 'older', undefined, 'older']);
	credential = {};
	advance(0);
	release();
	expect(await pending).toBe(false);
	expect(register.userData.edition).toBeUndefined();
	const reader = createBookHandling(workshop, [], new T.Box3(), undefined,
		new T.PerspectiveCamera(), null, new T.Group(), new T.Object3D(), { clientHeight: 768 });
	reader.openItem(diary, null);
	visitor = undefined;
	advance(1);
	reader.animate(performance.now());
	expect(reader.isReading).toBe(false);
	expect(register.userData.edition).toBeUndefined();
	expect(diary.userData.edition).toBeUndefined();
	expect(register.visible).toBe(false);
	expect(key.visible).toBe(false);
	visitor = 'next reader';
	advance(0);
	expect(key.visible).toBe(true);
	expect(key.rotation.z).toBe(0);
	expect(pull()).toBe(false);
});

test('a stocked voice volume has its final thickness and fetches both dates together only on pickup', async () => {
	const scene = new T.Scene();
	const w = createSceneWorkshop(scene, new T.Texture(), new T.Texture(), new T.Texture());
	const sheets: number[][] = [];
	w.surface = (width, height) => {
		sheets.push([width, height]);
		return { width, height, redraw() {}, texture: new T.CanvasTexture({} as HTMLCanvasElement) };
	};
	const entries = [
		{ id: 'older', revision: 'older-1', recordedAt: '2025-12-31T12:00:00Z', title: 'First', paragraphs: ['older'] },
		{ id: 'newer', revision: 'newer-1', recordedAt: '2026-01-01T12:00:00Z', title: 'Second', paragraphs: ['newer'] },
	];
	const journal = { revision: 'shelf', owner: 'owner', zone: 'UTC', recordings: entries.map(e => ({
		id: e.id, revision: e.revision, recordedAt: e.recordedAt, wordRuns: [[5]],
	})) };
	const [volume] = journalVolumes(journal);
	const requests: string[][] = [];
	let pickup: AbortSignal | undefined;
	const targets: T.Object3D[] = [];
	let visitor = 'owner';
	const finishPortrait = w.furniture.begin('bookcase');
	const advance = fitRegisterCabinet(w, targets, {
		journal, visitor: () => visitor, canReadJournal: owner => owner === visitor, logCredential: () => undefined,
		refreshJournal() {}, journalRange: async (volume, signal) => { pickup = signal; requests.push([volume.recordings[0]!.id, volume.recordings.at(-1)!.id]); return entries; },
		keyEvents: async () => ({ events: [] }), appointments: async () => [], zone: () => 'UTC',
	}, 0, 1, 0, 1, 0.28, []);
	finishPortrait();
	advance.restock([{ book: volume!, offset: 0 }, { book: 'Appointments', offset: 0.1 }]);
	const book = targets.find(t => t.userData.openRegister)!;
	const pull = targets.find(t => t.userData.toggleCabinet)!.userData.toggleCabinet;
	expect(book.visible).toBe(true);
	const neighbour = targets.find(t => t.name === 'Appointment diary')!;
	expect(neighbour.visible).toBe(true);
	const plate = w.furniture.subjects[0]!.model.children;
	expect(sheets).toHaveLength(0);
	const depth = book.scale.x;
	expect(await book.userData.openRegister()).toBe(false);
	scene.getObjectByName('Register cabinet key')!.children[0]!.userData.pressSwitch();
	pull();
	advance(1);
	expect(sheets).toHaveLength(2);
	expect(sheets).not.toContainEqual([560, 800]);
	const label = (book.children[0] as T.Mesh).material;
	expect(plate.some(part => part instanceof T.Mesh && part.material === label)).toBe(false);
	expect(requests).toEqual([]);
	expect(await book.userData.openRegister()).toBe(true);
	expect(sheets.slice(2)).toEqual([[560, 800]]);
	expect(book.userData.coverMaterial).toBeDefined();
	// The shelf legend and lifted front board both carry the journal's date range.
	const probe = new T.PerspectiveCamera();
	expect(book.children.every(part => !probe.layers.test(part.layers))).toBe(true);
	expect(new T.Raycaster().layers.test(book.layers)).toBe(true);
	expect(neighbour.userData.coverMaterial).toBeUndefined();
	expect(requests).toEqual([['older', 'newer']]);
	const bound = book.userData.edition;
	expect(bound.depth).toBe(depth);
	expect(bound.height).toBe(book.scale.y);
	expect(bound.pages).toBe(volume!.pages);
	expect(bound.spreads.filter((s: BookSpread) => !s.titleLeaf).flatMap((s: BookSpread) => s.pages.flat())).toEqual(['older', 'newer']);
	const pending = book.userData.openRegister();
	expect(sheets).toHaveLength(3);
	visitor = 'someone else';
	advance.restock([{ book: 'Appointments', offset: 0 }]);
	expect(targets).not.toContain(book);
	expect(pickup?.aborted).toBe(true);
	expect(await pending).toBe(false);
	expect(book.visible).toBe(false);
	expect(book.userData.edition).toBeUndefined();
});
