import type { StudyAudio } from './room-audio.js';
import { firstSolidHit } from './room-raycast.js';
import { leafCaliper } from './book-layout.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function createBookHandling(
	workshop: SceneWorkshop,
	targets: T.Object3D[],
	bookcaseBounds: T.Box3,
	session: XRSession | undefined,
	renderer: T.WebGLRenderer,
	camera: T.PerspectiveCamera,
	sound: StudyAudio,
	rig: T.Object3D,
	floorTarget: T.Object3D
) {
	const { scene, mat, paper, leather, cube, surface } = workshop;
	const held = new T.Group();
	scene.add(held);
	held.visible = false;
	const sheet = surface(1536, 864, () => {}),
		heldPaper = mat(0xffffff, { map: sheet.texture });
	const spread = new T.Mesh(new T.PlaneGeometry(0.62, 0.35), heldPaper);
	const boards = new T.Mesh(new T.BoxGeometry(0.64, 0.37, 0.021), leather);
	boards.position.z = -0.014;
	const leftBlock = new T.Mesh(cube, paper),
		rightBlock = new T.Mesh(cube, paper);
	const openFormat = new T.Group();
	held.add(openFormat);
	openFormat.add(boards, leftBlock, rightBlock, spread);
	targets.push(spread);
	let source: T.Object3D | null = null,
		spreads: { label: string; pages: string[][] }[] = [],
		spreadIndex = 0,
		leaf: T.Mesh<T.PlaneGeometry, T.MeshStandardMaterial> | null = null,
		leafTime = 0,
		leafDurationSeconds = 0,
		leafDir = 1,
		transfer: {
			from: T.Vector3;
			to: T.Vector3;
			size: number;
			start: number;
			returning: boolean;
		} | null = null;
	const linkAreas: { x: number; y: number; width: number; href: string }[] =
		[];
	function printHeld() {
		if (!source) return;
		const ed = source.userData.edition;
		linkAreas.length = 0;
		const leaves = Math.ceil(ed.pages / 2);
		for (const [block, side, count] of [
			[leftBlock, -1, spreadIndex],
			[rightBlock, 1, leaves - spreadIndex],
		] as const) {
			const depth = count * leafCaliper;
			block.visible = count > 0;
			block.scale.set(0.307, 0.346, Math.max(0.00001, depth));
			block.position.set(
				side * 0.155,
				0,
				-leaves * leafCaliper + depth / 2
			);
		}
		boards.scale.z = ed.cover / 0.021;
		boards.position.z = -leaves * leafCaliper - ed.cover / 2;
		const c = sheet.ctx,
			entry = spreads[spreadIndex];
		if (!entry) return;
		c.fillStyle = source.userData.letter ? '#f7edda' : '#f1e4c6';
		c.fillRect(0, 0, 1536, 864);
		const gradient = c.createLinearGradient(695, 0, 804, 0);
		gradient.addColorStop(0, '#0000');
		gradient.addColorStop(0.64, '#7f623950');
		gradient.addColorStop(1, '#0000');
		c.fillStyle = gradient;
		c.fillRect(695, 0, 109, 864);
		for (let j = 0; j < entry.pages.length; j++) {
			const x = 58 + j * 768;
			c.fillStyle = '#756348';
			c.font = '24px Georgia';
			c.fillText(entry.label, x, 62, 648);
			c.strokeStyle = '#b29e79';
			c.beginPath();
			c.moveTo(x, 83);
			c.lineTo(x + 645, 83);
			c.stroke();
			c.fillStyle = '#292b25';
			c.font = '35px Georgia';
			entry.pages[j]!.forEach((line, i) => {
				const baseline = 152 + i * 45;
				c.fillText(line, x, baseline);
				const link = (
					source?.userData.links as
						{ label: string; href: string }[] | undefined
				)?.find(l => l.label === line);
				if (link) {
					const width = c.measureText(line).width;
					c.fillRect(x, baseline + 5, width, 1.5);
					linkAreas.push({
						x,
						y: baseline - 32,
						width,
						href: link.href,
					});
				}
			});
			c.font = '23px Georgia';
			c.fillText(String(2 * spreadIndex + j + 1), x, 821);
		}
		sheet.texture.needsUpdate = true;
	}
	function finishLeaf() {
		if (!leaf) return;
		leaf.removeFromParent();
		leaf.geometry.dispose();
		leaf.material.map?.dispose();
		leaf.material.dispose();
		leaf = null;
	}
	function turnPaper(
		parent: T.Object3D,
		canvas: HTMLCanvasElement,
		width: number,
		height: number,
		direction: number
	) {
		finishLeaf();
		const image = surface(768, 864, c =>
			c.drawImage(
				canvas,
				direction > 0 ? 768 : 0,
				0,
				768,
				864,
				0,
				0,
				768,
				864
			)
		);
		const geo = new T.PlaneGeometry(width / 2, height);
		geo.translate((direction * width) / 4, 0, 0);
		leaf = new T.Mesh(
			geo,
			mat(0xfffffa, { map: image.texture, side: T.DoubleSide })
		);
		leaf.name = 'Turning leaf';
		parent.add(leaf);
		leaf.position.z = 0.003;
		leafDurationSeconds = 0.36 + (Math.random() - 0.5) * 0.06;
		sound?.paper(parent.getWorldPosition(contact), leafDurationSeconds);
		leafTime = performance.now();
		leafDir = direction;
	}
	function returnItem() {
		if (!source) return;
		transfer = null;
		finishLeaf();
		source.visible = source.userData.body.visible = true;
		source = null;
		held.visible = false;
		scene.attach(held);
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
	function openItem(obj: T.Object3D, controller: T.Object3D | null) {
		returnItem();
		source = obj;
		handling(obj, false);
		const { body } = obj.userData;
		obj.visible = body.visible = false;
		spreads = obj.userData.edition.spreads;
		boards.material = body.material;
		const ed = obj.userData.edition;
		openFormat.scale.set((2 * ed.width) / 0.64, ed.height / 0.37, 1);
		spreadIndex = 0;
		held.visible = true;
		printHeld();
		held.scale.setScalar(1);
		const eye = session ? renderer.xr.getCamera() : camera;
		const width = 0.64 * openFormat.scale.x,
			height = 0.37 * openFormat.scale.y;
		let inHand = false;
		if (controller && (session?.inputSources.length ?? 0) > 1) {
			controller.add(held);
			held.position.set(0, 0.075, -0.21);
			held.rotation.set(-0.6, 0, 0);
			held.scale.setScalar(0.77);
			inHand =
				readingClearance(
					eye,
					held.getWorldPosition(new T.Vector3()),
					held.getWorldQuaternion(new T.Quaternion()),
					width * 0.77,
					height * 0.77
				) === 1;
		}
		if (!inHand) {
			scene.add(held);
			eye.getWorldQuaternion(held.quaternion);
			const origin = eye.getWorldPosition(new T.Vector3());
			const distance = session
				? 0.62
				: Math.max(
						0.58,
						(width * 0.56) /
							(Math.tan(T.MathUtils.degToRad(camera.fov / 2)) *
								camera.aspect)
					);
			held.position
				.set(0, -0.055, -distance)
				.applyQuaternion(held.quaternion)
				.add(origin);
			const clearance = readingClearance(
				eye,
				held.position,
				held.quaternion,
				width,
				height
			);
			held.position.lerp(origin, 1 - clearance);
			held.scale.setScalar(clearance);
		}
		const end = held.position.clone();
		const origin = held.parent!.worldToLocal(
			obj.getWorldPosition(new T.Vector3())
		);
		transfer = {
			from: origin,
			to: end,
			size: held.scale.x,
			start: performance.now(),
			returning: false,
		};
		held.position.copy(origin);
		held.scale.multiplyScalar(0.65);
	}
	function shelve() {
		if (!source) return;
		const home = held.parent!.worldToLocal(
			source.getWorldPosition(new T.Vector3())
		);
		transfer = {
			from: held.position.clone(),
			to: home,
			size: held.scale.x,
			start: performance.now(),
			returning: true,
		};
	}
	const contact = new T.Vector3();
	function handling(obj: T.Object3D, settingDown: boolean) {
		if (!sound) return;
		const { edition: ed } = obj.userData;
		const area = ed.width * ed.height;
		// 85 g/m² book paper. Cover mass is volume times an estimated board density.
		const grams = area * (Math.ceil(ed.pages / 2) * 85 + ed.cover * 700000);
		obj.getWorldPosition(contact);
		if (ed.kind === 'leaflet') sound.paper(contact);
		else sound.book(contact, grams, settingDown);
	}
	function animate(now: number) {
		if (transfer) {
			const t = Math.min(1, (now - transfer.start) / 360),
				ease = t * t * (3 - 2 * t);
			held.position.lerpVectors(transfer.from, transfer.to, ease);
			held.position.y += 0.07 * Math.sin(t * Math.PI);
			const size =
				transfer.size *
				(transfer.returning ? 1 - 0.35 * ease : 0.65 + 0.35 * ease);
			held.scale.setScalar(size);
			if (t === 1) {
				if (transfer.returning && source) {
					handling(source, true);
					returnItem();
				}
				transfer = null;
			}
		}
		if (leaf) {
			const t = Math.min(
				1,
				(now - leafTime) / (1000 * leafDurationSeconds)
			);
			leaf.rotation.y = -leafDir * Math.PI * t;
			if (t === 1) finishLeaf();
		}
	}
	function readSpread(u: number, v: number) {
		const x = u * sheet.ctx.canvas.width,
			y = (1 - v) * sheet.ctx.canvas.height;
		const link = linkAreas.find(
			area =>
				x >= area.x &&
				x <= area.x + area.width &&
				y >= area.y &&
				y <= area.y + 42
		);
		if (link) {
			window.open(link.href, '_blank', 'noopener,noreferrer');
			return;
		}
		if (Math.abs(u - 0.5) < 0.095) {
			shelve();
			return;
		}
		const direction = u > 0.5 ? 1 : -1,
			next = spreadIndex + direction;
		if (next < 0 || next >= spreads.length) {
			shelve();
			return;
		}
		turnPaper(openFormat, sheet.ctx.canvas, 0.62, 0.35, direction);
		spreadIndex = next;
		printHeld();
	}
	return {
		held,
		spread,
		get isReading() {
			return source !== null;
		},
		openItem,
		shelve,
		readSpread,
		close() {
			finishLeaf();
			returnItem();
		},
		animate,
	};
}
