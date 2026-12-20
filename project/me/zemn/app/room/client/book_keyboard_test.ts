import { directoryTypePixels } from './book-printing.js';
import { visitorLayer } from './visitor-layer.js';
import { windowReflection } from './window-weather.js';
import { openWikiBook } from './wiki-book.js';
import { fitRegisterCabinet } from './register-cabinet.js';
import { expect, jest, test } from '@jest/globals';
import * as T from 'three';
import { buildBookcase } from './bookcase.js';
import { createBookHandling } from './book-handling.js';
import { createSceneWorkshop } from './scene-workshop.js';
import { annualVolumes } from './book-matter.js';
import { bodyTypePixels, edition, paginate, type BookSpread } from './book-layout.js';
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
		const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...options });
		Object.defineProperty(event, 'timeStamp', { value: 100 });
		return target.dispatchEvent(event);
	}
	try {
		canvas.focus();
		expect(document.activeElement).toBe(canvas);
		expect(key(canvas, 'ArrowRight')).toBe(false);
		controls.advance(0, 0, 100);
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

function readingDesk(viewport = { clientHeight: 768 }) {
	const stage = document.createElement('div');
	const canvas = document.createElement('canvas');
	stage.append(canvas);
	stage.dataset.readingHelp = 'Select a printed link';
	document.body.append(stage);
	const ink: string[] = [];
	const positions = new Map<string, [number, number]>();
	const fonts = new Map<string, string>();
	const context = new Proxy({
		getTransform: () => ({ a: 1, b: 0, c: 0, d: 1 }),
		fillText: (text: string, x: number, y: number) => { ink.push(text); positions.set(text, [x, y]); fonts.set(text, context.font); },
		measureText: (text: string) => ({ width: text.length * 12 }),
		createLinearGradient: () => ({ addColorStop() {} }),
	}, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) }) as unknown as CanvasRenderingContext2D;
	const getContext = jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
	const w = createSceneWorkshop(new T.Scene(), new T.Texture(), new T.Texture(), new T.Texture());
	const printed = new Map<T.Texture, string[]>();
	w.surface = (width, height) => {
		const texture = new T.CanvasTexture(canvas);
		return { width, height, texture, redraw(paint) {
			const start = ink.length;
			paint?.(context, width, height);
			printed.set(texture, ink.slice(start));
		} };
	};
	const eye = new T.PerspectiveCamera();
	const reader = createBookHandling(w, [], new T.Box3(), undefined, eye, null, new T.Group(), new T.Object3D(), viewport);
	function turningFaces() {
		const leaf = reader.held.getObjectByName('Turning leaf');
		return leaf?.children.map(face => printed.get(((face as T.Mesh).material as T.MeshStandardMaterial).map!)!);
	}
	const controls = desktopWalk(canvas, eye, () => reader.isReading, () => true, () => 0, () => {}, (key, repeating) => reader.readKey(key, repeating), () => {});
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
	return { book, stage, canvas, context, eye, ink, positions, fonts, turningFaces, frame, controls, reader, workshop: w, openToFirstSpread, close };
}

function expectReadingSize(reader: ReturnType<typeof createBookHandling>, eye: T.PerspectiveCamera, scene: T.Scene, height: number, type: number) {
	scene.updateMatrixWorld(true);
	const corners = new T.Box2();
	for (const x of [-0.31, 0.31]) for (const y of [-0.175, 0.175]) {
		const point = reader.spread.localToWorld(new T.Vector3(x, y, 0)).project(eye);
		corners.expandByPoint(new T.Vector2(point.x, point.y));
	}
	if (eye.aspect >= 1) {
		// Measure the type directly. A fixed viewport fraction over-enlarges
		// the text as the display grows.
		const y = (v: number) => reader.spread.localToWorld(new T.Vector3(0, v, 0)).project(eye).y;
		const em = (y(0) - y(-0.35 * type / 864)) * height / 2;
		expect(Math.abs(em - 16)).toBeLessThan(0.5);
	} else {
		const size = corners.getSize(new T.Vector2());
		expect(Math.max(size.x, size.y) / 2).toBeGreaterThan(0.8);
	}
	expect(Math.max(-corners.min.x, -corners.min.y, corners.max.x, corners.max.y)).toBeLessThan(0.94);
}

