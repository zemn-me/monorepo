import { expect, test } from '@jest/globals';
import * as T from 'three';
import { hangDoor } from './house-door.js';
import { shell } from './room-dimensions.js';
import { fitRegisterCabinet } from './register-cabinet.js';
import { createSceneWorkshop } from './scene-workshop.js';
import type { StudyAudio } from './room-audio.js';
import { createFloorTarget } from './room-raycast.js';
import { createRoomControls } from './room-controls.js';

// The trajectory fixtures below use a 62 cm step to put crossings at
// precise timestamps during reversals, sway and missing tracking frames.
async function trackedRoom(eyeHeight = .62 / .415 - .10, visitor: () => string | undefined = () => 'reader', leaf?: T.Group) {
	const rig = new T.Group(), scene = new T.Scene(), camera = new T.PerspectiveCamera();
	scene.add(rig);
	const hand = new T.Group<T.Object3DEventMap & {select: object; selectstart: object}>();
	const otherHand = new T.Group<T.Object3DEventMap & {select: object}>();
	const hands = [hand, otherHand];
	const openedAt = new T.Vector3();
	const ground = new T.Mesh(new T.PlaneGeometry(.5, .5));
	const targets: T.Object3D[] = [];
	if (leaf) targets.push(...leaf.children);
	type Audio = NonNullable<StudyAudio>;
	type Step = Parameters<Audio['step']>;
	let trainAudible = false;
	const contacts: {shoe: Step[0]; side: Step[3]; motion: Step[4]}[] = [];
	const space = new EventTarget();
	const session = Object.assign(new EventTarget(), {visibilityState: 'visible', requestReferenceSpace() {}});
	const fixture = {
		curtainBlocksVisitor: () => false,
		surfaceAt: () => ({height: 0, material: 'grass'}),
		rig, scene, camera, targets, ground, floorTarget: createFloorTarget(scene, targets),
		session,
		renderer: {xr: {
			getReferenceSpace: () => space, setReferenceSpaceType() {}, setSession() {},
			getController: (i: number) => hands[i],
		}},
		desk: {drawers: [], instruments: {visitor, travel: {value: 'Study'}, passageChanges: new EventTarget()}},
		basket: new T.Object3D(), bookcase: {bookcaseBounds: new T.Box3()}, reading: {
			isReading: false, spread: new T.Mesh(new T.PlaneGeometry()), page: 0,
			turnPage(direction: number) { this.page += direction; },
			openItem(_book: T.Object3D, _controller: T.Object3D, eye: T.Object3D) {
				eye.getWorldPosition(openedAt);
			},
		}, seats: [{x: -1, z: 1, halfX: 0.3, halfZ: 0.3}], fixtures: [],
		sound: {lockedDrawer() {}, tap() {}, async unlock() {}, switchSound() {}, stopTrain() { trainAudible = false; }, step: (shoe, _material, _outside, side, motion) => contacts.push({shoe, side, motion})} satisfies Pick<Audio, 'lockedDrawer' | 'tap' | 'unlock' | 'switchSound' | 'step' | 'stopTrain'>,
	};
	const input = createRoomControls(fixture as unknown as Parameters<typeof createRoomControls>[0]);
	await input.connect(() => {});
	const position = new T.Vector3(0.43, eyeHeight, -0.17);
	const orientation = new T.Quaternion().setFromEuler(new T.Euler(0.19, 0.85, -0.17, 'YXZ'));
	let time = 0;
	function advance(milliseconds: number, forward = 0, emulatedPosition = false) {
		time += milliseconds;
		position.z -= forward;
		input.trackSteps(time, {
			getViewerPose: () => ({transform: {position, orientation}, emulatedPosition}) } as unknown as XRFrame);
	}
	return {get trainAudible() { return trainAudible; }, startTrain() { trainAudible = true; },
		input, advance, position, orientation, contacts, space, session, targets, hand, otherHand, openedAt, scene, ground, desk: fixture.desk, reading: fixture.reading};
}

test.each([true, false])('XR page drag requires tracking at release (lost pose %s)', async lost => {
	const {advance, input, hand, reading} = await trackedRoom();
	advance(0);
	reading.isReading = true;
	hand.parent!.add(reading.spread);
	reading.spread.position.z = -1;
	hand.position.x = 0.3;
	hand.parent!.updateWorldMatrix(true, true);
	hand.dispatchEvent({type: 'selectstart'});
	hand.position.x = 0.05;
	hand.updateWorldMatrix(true, false);
	if (lost) input.trackSteps(1, {getViewerPose: () => null} as unknown as XRFrame);
	hand.dispatchEvent({type: 'select'});
	expect(reading.page).toBe(lost ? 0 : 1);
});

