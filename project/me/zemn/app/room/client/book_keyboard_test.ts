import { visitorLayer } from './visitor-layer.js';
import { windowReflection } from './window-weather.js';
import { fitRegisterCabinet } from './register-cabinet.js';
import { expect, jest, test } from '@jest/globals';
import * as T from 'three';
import { buildBookcase } from './bookcase.js';
import { createBookHandling } from './book-handling.js';
import { createSceneWorkshop } from './scene-workshop.js';
import { annualVolumes } from './book-matter.js';
import { edition, paginate } from './book-layout.js';
import { desktopWalk } from './desktop-walk.js';

test('only unmodified reading arrows turn a held book, leaving form and browser navigation available', () => {
	const stage = document.createElement('div');
	const canvas = document.createElement('canvas');
	const input = document.createElement('textarea');
	stage.append(canvas, input);
	document.body.append(stage);
	let reading = false;
	const turns: string[] = [];
	const camera = new T.PerspectiveCamera();
	let activations = 0;
	const controls = desktopWalk(canvas, camera, () => reading,
		() => true, () => 0, () => {}, direction => { turns.push(direction); return true; }, () => { activations++; });
	function key(target: Element, key: string, options: KeyboardEventInit = {}) {
		return target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...options }));
	}
	try {
		canvas.focus();
		expect(document.activeElement).toBe(canvas);
		expect(key(canvas, 'ArrowRight')).toBe(false);
		controls.advance(0, 0, performance.now());
		expect(camera.rotation.y).toBeLessThan(0);
		expect(key(canvas, 'Enter')).toBe(false);
		expect(key(canvas, 'Enter', { repeat: true })).toBe(false);
		expect(activations).toBe(1);
		reading = true;
		expect(key(canvas, 'ArrowRight')).toBe(false);
		expect(key(canvas, 'ArrowLeft')).toBe(false);
		input.focus();
		expect(key(input, 'ArrowLeft')).toBe(true);
		expect(key(canvas, 'ArrowLeft', { altKey: true })).toBe(true);
		expect(key(canvas, 'ArrowRight', { repeat: true })).toBe(true);
		expect(turns).toEqual(['ArrowRight', 'ArrowLeft']);
	} finally {
		controls.disconnect();
		stage.remove();
	}
});

