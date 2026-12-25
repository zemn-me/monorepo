import { expect, test } from '@jest/globals';
import * as T from 'three';
import { createRoomControls } from './room-controls.js';
import { blocksFootprint } from './room-dimensions.js';
import { buildClock, connectClockDoor } from './clock.js';
import { buildDoorway, doorway } from './doorway.js';
import { createSceneWorkshop } from './scene-workshop.js';

function workshop() {
	const texture = new T.Texture<HTMLImageElement>();
	const w = createSceneWorkshop(new T.Scene(), texture, texture, texture);
	w.surface = (width, height) => ({ width, height, texture: new T.CanvasTexture({} as HTMLCanvasElement), redraw() {} });
	return { w, texture };
}

// At an oblique angle the bezel's bounding box encloses empty space between
// its rim and the hinge mounts. Check the moving triangles in that region.
function meshCutsBox(part: T.Mesh, solid: T.Box3) {
	const g = part.geometry, points = g.getAttribute('position');
	const triangle = new T.Triangle();
	for (let i = 0; i < (g.index?.count ?? points.count); i += 3) {
		triangle.setFromAttributeAndIndices(points, g.index?.getX(i) ?? i,
			g.index?.getX(i + 1) ?? i + 1, g.index?.getX(i + 2) ?? i + 2);
		for (const vertex of [triangle.a, triangle.b, triangle.c]) vertex.applyMatrix4(part.matrixWorld);
		if (solid.intersectsTriangle(triangle)) return true;
	}
	return false;
}

test('the glazed hood swings clear of the fixed case and ticking hands in both directions', () => {
	const { w } = workshop();
	const clock = buildClock(w, {} as HTMLImageElement);
	const hood = w.scene.getObjectByName('Glazed dial door')!;
	const mounts = w.scene.getObjectByName('Dial door hinge mounts')!;
	const fixed: T.Mesh[] = [];
	w.scene.traverse(part => {
		if (!(part instanceof T.Mesh) || hood.getObjectById(part.id)) return;
		// The moving hinge straps intentionally meet the fixed hinge pins.
		if (mounts.getObjectById(part.id) && part.geometry instanceof T.CylinderGeometry) return;
		fixed.push(part);
	});
	w.finishStaticMeshes();
	const hoodTargets: T.Mesh[] = [];
	connectClockDoor(clock.hood, hoodTargets, undefined, '', () => {});
	const glass = hoodTargets.find(part => part.geometry instanceof T.CircleGeometry)!;
	expect(glass.castShadow).toBe(false);
	expect(hoodTargets.find(part => part.geometry instanceof T.TorusGeometry)!.castShadow).toBe(true);
	const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, 0, 1));
	const closed = glass.getWorldPosition(new T.Vector3());
	ray.ray.origin.copy(closed);
	ray.ray.origin.z -= 0.5;
	expect(ray.intersectObjects(hoodTargets)[0]?.object).toBe(glass);
	for (const opening of [true, false]) {
		expect(clock.hood.toggle()).toBe(opening);
		let catches = 0;
		for (let frame = 0; frame < 110; frame++) {
			const previous = hood.rotation.y;
			if (clock.hood.advance(1 / 60)) catches++;
			expect((hood.rotation.y - previous) * (opening ? -1 : 1)).toBeGreaterThanOrEqual(0);
			expect(Math.abs(hood.rotation.y - previous)).toBeLessThan(0.21);
			clock.setTime(frame / 12, frame % 60, frame * 17);
			w.scene.updateMatrixWorld(true);
			const fixedBounds = fixed.map(mesh => new T.Box3().setFromObject(mesh, true));
			for (const part of hoodTargets) {
				const sweep = new T.Box3().setFromObject(part, true);
				expect(blocksFootprint(clock.footprint, sweep.min.x, sweep.min.z)).toBe(true);
				expect(blocksFootprint(clock.footprint, sweep.max.x, sweep.max.z)).toBe(true);
				for (const solid of fixedBounds.filter(box => box.intersectsBox(sweep)))
					expect(meshCutsBox(part, solid)).toBe(false);
			}
		}
		expect(catches).toBe(opening ? 0 : 1);
		expect(hood.rotation.y).toBeCloseTo(opening ? -Math.PI / 2 : 0, 4);
		expect(Boolean(ray.intersectObject(glass).length)).toBe(!opening);
	}
});