test.each([[1.50,.664],[1.78,.7802],[0,.780034]])('XR calibrates a stable step from %f m eye height',async (height,length)=>{
	const {advance,position,contacts}=await trackedRoom(height);
	advance(0);
	position.y-=.4;
	advance(650,.65);
	expect(contacts).toHaveLength(0);
	advance(150,.15);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(length,5);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1,5);
});

test('XR shoes follow the tracked head through rig transforms, sparse frames and reacquisition', async () => {
	const {input, advance, position, orientation, contacts} = await trackedRoom();
	expect(input.viewer).toBeUndefined();
	advance(0);
	const ear = input.viewer!.getWorldPosition(new T.Vector3());
	expect(ear.distanceTo(new T.Vector3(-1.25, position.y, 3.37))).toBeLessThan(0.000001);
	const yaw = Math.atan2(-1.35, 4.86);
	const turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), yaw);
	const expected = turn.clone().multiply(orientation);
	expect(input.viewer!.getWorldQuaternion(new T.Quaternion()).angleTo(expected)).toBeLessThan(0.000001);
	const right = new T.Vector3(1, 0, 0).applyQuaternion(expected);
	right.y = 0;
	right.normalize().multiplyScalar(0.085);
	const stride = new T.Vector3(0, 0, -0.62).applyQuaternion(turn);
	for (let i = 0; i < 13; i++) advance(100, 0.1);
	expect(contacts).toHaveLength(2);
	for (const [i, side] of [[0, 1], [1, -1]] as const) {
		ear.add(stride);
		const {shoe, side: footSide, motion} = contacts[i]!;
		expect(footSide).toBe(side);
		expect(shoe.x).toBeCloseTo(ear.x + side * right.x, 6);
		expect(shoe.z).toBeCloseTo(ear.z + side * right.z, 6);
		expect(motion?.interval).toBeCloseTo(0.62, 5);
		expect(motion?.speed).toBeCloseTo(1, 5);
	}
	// One frame crosses two strides. The latest shoe is left, and the next
	// right shoe lands 0.53 m beyond the end of the frame.
	advance(1270, 1.27);
	ear.addScaledVector(stride, 2);
	expect(contacts).toHaveLength(3);
	expect(contacts[2]!.shoe.x).toBeCloseTo(ear.x - right.x, 6);
	expect(contacts[2]!.shoe.z).toBeCloseTo(ear.z - right.z, 6);
	advance(520, 0.52);
	expect(contacts).toHaveLength(3);
	advance(20, 0.02);
	ear.add(stride);
	expect(contacts).toHaveLength(4);
	expect(contacts[3]!.shoe.x).toBeCloseTo(ear.x + right.x, 6);
	expect(contacts[3]!.shoe.z).toBeCloseTo(ear.z + right.z, 6);

	input.trackSteps(0, {getViewerPose: () => null} as unknown as XRFrame);
	expect(input.viewer).toBeUndefined();
	position.x += 0.85;
	advance(40);
	expect(input.viewer).toBeDefined();
	expect(contacts).toHaveLength(4);
});

test('XR pauses and head sway leave only moving time in the stride', async () => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	const stillX = position.x;
	position.x += 0.03;
	advance(40);
	for (let i = 0; i < 250; i++) {
		position.x = stillX + 0.003 * Math.sin(i * 0.3);
		advance(40);
	}
	position.x = stillX;
	advance(10, 0.0199);
	for (let i = 0; i < 250; i++) advance(40);
	advance(20, 0.0002);
	for (let i = 0; i < 250; i++) advance(40);
	for (let i = 0; i < 10; i++) advance(37, 0.06);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.4);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(0.6 / 0.37);
});

test('XR heel speed follows the final approach while release follows the whole stride', async () => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	for (let i = 0; i < 11; i++) advance(50, 0.02);
	for (let i = 0; i < 5; i++) advance(40, 0.08001);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.75);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(2);
});

test('sub-millimetre XR samples accumulate into a slow stride at 90 Hz', async () => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	for (let i = 0; i < 1600; i++) advance(1000 / 90, 0.0004);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(0.036, 3);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62 / 0.036, 3);
});

test('a dropped XR frame retains the brisk motion preceding the crossing', async () => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	for (let i = 0; i < 61; i++) advance(5, 0.01);
	advance(500, 0.1);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1.55, 5);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.355, 5);
});

test.each([1, 90])('XR reversal across the planted position in %i frames', async frames => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	advance(250, 0.25);
	for (let i = 0; i < frames; i++) advance(900 / frames, -0.9 / frames);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62, 5);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1, 5);
});

test('a partial XR reversal takes moving time in both directions', async () => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	advance(300, 0.30);
	advance(100, -0.10);
	advance(421, 0.421);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.82, 5);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1, 5);
});

