/** @jest-environment jsdom */
import { expect, jest, test } from '@jest/globals';
import { Group, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera, PlaneGeometry, Scene, CanvasTexture, Texture, Vector3, type WebGLRenderer } from 'three';
import { buildHeatPump } from '../heat-pump.js';
import { holdHeatPumpRemote, placeHeatPumpRemote } from '../heat-pump-remote.js';
import { fitRegisterCabinet } from '../register-cabinet.js';
import { journalVolumes } from '../journal-volume.js';
import { createSceneWorkshop } from '../scene-workshop.js';
import { fitDrawerLock } from '../drawer-lock.js';
import { desktopWalk } from '../desktop-walk.js';
import { createRoomControls } from '../room-controls.js';
import { centralRug, floorMaterialAt, shell } from '../room-dimensions.js';
import { createFloorTarget } from '../room-raycast.js';
import { strideLength, walkingSpeed, type StepMotion } from '../walking-motion.js';

function at<T extends Event>(event: T, time: number): T {
	Object.defineProperty(event, 'timeStamp', {value: time});
	return event;
}

test('holding either stick suppresses page selection and callouts only on the controls', async () => {
	const { stage, close } = await desktopRoom();
	try {
		for (const side of ['move', 'look']) {
			const stick = stage.querySelector<HTMLElement>(`[data-stick="${side}"]`)!;
			stick.setPointerCapture = () => {};
			stick.hasPointerCapture = () => false;
			const down = Object.assign(new MouseEvent('pointerdown', { cancelable: true }), { pointerId: 1 });
			expect(stick.dispatchEvent(down)).toBe(false);
			for (const type of ['selectstart', 'contextmenu']) {
				const event = () => new Event(type, { bubbles: true, cancelable: true });
				expect(stick.dispatchEvent(event())).toBe(false);
				expect(stage.dispatchEvent(event())).toBe(true);
			}
		}
	} finally {
		close();
	}
});

test.each([[0.25, 1], [1, 0.25]])(
	'touch stride keeps cadence when stick travel changes from %s to %s',
	(first, last) => {
		const stage = document.createElement('div');
		const canvas = document.createElement('canvas');
		stage.append(canvas);
		const contacts: StepMotion[] = [];
		const walker = desktopWalk(canvas, new PerspectiveCamera(), () => false, () => true, () => 0,
			(_x, _z, motion) => contacts.push(motion), () => false, () => {});
		const stick = stage.querySelector<HTMLElement>('[data-stick="move"]')!;
		stick.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
		stick.setPointerCapture = () => {};
		stick.hasPointerCapture = () => false;

		let time = 0;
		function move(type: string, travel: number) {
			// Move from the centre past the stick's 12% dead zone.
			stick.dispatchEvent(at(Object.assign(new MouseEvent(type, {
				clientX: 50 + 50 * (0.12 + travel * 0.88), clientY: 50,
			}), {pointerId: 1}), time));
			const dt = (strideLength / 2 + 0.00001) / (20 * 1.65 * travel);
			for (let i = 0; i < 20; i++) walker.advance(dt, dt, time += dt * 1000);
		}
		try {
			move('pointerdown', first);
			move('pointermove', last);
			expect(contacts).toHaveLength(1);
			expect(contacts[0]!.speed).toBeCloseTo(1.65 * last);
			expect(contacts[0]!.interval).toBeCloseTo(strideLength / 2 / walkingSpeed * (1 / first + 1 / last));
		} finally {
			walker.disconnect();
		}
	}
);

async function desktopRoom(remote?: Group, letter?: Parameters<typeof createRoomControls>[0]['letter'], signedIn = true) {
	const stage = document.createElement('div'), canvas = document.createElement('canvas');
	const camera = new PerspectiveCamera();
	const contacts: {z: number; material: string; motion?: StepMotion}[] = [];
	const scene = new Scene(), rig = new Group(), targets: Object3D[] = [];
	scene.add(rig);
	rig.add(camera);
	const floorTarget = createFloorTarget(scene, targets);
	Object.defineProperties(stage, {clientWidth: {value: remote ? 720 : 100}, clientHeight: {value: remote ? 720 : 100}});
	canvas.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
	canvas.setPointerCapture = () => {};
	let time = 0;
	const switches: Object3D[] = [];
	const material = new MeshBasicMaterial();
	const drawer = {drawer: new Group(), open: false, travel: 0};
	const access = {visitor: signedIn ? 'visitor' : undefined};
	const {instruments, sync} = fitDrawerLock({
		brass: material, black: material, dark: material, leather: material, scene, box() {},
		mat: () => material, surface: () => ({texture: null}),
	} as unknown as Parameters<typeof fitDrawerLock>[0], drawer, switches, {visitor: () => access.visitor});
	const key = drawer.drawer.getObjectByName('Drawer key')!.children[0]!;
	key.userData.pressSwitch(0);
	drawer.open = true;
	drawer.travel = 0.3;
	const selector = switches.findLast(mesh => mesh.name === 'Passage selector')!;
	function setPassage(value: string, timestamp: number) {
		if (instruments.travel.value !== value) selector.userData.pressSwitch(timestamp);
	}
	const travel = {
		set value(value: string) { setPassage(value, time); },
	};
	setPassage('Grounds', 0);
	const openedAt = new Vector3(), held = new Group();
	const spread = new Mesh(new PlaneGeometry(0.3, 0.3), material);
	held.add(spread);
	held.visible = false;
	scene.add(held);
	let page = 0;
	const reading = {
		held, spread,
		get page() { return page; },
		readSpread() { page++; },
		turnPage(direction: number) { page += direction; },
		panBook() { return false; },
		readKey() { return false; },
		isReading: false,
		putDownBook() {
			const wasReading = reading.isReading;
			reading.isReading = false;
			held.visible = false;
			return wasReading;
		},
		openItem(_book: Object3D, _hand: Object3D | null, eye: Object3D) {
			reading.isReading = true;
			eye.getWorldPosition(openedAt);
			eye.getWorldQuaternion(held.quaternion);
			held.position.set(0, 0, -0.45).applyQuaternion(held.quaternion).add(openedAt);
			held.visible = true;
		},
	};
	const globe = new Mesh(new PlaneGeometry(0.4, 0.4), material);
	globe.userData.action = 'globe';
	const fixture = {
		terrestrial: {spin(angle: number) { globe.rotation.y += angle; }},
		stage, camera, scene, rig, floorTarget, targets, letter, curtainBlocksVisitor: () => false, surfaceAt: () => ({height: 1.4, material: 'grass'}), renderer: {domElement: canvas, setSize() {}},
		seats: [{x: -1, z: 0, halfX: 0.20, halfZ: 0.20}], fixtures: [], basket: new Object3D(), bookcase: {bookcaseBounds: {min: {x: 1.2}, max: {x: 2.7, z: -2.75}}}, reading, desk: {drawers: [], instruments, remote},
		sound: {unlock() {}, tap() {}, switchSound() {}, step: (at: {z: number}, material: string, _outside: boolean, _side: number, motion?: StepMotion) => {
			contacts.push({z: at.z, material, motion});
		}},
	};
	const input = createRoomControls(fixture as unknown as Parameters<typeof createRoomControls>[0]);
	const observer = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
	Object.defineProperty(globalThis, 'ResizeObserver', {
		configurable: true, value: class { observe() {} disconnect() {} },
	});
	function close() {
		input.disconnect();
		if (observer) Object.defineProperty(globalThis, 'ResizeObserver', observer);
		else Reflect.deleteProperty(globalThis, 'ResizeObserver');
	}
	try {
		await input.connect(() => {});
		function advance(dt: number, elapsed: number) {
			time += elapsed * 1000;
			input.advance(dt, elapsed, time);
		}
		return {globe, stage, canvas, camera, scene, input, advance, contacts, close, targets, reading, openedAt, setPassage, selector, key, drawer, access, sync, travel};
	} catch (error) {
		close();
		throw error;
	}
}

test.each([
	{position: 'at the spines', x: 1.8, nearestZ: -2.51},
	{position: 'beside the end panel', x: 0.94, nearestZ: shell.south + 0.68},
])('walking and floor selection can approach the bookcase $position', async ({x, nearestZ}) => {
	const {camera, canvas, scene, setPassage, advance, close} = await desktopRoom();
	try {
		setPassage('Study', 0);
		advance(0, 0);
		camera.position.set(x, 1.61, -1.7);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyW'}), 0));
		for (let i = 0; i < 100; i++) advance(0.01, 0.01);
		expect(camera.position.z).toBeGreaterThanOrEqual(nearestZ - 1e-6);
		expect(camera.position.z).toBeLessThan(nearestZ + 0.02);

		window.dispatchEvent(at(new KeyboardEvent('keyup', {code: 'KeyW'}), 1000));
		camera.position.set(x, 1.61, -1.7);
		camera.lookAt(x, 0.012, -2.8);
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 1000) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		advance(0.01, 0.01);
		expect(camera.position.z).toBeCloseTo(nearestZ, 6);
	} finally {
		close();
	}
});