test('the door fields, rails and stiles have independently cut, lengthwise grain', () => {
	const { w } = workshop(), targets: T.Object3D[] = [];
	buildDoorway(w, targets);
	w.scene.updateMatrixWorld(true);
	function sample(x: number, y: number) {
		const ray = new T.Raycaster(new T.Vector3(doorway.x + x, y, 2.5), new T.Vector3(0, 0, 1));
		return ray.intersectObjects(targets)[0]!.uv!;
	}
	const fields = [];
	for (const y of [0.60, 1.61]) for (const x of [-0.20, 0.20]) {
		const centre = sample(x, y);
		fields.push(centre);
		expect(Math.abs(sample(x + 0.05, y).y - centre.y)).toBeGreaterThan(0.18);
		expect(Math.abs(sample(x, y + 0.05).x - centre.x)).toBeLessThan(0.04);
	}
	// Offcuts from one continuous elevation would register at adjacent
	// heights in both columns. Each panel instead has its own grain origin.
	expect(Math.abs(fields[0]!.x - fields[1]!.x)).toBeGreaterThan(0.1);
	expect(Math.abs(fields[2]!.x - fields[3]!.x)).toBeGreaterThan(0.1);
	const rail = sample(0, 1.06), stile = sample(-0.42, 1.06);
	expect(Math.abs(sample(0, 1.10).y - rail.y)).toBeGreaterThan(0.14);
	expect(Math.abs(sample(-0.40, 1.06).y - stile.y)).toBeGreaterThan(0.07);
	expect(sample(0.04, 1.06).y).toBeCloseTo(rail.y);
	expect(sample(-0.42, 1.10).y).toBeCloseTo(stile.y);
});

test('the study door blocks the threshold only while closed and can reverse mid-swing',()=>{
	const {w}=workshop(),targets:T.Object3D[]=[];
	buildDoorway(w,targets);
	w.scene.updateMatrixWorld(true);
	const door=targets[0]!.userData.houseDoor;
	const crossing=()=>door.blocks(doorway.x,0,door.leaf.position.z);
	expect(crossing()).toBe(true);
	expect(door.toggle()).toBe(true);
	expect(door.advance(0.24)).toBe(true);
	expect(door.toggle()).toBe(false);
	expect(door.advance(0.25)).toBe(true);
	expect(door.advance(1)).toBe(false);
	expect(door.leaf.rotation.y).toBe(0);
	expect(crossing()).toBe(true);
	door.toggle();
	door.advance(1);
	expect(crossing()).toBe(false);
	expect(door.blocks(door.leaf.position.x,0,door.leaf.position.z-0.45)).toBe(true);
});

test('the upper door preserves the trunk sightline and the study door target', () => {
	const { w } = workshop(), targets: T.Object3D[] = [];
	const clock = buildClock(w, {} as HTMLImageElement);
	buildDoorway(w, targets);
	const hoodTargets: T.Mesh[] = [];
	connectClockDoor(clock.hood, hoodTargets, undefined, '', () => {});
	targets.push(...hoodTargets);
	const trunk = new T.Raycaster(new T.Vector3(clock.movementPosition.x, 1.03, 2.5), new T.Vector3(0, 0, 1));
	const exit = new T.Raycaster(new T.Vector3(doorway.x, 1.03, 2.5), new T.Vector3(0, 0, 1));
	w.scene.updateMatrixWorld(true);
	const lowerPane = trunk.intersectObjects(w.scene.children, true)[0]!.object;
	for (const open of [true, false]) {
		expect(clock.hood.toggle()).toBe(open);
		clock.hood.advance(2);
		w.scene.updateMatrixWorld(true);
		expect(trunk.intersectObjects(w.scene.children, true)[0]!.object).toBe(lowerPane);
		expect(trunk.intersectObjects(hoodTargets)).toHaveLength(0);
		expect(exit.intersectObjects(targets)[0]?.object.userData.action).toBe('door');
	}
});

test('opening the lower catch moves the pane away from the pendulum independently of the dial', () => {
	const { w } = workshop();
	const clock = buildClock(w, {} as HTMLImageElement);
	const targets: T.Mesh[] = [];
	connectClockDoor(clock.trunk, targets, undefined, '', () => {});
	w.finishStaticMeshes();
	const pane = targets.find(part => part.geometry instanceof T.PlaneGeometry)!;
	expect(pane.castShadow).toBe(false);
	expect(targets.some(part => part !== pane && part.castShadow)).toBe(true);
	const closed = pane.getWorldPosition(new T.Vector3());
	const ray = new T.Raycaster(closed.clone().add(new T.Vector3(0, 0, -0.5)), new T.Vector3(0, 0, 1));
	for (const opening of [true, false]) {
		pane.userData.useFitting(closed);
		clock.trunk.advance(1, true);
		w.scene.updateMatrixWorld(true);
		expect(ray.intersectObject(pane).length > 0).toBe(!opening);
		expect(clock.hood.group.rotation.y).toBe(0);
	}
});

