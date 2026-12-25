import { createEndpaperPrinter } from './endpaper.js';
import { readingMotion, springReturn, springTravel } from './reading-motion.js';
import { layoutBook } from './reading-layout.js';
import { bodyTypePixels, lineHeight, type BookSpread } from './book-layout.js';
import { detailTypePixels, directoryTypePixels, printBookMatter, type PrintedLink } from './book-printing.js';
import type { StudyAudio } from './room-audio.js';
import { frameReadingSurface, readingFontPixels } from './reading-distance.js';
import { firstSolidHit } from './room-raycast.js';
import { carryItem, carrySeconds } from './held-item.js';
import { turningLeaf } from './page-turn.js';
import { type BoundBook, createReadingBinding } from './book-binding.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

function populated(opening: BookSpread, side: number) {
	if (opening.directory) return !!opening.directory[side]?.length;
	return opening.pages[side]?.some(line => line.trim().length > 0) ?? false;
}

export function createBookHandling(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	bookcaseBounds: T.Box3,
	session: XRSession | undefined,
	camera: T.PerspectiveCamera,
	sound: StudyAudio,
	rig: T.Object3D,
	floorTarget: T.Object3D,
	viewport: Pick<HTMLElement, 'clientHeight'>
) {
	const { scene, mat, surface } = workshop;
	const held = new T.Group();
	scene.add(held);
	held.visible = false;
	const sheet = surface(1536, 864, () => {}),
		heldPaper = mat(0xffffff, { map: sheet.texture });
	const spread = new T.Mesh(new T.PlaneGeometry(0.62, 0.35), mat(0xffffff));
	const binding = createReadingBinding(workshop, heldPaper);
	const openFormat = binding.format;
	// The hinged pages render the sheet. This plane keeps one UV space for input.
	spread.material.visible = false;
	held.add(openFormat);
	openFormat.add(spread);
	targets.push(spread);
	let source: BoundBook | null = null,
		spreads: BookSpread[] = [],
		spreadIndex = 0,
		leaf: ReturnType<typeof turningLeaf> | null = null,
		leafTime = 0,
		leafBent = false,
		leafDurationSeconds = 0;
	let screenFrame: ReturnType<typeof frameReadingSurface> | undefined;
	let framing: 'auto' | 'spread' | 'zoom' = 'auto';
	let focusPage = false;
	let preferRight = false;
	let screenCentreY = 0, screenClearance = 1, roomNear = camera.near;
	let screenHeight = 0, screenAspect = 0, printedType = detailTypePixels;
	let maxBodyPixels = 0;
	let framedOpening: BookSpread | undefined;
	const pan = new T.Vector2();
	const pendingSpreads: number[] = [];
	let waitingForNextSpread = false;
	const rapidLeafSeconds = 0.055;
	let lastTap = -Infinity;
	let referenceFolio: number | undefined;
	function referencedSpread() {
		return referenceFolio === undefined ? undefined : Math.floor(referenceFolio / 2);
	}
	let openRequested = false;
	type Phase = 'approach' | 'cover' | 'opening' | 'reading' | 'closing' | 'returning';
	let phase: Phase = 'reading',
		phaseStart = 0,
		returnRequested = false;
	let carry: ReturnType<typeof carryItem> | undefined;
	const spineRotation = new T.Quaternion().setFromAxisAngle(
		new T.Vector3(0, 1, 0),
		-Math.PI / 2
	);

	const endpapers = createEndpaperPrinter();
	const linkAreas: PrintedLink[] = [];
	let keyboardLinks: PrintedLink[] = [];
	let selectedLink = -1;
	let directory = -1;
	let layout = layoutBook([], bodyTypePixels);
	function displayType() {
		if (session) return bodyTypePixels;
		maxBodyPixels = readingFontPixels();
		if (camera.aspect < 1) return bodyTypePixels;
		// Reserve margins for the binding and the foreshortened far edge.
		// Limit line length on very large monitors.
		const pageHeight = Math.max(1, viewport.clientHeight * Math.min(0.78, camera.aspect * 0.48));
		return T.MathUtils.clamp(Math.ceil(maxBodyPixels * sheet.height / pageHeight), 16, bodyTypePixels);
	}
	function directorySize() {
		if (session || camera.aspect >= 1) return Math.min(directoryTypePixels, layout.runningType);
		// Keep the number column on screen alongside the label. Allow for
		// the binding margins and perspective at the top of a single page.
		const width = viewport.clientHeight * camera.aspect;
		return T.MathUtils.clamp(Math.ceil(maxBodyPixels * sheet.width / 2 * 1.2 / width), directoryTypePixels, 48);
	}
	function bindSpreads(next: BookSpread[]) {
		layout = layoutBook(next, displayType());
		spreads = layout.spreads;
		const heading = workshop.text('Index');
		const index = spreads.findIndex(s => s.directory && s.label === heading);
		directory = index < 0 ? spreads.findIndex(s => s.directory) : index;
	}
	function printHeld(restore?: string | number) {
		if (!source) return;
		binding.configure(source, spreadIndex, spreads.length);
		let smallestType = detailTypePixels;
		sheet.redraw(c => {
			linkAreas.length = 0;
			smallestType = drawSpread(c, spreadIndex, linkAreas) ?? detailTypePixels;
			const unique = new Map<string | number, PrintedLink>();
			for (const area of linkAreas) {
				if (area.shortcut) continue; // Home goes directly to the index.
				const address = area.folio ?? area.href;
				if (address !== undefined && !unique.has(address)) unique.set(address, area);
			}
			keyboardLinks = [...unique.values()];
			if (restore !== undefined) {
				selectedLink = keyboardLinks.findIndex(area => (area.folio ?? area.href) === restore);
				restore = undefined;
			}
			const selected = keyboardLinks[selectedLink];
			if (selected) {
				c.strokeStyle = '#234f79';
				c.lineWidth = 3;
				c.strokeRect(selected.x - 2, selected.y - 2, selected.width + 4, (selected.height ?? 42) + 4);
			}
		});
		if (smallestType !== printedType || framedOpening !== spreads[spreadIndex]) {
			printedType = smallestType;
			if (screenFrame) frameScreenBook();
		}
		source.userData.readRegisterPage?.(layout.original[spreadIndex]);
	}
	function drawSpread(
		c: CanvasRenderingContext2D,
		index: number,
		links?: typeof linkAreas
	) {
		if (!source) return;
		const entry = spreads[index];
		if (!entry) return;
		c.fillStyle = source.userData.letter ? '#f7edda' : '#f1e4c6';
		c.fillRect(0, 0, 1536, 864);
		const gradient = c.createLinearGradient(695, 0, 804, 0);
		gradient.addColorStop(0, '#0000');
		gradient.addColorStop(0.64, '#7f623950');
		gradient.addColorStop(1, '#0000');
		c.fillStyle = gradient;
		c.fillRect(695, 0, 109, 864);
		const type = drawContents(c, entry, index, links);
		if (directory >= 0 && directory !== index && !entry.endpaper) {
			const label = spreads[directory]!.label;
			c.save();
			c.font = 'italic 27px Georgia';
			c.fillStyle = '#685333';
			c.textAlign = 'center';
			for (const x of [168, 1368]) {
				c.fillText(label, x, 821, 120);
				c.fillRect(x - 48, 829, 96, 1);
				links?.push({ label, x: x - 68, y: 790, width: 136, folio: 2 * directory, shortcut: true });
			}
			c.restore();
		}
		return type;
	}
	function drawContents(c: CanvasRenderingContext2D, entry: BookSpread, index: number, links?: PrintedLink[]) {
		if (!source) return;
		const editionId: string = source.userData.edition.id;
		const matterType = printBookMatter(c, entry, index, () => endpapers.draw(c, editionId, index === spreads.length - 1), links, directorySize());
		if (matterType !== undefined) return matterType;
		if (entry.plate) c.drawImage(entry.plate(), 77, 128, 614, 614);
		if (entry.reference) {
			const { label, href } = entry.reference;
			c.fillStyle = '#514331';
			c.font = 'italic 25px Georgia';
			c.fillText(label, 826, 750);
			const width = c.measureText(label).width;
			c.fillRect(826, 755, width, 1);
			links?.push({ label, x: 826, y: 722, width, href });
		}
		for (let j = 0; j < entry.pages.length; j++) {
			if (!entry.pages[j]!.length) continue;
			const x = 58 + j * 768;
			c.fillStyle = '#756348';
			c.font = '24px Georgia';
			c.fillText(j ? entry.rightLabel ?? entry.label : entry.label, x, 62, 648);
			c.strokeStyle = '#b29e79';
			c.beginPath();
			c.moveTo(x, 83);
			c.lineTo(x + 645, 83);
			c.stroke();
			c.fillStyle = '#292b25';
			const typeSize = entry.typeSize ?? bodyTypePixels;
			const leading = lineHeight(typeSize);
			c.font = typeSize + 'px Georgia';
			entry.pages[j]!.forEach((line, i) => {
				const baseline = 152 + i * leading;
				c.fillText(line, x, baseline, 645);
				const link = entry.links?.find(link => link.page === j && link.line === i);
				if (link) {
					const width = Math.min(645, c.measureText(line).width);
					c.fillRect(x, baseline + 5, width, 1.5);
					links?.push({
						x,
						y: baseline - typeSize, height: leading,
						width,
						href: link.href,
						folio: link.folio,
						label: link.label,
					});
				}
			});
			if (entry.closingRule && !entry.pages[j + 1]?.length) {
				c.fillRect(x + 219, 152 + (entry.pages[j]!.length - 1) * leading + 26, 207, 2);
			}
			c.font = '23px Georgia';
			if (spreads.length > 1 && 2 * index + j > 0)
				c.fillText(String(2 * index + j), j ? x + 615 : x, 821);
		}
	}
	function finishLeaf() {
		leaf?.dispose();
		leaf = null;
	}
	function turnPaper(next: number, direction: number, now: number, rapid: boolean) {
		selectedLink = -1;
		const previous = spreadIndex;
		const before = (c: CanvasRenderingContext2D) => drawSpread(c, previous);
		const after = (c: CanvasRenderingContext2D) => drawSpread(c, next);
		leaf ??= turningLeaf(workshop, openFormat, sheet.width / 2, sheet.height, source?.userData.printLayer);
		leaf.print(before, after, direction);
		sheet.redraw(c => {
			before(c);
			c.save();
			c.beginPath();
			c.rect(direction > 0 ? sheet.width / 2 : 0, 0, sheet.width / 2, sheet.height);
			c.clip();
			after(c);
			c.restore();
		});
		spreadIndex = next;
		framedOpening = undefined;
		leafDurationSeconds = rapid ? rapidLeafSeconds : 0.53 + (Math.random() - 0.5) * 0.08;
		sound?.paper(openFormat.getWorldPosition(contact), leafDurationSeconds);
		leafTime = now;
		leafBent = false;
	}
	function returnItem() {
		if (!source) return;
		carry?.(0);
		carry = undefined;
		finishLeaf();
		source.visible = source.userData.body.visible = true;
		if (source.userData.closeRegister) {
			source.userData.closeRegister();
			sheet.redraw(() => {});
		}
		pendingSpreads.length = 0;
		waitingForNextSpread = false;
		linkAreas.length = 0;
		keyboardLinks = [];
		selectedLink = -1;
		referenceFolio = undefined;
		openRequested = false;
		lastTap = -Infinity;
		layout = layoutBook([], bodyTypePixels);
		spreads = layout.spreads;
		source = null;
		if (screenFrame) setNear(roomNear);
		motion.reset();
		screenFrame = undefined;
		framedOpening = undefined;
		held.visible = false;
		scene.attach(held);
	}
	function readable(book: T.Object3D) {
		return !!book.userData.edition && (!book.userData.canRead || book.userData.canRead());
	}
	function retainReadableBook() {
		if (!source) return false;
		if (readable(source)) return true;
		const book = source;
		returnItem();
		book.visible = book.userData.stocked?.() ?? false;
		return false;
	}
	// Check the whole spread, including the sightline to its edges. A centre ray
	// alone misses a shelf lip or lamp crossing the corner of a readable page.
	function readingClearance(
		eye: T.Object3D,
		center: T.Vector3,
		orientation: T.Quaternion,
		width: number,
		height: number
	) {
		const probe = new T.Raycaster(),
			origin = new T.Vector3(),
			offset = new T.Vector3();
		eye.getWorldPosition(origin);
		let fraction = 1;
		for (const u of [-0.5, 0, 0.5]) {
			for (const v of [-0.5, 0, 0.5]) {
				offset
					.set(u * width, v * height, 0)
					.applyQuaternion(orientation)
					.add(center)
					.sub(origin);
				const reach = offset.length();
				probe.set(origin, offset.normalize());
				probe.far = reach + 0.04;
				const shelf = probe.ray.intersectBox(bookcaseBounds, offset);
				const available = Math.min(
					firstSolidHit(probe, scene, rig, held, floorTarget)
						?.distance ?? Infinity,
					shelf ? origin.distanceTo(shelf) : Infinity
				);
				fraction = Math.min(fraction, (available - 0.04) / reach);
			}
		}
		return T.MathUtils.clamp(fraction, 0.1, 1);
	}
	const motion = readingMotion();
	const cameraOrigin = new T.Vector3();
	function applyPose() {
		if (!screenFrame) return;
		camera.getWorldPosition(cameraOrigin);
		camera.getWorldQuaternion(held.quaternion);
		const depth = motion.distance.value;
		held.position.set(motion.x.value * depth, motion.y.value * depth, -depth)
			.applyQuaternion(held.quaternion).add(cameraOrigin);
		held.rotateX(motion.pitch.value);
		held.scale.setScalar(motion.scale.value);
		const near = Math.min(roomNear, screenFrame.nearLimit * screenClearance);
		setNear(motion.moving ? Math.min(camera.near, near) : near);
	}
	function screenPose(dragging = false) {
		if (!screenFrame) return;
		// Keep pan in projected units so dragging tracks the pointer during zoom.
		motion.aim({
			x: pan.x / screenFrame.distance,
			y: (pan.y + screenCentreY) / screenFrame.distance,
			distance: screenFrame.distance * screenClearance,
			pitch: screenFrame.pitch,
			scale: screenFrame.scale * screenClearance,
		}, dragging);
		applyPose();
	}
	function alignOpening() {
		if (!screenFrame || !source) return;
		framedOpening = spreads[spreadIndex];
		if (!framedOpening || framedOpening.endpaper) {
			pan.set(0, 0);
			return;
		}
		const left = populated(framedOpening, 0), right = populated(framedOpening, 1);
		const { panX, panY, scale } = screenFrame;
		// When one page is wider than the display, expose its inner margin
		// at the start of a right-only opening, with the outer edge a drag away.
		const halfView = source.userData.edition.width * scale - panX;
		const rightPage = right && (!left || (referencedSpread() === spreadIndex
			? referenceFolio! % 2 === 1 : preferRight));
		pan.set(rightPage ? -Math.min(panX, halfView) : panX, -panY);
	}
	function setNear(near: number) {
		if (camera.near === near) return;
		camera.near = near;
		camera.updateProjectionMatrix();
	}
	function layoutOpening(book: BoundBook, opening: BookSpread | undefined) {
		const ed = book.userData.edition;
		const single = framing === 'auto' && screenAspect < 1 && !!opening &&
			!opening.titleLeaf && !opening.plate && (populated(opening, 0) || populated(opening, 1));
		const mode = single ? 'page' : framing === 'zoom' ? 'zoom' : 'fit';
		const runningType = opening?.directory ? directorySize() : layout.runningType;
		const type = mode === 'fit' || (single && !opening.diary) ? runningType : printedType;
		const frame = frameReadingSurface({
			width: 2 * ed.width, height: ed.height, typeHeight: ed.trimHeight * type / sheet.height, mode,
			maxTypePixels: screenAspect >= 1 ? maxBodyPixels : undefined,
			pitch: single ? -0.08 : -0.57, fov: camera.getEffectiveFOV(), aspect: camera.aspect, viewportHeight: screenHeight, near: roomNear,
		});
		return { frame, single: single && frame.panX > 0 };
	}
	function frameScreenBook() {
		if (!source) return;
		const ed = source.userData.edition;
		const resized = screenAspect !== camera.aspect || screenHeight !== viewport.clientHeight;
		screenHeight = Math.max(1, viewport.clientHeight);
		screenAspect = camera.aspect;
		const opening = layoutOpening(source, spreads[spreadIndex]);
		focusPage = opening.single;
		// Turning another leaf of the same size does not move the reader.
		// Avoid nine scene-wide raycasts on every turn.
		if (!resized && screenFrame && opening.frame.distance === screenFrame.distance &&
			opening.frame.pitch === screenFrame.pitch && opening.frame.panX === screenFrame.panX &&
			opening.frame.panY === screenFrame.panY && opening.frame.scale === screenFrame.scale) {
			alignOpening();
			screenPose();
			return;
		}
		screenFrame = opening.frame;
		// Probe the far face of the entire pan envelope once. Every pose during
		// a drag shares the resulting clearance and the same apparent type size.
		const { distance, scale, pitch, panX, panY } = screenFrame;
		const halfHeight = ed.height * scale / 2;
		const edgeDepth = halfHeight * Math.abs(Math.sin(pitch));
		// Centre the projected outline of the tilted spread. Its nearer foot
		// projects larger than its head. Probe the same shifted envelope.
		screenCentreY = framing === 'zoom' || focusPage ? 0 : -(halfHeight ** 2) * Math.sin(pitch) * Math.cos(pitch) / distance;
		const center = camera.localToWorld(new T.Vector3(0, screenCentreY, -distance - edgeDepth));
		screenClearance = readingClearance(camera, center, camera.getWorldQuaternion(new T.Quaternion()),
			2 * (ed.width * scale + panX), 2 * (halfHeight * Math.cos(pitch) + panY));
		alignOpening();
		screenPose();
	}
	function clearLink() {
		if (selectedLink < 0) return;
		selectedLink = -1;
		printHeld();
	}
	function panBook(dx: number, dy: number) {
		if (!retainReadableBook() || phase !== 'reading' || !screenFrame) return false;
		if (!(screenFrame.panX || screenFrame.panY)) return false;
		const unitsPerPixel = 2 * screenFrame.distance * Math.tan(T.MathUtils.degToRad(camera.getEffectiveFOV() / 2)) / screenHeight;
		const x = T.MathUtils.clamp(pan.x + dx * unitsPerPixel, -screenFrame.panX, screenFrame.panX);
		const y = T.MathUtils.clamp(pan.y - dy * unitsPerPixel, -screenFrame.panY, screenFrame.panY);
		// A sideways swipe can turn a leaf once that edge is in view.
		if (x === pan.x && (y === pan.y || Math.abs(dx) > Math.abs(dy))) return false;
		clearLink();
		pan.set(x, y);
		screenPose(true);
		return true;
	}
	function openItem(obj: T.Object3D, controller: T.Object3D | null, eye: T.Object3D = camera) {
		returnItem();
		if (!readable(obj)) return;
		framing = 'auto';
		preferRight = false;
		source = obj as BoundBook;
		handling(obj, false);
		const { body } = obj.userData;
		obj.visible = body.visible = false;
		bindSpreads(obj.userData.edition.spreads);
		openRequested = spreads.length === 1;
		endpapers.prepare(spreads.some(s => s.endpaper) ? obj.userData.edition.id : undefined);
		const cleared = obj.position.clone();
		if (obj.userData.shelved) {
			// The library screen carries trays facing in opposite directions.
			// carryItem interpolates in each tray's own coordinates.
			cleared.z = (obj.userData.shelfFront ?? bookcaseBounds.max.z) + obj.userData.edition.width / 2 + 0.02;
		} else cleared.y += 0.14;
		carry = carryItem(obj, held, cleared, obj.userData.spineOut ? spineRotation : undefined);
		const ed = obj.userData.edition;
		spreadIndex = 0;
		selectedLink = -1;
		held.visible = true;
		printHeld();
		held.scale.setScalar(1);
		const width = 2 * ed.width,
			height = ed.height;
		let inHand = false;
		if (controller && (session?.inputSources.length ?? 0) > 1) {
			controller.add(held);
			held.position.set(0, 0.075, -0.21);
			held.rotation.set(-0.6, 0, 0);
			inHand =
				readingClearance(
					eye,
					held.getWorldPosition(new T.Vector3()),
					held.getWorldQuaternion(new T.Quaternion()),
					width,
					height
				) === 1;
		}
		if (!session) {
			roomNear = camera.near;
			scene.add(held);
			pan.set(0, 0);
			frameScreenBook();
		} else if (!inHand) {
			scene.add(held);
			eye.getWorldQuaternion(held.quaternion);
			const origin = eye.getWorldPosition(new T.Vector3());
			const pitch = -0.48, distance = 0.48;
			held.position
				.set(0, -0.018, -distance)
				.applyQuaternion(held.quaternion)
				.add(origin);
			held.rotateX(pitch);
			const clearance = readingClearance(
				eye,
				held.position,
				held.quaternion,
				width,
				height
			);
			held.position.lerp(origin, 1 - clearance);
			held.scale.setScalar(clearance);
			// A world-locked XR book moves with virtual locomotion while
			// the reader can still lean and look around it.
			rig.attach(held);
		}
		openFormat.visible = false;
		binding.fold(0);
		spread.scale.x = 0.5;
		spread.position.x = 0.155;
		obj.visible = body.visible = true;
		returnRequested = false;
		phase = 'approach';
		phaseStart = performance.now();
	}
	function shelve() {
		if (!source) return;
		returnRequested = true;
		pendingSpreads.length = 0;
		referenceFolio = undefined;
		if (phase === 'cover') {
			openFormat.visible = false;
			source.visible = true;
			phase = 'returning';
			phaseStart = performance.now();
			return;
		}
		if (phase !== 'reading' || leaf) return;
		phase = 'closing';
		phaseStart = performance.now();
	}
	const contact = new T.Vector3();
	function handling(obj: T.Object3D, settingDown: boolean) {
		if (!sound) return;
		const { edition: ed } = obj.userData;
		obj.getWorldPosition(contact);
		sound.book(contact, ed.grams, settingDown);
	}
	function syncRegisterPages(now: number) {
		if (!source) return;
		const next: BookSpread[] = source.userData.edition.spreads;
		const resized = screenFrame && (camera.aspect !== screenAspect || Math.max(1, viewport.clientHeight) !== screenHeight);
		if (!resized && layout.source === next) return;
		const previous = layout;
		bindSpreads(next);
		// Keep the opening containing the old first character. Dynamically
		// printed chapters retain their first leaf even when the index grows.
		function relocate(index: number) {
			const anchor = previous.anchors[index];
			if (!anchor) return index;
			const retained = layout.anchors.findLastIndex(a =>
				a.section === anchor.section && a.offset <= anchor.offset);
			if (retained >= 0) return retained;
			// The key register can replace every object when adding index rows.
			const firstContent = (book: BookSpread[]) => book.findIndex(s => !s.endpaper && !s.titleLeaf && !s.directory);
			const first = firstContent(previous.spreads);
			return first >= 0 && index >= first ? index + firstContent(spreads) - first : index;
		}
		const shifted = relocate(spreadIndex) - spreadIndex;
		spreadIndex += shifted;
		for (let i = 0; i < pendingSpreads.length; i++) pendingSpreads[i] = pendingSpreads[i]! + shifted;
		const relocateFolio = (folio: number) => 2 * relocate(Math.floor(folio / 2)) + folio % 2;
		if (referenceFolio !== undefined) referenceFolio = relocateFolio(referenceFolio);
		const selected = keyboardLinks[selectedLink];
		const restore = selected?.folio === undefined ? selected?.href : relocateFolio(selected.folio);
		selectedLink = -1;
		spreadIndex = Math.min(spreadIndex, spreads.length - 1);
		// A background reprint can replace the page object without moving
		// the reader. Keep the current pan unless the type or viewport changes.
		framedOpening = !resized && framedOpening ? spreads[spreadIndex] : undefined;
		printHeld(restore);
		if (waitingForNextSpread && !returnRequested) {
			waitingForNextSpread = false;
			startNextLeaf(now, referenceFolio !== undefined || pendingSpreads.length > 1);
		}
	}
	function animate(now: number) {
		if (!retainReadableBook()) return;
		if (!leaf) syncRegisterPages(now);
		if (source) {
			const back = endpapers.advance();
			if (back !== undefined && !leaf && spreads[spreadIndex]?.endpaper &&
				back === (spreadIndex === spreads.length - 1)) printHeld();
		}
		if (source && phase !== 'reading' && phase !== 'cover') {
			const travel = phase === 'approach' || phase === 'returning';
			const t = motion.reducedMotion ? 1 : T.MathUtils.clamp(
				(now - phaseStart) / (travel ? carrySeconds * 1000 : 420),
				0,
				1
			);
			if (phase === 'approach') carry?.(t, springTravel);
			else if (phase === 'returning') carry?.(1 - t, springReturn);
			else {
				const openness = phase === 'opening' ? springTravel(t) : 1 - springTravel(t);
				binding.fold(openness);
				// Match the projected fore-edge as the left board swings open.
				const left = Math.min(0, 0.31 * Math.cos(Math.PI * openness));
				spread.scale.x = (0.31 - left) / 0.62;
				spread.position.x = (0.31 + left) / 2;
			}
			if (t === 1) {
				phaseStart = now;
				if (phase === 'approach') {
					source.visible = false;
					openFormat.visible = true;
					phase = 'cover';
					if (returnRequested) shelve();
					else if (openRequested) phase = 'opening';
				} else if (phase === 'opening') {
					phase = 'reading';
					if (returnRequested) shelve();
					else startNextLeaf(now, true);
				} else if (phase === 'closing') {
					phase = 'cover';
					if (returnRequested) shelve();
				} else {
					handling(source, true);
					returnItem();
				}
			}
		}
		if (leaf) {
			const t = motion.reducedMotion ? 1 : T.MathUtils.clamp(
				(now - leafTime) / (1000 * leafDurationSeconds),
				0,
				1
			);
			// Even a slow frame must show the lifted leaf before the next spread.
			if (!motion.reducedMotion && leafDurationSeconds === rapidLeafSeconds && t === 1 && !leafBent) {
				leaf.bend(0.5);
				leafBent = true;
				return;
			}
			leaf.bend(springTravel(t));
			if (t > 0) leafBent = true;
			if (t === 1) {
				syncRegisterPages(now);
				const riffleContinues = referenceFolio !== undefined && referencedSpread() !== spreadIndex;
				if (source && (pendingSpreads.length || riffleContinues)) {
					binding.configure(source, spreadIndex, spreads.length);
					source.userData.readRegisterPage?.(layout.original[spreadIndex]);
					if (startNextLeaf(now, true)) return;
				}
				finishLeaf();
				printHeld();
				if (returnRequested) shelve();
			}
		}
	}
	function startNextLeaf(now: number, rapid: boolean) {
		if (phase !== 'reading') return;
		const manual = pendingSpreads[0];
		const destination = manual ?? referencedSpread();
		if (destination === undefined) return;
		const direction = Math.sign(destination - spreadIndex);
		// A long index jump lifts a section at a time, then individual
		// leaves at the destination. Manual clicks always turn one leaf.
		const gap = Math.abs(destination - spreadIndex);
		const stride = manual === undefined && gap > 8 ? Math.ceil(gap / 2) : 1;
		let next = spreadIndex + direction * stride;
		// Reference jumps only need the destination, even on short hops.
		if (manual === undefined && (spreads[next]?.loading || spreads[destination]?.loading)) next = destination;
		if (!direction) return;
		if (next < 0 || next >= spreads.length || (direction > 0 && spreads[spreadIndex]?.loading)) {
			pendingSpreads.length = 0;
			referenceFolio = undefined;
			return;
		}
		if (spreads[next]?.loading === 'continuation') {
			source?.userData.readRegisterPage?.(layout.original[next]);
			waitingForNextSpread = true;
			return;
		}
		pendingSpreads.shift();
		turnPaper(next, direction, now, rapid);
		return true;
	}
	function turnPage(direction: number, repeating = false, successive = false) {
		if (!retainReadableBook() || returnRequested) return;
		const now = performance.now();
		if (phase === 'approach' && !openRequested) {
			openRequested = true;
			return;
		}
		if (phase === 'cover') {
			if (repeating) return;
			phase = 'opening';
			phaseStart = now;
			return;
		}
		if (phase !== 'reading' && phase !== 'opening' && phase !== 'approach') return;
		// A manual turn takes over from the leaf currently in flight.
		referenceFolio = undefined;
		if (waitingForNextSpread && direction < 0) {
			waitingForNextSpread = false;
			pendingSpreads.length = 0;
		}
		const previous = pendingSpreads.at(-1) ?? spreadIndex;
		const opening = spreads[previous];
		if (source && screenFrame && opening && populated(opening, 0) && populated(opening, 1) &&
			layoutOpening(source, opening).single) {
			const moving = leaf || pendingSpreads.length || phase !== 'reading';
			if (moving && repeating) return;
			const right = moving ? preferRight : pan.x < 0;
			if (right !== (direction > 0)) {
				preferRight = direction > 0;
				if (!moving) {
					clearLink();
					alignOpening();
					screenPose();
				}
				return;
			}
		}
		const next = previous + direction;
		if (direction > 0 && (waitingForNextSpread || spreads[previous]?.loading === 'continuation')) {
			if (!repeating) pendingSpreads.push(next);
			return;
		}
		if (direction > 0 && spreads[previous]?.loading) return;
		// Auto-repeat never accumulates a backlog or walks out of the binding.
		if (repeating && pendingSpreads.length) return;
		if ((next < 0 || next >= spreads.length) && (repeating || leaf || phase !== 'reading')) return;
		if (next < 0) {
			phase = 'closing';
			phaseStart = performance.now();
			return;
		}
		if (next >= spreads.length) {
			shelve();
			return;
		}
		preferRight = direction < 0;
		pendingSpreads.push(next);
		if (leaf && leafDurationSeconds > rapidLeafSeconds) {
			const progress = T.MathUtils.clamp((now - leafTime) / (1000 * leafDurationSeconds), 0, 1);
			leafDurationSeconds = rapidLeafSeconds;
			leafTime = now - progress * 1000 * rapidLeafSeconds;
		}
		if (!leaf) startNextLeaf(now, repeating || successive);
	}
	function follow(link: Pick<PrintedLink, 'folio' | 'href'>) {
		if (link.folio !== undefined) {
			waitingForNextSpread = false;
			pendingSpreads.length = 0;
			referenceFolio = link.folio;
			if (referencedSpread() === spreadIndex) {
				clearLink();
				if (screenFrame) { alignOpening(); screenPose(); }
				return;
			}
			startNextLeaf(performance.now(), true);
		} else if (link.href) window.open(link.href, '_blank', 'noopener,noreferrer');
	}
	function readKey(key: string, repeating = false) {
		if (!retainReadableBook()) return false;
		if (source && !returnRequested && phase !== 'closing' && phase !== 'returning' && (key === 'ArrowRight' || key === 'ArrowLeft')) {
			turnPage(key === 'ArrowRight' ? 1 : -1, repeating);
			return true;
		}
		if (source && screenFrame && !returnRequested) {
			if (key === 'Home' && !leaf && phase === 'reading') {
				if (directory < 0) return false;
				follow({ folio: 2 * directory });
				return true;
			}
			if (key === '+' || key === '=' || key === '-') {
				if (!leaf && screenFrame.panX && pan.x) {
					preferRight = pan.x < 0;
					referenceFolio = undefined;
				}
				clearLink();
				framing = key === '-' ? 'spread' : 'zoom';
				frameScreenBook();
				return true;
			}
			const step = screenHeight / 4;
			switch (key.toLowerCase()) {
				case 'a': return panBook(step, 0);
				case 'd': return panBook(-step, 0);
				case 'w': return panBook(0, step);
				case 's': return panBook(0, -step);
			}
		}
		if (!source || leaf || phase !== 'reading' || !keyboardLinks.length) return false;
		if (key === 'Enter' && keyboardLinks[selectedLink]) {
			follow(keyboardLinks[selectedLink]!);
			return true;
		}
		if (key !== 'ArrowUp' && key !== 'ArrowDown') return false;
		const count = keyboardLinks.length;
		selectedLink = key === 'ArrowDown' ? (selectedLink + 1) % count :
			(selectedLink < 0 ? count - 1 : (selectedLink + count - 1) % count);
		printHeld();
		const selected = keyboardLinks[selectedLink]!;
		if (screenFrame && (screenFrame.panX || screenFrame.panY)) {
			const edition = source.userData.edition;
			const x = (0.5 - (selected.x + selected.width / 2) / sheet.width) * 2 * edition.trimWidth * screenFrame.scale;
			const y = (selected.y / sheet.height - 0.5) * edition.trimHeight * Math.cos(screenFrame.pitch) * screenFrame.scale;
			pan.set(T.MathUtils.clamp(x, -screenFrame.panX, screenFrame.panX), T.MathUtils.clamp(y, -screenFrame.panY, screenFrame.panY));
			screenPose();
		}
		return selected.label;
	}
	function tapPage(direction: number) {
		const now = performance.now();
		const successive = now - lastTap < 350;
		lastTap = now;
		turnPage(direction, false, successive);
	}
	function readSpread(u: number, v: number) {
		if (!retainReadableBook()) return;
		const forward = focusPage && source && screenFrame
			? (u - 0.5) * 2 * source.userData.edition.width * screenFrame.scale + pan.x > 0
			: u > 0.5;
		if (phase !== 'reading' || leaf) {
			if (!focusPage && leaf && Math.abs(u - 0.5) < 0.095) return;
			tapPage(forward ? 1 : -1);
			return;
		}
		if (!source) return;
		const x = u * sheet.width,
			y = (1 - v) * sheet.height;
		const link = linkAreas.find(
			area =>
				x >= area.x &&
				x <= area.x + area.width &&
				y >= area.y &&
				y <= area.y + (area.height ?? 42)
		);
		if (link) {
			follow(link);
			return;
		}
		if (!focusPage && Math.abs(u - 0.5) < 0.095) {
			shelve();
			return;
		}
		tapPage(forward ? 1 : -1);
	}
	return {
		held,
		spread,
		get isReading() {
			return source !== null;
		},
		putDownBook(outsideClick?: T.Raycaster) {
			if (!source || !retainReadableBook() || returnRequested) return false;
			if (outsideClick) {
				// The covers, exposed page blocks and a curling leaf extend past the printed spread.
				const book = source.visible ? source : held;
				if (outsideClick.intersectObject(book, true).some(({ object }) => {
					for (let part: T.Object3D | null = object; part; part = part.parent)
						if (!part.visible) return false;
					return true;
				})) return false;
			}
			shelve();
			return true;
		},
		openItem,
		panBook,
		readSpread,
		readKey,
		turnPage,
		close() {
			finishLeaf();
			returnItem();
		},
		animate(now: number) {
			animate(now);
			if (motion.advance(now)) applyPose();
		},
	};
}