test.each([[35, 55, -1], [65, 45, 1]])('a leaf drag from %i to %i turns by swipe direction', async (from, to, direction) => {
	const { canvas, camera, scene, reading, close } = await desktopRoom();
	try {
		reading.openItem(new Group(), null, camera);
		scene.updateMatrixWorld(true);
		const point = (clientX: number) => at(new MouseEvent('pointer', {clientX, clientY: 50}), 120) as PointerEvent;
		canvas.onpointerdown!.call(canvas, point(from));
		canvas.onpointermove!.call(canvas, point(to));
		canvas.onpointerup!.call(canvas, point(to));
		expect(reading.page).toBe(direction);
	} finally { close(); }
});

// Leave 26 mm until contact so the foot lands inside the next frame.
const leadDistance = strideLength - 0.026;
const leadTime = leadDistance / walkingSpeed;
const slowLeadMs = leadTime / 0.6 * 1000;
const leadMs = leadTime * 1000;

test('desktop stride follows the 6 ft 2 in avatar height', () => {
	expect(strideLength).toBeCloseTo(74 * 0.0254 * 0.415, 7);
});

test('a turning 10 fps walker lands on the rug before the frame ends', async () => {
	const {stage, camera, advance, contacts, close} = await desktopRoom();
	try {
		const edge = centralRug.z + centralRug.depth / 2;
		camera.position.set(centralRug.x, 1.61, edge - 0.01);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 0));
		for (let i = 0; i < 8; i++) advance(leadTime / 8, slowLeadMs / 8000);

		const look = stage.querySelector<HTMLElement>('[data-stick="look"]')!;
		look.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
		look.setPointerCapture = () => {};
		look.hasPointerCapture = () => false;
		look.dispatchEvent(at(Object.assign(new MouseEvent('pointerdown', {
			clientX: 100, clientY: 50,
		}), {pointerId: 1}), slowLeadMs));
		advance(0.06, 0.1);

		expect(floorMaterialAt(camera.position.x, camera.position.z)).toBe('wood');
		expect(contacts).toHaveLength(1);
		expect(contacts[0]!.material).toBe('fabric');
		expect(contacts[0]!.z).toBeCloseTo(edge - 0.0042, 4);
		expect(contacts[0]!.motion?.speed).toBeCloseTo(0.99);
		expect(contacts[0]!.motion?.interval).toBeCloseTo(strideLength / 0.99);
	} finally {
		close();
	}
});

test('floor-click arrival starts the next desktop stride at the destination', async () => {
	const {canvas, camera, scene, advance, contacts, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		camera.rotation.set(-Math.PI / 3, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 0));
		advance(0, 0);
		for (let i = 0; i < 10; i++) advance(leadTime / 10, leadTime / 10);
		expect(contacts).toHaveLength(0);
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), Math.floor(leadMs)) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		advance(0, 0);
		expect(contacts).toHaveLength(1);
		expect(contacts[0]!.motion).toBeUndefined();

		advance(0.03 / 1.65, 0.03 / 1.65);
		expect(contacts).toHaveLength(1);
		for (let i = 0; i < 10; i++) advance(leadTime / 10, leadTime / 10);
		expect(contacts).toHaveLength(2);
		expect(contacts[1]!.motion?.interval).toBeCloseTo(strideLength / 1.65);
	} finally {
		close();
	}
});

test('walking after a hidden tab resumes excludes the suspended frame gap', async () => {
	const {camera, advance, contacts, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		document.dispatchEvent(at(new Event('visibilitychange'), 0));
		document.dispatchEvent(at(new Event('visibilitychange'), 29950));
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 29960));
		advance(0.06, 30);
		for (let i = 0; i < 10; i++) advance(0.05, 0.05);
		expect(contacts).toHaveLength(1);
		expect(contacts[0]!.motion?.interval).toBeCloseTo(strideLength / 1.65, 5);
	} finally {
		close();
	}
});

test('clicking the floor underfoot preserves a partial desktop stride', async () => {
	const {canvas, camera, scene, advance, contacts, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 0));
		for (let i = 0; i < 10; i++) advance(leadTime / 10, leadTime / 10);
		camera.rotation.x = -Math.PI / 2;
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), leadMs + 20) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		advance(0.05, 0.05);
		expect(contacts).toHaveLength(1);
		expect(camera.position.x).toBeCloseTo(-1 + leadDistance + 1.65 * 0.05, 5);
		expect(contacts[0]!.motion?.interval).toBeCloseTo(strideLength / 1.65);
	} finally {
		close();
	}
});

test('a pointer-lock turn after contact preserves the shoe on the rug', async () => {
	const {canvas, camera, input, contacts, close} = await desktopRoom();
	const original = Object.getOwnPropertyDescriptor(document, 'pointerLockElement');
	try {
		Object.defineProperty(document, 'pointerLockElement', {configurable: true, value: canvas});
		const edge = centralRug.z + centralRug.depth / 2;
		camera.position.set(centralRug.x, 1.61, edge - 0.01);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 0));
		for (let i = 1; i <= 8; i++) input.advance(leadTime / 8, slowLeadMs / 8000, i * slowLeadMs / 8);
		const turn = new MouseEvent('mousemove');
		Object.defineProperties(turn, {
			timeStamp: {value: slowLeadMs + 90}, movementX: {value: 400}, movementY: {value: 0},
		});
		document.dispatchEvent(turn);
		input.advance(0.06, 0.1, slowLeadMs + 100);
		expect(contacts).toHaveLength(1);
		expect(contacts[0]!.material).toBe('fabric');
		expect(contacts[0]!.z).toBeCloseTo(edge - 0.01, 5);
	} finally {
		if (original) Object.defineProperty(document, 'pointerLockElement', original);
		else Reflect.deleteProperty(document, 'pointerLockElement');
		close();
	}
});

test('a key release after crossing still lands the desktop shoe', async () => {
	const {camera, advance, contacts, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 0));
		for (let i = 0; i < 8; i++) advance(leadTime / 8, slowLeadMs / 8000);
		window.dispatchEvent(at(new KeyboardEvent('keyup', {code: 'KeyD'}), slowLeadMs + 80));
		advance(0.06, 0.10);
		expect(contacts).toHaveLength(1);
		expect(contacts[0]!.motion?.interval).toBeCloseTo(strideLength / 0.99, 5);
		expect(camera.position.x).toBeCloseTo(-1 + leadDistance + 0.99 * 0.08, 5);
	} finally {
		close();
	}
});

test('an unlocked drag after a rug contact leaves the shoe on the rug', async () => {
	const {canvas, camera, advance, contacts, close} = await desktopRoom();
	try {
		const edge = centralRug.z + centralRug.depth / 2;
		camera.position.set(centralRug.x, 1.61, edge - 0.01);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 0));
		for (let i = 0; i < 8; i++) advance(leadTime / 8, slowLeadMs / 8000);
		const down = at(new MouseEvent('pointerdown', {clientX: 50, clientY: 50}), slowLeadMs + 10) as PointerEvent;
		canvas.onpointerdown!.call(canvas, down);
		const drag = at(new MouseEvent('pointermove', {clientX: 250, clientY: 50}), slowLeadMs + 90) as PointerEvent;
		canvas.onpointermove!.call(canvas, drag);
		advance(0.06, 0.1);
		expect(contacts).toHaveLength(1);
		expect(contacts[0]!.material).toBe('fabric');
		expect(contacts[0]!.z).toBeCloseTo(edge - 0.01, 5);
	} finally {
		close();
	}
});

test('a mid-frame floor click follows the old-floor step and precedes remaining travel', async () => {
	const {canvas, camera, scene, advance, contacts, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		camera.rotation.set(-Math.PI / 3, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 0));
		for (let i = 0; i < 8; i++) advance(leadTime / 8, leadTime / 8);
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), leadMs + 50) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		advance(0.06, 0.06);
		expect(contacts).toHaveLength(2);
		expect(contacts[0]!.motion?.interval).toBeCloseTo(strideLength / 1.65, 5);
		expect(contacts[1]!.motion).toBeUndefined();
		expect(camera.position.x).toBeCloseTo(-1 + 1.65 * (leadTime + 0.01), 5);
	} finally {
		close();
	}
});

test.each([false, true])('returning to Study supersedes a Grounds floor click with an intervening Grounds frame %s', async rendered => {
	const {canvas, camera, scene, advance, contacts, setPassage, close} = await desktopRoom();
	try {
		const doorway = camera.position.clone();
		setPassage('Study', 0);
		advance(0.01, 0.01);
		setPassage('Grounds', 10);
		camera.position.set(-1.6, 1.61, 2);
		camera.rotation.set(-Math.PI / 3, 0, 0);
		if (rendered) advance(0.05, 0.05);
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), rendered ? 70 : 20) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		setPassage('Study', rendered ? 80 : 30);
		advance(0.05, 0.05);
		expect(camera.position.distanceTo(doorway)).toBeLessThan(1e-6);
		expect(contacts).toHaveLength(0);
	} finally {
		close();
	}
});