test('the private wiki opens selected articles, follows printed references and discards late print on credential change', async () => {
	const { reader, ink, positions, fonts, frame, workshop, eye, close } = readingDesk({clientHeight: 820});
	eye.fov = 60;
	eye.aspect = 1323 / 820;
	eye.updateProjectionMatrix();
	const pages = [
		{ id: 'garden', title: 'Garden', kind: 'place' as const, aliases: [] },
		{ id: 'library', title: 'Library', kind: 'place' as const, aliases: [] },
	];
	const requests: string[] = [];
	let release = () => {};
	let pending: AbortSignal | undefined;
	let delay = false;
	let started = () => {};
	const awaitingArticle = new Promise<void>(resolve => { started = resolve; });
	const wiki = {
		async index() { return { pages, hasEntries: true }; },
		page(id: string, signal: AbortSignal) {
			requests.push(id);
			pending = signal;
			const article = { ...pages.find(p => p.id === id)!, sources: [], blocks: [{ citations: [],
				markdown: id === 'garden' ? 'Beyond the *[stacks](/journal?wiki=library)*.' + '\n\nPlanting notes.'.repeat(35) : 'Late private text',
			}] };
			return id === 'garden' || !delay ? Promise.resolve(article) : new Promise<typeof article>(resolve => { started(); release = () => resolve(article); });
		},
	};
	let credential: typeof wiki | undefined;
	const advance = fitRegisterCabinet(workshop, [], {
		visitor: () => 'reader', get wiki() { return credential; }, zone: () => 'UTC',
		logCredential: () => undefined, journal: undefined, canReadJournal: () => false,
		refreshJournal() {}, journalRange: async () => [], appointments: async () => [], keyEvents: async () => ({ events: [] }),
	}, 0, 1, 0, 1.05, 0.28, [{ book: 'Diary wiki', offset: 0 }]);
	const cabinet = workshop.scene.getObjectByName('Register cabinet')!;
	const book = workshop.scene.getObjectByName('Diary wiki')!;
	try {
		expect(book.visible).toBe(false);
		credential = wiki;
		advance(0);
		expect(await book.userData.openRegister()).toBe(false);
		cabinet.getObjectByName('Register cabinet key')!.children[0]!.userData.pressSwitch();
		cabinet.children[0]!.children[0]!.userData.toggleCabinet();
		advance(1); advance(1);
		expect(await book.userData.openRegister()).toBe(true);
		reader.openItem(book, null); frame();
		reader.turnPage(1); frame(); reader.turnPage(1); frame(); reader.turnPage(1); frame();
		await Promise.resolve(); frame();
		expect(requests).toEqual(['garden']);
		expectReadingSize(reader, eye, workshop.scene, 820, Number.parseFloat(fonts.get('Garden')!));
		expect(reader.readKey('ArrowDown')).toBe('Garden · 6');
		reader.turnPage(1); frame();
		expect(ink).toContain('Beyond the stacks.');
		const type = Number.parseFloat(fonts.get('Beyond the stacks.')!);
		expect(type).toBeLessThan(bodyTypePixels);
		expectReadingSize(reader, eye, workshop.scene, 820, type);
		for (let i = 0; i < book.userData.edition.spreads.length && !ink.includes('See also'); i++) {
			reader.turnPage(1); frame();
		}
		expect(ink).toContain('See also');
		await Promise.resolve(); frame();
		const [x, y] = positions.get('Library')!;
		reader.readSpread((x + 5) / 1536, 1 - (y - 8) / 864);
		frame();
		expect(ink).toContain('Late private text');
		reader.putDownBook(); frame(); frame();
		ink.length = 0;
		delay = true;
		expect(await book.userData.openRegister()).toBe(true);
		const directory = book.userData.edition.spreads[2].directory;
		book.userData.readRegisterPage(directory[0][1].targets[0]);
		await awaitingArticle;
		expect(requests).toHaveLength(4);
		credential = { ...wiki };
		advance(0);
		expect(pending?.aborted).toBe(true);
		release();
		await Promise.resolve(); frame();
		expect(book.userData.edition).toBeUndefined();
		expect(ink).not.toContain('Late private text');
	} finally { close(); }
});

test.each(['missing', 'failed'])('a %s wiki article links back to its printed index', async failure => {
	const { book, reader, frame, openToFirstSpread, close } = readingDesk();
	const wiki = {
		async index() { return { pages: [{ id: 'garden', title: 'Garden', kind: 'place' as const, aliases: [] }], hasEntries: true }; },
		async page() {
			if (failure === 'failed') throw new Error('Offline');
			return null;
		},
	};
	try {
		const prefetch = await openWikiBook(wiki, new AbortController().signal, () => true,
			spreads => { book.userData.edition = edition('wiki', spreads, 'journal'); }, () => {}, key => key, ['en']);
		prefetch!(0);
		await Promise.resolve();
		openToFirstSpread();
		reader.turnPage(1); frame();
		reader.turnPage(1); frame();
		expect(reader.readKey('ArrowDown')).toBe('Index');
		reader.readKey('Enter'); frame(); frame();
		expect(reader.readKey('ArrowDown')).toBe('Garden · 6');
	} finally { close(); }
});

test('a backward index jump cancels a pending forward turn when the next chapter arrives', () => {
	const { book, reader, turningFaces, frame, openToFirstSpread, close } = readingDesk();
	const waiting: BookSpread = { label: 'Later article', pages: [[]], loading: 'continuation' };
	const contents: BookSpread[] = [
		{ label: 'Index', pages: [['Directory']] },
		{ label: 'Earlier article', pages: [['Earlier text']] },
		{ label: 'Current article', pages: [['Index']], links: [{ page: 0, line: 0, label: 'Index', href: 'all', folio: 2 }] },
		waiting,
	];
	book.userData.canRead = () => true;
	book.userData.edition = edition('wiki', contents, 'journal');
	try {
		openToFirstSpread();
		reader.turnPage(1); frame(); reader.turnPage(1); frame();
		reader.turnPage(1);
		expect(reader.readKey('ArrowDown')).toBe('Index');
		reader.readKey('Enter');
		expect(turningFaces()?.[1]?.[0]).toBe('Earlier article');
		const now = performance.now();
		reader.animate(now + 40);
		waiting.loading = false;
		book.userData.edition = edition('wiki', contents, 'journal');
		reader.animate(now + 100);
		expect(turningFaces()?.[1]?.[0]).toBe('Index');
	} finally { close(); }
});

test('queued manual turns traverse newly printed leaves in order', () => {
	const { book, reader, ink, openToFirstSpread, close } = readingDesk();
	const index = { label: 'Index', pages: [['Directory']] };
	const first = { label: 'Garden', pages: [['Garden starts']] };
	const last = { label: 'Library', pages: [['Library starts']] };
	book.userData.canRead = () => true;
	book.userData.edition = edition('wiki', [index, first, last], 'journal');
	try {
		openToFirstSpread();
		reader.turnPage(1);
		const second = { label: 'Garden', pages: [['Garden continues']] };
		book.userData.edition = edition('wiki', [index, first, second, last], 'journal');
		reader.turnPage(1);
		const now = performance.now();
		for (let i = 1; i <= 8; i++) reader.animate(now + i * 100);
		expect(ink).toContain('Garden continues');
		expect(ink).not.toContain('Library starts');
	} finally { close(); }
});

test('a wiki folio and Home skip an intervening article that has not loaded', () => {
	const { book, reader, ink, openToFirstSpread, close } = readingDesk();
	const directory = { label: 'Index', pages: [[]], directory: [[{ label: 'Final article', targets: [3] }]] };
	const waiting: BookSpread = { label: 'Earlier article', pages: [[]], loading: 'continuation' };
	const last = { label: 'Final article', pages: [['The destination.']] };
	book.userData.canRead = () => true;
	book.userData.edition = edition('wiki', [directory, waiting, last], 'journal');
	let current = 0;
	book.userData.readRegisterPage = (index: number) => { current = index; };
	function settle() {
		const now = performance.now();
		reader.animate(now + 30);
		reader.animate(now + 100);
	}
	try {
		openToFirstSpread();
		reader.readKey('ArrowDown'); reader.readKey('Enter');
		settle();
		expect(current).toBe(3);
		expect(ink).toContain('The destination.');
		expect(reader.readKey('Home')).toBe(true);
		settle();
		expect(current).toBe(1);
		expect(reader.held.getObjectByName('Turning leaf')).toBeUndefined();
	} finally { close(); }
});

