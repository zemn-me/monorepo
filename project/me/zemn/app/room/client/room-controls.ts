import { bathroomClear, bathroomEntry, type buildBathroom } from './bathroom.js';
import { visitorLayer } from './visitor-layer.js';
import type { createLetterEditor } from './letter-editor.js';
import { createTrackedStride, type StepMotion } from './walking-motion.js';
import { desktopWalk, frameTime } from './desktop-walk.js';
import type { buildBureauLight } from './bureau-light.js';
import type { buildReadingLights } from './reading-lights.js';
import type { placeChairs } from './chairs.js';
import type { buildTerrestrialGlobe } from './globe.js';
import type { buildWritingDesk } from './writing-desk.js';
import type { buildBookcase } from './bookcase.js';
import type { createBookHandling } from './book-handling.js';
import type { StudyAudio } from './room-audio.js';
import { blocksFootprint, bureauX, bureauZ, floorMaterialAt, shell } from './room-dimensions.js';
import { contactMaterial } from './contact-material.js';
import { holdHeatPumpRemote } from './heat-pump-remote.js';
import { firstSolidHit } from './room-raycast.js';
import * as T from 'three';

import type { buildGarden } from './garden.js';

export function createRoomControls({
	ground,
	surfaceAt,
	curtainBlocksVisitor,
	scene,
	session,
	renderer,
	rig,
	camera,
	stage,
	sound,
	targets,
	floorTarget,
	upstairs,
	letter,
	reading,
	bookcase,
	desk,
	basket,
	terrestrial,
	seats,
	fixtures,
	lighting,
	bureauLight,
	leave,
}: {
	scene: T.Scene;
	session: XRSession | undefined;
	renderer: T.WebGLRenderer;
	rig: T.Group;
	camera: T.PerspectiveCamera;
	stage: HTMLElement;
	sound: StudyAudio;
	targets: T.Object3D[];
	floorTarget: T.Object3D;
	upstairs?: () => ReturnType<typeof buildBathroom>;
	ground: T.Object3D;
	surfaceAt: ReturnType<typeof buildGarden>['surfaceAt'];
	curtainBlocksVisitor: (x: number, z: number) => boolean;
	leave: () => void;
	letter?: ReturnType<typeof createLetterEditor>;
	reading: ReturnType<typeof createBookHandling>;
	bookcase: ReturnType<typeof buildBookcase>;
	desk: ReturnType<typeof buildWritingDesk>;
	basket: T.Object3D;
	terrestrial: ReturnType<typeof buildTerrestrialGlobe>;
	seats: ReturnType<typeof placeChairs>;
	fixtures: ReturnType<typeof placeChairs>;
	lighting: ReturnType<typeof buildReadingLights>;
	bureauLight: ReturnType<typeof buildBureauLight>;
}) {
	const { bookcaseBounds } = bookcase;
	const { drawers, remote } = desk;
	let handset: ReturnType<typeof holdHeatPumpRemote> | undefined;
	const contact = new T.Vector3();
	let tracking = false;
	let viewerAvailable = false;
	let rigHeight = 0;
	let onGardenGround = false;
	// Controller selections happen between animation frames. Resolve the
	// destination with the first visible viewer pose, including at startup.
	let pendingRead: {time: number; open: () => void} | undefined;
	function readReserved(time: number) {
		return !!pendingRead && frameTime(time) >= pendingRead.time;
	}
	type Placement = {x: number; z: number; elevation: number; yaw?: number; footfall: boolean; seat?: (typeof seats)[number]};
	let doorway: Placement | undefined, destination: Placement | undefined;
	let placementRevision = 0;
	let bath: ReturnType<typeof buildBathroom> | undefined;
	function enterDoorway() {
		if (bath) {
			bath.stop();
			scene.add(rig);
			bath = undefined;
		}
		onGardenGround = false;
		tracking = false;
		occupiedSeat = undefined;
		const eye = [-1.25, 1.65, shell.north - 0.70] as const,
			at = [0.1, 1.35, -1.49] as const;
		if (session) {
			destination = undefined;
			doorway = {
				x: eye[0], z: eye[2], elevation: 0,
				yaw: Math.atan2(eye[0] - at[0], eye[2] - at[2]), footfall: false,
			};
		} else {
			// A desktop spread is placed in world space. Carry its current
			// reader-relative pose through the doorway relocation.
			const carried = reading.isReading && held.parent === scene;
			if (carried) camera.attach(held);
			placementRevision++;
			desktop?.stand();
			camera.position.fromArray(eye);
			camera.rotation.order = 'YXZ';
			camera.lookAt(...at);
			if (carried) scene.attach(held);
		}
	}
	const { held, spread, openItem } = reading;
	const ray = new T.Raycaster();
	// Three's stereo render camera is still in reference-space coordinates
	// before render(). Keep the centre viewer pose under the locomotion rig.
	const viewer = session ? new T.Object3D() : camera;
	if (session) rig.add(viewer);
	const headings: {time: number; rotation: T.Quaternion}[] = [];
	function footing(x:number,z:number) {
		if (bath) return {height:bathroomEntry.elevation,material:'stone',outdoors:false} as const;
		if(inHouse(x,z)) return {height:0,material:floorMaterialAt(x,z),outdoors:false} as const;
		return {...surfaceAt(x,z),outdoors:true};
	}
	const footOffset=new T.Vector3(), footOrientation=new T.Quaternion();
	let footSide: 1 | -1 = 1;
	const trackedStride = createTrackedStride();
	function stepAt(x: number, z: number, motion?: StepMotion, heading = viewer.getWorldQuaternion(footOrientation)) {
		// The shoe lands to either side of the head, including while sidestepping.
		footOffset.set(1,0,0).applyQuaternion(heading);
		footOffset.y=0;
		footOffset.normalize().multiplyScalar(0.085*footSide);
		const side = footSide;
		footSide = side === 1 ? -1 : 1;
		x+=footOffset.x;
		z+=footOffset.z;
		if(!bath && !(session ? exploring() : walkingGrounds) && !inHouse(x,z)) return;
		const floor=footing(x,z);
		sound?.step({x,y:floor.height+0.012,z},floor.material,floor.outdoors,side,motion);
	}
	let trackedSpace: XRReferenceSpace | null = null;
	function resetTracking() {
		if (viewerAvailable) sound?.stopTrain();
		viewerAvailable = tracking = false;
		cancelPickup();
	}
	function observeSpace(space: XRReferenceSpace | null) {
		if (space === trackedSpace) return;
		trackedSpace?.removeEventListener('reset', resetTracking);
		trackedSpace = space;
		trackedSpace?.addEventListener('reset', resetTracking);
		resetTracking();
	}
	function placeTrackedViewer(move: Placement) {
		occupiedSeat = move.seat;
		const previous = rig.localToWorld(contact.copy(viewer.position));
		const moved = Math.hypot(previous.x - move.x, previous.z - move.z) > 0.025;
		if (move.yaw !== undefined) rig.rotation.y = move.yaw;
		// Rotate the tracked offset with the destination yaw. The head,
		// rather than the tracking origin, lands over the chosen spot.
		contact.copy(viewer.position).applyQuaternion(rig.quaternion);
		rig.position.set(move.x - contact.x, rigHeight + move.elevation, move.z - contact.z);
		onGardenGround = !inHouse(move.x, move.z);
		if (moved || move.yaw !== undefined) tracking = false;
		if (move.footfall && moved) stepAt(move.x, move.z);
	}
	function trackSteps(timestampMs: number, frame?: XRFrame) {
		const space = renderer.xr.getReferenceSpace();
		observeSpace(space);
		const pose = space && frame?.getViewerPose(space);
		if (!pose || session?.visibilityState !== 'visible') {
			resetTracking();
			return;
		}
		viewerAvailable = true;
		const { x, y, z } = pose.transform.position;
		const movedInSpace = x !== viewer.position.x || z !== viewer.position.z;
		const localHead = viewer.position.set(x, y, z);
		const q = pose.transform.orientation;
		viewer.quaternion.set(q.x, q.y, q.z, q.w);
		if (doorway || destination) {
			if (doorway) placeTrackedViewer(doorway);
			if (destination) placeTrackedViewer(destination);
			doorway = destination = undefined;
		} else if(!bath && exploring()) {
			const foot=rig.localToWorld(contact.copy(localHead));
			const outside=!inHouse(foot.x,foot.z);
			if(outside || onGardenGround) rig.position.y=rigHeight+footing(foot.x,foot.z).height;
			onGardenGround=outside;
		}
		if (letter?.active) {
			for (let i = 0; i < 2; i++) {
				const hand = renderer.xr.getController(i);
				hand.updateWorldMatrix(true, false);
				letter.aim(i, hand.visible ? ray.setFromXRController(hand) : undefined);
			}
		}
		if (session) pendingRead?.open();
		if (!sound || pose.emulatedPosition) {
			tracking = false;
			return;
		}
		const now = timestampMs / 1000;
		if (!tracking) headings.length = 0;
		const heading = viewer.getWorldQuaternion(footOrientation);
		const previous = headings.at(-1), before = headings.at(-2);
		if (previous && before && previous.rotation.equals(heading) && before.rotation.equals(heading))
			previous.time = now;
		else headings.push({time: now, rotation: heading.clone()});
		const landing = trackedStride(x, z, timestampMs, tracking);
		tracking = true;
		if (landing) {
			if (landing.skipped % 2 === 1) footSide = footSide === 1 ? -1 : 1;
			const foot = rig.localToWorld(contact.set(landing.x, 0, landing.z));
			// Rotation may update between position samples. Locate the
			// orientation interval containing the inferred contact time.
			const i = headings.findLastIndex(sample => sample.time <= landing.time);
			const from = headings[Math.max(0, i)]!, to = headings[i + 1] ?? from;
			const fraction = to.time > from.time ? (landing.time - from.time) / (to.time - from.time) : 0;
			footOrientation.slerpQuaternions(from.rotation, to.rotation, fraction);
			stepAt(foot.x, foot.z, landing.motion, footOrientation);
		}
		if (movedInSpace) headings.splice(0, headings.length - 1);
		else if (headings.length > 256) headings.splice(1, 1);
	}
	// Keep the same standing clearance at the joinery as at the room walls.
	const visitorRadius = 0.24;
	function southLimit(x: number) {
		const wall = shell.south + 0.68;
		const side = Math.max(bookcaseBounds.min.x - x, x - bookcaseBounds.max.x, 0);
		if (side >= visitorRadius) return wall;
		return Math.max(wall, bookcaseBounds.max.z + Math.sqrt(visitorRadius ** 2 - side ** 2));
	}
	let occupiedSeat: (typeof seats)[number] | undefined;
	function occupied(x: number, z: number, walking = false) {
		const from = walking ? camera.position : undefined;
		return (
			curtainBlocksVisitor(x, z) ||
			Math.hypot(x - basket.position.x, z - basket.position.z) < 0.31 ||
			(Math.abs(x) < 1.45 && z > -1.38 && z < -0.12) ||
			(x > bureauX - 0.5 && x < bureauX + 0.52 && Math.abs(z - bureauZ) < 1.19) ||
			fixtures.some(piece => blocksFootprint(piece, x, z, from)) ||
			seats.some(seat => {
				// Sitting puts the eye inside that specific seat's footprint.
				if (seat === occupiedSeat && from && blocksFootprint(seat, from.x, from.z)) return false;
				return blocksFootprint(seat, x, z, from);
			})
		);
	}
	const exploring = () => desk.instruments.travel.value === 'Grounds';
	let walkingGrounds = exploring();
	// A selection can withdraw an earlier placement before either is rendered.
	// Resolve its access at the selection time, including delayed frame events.
	let passageOrder = 0;
	const passage = new Array<{time: number; order: number; grounds: boolean}>();
	function groundsAt(time: number, order: number) {
		return passage.findLast(change => change.time < time ||
			(change.time === time && change.order <= order))?.grounds ?? walkingGrounds;
	}
	function passageChanged(event: Event) {
		const grounds = exploring(), time = frameTime((event as CustomEvent<number>).detail);
		// An already-indoor dial can have a future return waiting for replay.
		// Only desktop history needs reconciliation in that case.
		if (event.type === 'revoke' && !passage.some(change => change.time > time)) return;
		if (desktop) {
			const next = passage.findLastIndex(change => change.time <= time) + 1;
			// Discard later-dated dial input already superseded by this change.
			passage.splice(next);
			if (groundsAt(time, passageOrder) === grounds) return;
			const transition = {time, order: ++passageOrder, grounds};
			passage.push(transition);
			const applies = () => passage.includes(transition);
			if (!grounds) desktop.cancelPlacements(time, applies);
			desktop.interactAt(time, () => {
				if (!applies()) return;
				walkingGrounds = grounds;
				if (!grounds) enterDoorway();
			});
		} else if (!grounds) enterDoorway();
	}
	const inHouse = (x: number, z: number) =>
		x > shell.east - 0.07 && x < shell.west + 0.07 && z >= shell.south - 0.07 && z <= shell.north + 0.07;
	function withinGrounds(x: number, z: number) {
		// Leave room to walk around the west meadow’s far bank at z = 34 m.
		return Math.abs(x) <= 72 && z >= -75 && z <= 40;
	}
	function canStand(x: number, z: number) {
		if (bath) return bathroomClear(x,z);
		if (walkingGrounds) return withinGrounds(x, z);
		return (
			x >= shell.east + visitorRadius && x <= shell.west - visitorRadius &&
			z >= southLimit(x) &&
			z <= shell.north - visitorRadius &&
			!occupied(x, z, true)
		);
	}
	function walk(point: T.Vector3, time: number, requiresGrounds: boolean) {
		function targetFor(grounds: boolean) {
			if (bath) return bathroomClear(point.x,point.z) ?
				{x:point.x,z:point.z,elevation:bathroomEntry.elevation} : undefined;
			if (grounds) return withinGrounds(point.x, point.z)
				? {x: point.x, z: point.z, elevation: footing(point.x, point.z).height} : undefined;
			if (requiresGrounds) return;
			const x = T.MathUtils.clamp(point.x, shell.east + visitorRadius, shell.west - visitorRadius);
			const z = T.MathUtils.clamp(point.z, southLimit(x), shell.north - visitorRadius);
			if (!occupied(x, z)) return {x, z, elevation: 0};
		}
		const eye = viewer.getWorldPosition(contact);
		const underfoot = (target: ReturnType<typeof targetFor>) =>
			!!target && !occupiedSeat && Math.hypot(eye.x - target.x, eye.z - target.z) <= 0.025;
		if (session) {
			const target = targetFor(exploring());
			if (target) destination = underfoot(target) ? undefined : {...target, footfall: true};
			return;
		}
		// Capture intent against the displayed viewer before replay moves it.
		const study = targetFor(false), grounds = targetFor(true);
		const stayInStudy = underfoot(study), stayInGrounds = underfoot(grounds);
		if (!grounds && !study) return;
		const displayedPlacement = placementRevision;
		const order = passageOrder, timestamp = frameTime(time);
		desktop?.placeAt(time, () => {
			const target = walkingGrounds ? grounds : study;
			if (!target) return;
			// A click under the displayed feet preserves continuous walking. If
			// another placement was shown since the click, return to its point.
			if (displayedPlacement === placementRevision && (walkingGrounds ? stayInGrounds : stayInStudy)) return;
			placementRevision++;
			const {x, z, elevation} = target;
			occupiedSeat = undefined;
			const moved = Math.hypot(camera.position.x - x, camera.position.z - z) > 0.025;
			if (moved) desktop?.resetStride();
			camera.position.set(x, (desktop?.eyeHeight ?? 1.61) + elevation, z);
			if (moved) stepAt(x, z);
		}, () => groundsAt(timestamp, order) ? stayInGrounds : stayInStudy);
	}
	function availableTarget(obj: T.Object3D) {
		return obj !== spread && (obj !== ground || exploring()) && visible(obj);
	}
	function visible(obj: T.Object3D) {
		for (let p: T.Object3D | null = obj; p; p = p.parent)
			if (!p.visible) return false;
		return true;
	}
	function mechanismAtRay(time = performance.now()) {
		if (bath || letter?.active || readReserved(time) || handset || reading.isReading) return null;
		const hit = ray.intersectObjects(
			targets.filter(availableTarget),
			false
		)[0];
		if (!hit) return null;
		const data = hit.object.userData;
		return data.chartDrawer ||
			data.drawer !== undefined ||
			data.action === 'globe' ||
			data.action === 'lamp'
			? hit
			: null;
	}
	function paperAtRay() {
		return reading.isReading && visible(spread)
			? ray.intersectObject(spread, false)[0]
			: undefined;
	}
	function dragLeaf(
		from: T.Intersection | undefined,
		controller: T.Object3D | null = null
	) {
		if (!from?.uv) return false;
		const to = paperAtRay();
		if (
			!to?.uv ||
			to.object !== from.object ||
			Math.abs(to.uv.x - from.uv.x) < 0.16
		)
			return false;
		if (
			(from.uv.x > 0.55 && to.uv.x < from.uv.x) ||
			(from.uv.x < 0.45 && to.uv.x > from.uv.x)
		) {
			pick(controller, from, performance.now(), to.uv.x < from.uv.x ? 1 : -1);
			return true;
		}
		return false;
	}
	function moveDrawer(hit: T.Intersection, open: boolean, time: number) {
		const result = desk.setDrawerOpen(hit.object.userData.drawer, open, time);
		if (result === 'locked') sound?.lockedDrawer(hit.point);
		return result;
	}
	let pendingPickup: { book: T.Object3D } | undefined;
	function blockedBySolid(hit: T.Intersection, solid: T.Intersection | undefined) {
		return !!solid && solid.distance + 0.018 < hit.distance;
	}
	function tapSolid(hit: T.Intersection | undefined) {
		if (!(hit?.object instanceof T.Mesh)) return;
		const materials = hit.object.material;
		const material = Array.isArray(materials) ? materials[hit.face?.materialIndex ?? 0] : materials;
		if (material) sound?.tap(hit.point, contactMaterial(material));
	}
	function cancelPickup() {
		if (!pendingPickup) return false;
		pendingPickup.book.userData.closeRegister();
		pendingPickup = undefined;
		return true;
	}
	function readSelection(obj: T.Object3D, controller: T.Object3D | null, time: number) {
		if (obj.userData.canRead && !obj.userData.canRead()) return;
		const open = () => {
			if (pendingRead?.open !== open) return;
			pendingRead = undefined;
			if (reading.isReading || (obj.userData.canRead && !obj.userData.canRead())) return;
			if (!obj.userData.openRegister) { openItem(obj, controller, viewer); return; }
			const request = { book: obj };
			pendingPickup = request;
			void obj.userData.openRegister().then((loaded: boolean) => {
				if (pendingPickup !== request) return;
				pendingPickup = undefined;
				if (loaded && obj.userData.canRead()) openItem(obj, controller?.visible ? controller : null, viewer);
			});
		};
		// Reserve the selection until earlier travel has placed the viewer.
		// The selected register still checks its live access when it opens.
		pendingRead = {time: frameTime(time), open};
		if (desktop) {
			desktop.releaseForReading(time);
			desktop.interactAt(time, open);
		}
		else if (!doorway && !destination) open();
	}
	function putDownBook() {
		if (handset) {
			handset.putDown();
			return true;
		}
		if (cancelPickup()) return true;
		if (!pendingRead) return reading.putDownBook();
		pendingRead = undefined;
		return true;
	}
	function pressSwitch(obj: T.Object3D, time: number) {
		sound?.switchSound(obj.getWorldPosition(contact), false);
		obj.userData.pressSwitch(time);
	}
	function pick(
		controller: T.Object3D | null = null,
		selectedHit: T.Intersection | null = null,
		time = performance.now(),
		pageTurn?: 1 | -1
	) {
		if (readReserved(time) || (session && !viewerAvailable)) return;
		if (bath) {
			const hit = ray.intersectObjects(bath.scene.children,true).find(({object}) =>
				object instanceof T.Mesh && visible(object));
			if (!hit) return;
			if (hit.object.userData.action === 'study') {
				if (session) enterDoorway();
				else desktop?.placeAt(time,enterDoorway);
			} else if (hit.object === bath.floor || hit.object.userData.action === 'mat') walk(hit.point,time,false);
			else {
				hit.object.userData.useFitting?.();
				tapSolid(hit);
			}
			return;
		}
		if (letter?.active) { letter.pick(ray); return; }
		if (handset) {
			remote.updateWorldMatrix(true, true);
			ray.layers.set(visitorLayer);
			const hit = ray.intersectObjects(remote.children, false)[0];
			ray.layers.set(0);
			if (handset.ready && hit?.object.userData.pressSwitch) pressSwitch(hit.object, time);
			else if (!hit) putDownBook();
			return;
		}
		const hit = selectedHit ?? (reading.isReading
			? paperAtRay()
			: ray.intersectObjects(targets.filter(availableTarget), false)[0]);
		if (pendingPickup && pendingPickup.book === hit?.object && pendingPickup.book.userData.canRead()) return;
		cancelPickup();
		if (!reading.isReading) {
			// Prevent reaching through a desk or a shelf to an object on the far side.
			const solidHit = firstSolidHit(ray, scene, rig, held, floorTarget);
			const blocked =
				hit && blockedBySolid(hit, solidHit);
			if (hit && !blocked && hit.object.parent === remote) {
				desktop?.releaseForReading(time);
				const hand = controller && session && [...session.inputSources].filter(source =>
					source.targetRayMode === 'tracked-pointer').length > 1 ? controller : undefined;
				handset = holdHeatPumpRemote(remote, camera, stage, session ? { viewer, rig, hand } : undefined);
				return;
			}
			if (hit && !blocked && hit.object.userData.writeLetter && letter) {
				desktop?.releaseForReading(time);
				letter.open(viewer);
				return;
			}
			if (hit && !blocked && hit.object.userData.useFitting) {
				if (hit.object.userData.useFitting(hit.point) !== true) tapSolid(solidHit);
				return;
			}
			if (hit && !blocked && hit.object.userData.toggleCurtain) {
				hit.object.userData.toggleCurtain();
				sound?.tap(hit.point, 'drapery');
				return;
			}
			if (hit && !blocked && hit.object.userData.toggleCabinet) {
				if (hit.object.userData.toggleCabinet()) sound?.switchSound(hit.point, false);
				else sound?.lockedDrawer(hit.point);
				return;
			}
			const drawer = hit && drawers[hit.object.userData.drawer];
			if (hit && drawer && !blocked && moveDrawer(hit, !drawer.open, time) === 'locked')
				return;
			if (hit?.object !== floorTarget || blocked) tapSolid(solidHit);
			if (hit && (hit.object === floorTarget || hit.object === ground)) {
				if (!blocked || exploring()) walk(hit.point, time, Boolean(blocked) || hit.object === ground);
				return;
			}
			if (blocked) return;
		}
		if (reading.isReading) {
			if (pageTurn) reading.turnPage(pageTurn);
			else if (hit?.uv) reading.readSpread(hit.uv.x, hit.uv.y);
			else if (!hit) reading.putDownBook(ray);
			return;
		}
		if (!hit) return;
		const obj = hit.object,
			data = obj.userData;
		if (data.openRegister) {
			readSelection(obj, controller, time);
			return;
		}
		if (data.toggleSash) {
			data.toggleSash();
			return;
		}
		if (data.chartDrawer) {
			data.chartDrawer.open = !data.chartDrawer.open;
			return;
		}
		if (data.drawer !== undefined) return;
		if (data.year || data.title) {
			readSelection(obj, controller, time);
			return;
		}
		if (data.action === 'sit') {
			const { x, z, angle, lookAt } = data.seat;
			const seat = seats.find(seat => blocksFootprint(seat, x, z));
			if (session) {
				destination = {x, z, elevation: -0.43, yaw: angle, footfall: false, seat};
			} else desktop?.placeAt(time, () => {
				placementRevision++;
				occupiedSeat = seat;
				desktop?.stand();
				camera.position.set(x, 1.21, z);
				camera.lookAt(lookAt);
			});
			return;
		}
		if (data.action === 'upstairs' && upstairs) {
			const enter = () => {
				bath = upstairs();
				bath.scene.add(rig);
				occupiedSeat = undefined;
				placementRevision++;
				if (session) {
					destination = {...bathroomEntry,footfall:true};
				} else {
					desktop?.stand();
					const {x,z,yaw,elevation} = bathroomEntry;
					camera.position.set(x,1.61+elevation,z);
					camera.rotation.set(-0.17,yaw,0,'YXZ');
					stepAt(x,z);
				}
			};
			if (session) enter();
			else desktop?.placeAt(time,enter);
			return;
		}
		if (data.action === 'leave') {
			if (session) session.end();
			else leave();
			return;
		}
		if (data.pressSwitch) {
			pressSwitch(obj, time);
			return;
		}

		if (data.action === 'globe') {
			terrestrial.spin(Math.PI / 9);
			return;
		}

		if (data.action === 'bureau-light') {
			sound?.switchSound(obj.getWorldPosition(contact), false);
			bureauLight.switchBureau();
			return;
		}
		if (data.action === 'lamp') {
			lighting.pullChain(obj.getWorldPosition(contact));
			return;
		}
	}
	const pointerEvents = new AbortController();
	let desktop: ReturnType<typeof desktopWalk> | undefined;
	let observer: ResizeObserver | undefined;
	async function connect(close: () => void) {
		desk.instruments.passageChanges.addEventListener('change', passageChanged);
		desk.instruments.passageChanges.addEventListener('revoke', passageChanged);
		if (session) {
			renderer.xr.enabled = true;
			let space: XRReferenceSpaceType = 'local-floor';
			try {
				await session.requestReferenceSpace(space);
			} catch {
				space = 'local';
			}
			rigHeight = space === 'local' ? 1.6 : 0;
			renderer.xr.setReferenceSpaceType(space);
			enterDoorway();
			for (let i = 0; i < 2; i++) {
				const hand = renderer.xr.getController(i);
				rig.add(hand);
				const pointer = new T.Line(
					new T.BufferGeometry().setFromPoints([
						new T.Vector3(),
						new T.Vector3(0, 0, -4),
					]),
					new T.LineBasicMaterial({
						color: 0xf4dba4,
						transparent: true,
						opacity: 0.65,
					})
				);
				hand.add(pointer);
				let touch: ReturnType<typeof paperAtRay>,
					mechanism: ReturnType<typeof mechanismAtRay>;
				hand.addEventListener('selectstart', () => {
					sound?.unlock();
					ray.setFromXRController(hand);
					touch = paperAtRay();
					mechanism = mechanismAtRay();
				});
				hand.addEventListener('select', () => {
					ray.setFromXRController(hand);
					if (!dragLeaf(touch, hand)) pick(hand, mechanism);
					touch = undefined;
					mechanism = null;
				});
				hand.addEventListener('disconnected', () => {
					if (handset?.hand === hand) putDownBook();
				});
				hand.addEventListener('squeeze', () => {
					if (!putDownBook()) {
						ray.setFromXRController(hand);
						pick(hand);
					}
				});
			}
			session.addEventListener('visibilitychange', resetTracking);
			session.addEventListener('end', close, { once: true });
			await renderer.xr.setSession(session);
		} else {
			stage.append(renderer.domElement);
			enterDoorway();
			const resize = () => {
				const w = stage.clientWidth,
					h = stage.clientHeight;
				renderer.setSize(w, h, false);
				camera.aspect = w / h;
				camera.updateProjectionMatrix();
				handset?.fit();
				letter?.resize();
			};
			observer = new ResizeObserver(resize);
			observer.observe(stage);
			resize();
			const el = renderer.domElement;
			const centre = new T.Vector2();
			el.setAttribute('aria-label', stage.closest('dialog')?.getAttribute('aria-label') ?? 'Reading room');
			el.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight ArrowUp ArrowDown Enter');
			let writing: {pointer: number; gesture: ReturnType<NonNullable<typeof letter>['beginPointer']>} | undefined;
			let globeDrag: {pointer: number; lastX: number; lastY: number; offsetX: number; offsetY: number; moved: boolean} | undefined;
			function moveGlobe(dx: number, dy: number) {
				if (!globeDrag || letter?.active) return;
				globeDrag.offsetX += dx;
				globeDrag.offsetY += dy;
				if (!globeDrag.moved && Math.hypot(globeDrag.offsetX, globeDrag.offsetY) <= 3) return;
				terrestrial.spin((globeDrag.moved ? dx : globeDrag.offsetX) * 0.012);
				globeDrag.moved = true;
			}
			const cancelGlobe = () => { globeDrag = undefined; };
			for (const [target, event] of [[document, 'pointerlockchange'], [window, 'blur']] as const)
				target.addEventListener(event, cancelGlobe, {signal: pointerEvents.signal});
			el.addEventListener('lostpointercapture', e => {
				if (e.pointerId === globeDrag?.pointer) cancelGlobe();
				if (e.pointerId === writing?.pointer) writing = undefined;
			}, {signal: pointerEvents.signal});
			desktop = desktopWalk(
				el,
				camera,
				time => !!handset || reading.isReading || !!pendingPickup || !!letter?.active || (time !== undefined && readReserved(time)),
				canStand,
				(x, z) => {
					if (occupiedSeat && !blocksFootprint(occupiedSeat, x, z)) occupiedSeat = undefined;
					if (bath) return bathroomEntry.elevation;
					return walkingGrounds && !inHouse(x, z) ? surfaceAt(x, z).height : 0;
				},
				stepAt,
				(key, repeating) => handset ? handset.key(key, button => pressSwitch(button, performance.now())) :
					!letter?.active && reading.readKey(key, repeating),
				time => { desktop!.aim(ray, centre, time); pick(null, null, time); },
				event => {
					if (!globeDrag) return false;
					if (!(event.buttons & 1)) { cancelGlobe(); return false; }
					moveGlobe(event.movementX, event.movementY);
					return true;
				},
				() => handset ? stage.dataset.remoteHelp : stage.dataset.readingHelp
			);
			letter?.onShortcut(() => {
				if (bath) return;
				putDownBook();
				desktop?.releaseForReading(performance.now());
				letter.open(viewer);
			});
			let start: {
				x: number;
				y: number;
				lastX: number;
				lastY: number;
				panned: boolean;
				turn: ReturnType<ReturnType<typeof desktopWalk>['beginDrag']>;
				leaf: ReturnType<typeof paperAtRay>;
				mechanism: ReturnType<typeof mechanismAtRay>;
			} | null = null;
			function aim(e: PointerEvent) {
				const r = el.getBoundingClientRect();
				desktop?.aim(ray,
					new T.Vector2(
						((e.clientX - r.left) / r.width) * 2 - 1,
						1 - ((e.clientY - r.top) / r.height) * 2
					), e.timeStamp
				);
			}
			el.onpointerdown = e => {
				if (e.pointerType === 'touch' && !e.isPrimary && (reading.isReading || handset)) {
					start = null;
					if (handset) handset.fitWhole();
					else reading.readKey('-');
					return;
				}
				if (letter?.active) {
					e.preventDefault();
					if (e.button === 0 && !writing) {
						aim(e);
						writing = {pointer: e.pointerId, gesture: letter.beginPointer(ray, e.shiftKey)};
						el.setPointerCapture(e.pointerId);
					}
					return;
				}
				if (globeDrag) return;
				sound?.unlock();
				if (e.pointerType === 'mouse' && e.button === 2) {
					desktop?.capture();
					return;
				}
				const mode = desktop?.pointerMode();
				if (mode === 'releasing') return;
				if (mode === 'look') desktop!.aim(ray, centre, e.timeStamp);
				else aim(e);
				const mechanism = mechanismAtRay(e.timeStamp);
				if (e.button === 0 && !pendingPickup && mechanism?.object.userData.action === 'globe' &&
					!blockedBySolid(mechanism, firstSolidHit(ray, scene, rig, held, floorTarget))) {
					start = null;
					globeDrag = {pointer: e.pointerId, lastX: e.clientX, lastY: e.clientY, offsetX: 0, offsetY: 0, moved: false};
					if (mode !== 'look') el.setPointerCapture(e.pointerId);
					return;
				}
				if (mode === 'look') {
					if (e.button === 0) pick(null, null, e.timeStamp);
					return;
				}
				start = {
					x: e.clientX,
					y: e.clientY,
					lastX: e.clientX,
					lastY: e.clientY,
					panned: false,
					turn: desktop!.beginDrag(e.timeStamp),
					leaf: paperAtRay(),
					mechanism,
				};
				el.setPointerCapture(e.pointerId);
			};
			el.onpointermove = e => {
				if (writing && writing.pointer === e.pointerId && letter?.active) {
					aim(e);
					writing.gesture?.move?.(ray);
				}
				if (writing || letter?.active || readReserved(e.timeStamp)) return;
				if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6 &&
					(handset?.pan(e.clientX - start.lastX, e.clientY - start.lastY) ||
						(reading.isReading && reading.panBook(e.clientX - start.lastX, e.clientY - start.lastY)))) {
					start.panned = true;
					start.lastX = e.clientX;
					start.lastY = e.clientY;
					return;
				}
				if (globeDrag) {
					if (globeDrag.pointer === e.pointerId && desktop?.pointerMode() === 'free') {
						moveGlobe(e.clientX - globeDrag.lastX, e.clientY - globeDrag.lastY);
						globeDrag.lastX = e.clientX;
						globeDrag.lastY = e.clientY;
					}
					return;
				}
				if (
					!start ||
					handset ||
					reading.isReading ||
					start.leaf ||
					start.mechanism
				)
					return;
				start.turn(e.timeStamp, (start.y - start.lastY) * 0.004, (start.y - e.clientY) * 0.004, (start.lastX - e.clientX) * 0.004);
				start.lastX = e.clientX;
				start.lastY = e.clientY;
			};
			el.onpointercancel = e => {
				if (writing?.pointer === e.pointerId) writing = undefined;
				if (globeDrag?.pointer === e.pointerId) cancelGlobe();
				start = null;
			};
			el.onpointerup = e => {
				if (writing) {
					if (e.pointerId !== writing.pointer) return;
					const {gesture} = writing;
					writing = undefined;
					if (letter?.active && gesture) { aim(e); gesture.release(ray); }
					return;
				}
				if (globeDrag) {
					if (globeDrag.pointer !== e.pointerId) return;
					if (desktop?.pointerMode() === 'free') moveGlobe(e.clientX - globeDrag.lastX, e.clientY - globeDrag.lastY);
					if (!globeDrag.moved) {
						if (desktop?.pointerMode() === 'look') desktop.aim(ray, centre, e.timeStamp);
						else aim(e);
						const target = mechanismAtRay(e.timeStamp);
						if (target?.object.userData.action === 'globe') pick(null, target, e.timeStamp);
					}
					cancelGlobe();
					return;
				}
				if (!start) return;
				if (start.panned || readReserved(e.timeStamp)) { start = null; return; }
				const drag = Math.hypot(
					e.clientX - start.x,
					e.clientY - start.y
				);
				const { leaf: touch, mechanism } = start,
					dy = e.clientY - start.y;
				start = null;
				aim(e);
				if (drag > 6) {
					if (handset || letter?.active) return;
					if (mechanism) {
						const data = mechanism.object.userData;
						if (data.chartDrawer) data.chartDrawer.open = dy > 0;
						else if (data.drawer !== undefined)
							moveDrawer(mechanism, dy > 0, e.timeStamp);
						else if (data.action === 'lamp' && dy > 0)
							pick(null, mechanism);
					} else dragLeaf(touch);
					return;
				}
				pick(null, null, e.timeStamp);
			};
		}
	}
	return {
		connect, putDownBook,
		get bathroom() { return bath; },
		get bookInUse() { return !!handset || !!pendingRead || !!pendingPickup || reading.isReading; },
		get viewer() { return !session || viewerAvailable ? viewer : undefined; },
		trackSteps,
		advance(dt: number, elapsed: number, timestampMs: number) {
			if (handset?.advance(elapsed)) handset = undefined;
			desktop?.advance(dt, elapsed, timestampMs);
			const last = passage.findLastIndex(change => change.time <= timestampMs);
			if (last >= 0) passage.splice(0, last + 1);
		},
		disconnect() {
			handset?.close();
			handset = undefined;
			pointerEvents.abort();
			cancelPickup();
			desk.instruments.passageChanges.removeEventListener('change', passageChanged);
			desk.instruments.passageChanges.removeEventListener('revoke', passageChanged);
			pendingRead = undefined;
			session?.removeEventListener('visibilitychange', resetTracking);
			observeSpace(null);
			observer?.disconnect();
			desktop?.disconnect();
		},
	};
}