test.each([false, true])('a chair selection preserves later gestures with tab resume %s', async resume => {
	const {canvas, camera, scene, targets, advance, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		camera.rotation.set(0, 0, 0);
		const chair = new Mesh(new PlaneGeometry(0.4, 0.4), new MeshBasicMaterial());
		chair.position.set(-1, 1.61, 0);
		chair.userData = {action: 'sit', seat: {x: -1, z: 0, lookAt: new Vector3(0, 1.21, 0)}};
		scene.add(chair);
		targets.push(chair);
		scene.updateMatrixWorld(true);
		if (resume) document.dispatchEvent(new Event('visibilitychange'));
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 10) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		const down = at(new MouseEvent('pointerdown', {clientX: 50, clientY: 50}), 20) as PointerEvent;
		canvas.onpointerdown!.call(canvas, down);
		const drag = at(new MouseEvent('pointermove', {clientX: 54, clientY: 50}), 30) as PointerEvent;
		canvas.onpointermove!.call(canvas, drag);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyC'}), 40));
		advance(0.05, 0.05);
		expect(camera.rotation.y).toBeCloseTo(-Math.PI / 2 - 0.016, 5);
		if (!resume) expect(camera.position.y).toBeLessThan(1.21);
		for (let i = 0; i < 20; i++) advance(0.05, 0.05);
		expect(camera.position.y).toBeCloseTo(1.21 - (1.61 - 0.85), 3);
	} finally {
		close();
	}
});

test('pointer-lock picking sees a turn before the next rendered frame', async () => {
	const {canvas, camera, scene, targets, advance, close} = await desktopRoom();
	const original = Object.getOwnPropertyDescriptor(document, 'pointerLockElement');
	try {
		Object.defineProperty(document, 'pointerLockElement', {configurable: true, value: canvas});
		camera.position.set(0, 1.61, 0);
		camera.rotation.set(0, 0, 0);
		const fitting = new Mesh(new PlaneGeometry(0.2, 0.2), new MeshBasicMaterial());
		fitting.position.set(1, 1.61, 0);
		fitting.rotation.y = -Math.PI / 2;
		fitting.userData.useFitting = () => { fitting.visible = false; };
		scene.add(fitting);
		targets.push(fitting);
		scene.updateMatrixWorld(true);
		const turn = Object.assign(new MouseEvent('mousemove'), {movementX: Math.PI / 0.004, movementY: 0});
		document.dispatchEvent(at(turn, 105));
		advance(0.06, 0.1);
		expect(camera.rotation.y).toBeCloseTo(0, 6);
		canvas.onpointerdown!.call(canvas, at(new MouseEvent('pointerdown'), 110) as PointerEvent);
		expect(fitting.visible).toBe(false);
		expect(camera.rotation.y).toBeCloseTo(0, 6);
		advance(0.02, 0.02);
		expect(camera.rotation.y).toBeCloseTo(-Math.PI / 2, 6);
	} finally {
		if (original) Object.defineProperty(document, 'pointerLockElement', original);
		else Reflect.deleteProperty(document, 'pointerLockElement');
		close();
	}
});

test.each([false, true])('an underfoot floor click supersedes an earlier destination with reversed delivery %s', async reversed => {
	const {canvas, camera, scene, advance, contacts, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		const clicks: [number, number][] = [[-Math.PI / 3, 10], [-Math.PI / 2, 20]];
		for (const [pitch, time] of reversed ? clicks.reverse() : clicks) {
			camera.rotation.x = pitch;
			scene.updateMatrixWorld(true);
			const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), time) as PointerEvent;
			canvas.onpointerdown!.call(canvas, click);
			canvas.onpointerup!.call(canvas, click);
		}
		advance(0.05, 0.05);
		expect(camera.position.z).toBeCloseTo(1, 5);
		expect(contacts).toHaveLength(0);
	} finally {
		close();
	}
});

test('two floor selections return to the absolute point across a delayed frame', async () => {
	const {canvas, camera, scene, advance, contacts, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		for (const [pitch, time] of [[-Math.PI / 3, 90], [-Math.PI / 2, 110]] as const) {
			camera.rotation.x = pitch;
			scene.updateMatrixWorld(true);
			const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), time) as PointerEvent;
			canvas.onpointerdown!.call(canvas, click);
			canvas.onpointerup!.call(canvas, click);
		}
		advance(0.06, 0.10);
		expect(camera.position.z).toBeLessThan(0.5);
		expect(contacts).toHaveLength(1);
		advance(0.03, 0.03);
		expect(camera.position.distanceTo(new Vector3(-1, 1.61, 1))).toBeLessThan(1e-6);
		expect(contacts).toHaveLength(2);
	} finally {
		close();
	}
});

test('a book opens from the seat selected earlier in the same desktop frame', async () => {
	const {canvas, camera, scene, targets, advance, openedAt, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		camera.rotation.set(0, 0, 0);
		const chair = new Mesh(new PlaneGeometry(0.4, 0.4), new MeshBasicMaterial());
		chair.position.set(-1, 1.61, 0);
		chair.userData = {action: 'sit', seat: {x: -1, z: 0, lookAt: new Vector3(0, 1.21, 0)}};
		const book = chair.clone();
		book.userData = {title: 'Study book'};
		book.visible = false;
		scene.add(chair, book);
		targets.push(chair, book);
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 10) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		chair.visible = false;
		book.visible = true;
		const select = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 20) as PointerEvent;
		canvas.onpointerdown!.call(canvas, select);
		canvas.onpointerup!.call(canvas, select);
		advance(0.05, 0.05);
		expect(openedAt.toArray()).toEqual([-1, 1.21, 0]);
		expect(camera.position.distanceTo(openedAt)).toBeLessThan(1e-6);
	} finally {
		close();
	}
});

test('a selected readable register opens before a later cabinet pick or crouch', async () => {
	const {canvas, camera, scene, targets, advance, openedAt, reading, close} = await desktopRoom();
	try {
		camera.position.set(0, 1.61, 0);
		camera.rotation.set(0, 0, 0);
		let cabinetOpen = true;
		const register = new Mesh(new PlaneGeometry(0.2, 0.2), new MeshBasicMaterial());
		register.position.set(0, 1.61, -1);
		register.userData.canRead = () => cabinetOpen;
		register.userData.openRegister = async () => cabinetOpen;
		const door = register.clone();
		door.userData = {toggleCabinet: () => { cabinetOpen = false; return true; }};
		door.visible = false;
		scene.add(register, door);
		targets.push(register, door);
		scene.updateMatrixWorld(true);
		const click = (time: number) => {
			const event = at(new MouseEvent('click', {clientX: 50, clientY: 50}), time) as PointerEvent;
			canvas.onpointerdown!.call(canvas, event);
			canvas.onpointerup!.call(canvas, event);
		};
		click(10);
		register.visible = false;
		door.visible = true;
		click(20);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyC'}), 30));
		advance(0.05, 0.05);
		await Promise.resolve();
		expect(openedAt.toArray()).toEqual([0, 1.61, 0]);
		expect(cabinetOpen).toBe(true);
		reading.isReading = false;
		advance(0.06, 0.06);
		expect(camera.position.y).toBe(1.61);
	} finally {
		close();
	}
});

// Browser ownership changes asynchronously, independently of the request promise.
function deferredPointerLock(canvas: HTMLCanvasElement) {
	const previousLock = Object.getOwnPropertyDescriptor(document, 'pointerLockElement');
	const previousExit = Object.getOwnPropertyDescriptor(document, 'exitPointerLock');
	let element: Element | null = null;
	let resolveRequest: (() => void) | undefined;
	const request = jest.fn(() => new Promise<void>(resolve => { resolveRequest = resolve; }));
	const exit = jest.fn();
	canvas.requestPointerLock = request;
	Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => element });
	Object.defineProperty(document, 'exitPointerLock', { configurable: true, value: exit });
	return {
		request, exit,
		grant() {
			expect(resolveRequest).toBeDefined();
			element = canvas;
			document.dispatchEvent(new Event('pointerlockchange'));
			resolveRequest!();
			resolveRequest = undefined;
		},
		unlock() {
			element = null;
			document.dispatchEvent(new Event('pointerlockchange'));
		},
		restore() {
			if (previousLock) Object.defineProperty(document, 'pointerLockElement', previousLock);
			else Reflect.deleteProperty(document, 'pointerLockElement');
			if (previousExit) Object.defineProperty(document, 'exitPointerLock', previousExit);
			else Reflect.deleteProperty(document, 'exitPointerLock');
		},
	};
}