test.each(['keyboard', 'pointer', 'page turn'] as const)('%s input releases revoked private print before the next frame', input => {
	const { reader, book, ink, positions, openToFirstSpread, close } = readingDesk();
	let authorized = true;
	book.userData.canRead = () => authorized;
	book.userData.edition = edition('annual', [
		{ label: 'Index', pages: [], directory: [[{ label: 'Private article title', targets: [2] }]] },
		{ label: 'Private article', pages: [['Private article body']] },
	], 'journal');
	try {
		openToFirstSpread();
		const [x, y] = positions.get('Private article title')!;
		ink.length = 0;
		if (input === 'keyboard') {
			// An HTTP denial can clear the edition while the local credential still exists.
			delete book.userData.edition;
			expect(reader.readKey('ArrowDown')).toBe(false);
		} else {
			authorized = false;
			if (input === 'pointer') reader.readSpread((x + 2) / 1536, 1 - (y - 8) / 864);
			else reader.turnPage(1);
		}
		expect(reader.isReading).toBe(false);
		expect(reader.held.visible).toBe(false);
		expect(ink).toEqual([]);
	} finally { close(); }
});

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
		expect(ink).toContain('Key register');
		reader.turnPage(1); frame();
		expect(ink).toContain('Index');
		reader.readKey('ArrowDown');
		reader.readKey('Enter'); frame();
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
	const { book, stage, canvas, ink, reader, controls, openToFirstSpread, close } = readingDesk();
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
		const now = performance.now();
		for (let i = 1; i <= 4; i++) reader.animate(now + i * 50);
		expect(ink).toContain('The selected letter');
		expect(reader.held.getObjectByName('Turning leaf')).toBeUndefined();
	} finally {
		close();
	}
});

test('two days on one opening have distinct index links that frame the selected folio on a phone', () => {
	const { book, reader, eye, positions, workshop, openToFirstSpread, close } = readingDesk({ clientHeight: 568 });
	eye.aspect = 320 / 568;
	eye.updateProjectionMatrix();
	book.userData.edition = edition('annual', [
		{ label: 'Index', pages: [], directory: [[
			{ label: 'Monday', targets: [2], side: 0 },
			{ label: 'Tuesday', targets: [2], side: 1 },
		]] },
		{ label: 'Appointments', pages: [['Monday'], ['Tuesday']], diary: true },
	], 'journal');
	function finishTurn() {
		const now = performance.now();
		reader.animate(now + 50);
		reader.animate(now + 1000);
	}
	function projectedHeadingX(side: number) {
		workshop.scene.updateMatrixWorld(true);
		// The diary writes each day at x = 58 on its 768px-wide page.
		const x = 0.62 * ((58 + 768 * side) / 1536 - 0.5);
		return reader.spread.localToWorld(new T.Vector3(x, 0.115, 0)).project(eye).x;
	}
	try {
		openToFirstSpread();
		reader.readKey('+');
		expect(reader.readKey('ArrowDown')).toBe('Monday · 4');
		expect(reader.readKey('ArrowDown')).toBe('Tuesday · 5');
		expect(reader.readKey('ArrowDown')).toBe('Monday · 4');
		reader.readKey('Enter');
		finishTurn();
		expect(Math.abs(projectedHeadingX(0))).toBeLessThan(1);
		reader.turnPage(-1);
		finishTurn();
		const [x, y] = positions.get('5')!;
		reader.readSpread((x + 2) / 1536, 1 - (y - 8) / 864);
		finishTurn();
		expect(Math.abs(projectedHeadingX(1))).toBeLessThan(1);
		expect(projectedHeadingX(0)).toBeLessThan(-1);
	} finally { close(); }
});

test('outside clicks return the book while the visible binding stays selectable during pickup', () => {
	const { book, reader, workshop, close } = readingDesk();
	book.position.set(2, 0, -2);
	book.scale.set(0.12, 0.2, 0.025);
	book.userData.edition = edition('annual', [{ label: 'Record', pages: [['Entry']] }], 'hardcover');
	try {
		reader.openItem(book, null);
		workshop.scene.updateMatrixWorld(true);
		const atCover = new T.Raycaster(new T.Vector3(2.05, 0, 0), new T.Vector3(0, 0, -1));
		expect(reader.putDownBook(atCover)).toBe(false);
		const outside = new T.Raycaster(new T.Vector3(0, 0, 0), new T.Vector3(0, 0, -1));
		expect(reader.putDownBook(outside)).toBe(true);
		const now = performance.now();
		reader.animate(now + 1000);
		reader.animate(now + 2000);
		expect(reader.isReading).toBe(false);
		expect(book.position.toArray()).toEqual([2, 0, -2]);
	} finally { close(); }
});

test('rapid edge taps during opening and a turn land on every leaf in input order', () => {
	const { book, reader, ink, frame, turningFaces, close } = readingDesk();
	book.userData.edition = edition('letters', Array.from({length: 6}, (_, i) => ({
		label: 'Letters', pages: [['Letter ' + (i + 1)]],
	})), 'hardcover');
	try {
		reader.openItem(book, null);
		frame();
		const edge = (right: boolean) => reader.readSpread(right ? 0.97 : 0.03, 0.5);
		edge(true); // Lift the cover.
		edge(true); edge(true); // While opening.
		const now = performance.now() + 900;
		reader.animate(now);
		edge(true); edge(false); edge(true); // While the first leaf is still in flight.
		const folios: string[] = [];
		for (let i = 1; i <= 5; i++) {
			folios.push(turningFaces()![1]!.at(-1)!);
			reader.animate(now + i * 100 - 50);
			reader.animate(now + i * 100);
		}
		expect(folios).toEqual(['2', '4', '6', '4', '6']);
		expect(ink.slice(-2)).toEqual(['Letter 3', '6']);
		expect(reader.held.getObjectByName('Turning leaf')).toBeUndefined();
	} finally { close(); }
});