test('the focusable hood button operates the dial door', () => {
	const { w } = workshop();
	const clock = buildClock(w, {} as HTMLImageElement);
	const stage = document.createElement('div');
	document.body.append(stage);
	const control = connectClockDoor(clock.hood, [], stage, 'Glazed clock hood', () => {});
	try {
		const button = stage.querySelector('button')!;
		stage.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true}));
		stage.dispatchEvent(new KeyboardEvent('keydown', {key: 'Shift', shiftKey: true, bubbles: true}));
		stage.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', shiftKey: true, bubbles: true}));
		stage.dispatchEvent(new KeyboardEvent('keyup', {key: 'Tab', shiftKey: true, bubbles: true}));
		stage.dispatchEvent(new KeyboardEvent('keyup', {key: 'Shift', bubbles: true}));
		button.focus();
		expect(document.activeElement).toBe(button);
		control.setReading(true);
		expect(button.disabled).toBe(true);
		button.click();
		expect(button.getAttribute('aria-pressed')).toBe('false');
		control.setReading(false);
		button.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
		// jsdom does not synthesize the native button click from a key event.
		button.click();
		expect(clock.hood.advance(0, true)).toBe(false);
		expect(button.getAttribute('aria-pressed')).toBe('true');
		expect(w.scene.getObjectByName('Glazed dial door')!.rotation.y).toBeCloseTo(-Math.PI / 2);
		button.dispatchEvent(new KeyboardEvent('keydown', {key: ' ', bubbles: true}));
		button.dispatchEvent(new KeyboardEvent('keyup', {key: ' ', bubbles: true}));
		button.click();



		expect(clock.hood.advance(0, true)).toBe(true);
		expect(clock.hood.advance(0, true)).toBe(false);
		expect(button.getAttribute('aria-pressed')).toBe('false');
		expect(w.scene.getObjectByName('Glazed dial door')!.rotation.y).toBe(0);
	} finally {

		control.disconnect();
		expect(stage.querySelector('button')).toBeNull();
		stage.remove();
	}
});

test('a tap operates the visible brass catch but cannot reach through a solid', async () => {
	const { w } = workshop();
	const stage = document.createElement('div'), canvas = document.createElement('canvas');
	Object.defineProperties(stage, { clientWidth: { value: 400 }, clientHeight: { value: 300 } });
	canvas.getBoundingClientRect = () => new DOMRect(0, 0, 400, 300);
	canvas.setPointerCapture = () => {};
	document.body.append(stage);
	const observer = globalThis.ResizeObserver;
	globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
	const camera = new T.PerspectiveCamera(60, 4 / 3, 0.01, 20);
	const targets: T.Object3D[] = [];
	const clock = buildClock(w, {} as HTMLImageElement);
	w.finishStaticMeshes();
	const control = connectClockDoor(clock.hood, targets, stage, 'Glazed clock hood', () => {});
	const fixture = {
		scene: w.scene, camera, stage, targets, rig: new T.Group(), floorTarget: new T.Object3D(),
		renderer: { domElement: canvas, setSize() {} }, bookcase: {}, desk: { drawers: [], instruments: { travel: { value: 'Study' }, passageChanges: new EventTarget() } },
		reading: { held: new T.Group(), spread: new T.Mesh(), isReading: false },
	};
	const input = createRoomControls(fixture as unknown as Parameters<typeof createRoomControls>[0]);
	function tap() {
		const at = { button: 0, clientX: 200, clientY: 150, pointerType: 'touch', pointerId: 1 } as PointerEvent;
		canvas.onpointerdown!(at);
		canvas.onpointerup!(at);
		canvas.click();
		clock.hood.advance(2);
	}
	try {
		await input.connect(() => {});
		const catchPoint = targets.find(part => part instanceof T.Mesh && part.geometry instanceof T.SphereGeometry)!
			.getWorldPosition(new T.Vector3());
		camera.position.copy(catchPoint);
		camera.position.z -= 1;
		camera.lookAt(catchPoint);
		camera.updateMatrixWorld();
		const blocker = new T.Mesh(new T.BoxGeometry(0.3, 0.3, 0.02), w.dark);
		blocker.position.lerpVectors(camera.position, catchPoint, 0.5);
		w.scene.add(blocker);
		w.scene.updateMatrixWorld(true);
		const door = w.scene.getObjectByName('Glazed dial door')!;
		tap();
		expect(door.rotation.y).toBe(0);
		blocker.removeFromParent();
		tap();
		expect(door.rotation.y).toBeCloseTo(-Math.PI / 2);
		expect(stage.querySelector('button[data-clock-door]')!.getAttribute('aria-pressed')).toBe('true');
	} finally {
		input.disconnect();
		control.disconnect();
		globalThis.ResizeObserver = observer;
		stage.remove();
	}
});
