import { desktopWalk } from './desktop-walk.js';
import type { buildBureauLight } from './bureau-light.js';
import type { buildReadingLights } from './reading-lights.js';
import type { placeChairs } from './chairs.js';
import type { buildTerrestrialGlobe } from './globe.js';
import type { buildWritingDesk } from './writing-desk.js';
import type { buildBookcase } from './bookcase.js';
import type { createBookHandling } from './book-handling.js';
import type { StudyAudio } from './room-audio.js';
import { floorMaterialAt, shell, type StudyWindow } from './room-dimensions.js';
import { contactMaterial } from './contact-material.js';
import { firstSolidHit } from './room-raycast.js';
import * as T from 'three';

import { gardenHeight } from './garden.js';

export function createRoomControls({
	ground,
	scene,
	session,
	renderer,
	rig,
	camera,
	stage,
	sound,
	targets,
	floorTarget,
	reading,
	bookcase,
	desk,
	basket,
	terrestrial,
	seats,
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
	ground: T.Object3D;
	leave: () => void;
	reading: ReturnType<typeof createBookHandling>;
	bookcase: ReturnType<typeof buildBookcase>;
	desk: ReturnType<typeof buildWritingDesk>;
	basket: T.Object3D;
	terrestrial: ReturnType<typeof buildTerrestrialGlobe>;
	seats: ReturnType<typeof placeChairs>;
	lighting: ReturnType<typeof buildReadingLights>;
	bureauLight: ReturnType<typeof buildBureauLight>;
}) {
	const { bookcaseBounds } = bookcase;
	const { drawers } = desk;
	const contact = new T.Vector3();
	let rigHeight = 0;
	let inGarden = false;
	function enterDoorway() {
		inGarden = false;
		const eye = [-1.25, 1.65, shell.north - 0.70] as const,
			at = [0.1, 1.35, -1.49] as const;
		if (session) {
			rig.position.set(eye[0], rigHeight, eye[2]);
			rig.rotation.y = Math.atan2(eye[0] - at[0], eye[2] - at[2]);
		} else {
			camera.position.fromArray(eye);
			camera.rotation.order = 'YXZ';
			camera.lookAt(...at);
		}
	}
	const { held, spread, openItem, shelve } = reading;
	const ray = new T.Raycaster();
	const localHead = new T.Vector3();
	const lastStep = new T.Vector2();
	let tracking = false;
	function stepAt(x: number, z: number) {
		if (
			x < shell.east ||
			x > shell.west ||
			z < shell.south ||
			z > shell.north
		)
			return;
		sound?.step({ x, y: 0.012, z }, floorMaterialAt(x, z));
	}
	function trackSteps(frame: XRFrame) {
		const space = renderer.xr.getReferenceSpace();
		const pose = space && frame.getViewerPose(space);
		if (!pose || session?.visibilityState !== 'visible') {
			tracking = false;
			return;
		}
		const { x, y, z } = pose.transform.position;
		localHead.set(x, y, z);
		if (tracking && Math.hypot(x - lastStep.x, z - lastStep.y) < 0.62)
			return;
		lastStep.set(x, z);
		if (tracking) {
			const foot = rig.localToWorld(contact.copy(localHead));
			stepAt(foot.x, foot.z);
		}
		tracking = true;
	}
	function southLimit(x: number) {
		return x > bookcaseBounds.min.x - 0.45 &&
			x < bookcaseBounds.max.x + 0.45
			? bookcaseBounds.max.z + 0.75
			: shell.south + 0.68;
	}
	function occupied(x: number, z: number, walking = false) {
		return (
			Math.hypot(x - basket.position.x, z - basket.position.z) < 0.31 ||
			(Math.abs(x) < 1.45 && z > -1.38 && z < -0.12) ||
			(x > shell.west - 0.98 && z > -0.4 && z < 1.95) ||
			seats.some(seat => {
				const inside = (px: number, pz: number) =>
					Math.abs(px - seat.x) < seat.halfX &&
					Math.abs(pz - seat.z) < seat.halfZ;
				// Allow someone sitting in this chair to stand up and step away.
				return (
					inside(x, z) &&
					!(walking && inside(camera.position.x, camera.position.z))
				);
			})
		);
	}
	const exploring = () => desk.instruments.travel.value === 'Grounds';
	let wasExploring = false;
	const inHouse = (x: number, z: number) =>
		x > shell.east - 0.07 && x < shell.west + 0.07 && z >= shell.south - 0.07 && z <= shell.north + 0.07;
	function withinGrounds(x: number, z: number) {
		return inHouse(x, z) || (Math.abs(x) <= 72 && z <= 0 && z >= -75);
	}
	// Keep ordinary garden walks on the forecourt, clear of the entrance wing.
	function inForecourt(x: number, z: number) {
		const southLawn = x >= -2.45 && x <= 8 && z >= -12.5 && z <= shell.south - 0.5;
		const sideLawn = x >= shell.west + 0.5 && x <= 8 && z >= -12.5 && z <= 3.5;
		return southLawn || sideLawn;
	}
	function canStand(x: number, z: number) {
		if (exploring()) return withinGrounds(x, z);
		if (inGarden) return inForecourt(x, z);
		return (
			x >= shell.east + 0.24 && x <= shell.west - 0.24 &&
			z >= southLimit(x) &&
			z <= shell.north - 0.24 &&
			!occupied(x, z, true)
		);
	}
	function walk(point: T.Vector3) {
		const free = exploring();
		if (inGarden && !free) {
			if (inForecourt(point.x, point.z))
				placeViewer(point.x, point.z, gardenHeight(point.x, point.z));
			return;
		}
		if (free && !withinGrounds(point.x, point.z)) return;
		const x = free ? point.x : T.MathUtils.clamp(point.x, shell.east + 0.24, shell.west - 0.24);
		const z = free
			? point.z
			: T.MathUtils.clamp(point.z, southLimit(x), shell.north - 0.24);
		if (!free && occupied(x, z)) return;
		const elevation = free && !inHouse(x, z) ? gardenHeight(x, z) : 0;
		placeViewer(x, z, elevation);
	}
	function placeViewer(x: number, z: number, elevation: number) {
		const old = session
			? rig.localToWorld(contact.copy(localHead))
			: camera.position;
		const moved = Math.hypot(old.x - x, old.z - z) > 0.025;
		if (session) {
			// Place the tracked viewer, including their offset from the XR origin, at the destination.
			rig.position.set(
				rig.position.x + x - old.x,
				rigHeight + elevation,
				rig.position.z + z - old.z
			);
			tracking = false;
		} else camera.position.set(x, 1.61 + elevation, z);
		if (moved) stepAt(x, z);
	}
	function availableTarget(obj: T.Object3D) {
		if (obj === spread || (obj === ground && !exploring() && !inGarden)) return false;
		if (inGarden && !exploring() && obj !== ground &&
			!obj.userData.toggleSash && obj.userData.action !== 'window-passage') return false;
		for (let p: T.Object3D | null = obj; p; p = p.parent)
			if (!p.visible) return false;
		return true;
	}
	function mechanismAtRay() {
		if (reading.isReading) return null;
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
		return reading.isReading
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
			pick(controller, from);
			return true;
		}
		return false;
	}
	function moveDrawer(hit: T.Intersection, open: boolean) {
		const result = desk.setDrawerOpen(hit.object.userData.drawer, open);
		if (result === 'locked') sound?.lockedDrawer(hit.point);
		return result;
	}
	function pick(
		controller: T.Object3D | null = null,
		selectedHit: T.Intersection | null = null
	) {
		const hit =
			selectedHit ||
			ray.intersectObjects(
				reading.isReading ? [spread] : targets.filter(availableTarget),
				false
			)[0];
		if (!reading.isReading) {
			// Prevent reaching through a desk or a shelf to an object on the far side.
			const solidHit = firstSolidHit(ray, scene, rig, held, floorTarget);
			const blocked =
				solidHit && hit && solidHit.distance + 0.018 < hit.distance;
			if (hit && !blocked && hit.object.userData.toggleCabinet) {
				if (hit.object.userData.toggleCabinet()) sound?.switchSound(hit.point, false);
				else sound?.lockedDrawer(hit.point);
				return;
			}
			const drawer = hit && drawers[hit.object.userData.drawer];
			if (hit && drawer && !blocked && moveDrawer(hit, !drawer.open) === 'locked')
				return;
			if (
				solidHit?.object instanceof T.Mesh &&
				(hit?.object !== floorTarget || blocked) &&
				(blocked || hit?.object.userData.action !== 'window-passage')
			) {
				const materials = solidHit.object.material;
				const material = Array.isArray(materials)
					? materials[solidHit.face?.materialIndex ?? 0]
					: materials;
				if (material)
					sound?.tap(solidHit.point, contactMaterial(material));
			}
			if (
				blocked &&
				!(
					exploring() &&
					(hit.object === ground || hit.object === floorTarget)
				)
			)
				return;
		}
		if (!hit) return;
		if (reading.isReading) {
			if (!hit.uv) return;
			reading.readSpread(hit.uv.x, hit.uv.y);
			return;
		}
		const obj = hit.object,
			data = obj.userData;
		if (data.useFitting) {
			data.useFitting();
			return;
		}
		if (data.openRegister) {
			if (data.openRegister()) {
				desktop?.release();
				openItem(obj, controller);
			}
			return;
		}
		if (data.action === 'window-passage') {
			const eye = session ? rig.localToWorld(contact.copy(localHead)) : camera.position;
			const window: StudyWindow = data.window;
			const nx = Math.sin(window.yaw), nz = Math.cos(window.yaw);
			inGarden = (eye.x - window.x) * nx + (eye.z - window.z) * nz > 0;
			// Land opposite the selected light. The middle of a four-light
			// window is a stone mullion and can block the return sightline.
			const gap = obj.getWorldPosition(contact);
			const step = inGarden ? -1.55 : 1.05;
			const x = window.wall === 'south' ? gap.x : window.x + nx * step;
			const z = window.wall === 'west' ? gap.z : window.z + nz * step;
			placeViewer(x, z, inGarden ? gardenHeight(x, z) : 0);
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
		if (obj === floorTarget || obj === ground) {
			walk(hit.point);
			return;
		}
		if (data.drawer !== undefined) return;
		if (data.year || data.title) {
			desktop?.release();
			openItem(obj, controller);
			return;
		}
		if (data.action === 'sit') {
			const { x, z, angle, lookAt } = data.seat;
			if (session) {
				tracking = false;
				rig.position.set(x, rigHeight - 0.43, z);
				rig.rotation.y = angle;
			} else {
				camera.position.set(x, 1.21, z);
				camera.lookAt(lookAt);
			}
			return;
		}
		if (data.action === 'leave') {
			if (session) session.end();
			else leave();
			return;
		}
		if (data.pressSwitch) {
			sound?.switchSound(obj.getWorldPosition(contact), false);
			data.pressSwitch();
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
	let desktop: ReturnType<typeof desktopWalk> | undefined;
	let observer: ResizeObserver | undefined;
	async function connect(close: () => void) {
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
				hand.addEventListener('squeeze', () => {
					if (reading.isReading) shelve();
					else {
						ray.setFromXRController(hand);
						pick(hand);
					}
				});
			}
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
			};
			observer = new ResizeObserver(resize);
			observer.observe(stage);
			resize();
			const el = renderer.domElement;
			desktop = desktopWalk(
				el,
				camera,
				() => reading.isReading,
				canStand,
				stepAt,
				leave
			);
			const centre = new T.Vector2();
			let start: {
				x: number;
				y: number;
				yaw: number;
				pitch: number;
				lastX?: number;
				leaf: ReturnType<typeof paperAtRay>;
				mechanism: ReturnType<typeof mechanismAtRay>;
			} | null = null;
			function aim(e: PointerEvent) {
				const r = el.getBoundingClientRect();
				ray.setFromCamera(
					new T.Vector2(
						((e.clientX - r.left) / r.width) * 2 - 1,
						1 - ((e.clientY - r.top) / r.height) * 2
					),
					camera
				);
			}
			el.onpointerdown = e => {
				sound?.unlock();
				if (e.pointerType === 'mouse' && e.button === 2) {
					desktop?.capture();
					return;
				}
				if (desktop?.locked()) {
					if (e.button === 0) {
						ray.setFromCamera(centre, camera);
						pick();
					}
					return;
				}
				aim(e);
				start = {
					x: e.clientX,
					y: e.clientY,
					yaw: camera.rotation.y,
					pitch: camera.rotation.x,
					leaf: paperAtRay(),
					mechanism: mechanismAtRay(),
				};
				el.setPointerCapture(e.pointerId);
			};
			el.onpointermove = e => {
				if (start?.mechanism?.object.userData.action === 'globe') {
					const dx = e.clientX - (start.lastX ?? start.x);
					terrestrial.spin(dx * 0.012);
					start.lastX = e.clientX;
					return;
				}
				if (
					!start ||
					reading.isReading ||
					start.leaf ||
					start.mechanism
				)
					return;
				const yaw = start.yaw - (e.clientX - start.x) * 0.004;
				const pitch = T.MathUtils.clamp(
					start.pitch - (e.clientY - start.y) * 0.004,
					-1.49,
					1.49
				);
				camera.rotation.set(pitch, yaw, 0, 'YXZ');
			};
			el.onpointercancel = () => {
				start = null;
			};
			el.onpointerup = e => {
				if (!start) return;
				const drag = Math.hypot(
					e.clientX - start.x,
					e.clientY - start.y
				);
				const { leaf: touch, mechanism } = start,
					dy = e.clientY - start.y;
				start = null;
				aim(e);
				if (drag > 6) {
					if (mechanism) {
						const data = mechanism.object.userData;
						if (data.chartDrawer) data.chartDrawer.open = dy > 0;
						else if (data.drawer !== undefined)
							moveDrawer(mechanism, dy > 0);
						else if (data.action === 'lamp' && dy > 0)
							pick(null, mechanism);
					} else dragLeaf(touch);
					return;
				}
				const r = el.getBoundingClientRect();
				ray.setFromCamera(
					new T.Vector2(
						((e.clientX - r.left) / r.width) * 2 - 1,
						1 - ((e.clientY - r.top) / r.height) * 2
					),
					camera
				);
				pick();
			};
		}
	}
	return {
		connect,
		trackSteps,
		advance(dt: number) {
			const free = exploring();
			if (wasExploring && !free) enterDoorway();
			wasExploring = free;
			desktop?.advance(dt);
			if (
				(free || inGarden) &&
				!session &&
				!inHouse(camera.position.x, camera.position.z)
			)
				camera.position.y =
					1.61 + gardenHeight(camera.position.x, camera.position.z);
		},
		disconnect() {
			observer?.disconnect();
			desktop?.disconnect();
		},
	};
}