test('printed contents and individual index folios riffle through adjacent leaves in either direction', () => {
	const { book, reader, positions, turningFaces, openToFirstSpread, close } = readingDesk();
	book.userData.edition = edition('directory', [
		{ label: 'Contents', pages: [], directory: [[{ label: 'Index', targets: [5] }]] },
		...['Two', 'Three', 'Four'].map(label => ({ label, pages: [[label]] })),
		{ label: 'Index', pages: [], directory: [[{ label: 'Record', targets: [1, 2] }]] },
	], 'journal');
	function clickFolio(number: string) {
		const [x, y] = positions.get(number)!;
		reader.readSpread((x + 5) / 1536, 1 - (y - 9) / 864);
	}
	try {
		openToFirstSpread();
		clickFolio('10');
		const now = performance.now();
		const leaves: string[] = [];
		for (let i = 1; i <= 4; i++) {
			leaves.push(turningFaces()![1]![0]!);
			reader.animate(now + i * 100 - 50);
			reader.animate(now + i * 100);
		}
		expect(leaves).toEqual(['Two', 'Three', 'Four', 'Index']);
		clickFolio('4'); // Second number on the same printed index row.
		const reverse: string[] = [];
		for (let i = 1; i <= 3; i++) {
			reverse.push(turningFaces()![1]![0]!);
			reader.animate(now + 450 + i * 100);
			reader.animate(now + 500 + i * 100);
		}
		expect(reverse).toEqual(['Four', 'Three', 'Two']);
		expect(reader.held.getObjectByName('Turning leaf')).toBeUndefined();
	} finally { close(); }
});

test('the tilted binding transfers visible paper thickness across the gutter', () => {
	const { book, eye, reader, workshop, frame, openToFirstSpread, close } = readingDesk();
	eye.aspect = 0.52;
	eye.updateProjectionMatrix();
	book.userData.edition = edition('annual', Array.from({length: 94}, () => ({
		label: 'Annual', pages: [['Record']],
	})), 'journal');
	try {
		openToFirstSpread();
		workshop.scene.updateMatrixWorld(true);
		const foot = reader.spread.localToWorld(new T.Vector3(0, -0.175, 0));
		const head = reader.spread.localToWorld(new T.Vector3(0, 0.175, 0));
		expect(foot.z - head.z).toBeGreaterThan(0.01);
		expect(reader.panBook(-5000, -5000)).toBe(true);
		expect(reader.panBook(-45, 1)).toBe(false);
		workshop.scene.updateMatrixWorld(true);
		const point = new T.Vector3(0.3, -0.17, 0);
		const projected = reader.spread.localToWorld(point).project(eye);
		expect(Math.abs(projected.x)).toBeLessThan(1);
		expect(Math.abs(projected.y)).toBeLessThan(1);
		const ray = new T.Raycaster();
		ray.setFromCamera(new T.Vector2(projected.x, projected.y), eye);
		expect(ray.intersectObject(reader.spread)[0]!.uv!.x).toBeGreaterThan(0.95);
		const blocks: T.Mesh[] = [];
		reader.held.traverse(part => { if (part instanceof T.Mesh && part.material === workshop.paper) blocks.push(part); });
		blocks.sort((a, b) => a.position.x - b.position.x);
		const thickness = blocks.map(part => part.scale.z);
		for (let i = 0; i < 40; i++) { reader.turnPage(1); frame(); }
		expect(blocks[0]!.scale.z).toBeGreaterThan(thickness[0]! + 0.004);
		expect(blocks[1]!.scale.z).toBeLessThan(thickness[1]! - 0.004);
		expect(blocks[0]!.scale.z + blocks[1]!.scale.z).toBeCloseTo(thickness[0]! + thickness[1]!, 6);
	} finally { close(); }
});

test.each(['journal', 'hardcover'] as const)('the %s index stays centred with clearance around every corner after resizing', binding => {
	const viewport = { clientHeight: 820 };
	const { book, eye, reader, workshop, frame, openToFirstSpread, close } = readingDesk(viewport);
	book.userData.edition = edition('journal', [{ label: 'Index', pages: [[], []],
		directory: [[{ label: 'A long entry in the private journal', targets: [2] }]] }], binding);
	eye.fov = 60;
	try {
		openToFirstSpread();
		for (const [width, height] of [[1323, 820], [1920, 1080]] as const) {
			viewport.clientHeight = height;
			eye.aspect = width / height;
			eye.updateProjectionMatrix();
			frame();
			expectReadingSize(reader, eye, workshop.scene, height, directoryTypePixels);
			const bounds = new T.Box2();
			reader.held.traverse(part => {
				if (!(part instanceof T.Mesh) || !part.visible || !part.parent?.visible) return;
				const vertices = part.geometry.getAttribute('position');
				for (let i = 0; i < vertices.count; i++) {
					const point = new T.Vector3().fromBufferAttribute(vertices, i).applyMatrix4(part.matrixWorld).project(eye);
					bounds.expandByPoint(new T.Vector2(point.x, point.y));
				}
			});
			expect(Math.max(-bounds.min.x, -bounds.min.y, bounds.max.x, bounds.max.y)).toBeLessThan(0.94);
			expect(bounds.getCenter(new T.Vector2()).length()).toBeLessThan(0.05);
			const emHeight = () => {
				workshop.scene.updateMatrixWorld(true);
				const top = reader.spread.localToWorld(new T.Vector3(-0.24, 0.12, 0)).project(eye);
				const baseline = reader.spread.localToWorld(new T.Vector3(-0.24, 0.12 - 0.35 * 22 / 864, 0)).project(eye);
				return (top.y - baseline.y) * height / 2;
			};
			const initial = emHeight();
			reader.readKey('+');
			frame();
			expect(emHeight()).toBeGreaterThan(initial * 1.2);
			reader.readKey('-');
			frame();
			expect(emHeight()).toBeCloseTo(initial);
		}
	} finally { close(); }
});