test('millimetre head sway during a mid-stride pause leaves cadence unchanged', async () => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	advance(300 / 1.55, 0.30);
	const plantedX = position.x;
	for (let i = 0; i < 50; i++) {
		position.x = plantedX + 0.003 * Math.sin(i * Math.PI / 5);
		advance(40);
	}
	position.x = plantedX;
	advance(40);
	advance(321 / 1.55, 0.321);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.4, 5);
});

test.each([[0.010, 0.006], [0.010, 0.012], [0.007, 0.017], [0.0004, 0.006]])(
	'XR cadence with %f m forward and %f m alternating lateral motion per pose', async (forward, sway) => {
		const {advance, position, contacts} = await trackedRoom();
		advance(0);
		const centre = position.x;
		for (let i = 0; i < Math.ceil(0.62 / forward) + 1; i++) {
			position.x = centre + (i % 2 === 0 ? sway : 0);
			advance(1000 / 90, forward);
		}
		expect(contacts).toHaveLength(1);
		expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62 / (90 * forward), 2);
	}
);

test.each([-0.003, 0.003])('a %f m fore-aft lean during a pause leaves cadence unchanged', async lean => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	advance(300 / 1.55, 0.30);
	advance(1000, lean);
	advance(1000, -lean);
	advance(321 / 1.55, 0.321);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.4, 5);
});

test('XR cadence resumes from an incomplete return during a planted pause', async () => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	advance(300 / 1.55, 0.30);
	advance(1000, 0.003);
	advance(1000, -0.001);
	advance(320 / 1.55, 0.320);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.618 / 1.55, 5);
});

test.each([false, true])('forward sway keeps cadence after an abandoned stride %s', async retrace => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	if (retrace) {
		advance(300, 0.30);
		advance(300, -0.30);
	}
	position.x += 0.030;
	advance(150, 0.005);
	position.x -= 0.030;
	advance(150, 0.005);
	advance(400, 0.61001);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.700, 4);
});

test('XR acquisition starts with a planted shoe even before a walking speed is known', async () => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	advance(1000, 0.003);
	advance(1000, -0.003);
	advance(401, 0.401 * 1.55);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.4, 5);
});

test.each([false, true])('an offset reversal keeps cadence with an intermediate pose %s', async split => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	position.x += 0.30;
	advance(300);
	position.x -= 0.288;
	advance(1000 * Math.hypot(0.288, 0.018), -0.018);
	if (split) {
		position.x -= 0.006;
		advance(6);
	}
	const toMinusTen = split ? 0.106 : 0.112;
	position.x -= toMinusTen;
	advance(1000 * toMinusTen);
	position.x -= 0.53;
	advance(530);
	expect(contacts).toHaveLength(1);
	// At 1 m/s the leg after closest approach lasts as long as the
	// horizontal distance from x = 0 to the crossing on the stride circle.
	expect(contacts[0]!.motion?.interval).toBeCloseTo(Math.sqrt(0.62 ** 2 - 0.018 ** 2), 5);
});

test.each([1, 90])('a 178-degree XR return resets at closest approach in %i frames', async count => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	advance(300, 0.30);
	const turn = 178 * Math.PI / 180;
	for (let i = 0; i < count; i++) {
		position.x += Math.sin(turn) / count;
		advance(1000 / count, Math.cos(turn) / count);
	}
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(Math.sqrt(0.62 ** 2 - (0.30 * Math.sin(turn)) ** 2), 5);
});

test.each([0, 0.001])('a same-side XR landing after retracing with %f m lateral offset', async offset => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	advance(300, 0.300);
	position.x += offset;
	advance(1000 * Math.hypot(0.285, offset), -0.285);
	advance(610, 0.610);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(Math.sqrt(0.62 ** 2 - offset ** 2) - 0.015, 5);
});

test.each([1, 32])('XR walking resumes from a lateral lean over %i frames', async count => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	advance(300 / 1.55, 0.30);
	advance(100);
	position.x += 0.003;
	advance(1000);
	position.x -= 0.003;
	advance(1000);
	position.x += 0.003;
	advance(1000);
	for (let i = 0; i < count; i++) advance(321 / (1.55 * count), 0.321 / count);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.4, 4);
});

test.each([1, 9])('an XR heel keeps its approach speed through a late turn in %i frames', async count => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	advance(600, 0.60);
	for (let i = 0; i < count; i++) advance(90 / count, -0.09 / count);
	advance(111, 0.111);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1, 5);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.8, 5);
});