test('dragging the globe in mouse-look rotates it while the view stays fixed', async () => {
	const {globe, canvas, camera, scene, targets, advance, close} = await desktopRoom();
	const lock = deferredPointerLock(canvas);
	try {
		camera.position.set(0, 1.61, 1);
		camera.rotation.set(0, 0, 0);
		globe.position.set(0, 1.61, 0);
		scene.add(globe);
		targets.push(globe);
		scene.updateMatrixWorld(true);
		canvas.requestPointerLock();
		lock.grant();
		const press = at(new MouseEvent('pointerdown'), 5) as PointerEvent;
		canvas.onpointerdown!.call(canvas, press);
		document.dispatchEvent(at(Object.assign(new MouseEvent('mousemove', {buttons: 1}), {movementX: 20, movementY: 5}), 10));
		expect(globe.rotation.y).toBeGreaterThan(0);
		const firstAngle = globe.rotation.y;
		document.dispatchEvent(at(Object.assign(new MouseEvent('mousemove', {buttons: 1}), {movementX: -10, movementY: 0}), 20));
		canvas.onpointerup!.call(canvas, press);
		advance(0.05, 0.05);
		expect(globe.rotation.y).toBeCloseTo(firstAngle / 2);
		expect(camera.rotation.y).toBe(0);
		expect(camera.rotation.x).toBe(0);
	} finally {
		lock.unlock();
		close();
		lock.restore();
	}
});

test('dragging vertically away from the globe consumes the gesture', async () => {
	const {globe, canvas, camera, scene, targets, advance, close} = await desktopRoom();
	try {
		camera.position.set(0, 1.61, 1);
		camera.rotation.set(0, 0, 0);
		globe.position.set(0, 1.61, 0);
		scene.add(globe);
		targets.push(globe);
		scene.updateMatrixWorld(true);
		const point = (y: number) => new MouseEvent('pointermove', {clientX: 50, clientY: y}) as PointerEvent;
		canvas.onpointerdown!.call(canvas, point(50));
		canvas.onpointermove!.call(canvas, point(95));
		canvas.onpointermove!.call(canvas, point(50));
		canvas.onpointerup!.call(canvas, point(50));
		advance(0.05, 0.05);
		expect(globe.rotation.y).toBe(0);
		expect(camera.rotation.x).toBe(0);
	} finally {
		close();
	}
});

test('a solid desk panel blocks dragging and tapping the globe behind it', async () => {
	const {globe, canvas, camera, scene, targets, close} = await desktopRoom();
	try {
		camera.position.set(0, 1.61, 1);
		camera.rotation.set(0, 0, 0);
		globe.position.set(0, 1.61, 0);
		const panel = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial());
		panel.position.set(0, 1.61, 0.5);
		scene.add(globe, panel);
		targets.push(globe);
		scene.updateMatrixWorld(true);
		const point = (x: number) => new MouseEvent('pointermove', {clientX: x, clientY: 50}) as PointerEvent;
		canvas.onpointerdown!.call(canvas, point(50));
		canvas.onpointermove!.call(canvas, point(65));
		canvas.onpointerup!.call(canvas, point(65));
		expect(globe.rotation.y).toBe(0);
		canvas.onpointerdown!.call(canvas, point(50));
		canvas.onpointerup!.call(canvas, point(50));
		expect(globe.rotation.y).toBe(0);
	} finally {
		close();
	}
});

test('a desktop selection releases an existing lock and late grants respect selection, editing and teardown', async () => {
	const stage = document.createElement('div'), canvas = document.createElement('canvas');
	stage.append(canvas);
	const lock = deferredPointerLock(canvas);
	let selectionTime = Infinity, editorOpen = false;
	const walk = desktopWalk(canvas, new PerspectiveCamera(),
		time => editorOpen || (selectionTime !== Infinity && time !== undefined && time >= selectionTime),
		() => true, () => 0, () => {}, () => false, () => {});
	try {
		walk.capture();
		lock.grant();
		expect(stage.hasAttribute('data-mouse-look')).toBe(true);
		selectionTime = 10;
		walk.releaseForReading(10);
		expect(lock.exit).toHaveBeenCalledTimes(1);
		lock.unlock();
		selectionTime = Infinity;

		walk.capture();
		selectionTime = 20;
		walk.releaseForReading(20);
		lock.grant();
		expect(lock.exit).toHaveBeenCalledTimes(2);
		lock.unlock();
		selectionTime = Infinity;

		walk.capture();
		editorOpen = true;
		lock.grant();
		expect(lock.exit).toHaveBeenCalledTimes(3);
		lock.unlock();
		await Promise.resolve();
		editorOpen = false;

		walk.capture();
		walk.disconnect();
		lock.grant();
		await Promise.resolve();
		expect(lock.exit).toHaveBeenCalledTimes(4);
		expect(stage.hasAttribute('data-mouse-look')).toBe(false);
	} finally {
		lock.unlock();
		walk.disconnect();
		lock.restore();
	}
});

test.each(['loaded', 'revised', 'cancelled'] as const)('a pending journal pickup keeps the desktop pointer free until %s', async outcome => {
	const {canvas, camera, scene, targets, input, advance, reading, close} = await desktopRoom();
	const workshop = createSceneWorkshop(scene, new Texture(), new Texture(), new Texture());
	workshop.surface = (width, height) => ({ width, height, redraw() {}, texture: new CanvasTexture(canvas) });
	const entry = { id: 'recording', revision: 'revision', recordedAt: '2026-12-15T09:00:00Z', title: 'Winter', paragraphs: ['Snow'] };
	const journal = { owner: 'visitor', revision: 'shelf', zone: 'UTC', recordings: [{ ...entry, wordRuns: [[4]] }] };
	let respond!: (entries: typeof entry[]) => void;
	const journalRange = jest.fn(() => new Promise<typeof entry[]>(resolve => { respond = resolve; }));
	const advanceCabinet = fitRegisterCabinet(workshop, targets, {
		visitor: () => journal.owner, journal, canReadJournal: () => true, logCredential: () => undefined,
		refreshJournal() {}, journalRange, appointments: async () => [], keyEvents: async () => ({ events: [] }), zone: () => 'UTC',
	}, 0, 1.5, -1, 1, 0.28, [{ book: journalVolumes(journal)[0]!, offset: 0 }]);
	const journalBook = targets.find(object => object.userData.openRegister)!;
	const lock = deferredPointerLock(canvas);
	function walk(time: number) {
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyW'}), time));
	}
	try {
		scene.getObjectByName('Register cabinet key')!.children[0]!.userData.pressSwitch();
		targets.find(object => object.userData.toggleCabinet)!.userData.toggleCabinet();
		advanceCabinet(1);
		camera.position.copy(journalBook.position);
		camera.position.z += 1;
		camera.rotation.set(0, 0, 0);
		scene.updateMatrixWorld(true);
		walk(1);
		expect(lock.request).toHaveBeenCalledTimes(1);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 10) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		advance(0.05, 0.05);
		expect(journalRange).toHaveBeenCalledTimes(1);
		expect(reading.isReading).toBe(false);
		const startZ = camera.position.z;
		walk(60);
		advance(0.05, 0.05);
		expect(lock.request).toHaveBeenCalledTimes(1);
		expect(camera.position.z).toBe(startZ);
		if (outcome === 'cancelled') expect(input.putDownBook()).toBe(true);
		if (outcome !== 'loaded') {
			lock.grant();
			expect(lock.exit).toHaveBeenCalledTimes(1);
			expect(canvas.parentElement!.hasAttribute('data-mouse-look')).toBe(false);
			lock.unlock();
		}
		respond([outcome === 'revised' ? { ...entry, revision: 'newer' } : entry]);
		await new Promise(resolve => setTimeout(resolve, 0));
		expect(reading.isReading).toBe(outcome === 'loaded');
		if (outcome === 'loaded') {
			lock.grant();
			expect(lock.exit).toHaveBeenCalledTimes(1);
			// While waiting for pointerlockchange, a click must not use the centre ray.
			canvas.onpointerdown!.call(canvas, click);
			canvas.onpointerup!.call(canvas, click);
			expect(reading.page).toBe(0);
			lock.unlock();
			walk(110);
			expect(lock.request).toHaveBeenCalledTimes(1);
			expect(input.putDownBook()).toBe(true);
		}
		walk(120);
		advance(0.05, 0.05);
		expect(lock.request).toHaveBeenCalledTimes(2);
		lock.grant();
		expect(lock.exit).toHaveBeenCalledTimes(1);
		expect(canvas.parentElement!.hasAttribute('data-mouse-look')).toBe(true);
		expect(camera.position.z).toBeLessThan(startZ);
	} finally {
		close();
		lock.restore();
	}
});

test('putting down a pending desktop book consumes Escape before the frame', async () => {
	const {canvas, camera, scene, targets, input, advance, reading, close} = await desktopRoom();
	try {
		camera.position.set(0, 1.61, 0);
		camera.rotation.set(0, 0, 0);
		const book = new Mesh(new PlaneGeometry(0.2, 0.2), new MeshBasicMaterial());
		book.position.set(0, 1.61, -1);
		book.userData.title = 'Study book';
		scene.add(book);
		targets.push(book);
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 10) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyC'}), 20));
		expect(input.putDownBook()).toBe(true);
		advance(0.05, 0.05);
		expect(reading.isReading).toBe(false);
		expect(camera.position.y).toBe(1.61);
		expect(input.putDownBook()).toBe(false);
	} finally {
		close();
	}
});