test.each([[320, 568], [390, 844]])('index numbers fit on each phone page at %i × %i and taps reach the intended entry', (width, height) => {
	const { book, eye, reader, workshop, frame, positions, fonts, openToFirstSpread, close } = readingDesk({ clientHeight: height });
	eye.aspect = width / height;
	eye.updateProjectionMatrix();
	book.userData.edition = edition('journal', [
		{ label: 'Index', pages: [[], []], directory: [
			[{ label: 'Garden', targets: [1] }],
			[{ label: 'Works', targets: [1, 2], side: 1 }],
		] },
		{ label: 'Garden', pages: [['Garden']] },
		{ label: 'Works', pages: [['Works']] },
	], 'journal');
	let current = 0;
	book.userData.readRegisterPage = (index: number) => { current = index; };
	try {
		openToFirstSpread();
		for (const number of ['2', '5']) {
			workshop.scene.updateMatrixWorld(true);
			const [x, y] = positions.get(number)!;
			const project = (v: number) => reader.spread.localToWorld(new T.Vector3((x / 1536 - 0.5) * 0.62, (0.5 - v / 864) * 0.35, 0)).project(eye);
			expect(Math.abs(project(y).x)).toBeLessThan(0.95);
			expect((project(y - parseFloat(fonts.get(number)!)).y - project(y).y) * height / 2).toBeGreaterThanOrEqual(16);
			if (number === '2') reader.readKey('ArrowRight');
			else reader.readSpread(x / 1536, 1 - (y + 35) / 864);
			frame();
		}
		// Each rapid turn shows its lifted leaf before settling.
		for (let i = 0; i < 4; i++) frame();
		expect(current).toBe(2);
		reader.readKey('Home');
		for (let i = 0; i < 4; i++) frame();
		reader.readSpread(100 / 1536, 1 - (positions.get('Garden')![1] + 35) / 864);
		frame();
		frame();
		expect(current).toBe(1);
	} finally { close(); }
});

test('the far edge of explicitly magnified print stays at least 16 CSS pixels high after resizing and panning', () => {
	const viewport = { clientHeight: 768 };
	const { book, eye, reader, workshop, fonts, frame, openToFirstSpread, close } = readingDesk(viewport);
	const title = 'First chapter of the collected annual records of the study and its grounds, with the appointments, letters and journals bound into a single volume for the year';
	book.userData.edition = edition('index', [
		{ label: 'Index', pages: [[], []], directory: [[{ label: title, targets: [2] }]] },
		{ label: 'First chapter', pages: [['Text']] },
	], 'journal');
	try {
		openToFirstSpread();
		reader.readKey('+');
		for (const [width, height] of [[1440, 900], [320, 568], [568, 320]] as const) {
			viewport.clientHeight = height;
			eye.aspect = width / height;
			eye.updateProjectionMatrix();
			fonts.clear();
			frame();
			const firstLine = [...fonts.keys()].find(line => line.startsWith('First chapter'))!;
			const em = Number.parseFloat(fonts.get(firstLine)!);
			expect(em).toBeGreaterThan(0);
			if (width > height) expect(em).toBeLessThan(22);
			for (const side of [-1, 1]) {
				for (const edge of [-1, 1]) {
					reader.panBook(-side * 5000, edge * 5000);
					workshop.scene.updateMatrixWorld(true);
					const corner = reader.spread.localToWorld(new T.Vector3(side * 0.31, edge * 0.175, 0)).project(eye);
					expect(Math.abs(corner.x)).toBeLessThan(1);
					expect(Math.abs(corner.y)).toBeLessThan(1);
					const head = reader.spread.localToWorld(new T.Vector3(side * 0.31, 0.175, 0)).project(eye);
					const baseline = reader.spread.localToWorld(new T.Vector3(side * 0.31, 0.175 - 0.35 * em / 864, 0)).project(eye);
					expect((head.y - baseline.y) * height / 2).toBeGreaterThanOrEqual(16);
				}
			}
		}
	} finally { close(); }
});

test('a short viewport keeps the held print visible between the eye and a close wall', () => {
	const viewport = { clientHeight: 72 };
	const { book, eye, reader, workshop, openToFirstSpread, frame, close } = readingDesk(viewport);
	eye.near = 0.035;
	eye.aspect = 320 / viewport.clientHeight;
	eye.updateProjectionMatrix();
	const wall = new T.Mesh(new T.PlaneGeometry(2, 2), new T.MeshBasicMaterial());
	wall.position.z = -0.058;
	workshop.scene.add(wall);
	workshop.scene.updateMatrixWorld(true);
	book.userData.edition = edition('right', [{ label: 'Letter', pages: [['Dear friend,']] }], 'journal');
	try {
		openToFirstSpread();
		reader.readKey('+');
		frame();
		for (const edge of [-1, 1]) {
			reader.panBook(0, edge * 5000);
			workshop.scene.updateMatrixWorld(true);
			const bounds = new T.Box3().setFromObject(reader.held, true);
			expect(bounds.min.z).toBeGreaterThan(wall.position.z);
			expect(bounds.max.clone().project(eye).z).toBeGreaterThan(-1);
			expect(bounds.min.clone().project(eye).z).toBeLessThan(1);
			const top = reader.spread.localToWorld(new T.Vector3(0, 0.175, 0)).project(eye);
			const em = reader.spread.localToWorld(new T.Vector3(0, 0.175 - 0.35 * 22 / 864, 0)).project(eye);
			expect((top.y - em.y) * viewport.clientHeight / 2).toBeGreaterThanOrEqual(16);
		}
		reader.putDownBook();
		frame();
		frame();
		expect(eye.near).toBe(0.035);
	} finally { close(); }
});