test.each([[0.003, -0.0005], [0.003, 0.0005], [0.004, 0.0005], [0.004, -0.0005]])(
	'XR pause with a %f m return and %f m sideways drift per leg', async (back, drift) => {
		const {advance, position, contacts} = await trackedRoom();
		advance(0);
		advance(300 / 1.55, 0.30);
		position.x += drift;
		advance(1000, 0.003);
		position.x += drift;
		advance(1000, -back);
		advance(325 / 1.55, 0.325);
		expect(contacts).toHaveLength(1);
		const crossing = Math.sqrt(0.62 ** 2 - (2 * drift) ** 2);
		expect(contacts[0]!.motion?.interval).toBeCloseTo((crossing + back - 0.003) / 1.55, 5);
	}
);

test('a single XR pause overlapping the planted shoe area is counted once', async () => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	advance(25, 0.025);
	advance(500);
	advance(1000, -0.01);
	advance(1000, 0.01);
	advance(600, 0.60);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62, 5);
});

test.each([0.01, 0.03])('a planted rest %f m into a stride preserves XR cadence', async before => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	advance(1000 * before / 1.55, before);
	advance(1000, -0.003);
	advance(1000, 0.003);
	const after = 0.621 - before;
	advance(1000 * after / 1.55, after);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.4, 5);
});

test.each([45, 90])('a twenty-second swaying XR rest preserves cadence at %i Hz', async hz => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	for (let i = 0; i < 27; i++) advance(1000 / 90, 1 / 90);
	const centre = position.x;
	for (let i = 1; i <= 20 * hz; i++) {
		position.x = centre + 0.003 * Math.sin(2 * Math.PI * 2.25 * i / hz);
		advance(1000 / hz);
	}
	position.x = centre;
	for (let i = 0; i < 30; i++) advance(1000 / 90, 1 / 90);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62, 5);
});

test('XR cadence includes slower forward progress during a lateral sway', async () => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	advance(300, 0.30);
	position.x += 0.015;
	advance(150, 0.003);
	position.x -= 0.015;
	advance(150, 0.003);
	advance(315, 0.315);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.914, 5);
});

test('a closed two-axis XR lean retains the planted pause through acceleration', async () => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	advance(300, 0.30);
	position.x += 0.002;
	advance(250);
	position.x -= 0.002;
	advance(250, 0.004);
	advance(250, -0.004);
	advance(321, 0.321);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62, 5);
});

test('XR recentering between valid poses starts a new stride', async () => {
	const {advance, contacts, space} = await trackedRoom();
	advance(0);
	advance(300, 0.30);
	space.dispatchEvent(new Event('reset'));
	advance(10, 1.20);
	advance(600, 0.60);
	expect(contacts).toHaveLength(0);
	advance(21, 0.021);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62, 5);
});

test('hidden XR travel stays silent when frames resume', async () => {
	const {advance, contacts, session} = await trackedRoom();
	advance(0);
	advance(300, 0.30);
	session.visibilityState = 'hidden';
	session.dispatchEvent(new Event('visibilitychange'));
	session.visibilityState = 'visible';
	session.dispatchEvent(new Event('visibilitychange'));
	advance(3000, 0.8);
	advance(600, 0.60);
	expect(contacts).toHaveLength(0);
	advance(21, 0.021);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62, 5);
});

test('emulated XR poses keep the viewer available and suspend physical travel', async () => {
	const {advance, contacts, input, targets, hand} = await trackedRoom();
	advance(0);
	advance(300, 0.30);
	advance(100, 0.85, true);
	expect(input.viewer).toBeDefined();
	const fitting = new T.Mesh(new T.PlaneGeometry(0.2, 0.2), new T.MeshBasicMaterial());
	fitting.position.z = -1;
	fitting.userData.useFitting = () => { fitting.visible = false; };
	hand.add(fitting);
	targets.push(fitting);
	hand.updateWorldMatrix(true, true);
	hand.dispatchEvent({type: 'select'});
	expect(fitting.visible).toBe(false);
	advance(100, -0.80);
	advance(600, 0.60);
	expect(contacts).toHaveLength(0);
	advance(21, 0.021);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.side).toBe(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62, 5);
});

test('an exact four-stride XR frame keeps the next shoe anchored at its endpoint', async () => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	advance(2480, 2.48);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.side).toBe(-1);
	advance(100);
	advance(600, 0.60);
	expect(contacts).toHaveLength(1);
	advance(21, 0.021);
	expect(contacts).toHaveLength(2);
	expect(contacts[1]!.side).toBe(1);
	expect(contacts[1]!.motion?.interval).toBeCloseTo(0.62, 5);
});

test('a turning XR stride keeps forward progress through a lateral sway', async () => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	advance(300, 0.30);
	position.x += 0.015;
	advance(120, 0.003);
	position.x -= 0.015;
	advance(120, 0.003);
	position.x += 0.372;
	advance(400, 0.190);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.94, 5);
});