test('many pointer events preserve the time a walking key was pressed', async () => {
	const {canvas, camera, advance, close} = await desktopRoom();
	const original = Object.getOwnPropertyDescriptor(document, 'pointerLockElement');
	try {
		Object.defineProperty(document, 'pointerLockElement', {configurable: true, value: canvas});
		camera.position.set(0, 1.61, 0);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 90));
		for (let i = 0; i < 300; i++) {
			const turn = Object.assign(new MouseEvent('mousemove'), {movementX: 0, movementY: i % 2 ? 1 : -1});
			document.dispatchEvent(at(turn, 90 + i / 30));
		}
		advance(0.06, 0.10);
		expect(camera.position.x).toBeCloseTo(0.99 * 0.010, 6);
	} finally {
		if (original) Object.defineProperty(document, 'pointerLockElement', original);
		else Reflect.deleteProperty(document, 'pointerLockElement');
		close();
	}
});

test('a delayed desktop frame leaves a later key tap for its own frame', async () => {
	const {camera, advance, close} = await desktopRoom();
	try {
		camera.position.set(0, 1.61, 0);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 105));
		window.dispatchEvent(at(new KeyboardEvent('keyup', {code: 'KeyD'}), 115));
		advance(0.06, 0.1);
		expect(camera.position.x).toBe(0);
		advance(0.02, 0.02);
		expect(camera.position.x).toBeCloseTo(0.0165, 6);
	} finally {
		close();
	}
});

test('a book opened during walking on raised ground uses the resolved eye height', async () => {
	const {camera, canvas, scene, targets, openedAt, advance, close} = await desktopRoom();
	try {
		camera.position.set(8, 3.01, -3);
		camera.rotation.set(0, 0, 0);
		const book = new Mesh(new PlaneGeometry(0.4, 0.4), new MeshBasicMaterial());
		book.position.set(8, 3.01, -4);
		book.userData.title = 'Grounds book';
		scene.add(book);
		targets.push(book);
		scene.updateMatrixWorld(true);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 0));
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 30) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		advance(0.05, 0.05);
		expect(openedAt.y).toBeCloseTo(3.01, 5);
		expect(openedAt.x).toBeCloseTo(8 + 0.03 * 1.65, 5);
		expect(camera.position.distanceTo(openedAt)).toBeLessThan(1e-6);
	} finally {
		close();
	}
});

test('walking clear of a chair restores standing underfoot selection', async () => {
	const {canvas, camera, scene, targets, advance, contacts, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		camera.rotation.set(0, 0, 0);
		const chair = new Mesh(new PlaneGeometry(0.4, 0.4), new MeshBasicMaterial());
		chair.position.set(-1, 1.61, 0);
		chair.userData = {action: 'sit', seat: {x: -1, z: 0, lookAt: new Vector3(-1, 1.21, -1)}};
		scene.add(chair);
		targets.push(chair);
		function click(time: number) {
			scene.updateMatrixWorld(true);
			const event = at(new MouseEvent('click', {clientX: 50, clientY: 50}), time) as PointerEvent;
			canvas.onpointerdown!.call(canvas, event);
			canvas.onpointerup!.call(canvas, event);
		}
		click(10);
		advance(0.02, 0.02);
		expect(camera.position.y).toBeCloseTo(1.21);
		chair.visible = false;
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 20));
		for (let i = 0; i < 6; i++) advance(0.05, 0.05);
		window.dispatchEvent(at(new KeyboardEvent('keyup', {code: 'KeyD'}), 320));
		const standing = camera.position.clone();
		expect(standing.x).toBeCloseTo(-1 + 0.3 * 1.65);
		camera.rotation.x = -Math.PI / 3;
		click(330);
		camera.rotation.x = -Math.PI / 2;
		click(340);
		advance(0.05, 0.05);
		expect(camera.position.distanceTo(standing)).toBeLessThan(1e-6);
		expect(contacts).toHaveLength(0);
	} finally {
		close();
	}
});

test('a Study floor pick remains valid when Grounds opens before replay', async () => {
	const {canvas, camera, scene, travel, advance, contacts, close} = await desktopRoom();
	try {
		travel.value = 'Study';
		camera.position.set(-1.6, 1.61, 2);
		camera.rotation.set(-Math.PI / 3, 0, 0);
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 5) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		travel.value = 'Grounds';
		advance(0.05, 0.05);
		expect(contacts).toHaveLength(1);
		expect(camera.position.z).toBeLessThan(1.5);
	} finally {
		close();
	}
});

test('a crouch after returning from Grounds survives the doorway reset', async () => {
	const {camera, advance, travel, close} = await desktopRoom();
	try {
		advance(0.05, 0.05);
		travel.value = 'Study';
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyC'}), 60));
		advance(0.05, 0.05);
		expect(camera.position.y).toBeLessThan(1.61);
	} finally {
		close();
	}
});

test('walking crosses the Grounds stride before a mid-frame return to Study', async () => {
	const {camera, advance, contacts, setPassage, close} = await desktopRoom();
	try {
		camera.position.set(8, 3.01, -3);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 0));
		const interval = strideLength / walkingSpeed;
		const dt = interval / 8.5;
		for (let i = 0; i < 8; i++) advance(dt, dt);
		const returnTime = dt * 8.75 * 1000;
		setPassage('Study', returnTime);
		window.dispatchEvent(at(new KeyboardEvent('keyup', {code: 'KeyD'}), returnTime));
		advance(dt, dt);
		expect(contacts).toHaveLength(1);
		expect(contacts[0]!.material).toBe('grass');
		expect(contacts[0]!.motion?.interval).toBeCloseTo(interval, 5);
		expect(camera.position.x).toBeCloseTo(-1.25);
	} finally {
		close();
	}
});

test.each(['Passage dial', 'drawer key', 'expired visitor dial'])('a delayed %s click retains its timestamp before a Grounds footfall', async control => {
	const {camera, canvas, scene, targets, advance, selector, key, drawer, access, contacts, close} = await desktopRoom();
	jest.useFakeTimers();
	try {
		jest.advanceTimersByTime(415);
		camera.position.set(8, 3.01, -3);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), 0));
		for (let i = 0; i < 8; i++) advance(leadTime / 8, leadTime / 8);
		// Both real controls are picked 10 ms into the frame, just before contact.
		const target = control === 'drawer key' ? key : selector;
		if (control === 'expired visitor dial') access.visitor = undefined;
		if (target === key) { drawer.open = false; drawer.travel = 0; }
		scene.add(target);
		target.rotation.set(0, 0, 0);
		target.position.copy(camera.position);
		target.position.z -= 1;
		targets.push(target);
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), leadMs + 10) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		window.dispatchEvent(at(new KeyboardEvent('keyup', {code: 'KeyD'}), leadMs + 10));
		advance(0.06, 0.06);
		expect(contacts).toHaveLength(0);
		expect(camera.position.x).toBeCloseTo(-1.25, 5);
	} finally {
		jest.useRealTimers();
		close();
	}
});

test('a delayed access reset reaches the doorway before an already delivered crouch', async () => {
	const {camera, access, sync, advance, close} = await desktopRoom();
	try {
		camera.position.set(8, 3.01, -3);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyC'}), 105));
		access.visitor = undefined;
		sync(100);
		advance(0.06, 0.10);
		expect(camera.position.x).toBeCloseTo(-1.25, 6);
		expect(camera.position.y).toBeCloseTo(1.65, 6);
		advance(0.03, 0.03);
		expect(camera.position.y).toBeLessThan(1.65);
	} finally {
		close();
	}
});

test.each(['chair', 'book'])('a delayed access reset preserves a later public %s selection', async selection => {
	const {camera, canvas, scene, targets, access, sync, advance, reading, openedAt, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		camera.rotation.set(0, 0, 0);
		const item = new Mesh(new PlaneGeometry(0.3, 0.3), new MeshBasicMaterial());
		item.position.set(-1, 1.61, 0);
		item.userData = selection === 'chair'
			? {action: 'sit', seat: {x: -1, z: 0, lookAt: new Vector3(0, 1.21, 0)}}
			: {title: 'Study book'};
		scene.add(item);
		targets.push(item);
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 105) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		access.visitor = undefined;
		sync(100);
		advance(0.06, 0.10);
		expect(camera.position.x).toBeCloseTo(-1.25, 6);
		expect(reading.isReading).toBe(false);
		advance(0.03, 0.03);
		if (selection === 'chair') expect(camera.position.distanceTo(new Vector3(-1, 1.21, 0))).toBeLessThan(1e-6);
		else {
			expect(reading.isReading).toBe(true);
			expect(openedAt.distanceTo(camera.position)).toBeLessThan(1e-6);
		}
	} finally {
		close();
	}
});

test('a delayed return to Study rejects a Grounds floor pick through furniture', async () => {
	const {camera, canvas, scene, access, sync, advance, contacts, close} = await desktopRoom();
	try {
		camera.position.set(-1.6, 1.61, 2);
		camera.rotation.set(-Math.PI / 3, 0, 0);
		const obstruction = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial());
		obstruction.rotation.copy(camera.rotation);
		obstruction.position.copy(camera.position).addScaledVector(camera.getWorldDirection(new Vector3()), 0.5);
		scene.add(obstruction);
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 105) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		access.visitor = undefined;
		sync(100);
		advance(0.06, 0.10);
		const doorway = camera.position.clone();
		advance(0.03, 0.03);
		expect(camera.position.distanceTo(doorway)).toBeLessThan(1e-6);
		expect(contacts).toHaveLength(0);
	} finally {
		close();
	}
});