test.each(['tap', 'key', 'repeat'])('portrait reading follows each populated page by %s before fitting the spread again', input => {
	const viewport = { clientHeight: 844 };
	const { book, eye, reader, workshop, frame, openToFirstSpread, close } = readingDesk(viewport);
	eye.aspect = 390 / viewport.clientHeight;
	eye.updateProjectionMatrix();
	book.userData.edition = edition('portrait', [
		{ label: 'Letter', pages: [['Dear friend,'], ['Yours truly,']] },
		{ label: 'Reply', pages: [['Many thanks,'], ['Regards,']] },
	], 'journal');
	let current = 0;
	book.userData.readRegisterPage = (index: number) => { current = index; };
	function step(u: number, key: string) {
		if (input === 'tap') reader.readSpread(u, 0.6);
		else reader.readKey(key, input === 'repeat');
		reader.animate(performance.now() + 40);
		frame();
	}
	function project(u: number, y: number) {
		workshop.scene.updateMatrixWorld(true);
		return reader.spread.localToWorld(new T.Vector3((u - 0.5) * 0.62, (0.5 - y / 864) * 0.35, 0)).project(eye);
	}
	try {
		openToFirstSpread();
		expect((project(0, 0).y - project(0, 35).y) * viewport.clientHeight / 2).toBeGreaterThanOrEqual(16);
		expect(Math.abs(project(0.25, 152).x)).toBeLessThan(0.3);
		step(0.38, 'ArrowRight');
		expect(Math.abs(project(0.75, 152).x)).toBeLessThan(0.3);
		const first = current;
		step(0.88, 'ArrowRight');
		expect(current).toBe(first + 1);
		expect(Math.abs(project(0.25, 152).x)).toBeLessThan(0.3);
		step(0.12, 'ArrowLeft');
		expect(current).toBe(first);
		expect(Math.abs(project(0.75, 152).x)).toBeLessThan(0.3);
		step(0.6, 'ArrowLeft');
		expect(Math.abs(project(0.25, 152).x)).toBeLessThan(0.3);
		step(0.38, 'ArrowRight');
		reader.readKey('+');
		frame();
		expect(Math.abs(project(0.55, 152).x)).toBeLessThan(1);
		expect(project(0.05, 152).x).toBeLessThan(-1);
		reader.readKey('-');
		reader.readKey('+');
		frame();
		expect(Math.abs(project(0.55, 152).x)).toBeLessThan(1);
		reader.readKey('-');
		frame();
		expect(project(0, 864).x).toBeGreaterThan(-1);
		expect(project(1, 864).x).toBeLessThan(1);
	} finally { close(); }
});

test.each([
	['RR', 1, 0.155],
	['RRRR', 2, 0.155],
	['RRRLL', 1, -0.155],
	['RR RLL', 1, -0.155],
] as [string, number, number][])('a burst of portrait turns %s lands on the intended page', (keys, offset, center) => {
	const { book, eye, reader, workshop, openToFirstSpread, close } = readingDesk({ clientHeight: 844 });
	eye.aspect = 390 / 844;
	eye.updateProjectionMatrix();
	book.userData.edition = edition('burst', [
		{ label: 'Title', titleLeaf: true, pages: [[], ['Letters']] },
		{ label: 'Letter', pages: [['A'], ['B']] },
		{ label: 'Reply', pages: [['C'], ['D']] },
	], 'journal');
	let current = 0;
	book.userData.readRegisterPage = (index: number) => { current = index; };
	try {
		openToFirstSpread();
		const first = current;
		let now = performance.now();
		for (const burst of keys.split(' ')) {
			for (const key of burst) reader.readKey(key === 'R' ? 'ArrowRight' : 'ArrowLeft');
			for (let i = 0; i < 60; i++) reader.animate(now += 20);
		}
		expect(current).toBe(first + offset);
		workshop.scene.updateMatrixWorld(true);
		expect(Math.abs(reader.spread.localToWorld(new T.Vector3(center, 0, 0)).project(eye).x)).toBeLessThan(0.3);
	} finally { close(); }
});

test('portrait turns skip a paragraph separator and clear links on the hidden page', () => {
	const { book, eye, reader, context, workshop, frame, openToFirstSpread, close } = readingDesk({ clientHeight: 844 });
	eye.aspect = 390 / 844;
	eye.updateProjectionMatrix();
	const letter = paginate(context, 'Letter', [Array(14).fill('a'.repeat(50)).join(' ')]);
	book.userData.edition = edition('boundary', [...letter, {
		label: 'Reply', pages: [['Reply'], ['Index']],
		links: [{ page: 1, line: 0, label: 'Index', href: 'https://example.org/' }],
	}], 'journal');
	let current = 0;
	book.userData.readRegisterPage = (index: number) => { current = index; };
	const open = jest.spyOn(window, 'open').mockReturnValue(null);
	try {
		openToFirstSpread();
		const first = current;
		reader.readKey('ArrowRight');
		frame();
		expect(current).toBe(first + 1);
		expect(reader.readKey('ArrowDown')).toBe('Index');
		reader.readKey('ArrowLeft');
		reader.readKey('Enter');
		expect(open).not.toHaveBeenCalled();
		expect(reader.readKey('ArrowDown')).toBe('Index');
		reader.readKey('Enter');
		expect(open).toHaveBeenCalledTimes(1);
		reader.readKey('ArrowLeft');
		reader.readKey('ArrowLeft');
		frame();
		expect(current).toBe(first);
		workshop.scene.updateMatrixWorld(true);
		expect(Math.abs(reader.spread.localToWorld(new T.Vector3(-0.155, 0, 0)).project(eye).x)).toBeLessThan(0.3);
	} finally { open.mockRestore(); close(); }
});

test.each([[1024, 1366], [1080, 1920]])('a portrait tablet at %i × %i that fits both pages advances directly to the next spread', (width, height) => {
	const { book, eye, reader, frame, openToFirstSpread, close } = readingDesk({ clientHeight: height });
	eye.fov = 60;
	eye.aspect = width / height;
	eye.updateProjectionMatrix();
	book.userData.edition = edition('tablet', [
		{ label: 'Letter', pages: [['A'], ['B']] },
		{ label: 'Reply', pages: [['C'], ['D']] },
	], 'journal');
	let current = 0;
	book.userData.readRegisterPage = (index: number) => { current = index; };
	try {
		openToFirstSpread();
		const first = current;
		reader.readKey('ArrowRight');
		frame();
		expect(current).toBe(first + 1);
		reader.readSpread(0.25, 0.6);
		frame();
		expect(current).toBe(first);
	} finally { close(); }
});

test('magnification on a narrow screen opens right-hand prose at the start of its first line', () => {
	const viewport = { clientHeight: 568 };
	const { book, eye, reader, workshop, positions, canvas, frame, openToFirstSpread, close } = readingDesk(viewport);
	eye.aspect = 320 / viewport.clientHeight;
	eye.updateProjectionMatrix();
	book.userData.edition = edition('right', [{ label: 'Letter', pages: [[], ['Dear friend,']] }], 'journal');
	try {
		openToFirstSpread();
		workshop.scene.updateMatrixWorld(true);
		canvas.focus();
		canvas.dispatchEvent(new KeyboardEvent('keydown', { key: '+', shiftKey: true, bubbles: true }));
		frame();
		workshop.scene.updateMatrixWorld(true);
		const [x, y] = positions.get('Dear friend,')!;
		const start = reader.spread.localToWorld(new T.Vector3((x / 1536 - 0.5) * 0.62, (0.5 - y / 864) * 0.35, 0)).project(eye);
		expect(start.x).toBeGreaterThan(-1);
		expect(start.x).toBeLessThan(0);
		expect(Math.abs(start.y)).toBeLessThan(1);
	} finally { close(); }
});