test('a lateral sway after an XR turn advances along the outgoing direction', async () => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	advance(200, 0.30);
	position.x += 0.003;
	advance(120, 0.015);
	position.x += 0.003;
	advance(120, -0.015);
	const remaining = Math.sqrt(0.62 ** 2 - 0.30 ** 2) - 0.006;
	position.x += remaining;
	advance(remaining / 1.5 * 1000);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.44 + remaining / 1.5, 5);
});

test.each([[45, 1], [45, 2], [20, 3], [10, 9]])('steady %i Hz XR tracking with %i frames per update', async (hz, frames) => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	for (let i = 0; i < Math.ceil(0.62 * hz) + 1; i++) {
		for (let j = 1; j < frames; j++) advance(1000 / (hz * frames));
		advance(1000 / (hz * frames), 1 / hz);
	}
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62, 5);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1, 5);
});

test('a head turn after a sparse XR contact leaves its shoe heading unchanged', async () => {
	const {advance, orientation, contacts, input} = await trackedRoom();
	orientation.identity();
	advance(0);
	advance(600, 0.60);
	const world = input.viewer!.getWorldQuaternion(new T.Quaternion());
	const expected = input.viewer!.getWorldPosition(new T.Vector3())
		.add(new T.Vector3(0.085, 0, -0.02).applyQuaternion(world));
	advance(30);
	orientation.setFromAxisAngle(new T.Vector3(0, 1, 0), Math.PI / 2);
	advance(60);
	advance(10, 0.10);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.shoe.x).toBeCloseTo(expected.x, 6);
	expect(contacts[0]!.shoe.z).toBeCloseTo(expected.z, 6);
});

test('a late 4 Hz XR pose retains the approach before its inferred contact', async () => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	for (const distance of [0.30, 0.30, 0.20]) {
		for (let i = 0; i < 14; i++) advance(250 / 15);
		advance(250 / 15, distance);
	}
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1.15, 5);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.525, 5);
});

test.each([1, 15])('4 Hz XR acceleration through contact with %i frames per update', async frames => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	for (const distance of [0.20, 0.20, 0.45]) {
		for (let i = 1; i < frames; i++) advance(250 / frames);
		advance(250 / frames, distance);
	}
	expect(contacts).toHaveLength(1);
	const approach = 0.22 / 1.8;
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.50 + approach, 5);
	expect(contacts[0]!.motion?.speed).toBeCloseTo((0.22 + (0.2 - approach) * 0.8) / 0.2, 5);
});

test('an XR hold over one second remains planted after a shorter update period', async () => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	for (let i = 0; i < 10; i++) advance(100);
	advance(100, 0.30);
	for (let i = 0; i < 8; i++) advance(100);
	advance(100, 0.36);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.10 + 0.90 * 0.32 / 0.36, 5);
});

test.each([false, true])('an underfoot XR selection preserves stride with an earlier floor selection %s', async pending => {
	const {advance, position, contacts, hand, scene, desk} = await trackedRoom();
	desk.instruments.travel.value = 'Grounds';
	advance(0);
	advance(600, 0.60);
	hand.position.copy(position);
	hand.rotation.x = -Math.PI / 2;
	if (pending) {
		hand.position.z -= 0.5;
		scene.updateMatrixWorld(true);
		hand.dispatchEvent({type: 'select'});
		hand.position.copy(position);
	}
	scene.updateMatrixWorld(true);
	hand.dispatchEvent({type: 'select'});
	advance(0);
	expect(contacts).toHaveLength(0);
	advance(30, 0.03);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1, 5);
});

test('the first 2 Hz XR landing uses the full approach when display frames repeat', async () => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	advance(250);
	advance(250, 0.60);
	advance(250);
	advance(250, 0.60);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1.2, 5);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62 / 1.2, 5);
});

test.each([0, 100, 250, 400])('a startup repeat at %i ms preserves a regular XR stride', async repeat => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	if (repeat) advance(repeat);
	advance(500 - repeat, 0.50);
	advance(500, 0.50);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62, 5);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1, 5);
});

test.each([0, 100, 400])('a first-update XR landing keeps its timing with a repeat at %i ms', async repeat => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	if (repeat) advance(repeat);
	advance(500 - repeat, 0.70);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62 / 1.4, 5);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1.4, 5);
});

test.each([0, 31020])('a one-second XR update is inclusive at clock origin %i ms', async origin => {
	const {advance, contacts} = await trackedRoom();
	advance(origin);
	advance(500);
	advance(500, 0.70);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62 / 0.7, 5);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(0.7, 5);
});