test('a delayed return keeps a chair when an occluded underfoot pick required Grounds', async () => {
	const {camera, canvas, scene, targets, access, sync, advance, close} = await desktopRoom();
	try {
		camera.position.set(-1.6, 1.61, 2);
		camera.rotation.set(0, 0, 0);
		const chair = new Mesh(new PlaneGeometry(0.3, 0.3), new MeshBasicMaterial());
		chair.position.set(-1.6, 1.61, 1);
		chair.userData = {action: 'sit', seat: {x: -1, z: 0, lookAt: new Vector3(0, 1.21, 0)}};
		scene.add(chair);
		targets.push(chair);
		const obstruction = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial());
		obstruction.position.set(-1.6, 0.5, 2);
		obstruction.rotation.x = -Math.PI / 2;
		scene.add(obstruction);
		function click(time: number) {
			scene.updateMatrixWorld(true);
			const event = at(new MouseEvent('click', {clientX: 50, clientY: 50}), time) as PointerEvent;
			canvas.onpointerdown!.call(canvas, event);
			canvas.onpointerup!.call(canvas, event);
		}
		click(105);
		camera.rotation.x = -Math.PI / 2;
		click(110);
		access.visitor = undefined;
		sync(100);
		advance(0.06, 0.10);
		advance(0.03, 0.03);
		expect(camera.position.distanceTo(new Vector3(-1, 1.21, 0))).toBeLessThan(1e-6);
	} finally {
		close();
	}
});

test('a delayed return applies Study wall clearance to a later floor selection', async () => {
	const {camera, canvas, scene, access, sync, advance, contacts, close} = await desktopRoom();
	try {
		camera.position.set(-1.6, 1.61, shell.north - 1);
		camera.lookAt(-1.6, 0.012, shell.north - 0.10);
		scene.updateMatrixWorld(true);
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 105) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		access.visitor = undefined;
		sync(100);
		advance(0.06, 0.10);
		advance(0.03, 0.03);
		expect(camera.position.z).toBeCloseTo(shell.north - 0.24, 6);
		expect(contacts).toHaveLength(1);
	} finally {
		close();
	}
});

test('a later Grounds switch at the same timestamp preserves a Study underfoot cancellation', async () => {
	const {camera, canvas, scene, setPassage, advance, contacts, close} = await desktopRoom();
	try {
		setPassage('Study', 0);
		advance(0.01, 0.01);
		camera.position.set(-1.6, 1.61, shell.north - 0.24);
		const standing = camera.position.clone();
		function click(z: number, time: number) {
			camera.lookAt(-1.6, 0.012, z);
			scene.updateMatrixWorld(true);
			const event = at(new MouseEvent('click', {clientX: 50, clientY: 50}), time) as PointerEvent;
			canvas.onpointerdown!.call(canvas, event);
			canvas.onpointerup!.call(canvas, event);
		}
		click(2, 20);
		click(shell.north - 0.1, 30);
		setPassage('Grounds', 30);
		advance(0.05, 0.05);
		expect(camera.position.distanceTo(standing)).toBeLessThan(1e-6);
		expect(contacts).toHaveLength(0);
	} finally {
		close();
	}
});

test('a delayed drawer revocation supersedes a later-dated Grounds dial selection', async () => {
	const {camera, setPassage, access, sync, advance, close} = await desktopRoom();
	try {
		setPassage('Study', 0);
		advance(0.05, 0.05);
		camera.position.set(-1.6, 1.61, shell.north - 0.24);
		camera.rotation.set(0, 0.1, 0);
		const standing = camera.position.clone(), heading = camera.quaternion.clone();
		setPassage('Grounds', 105);
		access.visitor = undefined;
		sync(100);
		advance(0.05, 0.05);
		expect(camera.position.distanceTo(standing)).toBeLessThan(1e-6);
		expect(camera.quaternion.angleTo(heading)).toBeLessThan(1e-6);
		advance(0.03, 0.03);
		expect(camera.position.distanceTo(standing)).toBeLessThan(1e-6);
		expect(camera.quaternion.angleTo(heading)).toBeLessThan(1e-6);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyS'}), 130));
		advance(0.06, 0.06);
		expect(camera.position.z).toBeCloseTo(shell.north - 0.24, 6);
	} finally {
		close();
	}
});

test('revocation returns the Grounds walker before an already delivered Study dial selection', async () => {
	const {camera, setPassage, access, sync, advance, close} = await desktopRoom();
	try {
		camera.position.set(8, 3.01, -3);
		advance(0.05, 0.05);
		setPassage('Study', 105);
		access.visitor = undefined;
		sync(100);
		advance(0.05, 0.05);
		expect(camera.position.x).toBeCloseTo(-1.25, 6);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyC'}), 102));
		advance(0.03, 0.03);
		expect(camera.position.y).toBeLessThan(1.65);
	} finally {
		close();
	}
});

test.each([false, true])('a public book selected before access expires stays open with an intervening frame %s', async rendered => {
	const {camera, canvas, scene, targets, access, sync, advance, reading, openedAt, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		camera.rotation.set(0, 0, 0);
		const book = new Mesh(new PlaneGeometry(0.3, 0.3), new MeshBasicMaterial());
		book.position.set(-1, 1.61, 0);
		book.userData.title = 'Study book';
		scene.add(book);
		targets.push(book);
		scene.updateMatrixWorld(true);
		const eye = camera.position.clone();
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 85) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		if (rendered) advance(0.06, 0.09);
		access.visitor = undefined;
		sync(100);
		advance(0.01, rendered ? 0.01 : 0.10);
		expect(reading.isReading).toBe(true);
		expect(openedAt.distanceTo(eye)).toBeLessThan(1e-6);
		expect(camera.position.x).toBeCloseTo(-1.25, 6);
		scene.updateMatrixWorld(true);
		const turnPage = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 110) as PointerEvent;
		canvas.onpointerdown!.call(canvas, turnPage);
		canvas.onpointerup!.call(canvas, turnPage);
		expect(reading.page).toBe(1);
		const outside = at(new MouseEvent('click', {clientX: 2, clientY: 2}), 125) as PointerEvent;
		canvas.onpointerdown!.call(canvas, outside);
		canvas.onpointerup!.call(canvas, outside);
		expect(reading.isReading).toBe(false);
		expect(reading.page).toBe(1);
	} finally {
		close();
	}
});

test.each([false, true])('touch and keyboard motion land the same shoe with reversed delivery %s', async reversed => {
	const {camera, stage, advance, contacts, close} = await desktopRoom();
	try {
		camera.position.set(-1.6, 1.61, 2);
		camera.rotation.set(0, 0, 0);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyW'}), 0));
		for (let i = 0; i < 8; i++) advance(leadTime / 8, leadTime / 8);
		window.dispatchEvent(at(new KeyboardEvent('keyup', {code: 'KeyW'}), leadMs));
		const stick = stage.querySelector<HTMLElement>('[data-stick="move"]')!;
		stick.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
		stick.setPointerCapture = () => {};
		stick.hasPointerCapture = () => false;
		const touch = () => stick.dispatchEvent(at(Object.assign(new MouseEvent('pointerdown', {
			clientX: 50, clientY: 0,
		}), {pointerId: 1}), leadMs + 10));
		const key = () => window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyD'}), leadMs + 30));
		if (reversed) { key(); touch(); } else { touch(); key(); }
		advance(0.06, 0.06);
		expect(contacts).toHaveLength(1);
		expect(contacts[0]!.z).toBeCloseTo(2 - strideLength, 6);
		expect(camera.position.z).toBeCloseTo(2 - 1.65 * (leadTime + 0.02 + 0.03 / Math.sqrt(2)), 6);
		expect(camera.position.x).toBeCloseTo(-1.6 + 1.65 * 0.03 / Math.sqrt(2), 6);
	} finally {
		close();
	}
});

test('putting down a book leaves a later-dated cancelled touch gesture at rest', async () => {
	const {camera, canvas, scene, stage, targets, advance, input, reading, close} = await desktopRoom();
	try {
		camera.position.set(-1.6, 1.61, 2);
		camera.rotation.set(0, 0, 0);
		const book = new Mesh(new PlaneGeometry(0.3, 0.3), new MeshBasicMaterial());
		book.position.set(-1.6, 1.61, 1);
		book.userData.title = 'Study book';
		scene.add(book);
		targets.push(book);
		scene.updateMatrixWorld(true);
		const stick = stage.querySelector<HTMLElement>('[data-stick="move"]')!;
		stick.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
		stick.setPointerCapture = () => {};
		stick.hasPointerCapture = () => false;
		stick.dispatchEvent(at(Object.assign(new MouseEvent('pointerdown', {
			clientX: 50, clientY: 0,
		}), {pointerId: 1}), 110));
		const click = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 100) as PointerEvent;
		canvas.onpointerdown!.call(canvas, click);
		canvas.onpointerup!.call(canvas, click);
		advance(0.06, 0.12);
		expect(reading.isReading).toBe(true);
		expect(input.putDownBook()).toBe(true);
		const resting = camera.position.clone();
		advance(0.06, 0.06);
		advance(0.06, 0.06);
		expect(camera.position.distanceTo(resting)).toBeLessThan(1e-6);
	} finally {
		close();
	}
});

