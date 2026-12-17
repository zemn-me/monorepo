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
	visitor: () => string | undefined = () => undefined
) {
	const scene = new T.Scene();
	const texture = new T.Texture<HTMLImageElement>();
	const workshop = createSceneWorkshop(
		scene,
		texture,
		new T.Texture(),
		new T.Texture()
	);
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
	workshop.finishStaticMeshes();
	const drawers: { drawer: T.Group; open: boolean }[] = [...desk.drawers];
	for (const target of targets) {
		const record = target.userData.chartDrawer;
		if (record && !drawers.includes(record)) drawers.push(record);
	}
	expect(drawers).toHaveLength(9);
	return {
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

// Keep each instance separate: the bounds of an entire wood batch span multiple bays.
function fixtureBounds(scene: T.Scene, drawers: { drawer: T.Group }[]) {
	const fixed: T.Box3[] = [];
	const fixedBoards: T.Box3[] = [];
	scene.traverse(mesh => {
		if (
			!(mesh instanceof T.Mesh) ||
			drawers.some(d => d.drawer.getObjectById(mesh.id))
		)
			return;
		const geometry = mesh.geometry;
		geometry.computeBoundingBox();
		function add(matrix: T.Matrix4) {
			const box: T.Box3 = geometry.boundingBox
				.clone()
				.applyMatrix4(matrix);
			fixed.push(box);
			// Only axis-aligned boards have physical faces on all six bounding planes.
			if (
				geometry instanceof T.BoxGeometry &&
				[0, 1, 2].every(i => {
					const direction = new T.Vector3()
						.setFromMatrixColumn(matrix, i)
						.normalize();
					return axes.some(k => Math.abs(direction[k]) > 1 - 1e-9);
				})
			)
				fixedBoards.push(box);
		}
		if (mesh instanceof T.InstancedMesh) {
			for (let i = 0; i < mesh.count; i++) {
				const matrix = new T.Matrix4();
				mesh.getMatrixAt(i, matrix);
				add(matrix.premultiply(mesh.matrixWorld));
			}
		} else add(mesh.matrixWorld);
	});
	return { fixed, fixedBoards };
}

function overlaps(a: T.Box3, b: T.Box3, axis: 'x' | 'y' | 'z') {
	return (
		a.max[axis] > b.min[axis] + tolerance &&
		b.max[axis] > a.min[axis] + tolerance
	);
}

test('all nine drawers clear the furniture and one another while opening, reversing and closing', () => {
	const room = furniture();
	room.advance();
	const { fixed } = fixtureBounds(room.scene, room.drawers);
	const closed = room.drawers.map(d => d.drawer.position.z);
	for (const [open, frames] of [
		[true, 6],
		[false, 3],
		[true, 20],
		[false, 20],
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
			else if (frames === 20)
				expect(d.drawer.position.z).toBeCloseTo(closed[i]!, 6);
		});
	}
});

test('drawer boards and cards clear overlapping depth planes throughout their travel', () => {
	const room = furniture();
	room.advance();
	const { fixedBoards } = fixtureBounds(room.scene, room.drawers);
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
	expect(heatPump.update(10, 1)).toBe(0);
	expect(heatPump.fireLit).toBe(true);
	press('Mode');
	press('Fan');
	expect(heatPump.update(10, 1)).toBe(0);
	const low = heatPump.update(22, 1);
	press('Fan');
	expect(heatPump.update(22, 1)).toBeGreaterThan(low);
	press('Quiet');
	expect(heatPump.update(22, 1)).toBeLessThan(low);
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
	const { time, sky, travel } = room.desk.instruments;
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
	expect([travel.value, sky.value, time.value]).toEqual([
		'Grounds',
		'Clear',
		'Noon',
	]);
	visitor = undefined;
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
	const cursors: (string | undefined)[] = [];
	let release = () => {};
	const advance = fitRegisterCabinet(workshop, [], {
		journal: undefined, canReadJournal: () => false, journalDay: async () => [],
		visitor: () => visitor, canReadLog: () => logs, zone: () => 'Europe/London',
		appointments: async () => { appointments++; return []; },
		keyEvents: async cursor => {
			cursors.push(cursor);
			if (cursor) await new Promise<void>(resolve => { release = resolve; });
			return { events: [{ id: 'sample', when: '2026-12-15T12:00:00Z', open: true,
				actor: 'Sample visitor', action: 'unlocked' }], nextCursor: 'older' };
		},
	}, 0, 1, 0, 1.05, 0.28, [{ book: 'Appointments', offset: -0.11 }, { book: 'Key register', offset: 0.11 }]);
	const cabinet = room.scene.getObjectByName('Register cabinet')!;
	const pull = cabinet.children[0]!.children[0]!.userData.toggleCabinet;
	const diary = room.scene.getObjectByName('Appointment diary')!;
	const register = room.scene.getObjectByName('Key register')!;
	expect(pull()).toBe(false);
	expect(register.userData.openRegister()).toBe(false);
	visitor = 'reader';
	expect(pull()).toBe(true);
	advance(1); advance(1);
	expect(diary.userData.openRegister()).toBe(true);
	expect(appointments).toBe(1);
	expect(register.userData.openRegister()).toBe(false);
	expect(cursors).toEqual([]);
	logs = true;
	advance(1);
	expect(register.userData.openRegister()).toBe(true);
	await Promise.resolve();
	expect(JSON.stringify(register.userData.edition.spreads)).toContain('Sample visitor · unlocked');
	const nextPage = register.userData.edition.spreads.findIndex((spread: { pages: string[][] }) =>
		spread.pages.flat().includes('Reading key history…'));
	register.userData.readRegisterPage(nextPage);
	expect(cursors).toEqual([undefined, 'older']);
	const reader = createBookHandling(workshop, [], new T.Box3(), undefined,
		{} as T.WebGLRenderer, new T.PerspectiveCamera(), null, new T.Group(), new T.Object3D());
	reader.openItem(register, null);
	expect(reader.isReading).toBe(true);
	visitor = undefined;
	advance(1);
	reader.animate(performance.now());
	expect(reader.isReading).toBe(false);
	release();
	await Promise.resolve(); await Promise.resolve();
	expect(register.userData.edition).toBeUndefined();
	expect(diary.userData.edition).toBeUndefined();
	expect(register.visible).toBe(false);
});