test.each([[2, 0.012], [4, 0.018]])('lateral jitter every %i frames at %f m keeps the XR heel near walking speed', async (cycle, sway) => {
	const {advance, position, contacts} = await trackedRoom();
	const centre = position.x;
	advance(0);
	for (let i = 1; i <= 63; i++) {
		position.x = centre + (i % cycle ? sway : -sway);
		advance(10, 0.01);
	}
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1, 2);
});

test.each([0, 0.012])('accelerating forward with %f m lateral jitter preserves XR heel force', async sway => {
	const {advance, position, contacts} = await trackedRoom();
	const centre = position.x;
	advance(0);
	advance(420, 0.42);
	for (let i = 1; i <= 20; i++) {
		position.x = centre + (i % 2 ? sway : -sway);
		advance(10, i <= 10 ? 0.004 : 0.016);
	}
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1, 2);
});

test('a late XR reversal with lateral jitter retains path speed', async () => {
	const {advance, position, contacts} = await trackedRoom();
	const centre = position.x;
	advance(0);
	for (let i = 1; i <= 81; i++) {
		position.x = centre + (i % 2 ? 0.012 : -0.012);
		advance(10, i > 60 && i <= 69 ? -0.01 : 0.01);
	}
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.speed).toBeCloseTo(1, 1);
});

test.each([15, 50])('a planted 30 mm sway cycle keeps cadence after a %i ms entry', async entry => {
	const {advance, contacts} = await trackedRoom();
	advance(0);
	advance(300, 0.30);
	advance(entry, 0.015);
	for (let i = 0; i < 4; i++) {
		advance(500, -0.030);
		advance(500, 0.030);
	}
	advance(250, -0.015);
	advance(320, 0.32);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62, 5);
});

test.each([4, 90, 240])('a smooth planted 30 mm sway cycle preserves cadence at %i Hz', async hz => {
	const {advance, position, contacts} = await trackedRoom();
	advance(0);
	advance(300, 0.30);
	const centre = position.z;
	advance(15, 0.015);
	for (let i = 1; i <= 2 * hz; i++) {
		position.z = centre - 0.015 * Math.cos(2 * Math.PI * i / hz);
		advance(1000 / hz);
	}
	advance(250, -0.015);
	advance(321, 0.321);
	expect(contacts).toHaveLength(1);
	expect(contacts[0]!.motion?.interval).toBeCloseTo(0.62, 4);
});

test('an underfoot XR selection after a queued floor move stands up from the actual seat', async () => {
	const {advance, input, position, targets, hand, scene, desk, contacts} = await trackedRoom();
	desk.instruments.travel.value = 'Grounds';
	advance(0);
	const chair = new T.Mesh(new T.PlaneGeometry(0.2, 0.2), new T.MeshBasicMaterial());
	chair.position.z = -1;
	chair.userData = {action: 'sit', seat: {x: -1, z: 1, angle: 0}};
	hand.add(chair);
	targets.push(chair);
	scene.updateMatrixWorld(true);
	hand.dispatchEvent({type: 'select'});
	advance(10);
	expect(input.viewer!.getWorldPosition(new T.Vector3()).y).toBeCloseTo(position.y - 0.43);
	chair.visible = false;
	hand.rotation.x = -Math.PI / 2;
	hand.position.copy(position);
	hand.position.z -= 0.5;
	scene.updateMatrixWorld(true);
	hand.dispatchEvent({type: 'select'});
	hand.position.copy(position);
	scene.updateMatrixWorld(true);
	hand.dispatchEvent({type: 'select'});
	advance(10);
	const eye = input.viewer!.getWorldPosition(new T.Vector3());
	expect(eye.y).toBeCloseTo(position.y, 5);
	expect(eye.z).toBeCloseTo(1, 5);
	expect(contacts).toHaveLength(0);
});

test('the second XR hand can select a public book while the doorway move is pending', async () => {
	const {advance, input, position, targets, hand, otherHand, scene, desk, openedAt} = await trackedRoom();
	desk.instruments.travel.value = 'Grounds';
	advance(0);
	advance(200, 0.3);
	const dial = new T.Mesh(new T.PlaneGeometry(0.2, 0.2), new T.MeshBasicMaterial());
	dial.position.z = -1;
	dial.userData.pressSwitch = () => {
		desk.instruments.travel.value = 'Study';
		desk.instruments.passageChanges.dispatchEvent(new CustomEvent('change', {detail: 202}));
	};
	const book = new T.Mesh(new T.PlaneGeometry(0.2, 0.2), new T.MeshBasicMaterial());
	book.position.z = -1;
	book.userData.title = 'Study book';
	hand.add(dial);
	otherHand.position.x = 0.4;
	otherHand.add(book);
	targets.push(dial, book);
	scene.updateMatrixWorld(true);
	hand.dispatchEvent({type: 'select'});
	otherHand.dispatchEvent({type: 'select'});
	advance(10);
	expect(openedAt.distanceTo(new T.Vector3(-1.25, position.y, 3.37))).toBeLessThan(1e-6);
	expect(openedAt.distanceTo(input.viewer!.getWorldPosition(new T.Vector3()))).toBeLessThan(1e-6);
});