test.each([false, true])('a key pressed before opening a book moves the reader with reversed delivery %s', async reversed => {
	const {camera, canvas, scene, targets, advance, openedAt, reading, close} = await desktopRoom();
	try {
		camera.position.set(-1.6, 1.61, 2);
		camera.rotation.set(0, 0, 0);
		const book = new Mesh(new PlaneGeometry(0.3, 0.3), new MeshBasicMaterial());
		book.position.set(-1.6, 1.61, 1);
		book.userData.title = 'Study book';
		scene.add(book);
		targets.push(book);
		scene.updateMatrixWorld(true);
		advance(0.06, 0.08);
		const key = () => window.dispatchEvent(at(new KeyboardEvent('keydown', {code: 'KeyW'}), 90));
		function click() {
			const event = at(new MouseEvent('click', {clientX: 50, clientY: 50}), 110) as PointerEvent;
			canvas.onpointerdown!.call(canvas, event);
			canvas.onpointerup!.call(canvas, event);
		}
		if (reversed) { click(); key(); } else { key(); click(); }
		advance(0.04, 0.04);
		expect(reading.isReading).toBe(true);
		expect(openedAt.z).toBeCloseTo(2 - 0.02 * 1.65, 6);
		expect(camera.position.distanceTo(openedAt)).toBeLessThan(1e-6);
	} finally {
		close();
	}
});

test('an earlier chair selection delivered after a book selection seats the reader before opening', async () => {
	const {camera, canvas, scene, targets, advance, openedAt, reading, close} = await desktopRoom();
	try {
		camera.position.set(-1.6, 1.61, 2);
		camera.rotation.set(0, 0, 0);
		const book = new Mesh(new PlaneGeometry(0.3, 0.3), new MeshBasicMaterial());
		book.position.set(-1.6, 1.61, 1);
		book.userData.title = 'Study book';
		const chair = new Mesh(new PlaneGeometry(0.3, 0.3), new MeshBasicMaterial());
		chair.position.copy(book.position);
		chair.userData = {action: 'sit', seat: {x: -1, z: 0, lookAt: new Vector3(0, 1.21, 0)}};
		chair.visible = false;
		scene.add(book, chair);
		targets.push(book, chair);
		function click(time: number) {
			scene.updateMatrixWorld(true);
			const event = at(new MouseEvent('click', {clientX: 50, clientY: 50}), time) as PointerEvent;
			canvas.onpointerdown!.call(canvas, event);
			canvas.onpointerup!.call(canvas, event);
		}
		click(110);
		book.visible = false;
		chair.visible = true;
		click(90);
		advance(0.06, 0.12);
		expect(reading.isReading).toBe(true);
		expect(openedAt.distanceTo(new Vector3(-1, 1.21, 0))).toBeLessThan(1e-6);
	} finally {
		close();
	}
});

test('reversing an unlocked drag at the pitch limit restores the starting view', async () => {
	const {camera, canvas, advance, close} = await desktopRoom();
	try {
		camera.rotation.set(1.4, 0, 0);
		const point = (y: number, time: number) => at(new MouseEvent('pointermove', {clientX: 50, clientY: y}), time) as PointerEvent;
		canvas.onpointerdown!.call(canvas, point(50, 0));
		canvas.onpointermove!.call(canvas, point(0, 10));
		advance(0.015, 0.015);
		expect(camera.rotation.x).toBeCloseTo(1.49, 6);
		canvas.onpointermove!.call(canvas, point(50, 20));
		advance(0.015, 0.015);
		expect(camera.rotation.x).toBeCloseTo(1.4, 6);
	} finally {
		close();
	}
});

test.each([false, true])('a downward drag starts from the seated pitch with intervening frame %s', async rendered => {
	const {canvas, camera, scene, targets, advance, close} = await desktopRoom();
	try {
		camera.position.set(-1, 1.61, 1);
		camera.rotation.set(-1.49, 0, 0);
		const chair = new Mesh(new PlaneGeometry(0.4, 0.4), new MeshBasicMaterial());
		chair.position.copy(camera.position).addScaledVector(camera.getWorldDirection(new Vector3()), 0.5);
		chair.rotation.copy(camera.rotation);
		chair.userData = {action: 'sit', seat: {x: -1, z: 0, lookAt: new Vector3(-1, 1.21, -1)}};
		scene.add(chair);
		targets.push(chair);
		scene.updateMatrixWorld(true);
		const point = (y: number, time: number) => at(new MouseEvent('pointermove', {clientX: 50, clientY: y}), time) as PointerEvent;
		canvas.onpointerdown!.call(canvas, point(50, 10));
		canvas.onpointerup!.call(canvas, point(50, 10));
		if (rendered) advance(0.015, 0.015);
		canvas.onpointerdown!.call(canvas, point(50, 20));
		canvas.onpointermove!.call(canvas, point(75, 30));
		advance(0.03, 0.03);
		expect(camera.position.y).toBeCloseTo(1.21, 6);
		expect(camera.rotation.x).toBeCloseTo(-0.1, 6);
	} finally {
		close();
	}
});

test.each([false, true])('Escape leaves a later chair selection cancelled with reversed delivery %s', async reversed => {
	const {camera, canvas, scene, targets, advance, input, reading, close} = await desktopRoom();
	try {
		camera.position.set(-1.6, 1.61, 2);
		camera.rotation.set(0, 0, 0);
		const standing = camera.position.clone();
		const book = new Mesh(new PlaneGeometry(0.3, 0.3), new MeshBasicMaterial());
		book.position.set(-1.6, 1.61, 1);
		book.userData.title = 'Study book';
		const chair = new Mesh(new PlaneGeometry(0.3, 0.3), new MeshBasicMaterial());
		chair.position.copy(book.position);
		chair.userData = {action: 'sit', seat: {x: -1, z: 0, lookAt: new Vector3(0, 1.21, 0)}};
		scene.add(book, chair);
		targets.push(book, chair);
		function click(item: Mesh, time: number) {
			book.visible = item === book;
			chair.visible = item === chair;
			scene.updateMatrixWorld(true);
			const event = at(new MouseEvent('click', {clientX: 50, clientY: 50}), time) as PointerEvent;
			canvas.onpointerdown!.call(canvas, event);
			canvas.onpointerup!.call(canvas, event);
		}
		if (reversed) { click(chair, 110); click(book, 100); }
		else { click(book, 100); click(chair, 110); }
		expect(reading.isReading).toBe(false);
		expect(input.bookInUse).toBe(true);
		expect(input.putDownBook()).toBe(true);
		expect(input.bookInUse).toBe(false);
		advance(0.06, 0.12);
		expect(reading.isReading).toBe(false);
		expect(camera.position.distanceTo(standing)).toBeLessThan(1e-6);
	} finally {
		close();
	}
});

test('a later underfoot click leaves the chair in place on an earlier frame', async () => {
	const {camera, canvas, scene, targets, advance, openedAt, reading, close} = await desktopRoom();
	try {
		camera.position.set(-1.6, 1.61, 2);
		camera.rotation.set(0, 0, 0);
		const chair = new Mesh(new PlaneGeometry(0.3, 0.3), new MeshBasicMaterial());
		chair.position.set(-1.6, 1.61, 1);
		chair.userData = {action: 'sit', seat: {x: -1, z: 0, lookAt: new Vector3(-1, 1.21, -1)}};
		scene.add(chair);
		targets.push(chair);
		function click(time: number) {
			scene.updateMatrixWorld(true);
			const event = at(new MouseEvent('click', {clientX: 50, clientY: 50}), time) as PointerEvent;
			canvas.onpointerdown!.call(canvas, event);
			canvas.onpointerup!.call(canvas, event);
		}
		click(90);
		chair.visible = false;
		camera.rotation.x = -Math.PI / 2;
		click(110);
		advance(0.06, 0.10);
		const seated = new Vector3(-1, 1.21, 0);
		expect(camera.position.distanceTo(seated)).toBeLessThan(1e-6);
		const book = new Mesh(new PlaneGeometry(0.3, 0.3), new MeshBasicMaterial());
		book.position.set(-1, 1.21, -1);
		book.userData.title = 'Study book';
		scene.add(book);
		targets.push(book);
		click(105);
		advance(0.03, 0.03);
		expect(reading.isReading).toBe(true);
		expect(openedAt.distanceTo(seated)).toBeLessThan(1e-6);
	} finally {
		close();
	}
});