function readingDesk() {
	const stage = document.createElement('div');
	const canvas = document.createElement('canvas');
	stage.append(canvas);
	stage.dataset.readingHelp = 'Select a printed link';
	document.body.append(stage);
	const ink: string[] = [];
	const context = new Proxy({
		getTransform: () => ({ a: 1, b: 0, c: 0, d: 1 }),
		fillText: (text: string) => ink.push(text),
		measureText: (text: string) => ({ width: text.length * 12 }),
		createLinearGradient: () => ({ addColorStop() {} }),
	}, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
	const getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
	const w = createSceneWorkshop(new T.Scene(), new T.Texture(), new T.Texture(), new T.Texture());
	w.surface = (width, height) => ({ width, height, redraw: paint => paint?.(context, width, height), texture: new T.CanvasTexture(canvas) });
	const eye = new T.PerspectiveCamera();
	const reader = createBookHandling(w, [], new T.Box3(), undefined, eye, null, new T.Group(), new T.Object3D());
	const controls = desktopWalk(canvas, eye, () => reader.isReading, () => true, () => 0, () => {}, key => reader.readKey(key), () => {});
	const book = new T.Mesh(w.cube, w.leather);
	w.scene.add(book);
	book.userData.body = book;
	book.userData.coverMaterial = w.leather;
	const frame = () => reader.animate(performance.now() + 1000);
	function openToFirstSpread() {
		reader.openItem(book, null);
		frame();
		reader.turnPage(1);
		frame();
		reader.turnPage(1);
		frame();
	}
	function close() {
		reader.close();
		controls.disconnect();
		getContext.mockRestore();
		stage.remove();
	}
	return { book, stage, canvas, context, ink, frame, controls, reader, workshop: w, openToFirstSpread, close };
}

test('cached window glass retains public print while a key register is read and revoked', async () => {
	const { book, reader, ink, frame, workshop, openToFirstSpread, close } = readingDesk();
	let credential: object | undefined = {};
	const advance = fitRegisterCabinet(workshop, [], {
		visitor: () => 'reader', logCredential: () => credential, zone: () => 'UTC',
		journal: undefined, canReadJournal: () => false, refreshJournal() {}, journalRange: async () => [],
		appointments: async () => [], keyEvents: async () => ({ events: [{
			id: 'event', when: '2026-12-15T12:00:00Z', open: true, actor: 'Private visitor', action: 'unlocked',
		}] }),
	}, 0, 1, 0, 1.05, 0.28, [{ book: 'Key register', offset: 0 }]);
	const cabinet = workshop.scene.getObjectByName('Register cabinet')!;
	const register = workshop.scene.getObjectByName('Key register')!;
	const probe = windowReflection({ x: 0, z: -3, yaw: 0 });
	const visitor = new T.PerspectiveCamera();
	visitor.layers.enable(visitorLayer);
	const printedSurfaces = (camera: T.Camera, root: T.Object3D) => {
		const surfaces: number[] = [];
		root.traverseVisible(part => {
			if (part instanceof T.Mesh && camera.layers.test(part.layers) && part.material.map instanceof T.CanvasTexture) surfaces.push(part.id);
		});
		return surfaces;
	};
	// The test target records submitted surface IDs at capture time. Its contents
	// survive loss of credentials without another render, like the glass texture.
	function capture() {
		probe.target.texture.userData.surfaces = printedSurfaces(probe.camera, workshop.scene);
	}
	try {
		book.userData.edition = edition('public', [{label: 'Public record', pages: [['Public letter']]}], 'hardcover');
		openToFirstSpread();
		const publicPages = printedSurfaces(visitor, reader.held);
		const poster = new T.Mesh(new T.PlaneGeometry(), new T.MeshBasicMaterial({map: new T.CanvasTexture(document.createElement('canvas'))}));
		workshop.scene.add(poster);
		expect(publicPages).toHaveLength(2);
		capture();
		expect(probe.target.texture.userData.surfaces).toEqual(expect.arrayContaining(publicPages));
		reader.close();
		advance(0);
		cabinet.getObjectByName('Register cabinet key')!.children[0]!.userData.pressSwitch();
		cabinet.children[0]!.children[0]!.userData.toggleCabinet();
		advance(1); advance(1);
		expect(await register.userData.openRegister()).toBe(true);
		const shelfPrint = register.children.flatMap(part => printedSurfaces(visitor, part));
		expect(shelfPrint.length).toBeGreaterThan(0);
		expect(register.children.flatMap(part => printedSurfaces(probe.camera, part))).toEqual([]);
		reader.openItem(register, null);
		frame();
		reader.turnPage(1); frame();
		reader.turnPage(1); frame();
		expect(ink).toContain('Private visitor · unlocked');
		reader.turnPage(1);
		expect(reader.held.getObjectByName('Turning leaf')).toBeDefined();
		const privatePrint = printedSurfaces(visitor, reader.held);
		expect(privatePrint).toHaveLength(5); // Cover, two open pages, both turning faces.
		workshop.scene.updateMatrixWorld(true);
		const centre = reader.spread.getWorldPosition(new T.Vector3());
		const normal = new T.Vector3(0, 0, 1).transformDirection(reader.spread.matrixWorld);
		const ray = new T.Raycaster(centre.addScaledVector(normal, 0.25), normal.negate());
		expect(ray.intersectObject(reader.spread)).not.toHaveLength(0);
		capture();
		const cache = probe.target.texture.userData.surfaces as number[];
		expect(cache).toContain(poster.id);
		credential = undefined;
		advance(0); frame();
		expect(reader.isReading).toBe(false);
		for (const id of [...shelfPrint, ...privatePrint]) expect(cache).not.toContain(id);
		openToFirstSpread();
		capture();
		expect(probe.target.texture.userData.surfaces).toEqual(expect.arrayContaining(publicPages));
	} finally {
		close();
		probe.target.dispose();
	}
});

test('the keyboard follows a printed contents reference to a nonadjacent spread', () => {
	const { book, stage, canvas, ink, frame, controls, openToFirstSpread, close } = readingDesk();
	book.userData.edition = edition('annual', [
		{ label: 'Contents', pages: [], directory: [[{ label: 'Last letter', targets: [3] }]] },
		{ label: 'Earlier letter', pages: [['Earlier text']] },
		{ label: 'Last letter', pages: [['The selected letter']] },
	], 'hardcover');
	try {
		openToFirstSpread();
		expect(ink).toContain('Contents');
		ink.length = 0;
		canvas.focus();
		controls.advance(0, 0, performance.now());
		expect(canvas.getAttribute('aria-description')).toBe('Select a printed link');
		canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
		expect(stage.querySelector('[aria-live="polite"]')?.textContent).toBe('Last letter · 6');
		canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
		frame();
		expect(ink).toContain('The selected letter');
	} finally {
		close();
	}
});

test('advancing at a loading spread waits for the first new key history', () => {
	const { book, reader, ink, frame, openToFirstSpread, close } = readingDesk();
	book.userData.canRead = () => true;
	book.userData.edition = edition('keys', [{ label: 'Key register', loading: true, pages: [['Loading older events']] }], 'journal');
	try {
		openToFirstSpread();
		expect(ink).toContain('Loading older events');
		reader.turnPage(1);
		frame();
		ink.length = 0;
		book.userData.edition = edition('keys', [{ label: 'Key register', pages: [['Older visitor']] }], 'journal');
		frame();
		expect(ink).toContain('Older visitor');
	} finally {
		close();
	}
});

test.each([
	'https://example.org/' + 'volume-'.repeat(19),
	'/article/2026/kasimir',
])('an annual-record reference opens its complete destination (%s)', href => {
	const { book, stage, canvas, context, frame, reader, openToFirstSpread, close } = readingDesk();
	const [annual] = annualVolumes([{
		id: 'annual-link', title: 'Reading list', year: '2026', date: '2026-12-16', dateLabel: '16 December',
		description: '', href, manuscript: null,
	}], context, 'Author', label => label, ['en']);
	book.userData.edition = annual;
	const open = jest.spyOn(window, 'open').mockReturnValue(null);
	try {
		openToFirstSpread();
		reader.turnPage(1);
		frame();
		reader.turnPage(1);
		frame();
		canvas.focus();
		for (const key of ['ArrowDown', 'ArrowDown', 'Enter'])
			canvas.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
		expect(open).toHaveBeenCalledWith(new URL(href, location.origin).href, '_blank', 'noopener,noreferrer');
		expect(stage.querySelector('output')?.textContent).toBe('');
	} finally {
		open.mockRestore();
		close();
	}
});

test('each destination on a spread takes one keyboard stop even when its address wraps', () => {
	const { book, stage, canvas, context, openToFirstSpread, close } = readingDesk();
	const first = 'https://example.org/' + 'wrapped-'.repeat(25);
	const second = 'https://example.org/next';
	book.userData.edition = edition('addresses', paginate(context, 'References', [
		{ href: first, label: first }, { href: second, label: second },
	]), 'hardcover');
	try {
		openToFirstSpread();
		canvas.focus();
		const next = () => canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
		next();
		expect(stage.querySelector('output')?.textContent).toBe(first);
		next();
		expect(stage.querySelector('output')?.textContent).toBe(second);
	} finally {
		close();
	}
});

test('a keyboard shelf control exchanges the visible public volumes', () => {
	const host = document.createElement('div');
	const {workshop, reader, frame, close} = readingDesk();
	const archive = Array.from({length: 110}, (_, i) => ({
		id: String(i), date: '2026-01-01', dateLabel: 'January', year: '2026', title: 'Letter ' + i,
		description: '', manuscript: {letter: true, paragraphs: ['Hello']},
	}));
	const profile = {author: 'A', role: '', host: '', skills: '', email: '', biography: [], links: []};
	const access = {visitor: () => undefined, journal: undefined, canReadJournal: () => false, refreshJournal() {},
		journalRange: async () => [], appointments: async () => [], zone: () => 'UTC',
		logCredential: () => undefined, keyEvents: async () => ({events: []})};
	const targets: T.Object3D[] = [];
	const shelves = buildBookcase(workshop, archive, profile, targets, {} as T.WebGLRenderer,
		{measureText: (line: string) => ({width: line.length * 18})} as CanvasRenderingContext2D, access, undefined, host, () => reader.isReading);
	const title = () => targets.find(t => t.userData.letter)?.userData.title;
	const first = title();
	expect(first).toBeDefined();
	const buttons = [...host.querySelectorAll('button')];
	expect(buttons.find(b => b.textContent === 'Next journal tray')!.closest('[hidden]')).toBeTruthy();
	const next = buttons.find(b => b.textContent === 'Next shelf tray')!;
	const held = targets.find(t => t.userData.letter)!;
	reader.openItem(held, null);
	frame();
	next.click();
	expect(held.parent).not.toBeNull();
	expect(title()).toBe(first);
	expect(reader.putDownBook()).toBe(true);
	next.click();
	frame();
	expect(reader.isReading).toBe(false);
	expect(held.parent).not.toBeNull();
	next.click();
	expect(title()).not.toBe(first);
	buttons.find(b => b.textContent === 'Previous shelf tray')!.click();
	expect(title()).toBe(first);
	shelves.disconnect();
	close();
	expect(host.querySelector('button')).toBeNull();
});