test('an underfoot XR click leaves a pending doorway return intact', async () => {
	const {advance, position, input, hand, scene, desk, contacts} = await trackedRoom();
	desk.instruments.travel.value = 'Grounds';
	advance(0);
	advance(200, 0.3);
	const before = input.viewer!.getWorldPosition(new T.Vector3());
	desk.instruments.travel.value = 'Study';
	desk.instruments.passageChanges.dispatchEvent(new CustomEvent('change', {detail: 202}));
	hand.position.copy(position);
	hand.rotation.x = -Math.PI / 2;
	scene.updateMatrixWorld(true);
	hand.dispatchEvent({type: 'select'});
	advance(10);
	const after = input.viewer!.getWorldPosition(new T.Vector3());
	expect(after.distanceTo(before)).toBeGreaterThan(0.29);
	expect(after.distanceTo(new T.Vector3(-1.25, position.y, 3.37))).toBeLessThan(1e-6);
	expect(contacts).toHaveLength(0);
});

test('a second XR selection keeps the pending register pickup and opens it once', async () => {
	const rig = new T.Group(), scene = new T.Scene(), camera = new T.PerspectiveCamera();
	scene.add(rig);
	const hand = new T.Group<T.Object3DEventMap & { select: object }>();
	const hands = [hand, new T.Group()];
	const targets: T.Object3D[] = [];
	const w = createSceneWorkshop(scene, new T.Texture(), new T.Texture(), new T.Texture());
	w.surface = (width, height) => ({ width, height, redraw() {}, texture: new T.CanvasTexture({} as HTMLCanvasElement) });
	let fetched = Promise.withResolvers<[]>();
	const opened = Promise.withResolvers<{ book: T.Object3D; hand: T.Object3D | null; eye: T.Object3D }>();
	let signal: AbortSignal | undefined;
	let requests = 0;
	const cabinet = fitRegisterCabinet(w, targets, {
		journal: undefined, visitor: () => 'reader', canReadJournal: () => false, logCredential: () => undefined,
		zone: () => 'UTC', refreshJournal() {}, journalRange: async () => [], keyEvents: async () => ({ events: [] }),
		appointments: pickup => { signal = pickup; requests++; return fetched.promise; },
	}, 0, 1, 0, 1, 0.28, [{ book: 'Appointments', offset: 0 }]);
	const book = scene.getObjectByName('Appointment diary')!;
	const shelfZ = book.position.z;
	const space = new EventTarget();
	const fixture = {
		rig, scene, camera, targets, sound: null,
		session: Object.assign(new EventTarget(), { visibilityState: 'visible', requestReferenceSpace() {} }),
		renderer: { xr: { getReferenceSpace: () => space, setReferenceSpaceType() {}, setSession() {},
			getController: (i: number) => hands[i] } },
		desk: { drawers: [], instruments: { travel: { value: 'Study' }, passageChanges: new EventTarget() } },
		bookcase: {}, reading: { openItem: (book: T.Object3D, hand: T.Object3D | null, eye: T.Object3D) => opened.resolve({ book, hand, eye }) }, seats: [], fixtures: [],
	};
	const controls = createRoomControls(fixture as unknown as Parameters<typeof createRoomControls>[0]);
	await controls.connect(() => {});
	const tracked = { getViewerPose: () => ({ transform: { position: new T.Vector3(0, 1.6, 0),
		orientation: new T.Quaternion() } }) } as unknown as XRFrame;
	controls.trackSteps(performance.now(), tracked);
	function selectAt(position: T.Vector3) {
		hand.position.copy(rig.worldToLocal(position.clone().add(new T.Vector3(0, 0, 0.5))));
		hand.quaternion.copy(rig.quaternion).invert();
		scene.updateMatrixWorld(true);
		hand.dispatchEvent({ type: 'select' });
	}
	const door = targets[0]!, key = scene.getObjectByName('Register cabinet key')!;
	selectAt(door.getWorldPosition(new T.Vector3()));
	cabinet(1);
	expect(door.parent!.rotation.y).toBeCloseTo(0);
	selectAt(key.getWorldPosition(new T.Vector3()));
	cabinet(1);
	expect(key.rotation.z).toBeCloseTo(Math.PI / 2);
	expect(door.parent!.rotation.y).toBeCloseTo(0);
	selectAt(door.getWorldPosition(new T.Vector3()));
	cabinet(1);
	selectAt(book.position);
	expect(book.position.z).toBeGreaterThan(shelfZ);
	scene.updateMatrixWorld(true);
	hand.dispatchEvent({ type: 'select' });
	expect(requests).toBe(1);
	expect(controls.putDownBook()).toBe(true);
	expect(signal?.aborted).toBe(true);
	expect(book.position.z).toBe(shelfZ);
	fetched.resolve([]);
	fetched = Promise.withResolvers<[]>();
	scene.updateMatrixWorld(true);
	hand.dispatchEvent({ type: 'select' });
	expect(requests).toBe(2);
	controls.trackSteps(performance.now(), { getViewerPose: () => null } as unknown as XRFrame);
	expect(signal?.aborted).toBe(true);
	expect(book.position.z).toBe(shelfZ);
	fetched.resolve([]);
	fetched = Promise.withResolvers<[]>();
	controls.trackSteps(performance.now(), tracked);
	scene.updateMatrixWorld(true);
	hand.dispatchEvent({ type: 'select' });
	expect(requests).toBe(3);
	fixture.session.visibilityState = 'hidden';
	fixture.session.dispatchEvent(new Event('visibilitychange'));
	fixture.session.visibilityState = 'visible';
	fixture.session.dispatchEvent(new Event('visibilitychange'));
	expect(signal?.aborted).toBe(true);
	expect(controls.viewer).toBeUndefined();
	fetched.resolve([]);
	fetched = Promise.withResolvers<[]>();
	controls.trackSteps(performance.now(), tracked);
	scene.updateMatrixWorld(true);
	hand.dispatchEvent({ type: 'select' });
	expect(requests).toBe(4);
	hand.visible = false;
	fetched.resolve([]);
	expect(await opened.promise).toEqual({ book, hand: null, eye: controls.viewer });
	expect(book.position.z).toBe(shelfZ);
	controls.disconnect();
});