test('picking up the handset exposes working buttons and an outside tap returns it to the drawer', async () => {
	const workshop = createSceneWorkshop(new Scene(), new Texture(), new Texture(), new Texture());
	workshop.surface = (width, height) => ({ width, height, redraw() {}, texture: new CanvasTexture(document.createElement('canvas')) });
	const pump = buildHeatPump(workshop), parts: Object3D[] = [];
	const remote = placeHeatPumpRemote(workshop, parts, pump);
	const {stage, canvas, camera, scene, input, targets, advance, close} = await desktopRoom(remote);
	const drawer = new Group();
	scene.add(drawer);
	drawer.add(remote);
	remote.position.set(0.02, 0.3, -0.5);
	const home = remote.position.clone(), warmer = remote.getObjectByName('Temp +')!;
	targets.push(...parts);
	function tap(point: Vector3) {
		scene.updateMatrixWorld(true);
		const p = point.clone().project(camera);
		const event = new MouseEvent('click', {clientX: (p.x + 1) * 50, clientY: (1 - p.y) * 50}) as PointerEvent;
		canvas.onpointerdown!.call(canvas, event);
		canvas.onpointerup!.call(canvas, event);
	}
	try {
		camera.position.set(0, 0.7, 0);
		camera.lookAt(home);
		const initial = pump.settings.temperature;
		tap(warmer.getWorldPosition(new Vector3()));
		expect(remote.position.toArray()).toEqual(home.toArray());
		advance(0.06, 0.14);
		expect(remote.position.y).toBeCloseTo(home.y + 0.14);
		expect(remote.position.z).toBeCloseTo(home.z);
		advance(0.06, 0.43);
		const outline = [-0.087, 0.087].map(z => remote.localToWorld(new Vector3(0, 0.0182, z)).project(camera).y);
		expect(outline[0]).toBeGreaterThan(0.8);
		expect(outline[0]).toBeLessThan(1);
		expect(outline[1]).toBeCloseTo(-outline[0]!);
		expect(pump.settings.temperature).toBe(initial);
		// The physical button is behind this wall. Its held rendering must
		// win the depth test at the same pixel that receives the tap.
		if (!(warmer instanceof Mesh)) throw new Error('Expected a temperature button mesh');
		const cap: Mesh = warmer;
		if (Array.isArray(cap.material)) throw new Error('Expected one material on the temperature button');
		const wall = new Mesh(new PlaneGeometry(2, 2), new MeshBasicMaterial());
		camera.add(wall);
		const buttonPoint = warmer.getWorldPosition(new Vector3());
		wall.position.z = (camera.worldToLocal(buttonPoint.clone()).z - camera.near) / 2;
		const wallDepth = (wall.getWorldPosition(new Vector3()).project(camera).z + 1) / 2;
		const buttonDepth = (buttonPoint.clone().project(camera).z + 1) / 2;
		expect(buttonDepth).toBeGreaterThan(wallDepth);
		let min = 0, max = 1;
		const renderer = {getContext: () => ({depthRange(lo: number, hi: number) { min = lo; max = hi; }})} as unknown as WebGLRenderer;
		const draw = [renderer, scene, camera, cap.geometry, cap.material, new Group()] as const;
		cap.onBeforeRender(...draw);
		expect(min + buttonDepth * (max - min)).toBeLessThan(wallDepth);
		cap.onAfterRender(...draw);
		expect([min, max]).toEqual([0, 1]);
		tap(buttonPoint);
		expect(pump.settings.temperature).toBe(initial + 1);
		window.dispatchEvent(at(new KeyboardEvent('keydown', {key: 'ArrowRight'}), 0));
		expect(stage.querySelector('output')?.textContent).toBe('Power');
		advance(0.5, 0.5);
		window.dispatchEvent(at(new KeyboardEvent('keyup', {key: 'ArrowRight'}), 500));
		const power = pump.settings.power;
		window.dispatchEvent(at(new KeyboardEvent('keydown', {key: 'Enter'}), 501));
		expect(pump.settings.power).toBe(!power);
		const behind = new Mesh(new PlaneGeometry(10, 10), new MeshBasicMaterial());
		camera.add(behind);
		behind.position.z = -1;
		behind.userData.pressSwitch = jest.fn();
		targets.push(behind);
		tap(camera.localToWorld(new Vector3(0.40, 0, -1)));
		expect(behind.userData.pressSwitch).not.toHaveBeenCalled();
		expect(input.bookInUse).toBe(true);
		advance(0.06, 0.42);
		expect(remote.position.y).toBeCloseTo(home.y + 0.14);
		advance(0.06, 0.15);
		expect(remote.parent).toBe(drawer);
		expect(remote.position.toArray()).toEqual(home.toArray());
		expect(input.bookInUse).toBe(false);
	} finally {
		close();
	}
});

test.each([[390, 844], [1440, 900]])('the handset magnifies and returns to fit at %i × %i', (width, height) => {
	const camera = new PerspectiveCamera(60, width / height, 0.035, 160);
	const stage = document.createElement('div');
	Object.defineProperties(stage, {clientWidth: {value: width}, clientHeight: {value: height}});
	const remote = new Group(), drawer = new Group();
	drawer.add(remote);
	const handset = holdHeatPumpRemote(remote, camera, stage);
	handset.advance(1);
	function projectedHeight() {
		const top = remote.localToWorld(new Vector3(0, 0.0182, -0.085)).project(camera);
		const foot = remote.localToWorld(new Vector3(0, 0.0182, 0.085)).project(camera);
		return (top.y - foot.y) * height / 2;
	}
	const fitted = projectedHeight();
	handset.key('+', () => {});
	expect(projectedHeight()).toBeGreaterThan(fitted * 1.49);
	handset.key('-', () => {});
	expect(projectedHeight()).toBeCloseTo(fitted);
	handset.pan(0, 20);
	expect(projectedHeight()).toBeGreaterThan(fitted * 1.49);
	handset.fitWhole();
	expect(projectedHeight()).toBeCloseTo(fitted);
	handset.close();
});

test.each([true, false])('an XR handset follows its holding hand or the visitor rig (holding hand: %s)', twoHands => {
	const rig = new Group(), camera = new PerspectiveCamera(), controller = new Group();
	rig.add(camera, controller);
	const drawer = new Group(), remote = new Group();
	drawer.position.set(0.7, 0.4, -1);
	drawer.add(remote);
	const handset = holdHeatPumpRemote(remote, camera, document.createElement('div'), {
		rig, viewer: camera, hand: twoHands ? controller : undefined,
	});
	handset.advance(1);
	const start = remote.getWorldPosition(new Vector3());
	controller.position.x += 0.25;
	camera.position.x += 0.75;
	rig.position.z -= 1;
	const movement = remote.getWorldPosition(new Vector3()).sub(start);
	expect(movement.x).toBeCloseTo(twoHands ? 0.25 : 0);
	expect(movement.z).toBeCloseTo(-1);
	handset.putDown();
	handset.advance(0.28);
	drawer.position.x += 0.3;
	handset.advance(0.3);
	expect(remote.getWorldPosition(new Vector3()).toArray()).toEqual(drawer.position.toArray());
});

test('a sheet opened during a drawer drag prevents that drag and subsequent drags from opening the drawer', async () => {
	const letter = {active: false, beginPointer() { return undefined; }, resize() {}, onShortcut() {}, open() { this.active = true; }, close() { return false; }, aim() {}, pick() {}, dispose() {}};
	const {canvas, camera, scene, targets, close} = await desktopRoom(undefined, letter);
	try {
		camera.position.set(0, 1.6, 0);
		camera.rotation.set(0, 0, 0);
		const front = new Mesh(new PlaneGeometry(1, 1), new MeshBasicMaterial());
		const drawer = {open: false};
		front.userData.chartDrawer = drawer;
		front.position.set(0, 1.6, -0.24);
		scene.add(front);
		targets.push(front);
		scene.updateMatrixWorld(true);
		const down = () => {
			const event = new MouseEvent('pointerdown', {clientX: 50, clientY: 50, cancelable: true}) as PointerEvent;
			canvas.onpointerdown!.call(canvas, event);
			return event;
		};
		const release = () => canvas.onpointerup!.call(canvas, new MouseEvent('pointerup', {clientX: 50, clientY: 72}) as PointerEvent);
		down(); release();
		expect(drawer.open).toBe(true);
		drawer.open = false;
		down();
		letter.open();
		release();
		expect(drawer.open).toBe(false);
		expect(down().defaultPrevented).toBe(true);
		release();
		expect(drawer.open).toBe(false);
	} finally { close(); }
});

test.each([true, false])('the walkthrough respects study access (signed in %s)', async signedIn => {
	const url = location.href;
	history.replaceState(null, '', '?demo=walkthrough');
	const {camera, stage, access, advance, close} = await desktopRoom(undefined, undefined, signedIn);
	try {
		const start = camera.position.clone();
		for (let i = 0; i < 45; i++) advance(.06, .06);
		if (signedIn) {
			expect(camera.position.z).toBeGreaterThan(shell.north);
			access.visitor = undefined;
			advance(.06, .06);
		}
		expect(stage.dataset.walkthroughStopped).toBeDefined();
		expect(camera.position.distanceTo(start)).toBeLessThan(1e-6);
	} finally {
		close();
		history.replaceState(null, '', url);
	}
});