test('held arrows accelerate after a delay, stop on release and blur, and stay in the binding', () => {
	const { book, canvas, reader, controls, openToFirstSpread, close } = readingDesk();
	book.userData.edition = edition('letters', Array.from({length: 60}, (_, i) => ({
		label: 'Letters', pages: [['Letter ' + i]],
	})), 'journal');
	let page = 0;
	book.userData.readRegisterPage = (index: number) => { page = index; };
	jest.useFakeTimers();
	try {
		openToFirstSpread();
		canvas.focus();
		function key(type: string, key: string) {
			const event = new KeyboardEvent(type, { key, bubbles: true });
			Object.defineProperty(event, 'timeStamp', {value: performance.now()});
			canvas.dispatchEvent(event);
		}
		function advance(frames: number) {
			for (let i = 0; i < frames; i++) {
				jest.advanceTimersByTime(16);
				reader.animate(performance.now());
				controls.advance(0.016, 0.016, performance.now());
			}
		}
		key('keydown', 'ArrowRight');
		advance(20); // 320 ms, still on the first turn.
		expect(page).toBe(1);
		advance(45);
		const early = page - 1;
		advance(65);
		expect(page - 1 - early).toBeGreaterThan(early);
		key('keyup', 'ArrowRight');
		advance(10);
		const released = page;
		advance(100);
		expect(page).toBe(released);
		key('keydown', 'ArrowLeft');
		advance(45);
		window.dispatchEvent(new Event('blur'));
		advance(10);
		const blurred = page;
		expect(blurred).toBeLessThan(released);
		advance(100);
		expect(page).toBe(blurred);
		key('keydown', 'ArrowRight');
		advance(800);
		expect(page).toBe(61);
		expect(reader.isReading).toBe(true);
	} finally { jest.useRealTimers(); close(); }
});