test('missing XR poses and blurred sessions silence a passing train even without another frame', async () => {
	const room = await trackedRoom();
	room.advance(0);
	room.startTrain();
	room.input.trackSteps(1,{getViewerPose: () => null} as unknown as XRFrame);
	expect(room.trainAudible).toBe(false);
	room.advance(16);
	room.startTrain();
	room.session.visibilityState = 'visible-blurred';
	room.session.dispatchEvent(new Event('visibilitychange'));
	expect(room.trainAudible).toBe(false);
});

test('the study door refuses guests and relocks on sign-out', async () => {
	let visitor: string | undefined;
	const leaf = new T.Group();
	const panel = new T.Mesh(new T.PlaneGeometry(.5, .5));
	panel.position.z = -1;
	leaf.add(panel);
	const door = hangDoor(leaf, .91, 0, Math.PI / 2, 30, true);
	const {advance, hand, scene} = await trackedRoom(undefined, () => visitor, leaf);
	hand.add(leaf);
	function select() {
		advance(10);
		scene.updateMatrixWorld(true);
		hand.dispatchEvent({type: 'select'});
	}
	select();
	expect(door.ajar).toBe(false);
	visitor = 'reader';
	select();
	expect(door.ajar).toBe(true);
	visitor = undefined;
	advance(10);
	expect(door.ajar).toBe(false);
});

test('guest room-scale movement stays in the study even with stale Grounds access', async () => {
	const {advance, input, position, desk} = await trackedRoom(undefined, () => undefined);
	desk.instruments.travel.value = 'Grounds';
	advance(0);
	position.x += 15;
	position.z -= 12;
	advance(10);
	const eye = input.viewer!.getWorldPosition(new T.Vector3());
	expect(Math.abs(eye.x)).toBeLessThan(shell.west);
	expect(eye.z).toBeGreaterThan(shell.south);
	expect(eye.z).toBeLessThan(shell.north);
});

test('Grounds teleport requires sign-in at selection and at arrival', async () => {
	let visitor: string | undefined;
	const {advance, input, hand, scene, targets, ground, desk} = await trackedRoom(undefined, () => visitor);
	desk.instruments.travel.value = 'Grounds';
	advance(0);
	const eye = () => input.viewer!.getWorldPosition(new T.Vector3());
	const start = eye();
	ground.position.z = -15;
	hand.add(ground);
	targets.push(ground);
	function select() {
		scene.updateMatrixWorld(true);
		hand.dispatchEvent({type: 'select'});
	}
	select();
	visitor = 'reader';
	advance(10);
	expect(eye().distanceTo(start)).toBeLessThan(1e-6);
	select();
	visitor = undefined;
	advance(10);
	expect(eye().distanceTo(start)).toBeLessThan(1e-6);
	visitor = 'reader';
	select();
	advance(10);
	expect(eye().distanceTo(start)).toBeGreaterThan(10);
	visitor = undefined;
	advance(10);
	expect(eye().distanceTo(start)).toBeLessThan(1e-6);
});