test('turning past the printed register waits on paper and resumes when the next batch arrives', () => {
	const { book, reader, ink, frame, openToFirstSpread, close } = readingDesk();
	book.userData.canRead = () => true;
	book.userData.edition = edition('keys', [{ label: 'Key register', pages: [['First visitor']] }, { label: 'Key register', loading: 'continuation', pages: [['Loading older events']] }], 'journal');
	try {
		openToFirstSpread();
		expect(ink).toContain('First visitor');
		reader.turnPage(1);
		frame();
		expect(ink).not.toContain('Loading older events');
		ink.length = 0;
		book.userData.edition = edition('keys', [{ label: 'Index', directory: [[]], pages: [[]] },
			{ label: 'Key register', pages: [['First visitor']] }, { label: 'Key register', pages: [['Older visitor']] }], 'journal');
		frame();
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

test.each([16, 20])('large-screen type follows a %i px site body without drag magnification', root => {
	const viewport = { clientHeight: 2160 };
	const { book, eye, reader, workshop, frame, openToFirstSpread, close } = readingDesk(viewport);
	const style = document.body.style;
	const previous = style.fontSize;
	style.fontSize = root + 'px';
	eye.aspect = 16 / 9;
	eye.updateProjectionMatrix();
	book.userData.edition = edition('reading', [{ label: 'Letter', pages: [['First line']] }], 'journal');
	try {
		openToFirstSpread();
		function bodyHeight() {
			workshop.scene.updateMatrixWorld(true);
			const y = (v: number) => reader.spread.localToWorld(new T.Vector3(0, v, 0)).project(eye).y;
			return (y(0) - y(-0.35 * bodyTypePixels / 864)) * viewport.clientHeight / 2;
		}
		const initial = bodyHeight();
		expect(Math.abs(initial - root)).toBeLessThan(0.5);
		expect(reader.panBook(30, 20)).toBe(false);
		frame();
		expect(bodyHeight()).toBeCloseTo(initial);
	} finally { style.fontSize = previous; close(); }
});

test('four taps survive a register fetch and turn four leaves', () => {
	const { book, reader, openToFirstSpread, frame, close } = readingDesk();
	const sheets = Array.from({length: 8}, (_, i) => ({ label: 'Diary', pages: [['Day ' + i]] }));
	book.userData.canRead = () => true;
	book.userData.edition = edition('keys', [sheets[0]!, { label: 'More', pages: [[]], loading: 'continuation' }], 'journal');
	let current = 0;
	book.userData.readRegisterPage = (index: number) => { current = index; };
	try {
		openToFirstSpread();
		for (let i = 0; i < 4; i++) reader.readSpread(0.9, 0.5);
		book.userData.edition = edition('keys', sheets, 'journal');
		frame();
		const start = performance.now() + 1000;
		for (let i = 1; i <= 30; i++) reader.animate(start + i * 16);
		expect(current).toBe(5);
		expect(reader.held.getObjectByName('Turning leaf')).toBeUndefined();
	} finally { close(); }
});

test('a corner index link returns across a long book within a second', () => {
	const { book, reader, openToFirstSpread, positions, close } = readingDesk();
	book.userData.edition = edition('diary', [
		{ label: 'Index', pages: [], directory: [[{ label: 'December', targets: [181] }]] },
		...Array.from({length: 180}, (_, i) => ({ label: 'Diary', pages: [['Day ' + i]] })),
	], 'journal');
	let current = 0;
	book.userData.readRegisterPage = (index: number) => { current = index; };
	function click(label: string) {
		const [x, y] = positions.get(label)!;
		reader.readSpread(x / 1536, 1 - (y - 10) / 864);
		const now = performance.now();
		for (let i = 1; i < 60; i++) reader.animate(now + 16 * i);
	}
	try {
		openToFirstSpread();
		click('December');
		expect(current).toBe(181);
		click('Index');
		expect(current).toBe(1);
		click('December');
		expect(current).toBe(181);
		expect(reader.readKey('Home')).toBe(true);
		const now = performance.now();
		for (let i = 1; i < 60; i++) reader.animate(now + 16 * i);
		expect(current).toBe(1);
	} finally { close(); }
});

test('a wider display reflows a chapter, preserves the current passage and renumbers its index', () => {
	const viewport = { clientHeight: 844 };
	const { book, context, eye, reader, frame, openToFirstSpread, ink, positions, close } = readingDesk(viewport);
	const paragraphs = Array.from({ length: 130 }, (_, i) => 'Paragraph ' + i);
	const chapter = paginate(context, 'Letters', paragraphs);
	const final = 2 + chapter.length;
	const contents = [{ label: 'Index', pages: [], directory: [[{ label: 'Afterword', targets: [final] }]] },
		...chapter, { label: 'Afterword', pages: [['Final passage']] }];
	book.userData.edition = edition('letters', contents, 'journal');
	eye.aspect = 390 / 844;
	eye.updateProjectionMatrix();
	try {
		openToFirstSpread();
		for (let i = 0; i < 4; i++) { reader.turnPage(1); frame(); }
		ink.length = 0;
		viewport.clientHeight = 1080;
		eye.aspect = 1920 / 1080;
		eye.updateProjectionMatrix();
		frame();
		const visible = ink.filter(s => s.startsWith('Paragraph'));
		expect(visible.length).toBeGreaterThan(14);
		expect(visible).toContain('Paragraph 14');
		reader.readKey('Home');
		const now = performance.now();
		for (let i = 1; i <= 60; i++) reader.animate(now + i * 16);
		const [x, y] = positions.get('Afterword')!;
		expect(Number(ink.at(-1))).toBeLessThan(2 * final);
		reader.readSpread((x + 2) / 1536, 1 - (y - 5) / 864);
		for (let i = 1; i <= 60; i++) reader.animate(now + 1000 + i * 16);
		expect(ink).toContain('Final passage');
		expect(book.userData.edition.spreads[1].directory[0][0].targets).toEqual([final]);
	} finally { close(); }
});

test('book zoom moves continuously, reverses mid-flight and settles without bouncing', () => {
	const { reader, book, openToFirstSpread, close } = readingDesk();
	book.userData.edition = edition('letters', [{ label: 'Letter', pages: [['Dear reader']] }], 'journal');
	jest.useFakeTimers();
	try {
		openToFirstSpread();
		const depth = () => -reader.held.position.z;
		const original = depth();
		function step(ms: number) {
			jest.advanceTimersByTime(ms);
			reader.animate(performance.now());
			return depth();
		}
		reader.readKey('+');
		expect(depth()).toBe(original);
		const moving = step(60);
		expect(moving).toBeLessThan(original);
		reader.readKey('-');
		expect(depth()).toBe(moving);
		expect(step(5)).toBeLessThan(moving);
		expect(step(120)).toBeGreaterThan(moving);
		expect(depth()).toBeLessThan(original);
		expect(step(800)).toBe(original);
	} finally { jest.useRealTimers(); close(); }
});

test('spring pickup clears the desk before turning, and the leaf settles on the opposite side', () => {
	const { book, reader, close } = readingDesk();
	book.userData.edition = edition('letters', [{ label: 'Letter', pages: [['Dear reader']] }], 'journal');
	book.position.set(0.2, -0.25, -1);
	book.rotation.x = -Math.PI / 2;
	const home = book.position.clone(), rotation = book.quaternion.clone();
	jest.useFakeTimers();
	function step(ms: number) {
		jest.advanceTimersByTime(ms);
		reader.animate(performance.now());
	}
	try {
		reader.openItem(book, null);
		step(70);
		expect(book.position.y).toBeGreaterThan(home.y + 0.07);
		expect(book.position.z).toBe(home.z);
		expect(book.quaternion.angleTo(rotation)).toBeCloseTo(0);
		step(70);
		expect(book.position.y).toBeCloseTo(home.y + 0.14);
		step(210);
		expect(book.quaternion.angleTo(reader.held.quaternion)).toBeLessThan(rotation.angleTo(reader.held.quaternion) / 2);
		step(210);
		expect(book.visible).toBe(false);
		reader.turnPage(1);
		step(420);
		reader.turnPage(1);
		step(265);
		const leaf = reader.held.getObjectByName('Turning leaf')!;
		const vertices = (leaf.children[0] as T.Mesh).geometry.getAttribute('position');
		expect(vertices.getX(0)).toBeCloseTo(0);
		expect(vertices.getX(32)).toBeLessThan(0);
		expect(vertices.getZ(32)).toBeGreaterThan(0.01);
		step(310);
		expect(leaf.parent).toBeNull();
		reader.putDownBook();
		step(420);
		step(560);
		expect(book.position.equals(home)).toBe(true);
		expect(book.quaternion.angleTo(rotation)).toBeCloseTo(0);
	} finally { jest.useRealTimers(); close(); }
});

test('an index selection follows its article when a wiki prefetch renumbers the folios', () => {
	const { book, reader, ink, eye, workshop, openToFirstSpread, frame, close } = readingDesk({ clientHeight: 844 });
	eye.aspect = 390 / 844;
	eye.updateProjectionMatrix();
	const index = (destination: number) => ({
		label: 'Index', pages: [], directory: [[], [{ label: 'Garden', targets: [destination] }]],
	});
	const garden = { label: 'Garden', pages: [['Glasshouse']] };
	const earlier = { label: 'Library', pages: [['Shelves']] };
	book.userData.canRead = () => true;
	book.userData.edition = edition('wiki', [index(3), earlier, garden], 'journal');
	try {
		openToFirstSpread();
		reader.readKey('+');
		expect(reader.readKey('ArrowDown')).toBe('Garden · 6');
		frame();
		const selectedPosition = reader.held.position.clone();
		book.userData.edition = edition('wiki', [index(4), earlier, {label: 'Library', pages: [['Desk']]}, garden], 'journal');
		frame();
		workshop.scene.updateMatrixWorld(true);
		expect(reader.held.position.distanceTo(selectedPosition)).toBeLessThan(0.0001);
		const number = reader.spread.localToWorld(new T.Vector3(0.257, 0.11, 0)).project(eye);
		expect(Math.abs(number.x)).toBeLessThan(1);
		expect(reader.readKey('Enter')).toBe(true);
		const now = performance.now();
		for (let i = 1; i <= 20; i++) reader.animate(now + i * 20);
		expect(ink).toContain('Glasshouse');
	} finally { close(); }
});
