import { frameReadingSurface, readingFontPixels } from './reading-distance.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { visitorLayer } from './visitor-layer.js';

const width = 640, height = 790, left = 52, right = width - left;
const top = 169;
const handwriting = (size: number) => 'italic ' + size + 'px "Snell Roundhand", "Segoe Print", "Bradley Hand", "Kaiti SC", Georgia, cursive';

export function letterPaper(w: SceneWorkshop, stage: HTMLElement, body: HTMLTextAreaElement, back: HTMLButtonElement, done: HTMLAnchorElement, aside: () => void, seal: () => void) {
	let size = 27, hand = handwriting(size), leading = 38, rows = 14;
	let date = '', page = 0;
	let readingFrom: T.Object3D | undefined;
	let immersive = false;
	let lines: {start: number; value: string}[] = [];
	let placement: {x: number; row: number; caret: number; anchor: number} | undefined;
	function caret() {
		return body.selectionDirection === 'backward' ? body.selectionStart : body.selectionEnd;
	}
	function rowAt(offset: number) {
		// A soft wrap shares an offset between the end of one line and the next.
		if (placement?.caret === offset) return placement.row;
		placement = undefined;
		return Math.max(0, lines.findLastIndex(line => line.start <= offset));
	}
	function setCaret(row: number, x: number, caret: number, anchor = caret) {
		// Record the visual row before the textarea notifies selection listeners.
		placement = {row, x, caret, anchor};
		body.setSelectionRange(Math.min(anchor, caret), Math.max(anchor, caret), caret < anchor ? 'backward' : 'forward');
	}
	function nearestOffset(c: CanvasRenderingContext2D, text: string, x: number) {
		let prefix = '', before = 0;
		for (const ch of text) {
			const after = c.measureText(prefix + ch).width;
			if ((before + after) / 2 > x) break;
			prefix += ch;
			before = after;
		}
		return prefix.length;
	}
	const stationery = w.surface(width, height, c => {
		c.fillStyle = '#f4ebd5';
		c.fillRect(0, 0, width, height);
		// Faint laid lines and the pair of creases where the sheet folds in thirds.
		c.fillStyle = 'rgba(101, 78, 48, .035)';
		for (let y = 4; y < height; y += 5) c.fillRect(0, y, width, 1);
		for (const fold of [height / 3, 2 * height / 3]) {
			c.fillStyle = 'rgba(104, 85, 57, .12)'; c.fillRect(0, fold, width, 1);
			c.fillStyle = '#faf2e1'; c.fillRect(0, fold + 1, width, 1);
		}
		c.fillStyle = '#263447';
		c.font = hand;
		c.textAlign = 'right';
		c.fillText(date, right, 68, right - left);
		c.textAlign = 'left';
		lines = [];
		let start = 0, value = '', space = 0;
		for (const ch of body.value) {
			if (ch === '\n') {
				lines.push({start, value}); start += value.length + 1; value = ''; space = 0;
				continue;
			}
			if (value && c.measureText(value + ch).width > right - left) {
				const split = space || value.length;
				lines.push({start, value: value.slice(0, split)}); start += split;
				value = value.slice(split); space = 0;
			}
			value += ch;
			if (/\s/u.test(ch)) space = value.length;
		}
		lines.push({start, value});
		const offset = caret();
		const caretLine = rowAt(offset);
		page = Math.floor(Math.max(0, caretLine) / rows);
		for (const [i, line] of lines.slice(page * rows, (page + 1) * rows).entries()) {
			const y = top + i * leading;
			const from = Math.max(0, body.selectionStart - line.start);
			const to = Math.min(line.value.length, body.selectionEnd - line.start);
			if (from < to) {
				c.fillStyle = '#d9c9a5';
				const before = c.measureText(line.value.slice(0, from)).width;
				c.fillRect(left + before, y - size * 0.89, c.measureText(line.value.slice(0, to)).width - before, size * 1.15);
				c.fillStyle = '#263447';
			}
			c.fillText(line.value, left, y);
			if (i + page * rows === caretLine && document.activeElement !== back && document.activeElement !== done) {
				const x = left + c.measureText(line.value.slice(0, offset - line.start)).width;
				c.fillRect(x, y - Math.round(size * 0.78), size / 18, Math.round(size * 0.96));
			}
		}
		c.font = Math.min(32, Math.round(size * 0.75)) + 'px Georgia';
		c.fillStyle = '#574735';
		c.fillText(back.textContent, left, height - 35, width / 3 - left);
		if (document.activeElement === back) c.fillRect(left, height - 30, c.measureText(back.textContent).width, 2);
		c.textAlign = 'center';
		const total = Math.ceil(lines.length / rows);
		c.fillText((page > 0 ? '‹   ' : '') + (page + 1) + ' / ' + total + (page + 1 < total ? '   ›' : ''), width / 2, height - 35, width / 3 - left);
		c.textAlign = 'right';
		c.fillStyle = '#772f2b';
		c.fillText(done.textContent, right, height - 35, width / 3 - left);
		if (document.activeElement === done) {
			const labelWidth = c.measureText(done.textContent).width;
			c.fillRect(right - labelWidth, height - 30, labelWidth, 2);
		}
	});
	const geometry = new T.PlaneGeometry(0.29, 0.29 * height / width, 12, 1);
	const vertices = geometry.getAttribute('position');
	for (let i = 0; i < vertices.count; i++) {
		const edge = vertices.getX(i) / 0.145;
		vertices.setZ(i, -0.003 * edge * edge);
	}
	geometry.computeVertexNormals();
	const sheet = new T.Mesh(geometry,
		new T.MeshStandardMaterial({map: stationery.texture, roughness: 0.94, side: T.DoubleSide,
			transparent: true, depthTest: false, depthWrite: false}));
	// Held stationery and its XR keyboard draw after the room, including window glass.
	sheet.renderOrder = 999;
	sheet.name = 'Correspondence paper';
	sheet.layers.set(visitorLayer);
	sheet.visible = false;
	w.scene.add(sheet);
	function place() {
		if (!readingFrom) return;
		const camera = readingFrom instanceof T.PerspectiveCamera ? readingFrom : undefined;
		const tangent = Math.tan((camera?.fov ?? 60) * Math.PI / 360);
		let distance = Math.max(0.4, 0.17 / (tangent * (camera?.aspect || 1)), 0.215 / tangent);
		let y = immersive ? 0.15 : 0, pitch = -0.06;

		if (!immersive && camera && stage.clientHeight && stage.clientWidth) {
			// The on-screen keyboard can shrink the visible area without resizing the canvas.
			const viewport = window.visualViewport;
			const visible = Math.min(stage.clientHeight, viewport?.height || stage.clientHeight);
			const focal = stage.clientHeight / (2 * Math.tan(camera.getEffectiveFOV() * Math.PI / 360));
			const unit = geometry.parameters.width / width;
			// Roundhand has a smaller x-height than the roman type used in books.
			const pixels = 1.25 * Math.max(16, readingFontPixels());
			const frame = frameReadingSurface({
				width: geometry.parameters.width, height: geometry.parameters.height,
				typeHeight: 27 * unit, maxTypePixels: pixels, pitch: 0,
				fov: 2 * Math.atan(visible / (2 * focal)) * 180 / Math.PI,
				aspect: stage.clientWidth / visible, viewportHeight: visible, near: camera.near, mode: 'fit',
			});
			distance = frame.distance;
			pitch = frame.pitch;
			sheet.scale.setScalar(frame.scale);
			const offset = viewport ? viewport.offsetTop - stage.getBoundingClientRect().top : 0;
			y = ((stage.clientHeight - visible) / 2 - offset) * distance / focal;
			// Include the curled edges in the projected em, then reflow around the caret.
			const next = Math.min(72, Math.ceil(pixels * (distance / frame.scale + 0.003) / (unit * focal)));
			if (next !== size) {
				size = next;
				hand = handwriting(size);
				leading = Math.round(size * 1.4);
				rows = 1 + Math.floor((height - 85 - top - size / 4) / leading);
				placement = undefined;
				stationery.redraw();
			}
		}
		readingFrom.getWorldQuaternion(sheet.quaternion);
		sheet.position.set(0, y, -distance).applyQuaternion(sheet.quaternion)
			.add(readingFrom.getWorldPosition(new T.Vector3()));
		sheet.rotateX(pitch);
		sheet.updateMatrixWorld();
	}
	const viewport = window.visualViewport;
	viewport?.addEventListener('resize', place);
	viewport?.addEventListener('scroll', place);
	function pointOnPaper(ray: T.Raycaster, clampToSheet = false) {
		const hits: T.Intersection[] = [];
		sheet.raycast(ray, hits);
		const uv = hits[0]?.uv;
		if (uv) return {x: uv.x * width, y: (1 - uv.y) * height};
		if (!clampToSheet) return;
		// A captured drag can cross the sheet's physical edge between pointer samples.
		const plane = new T.Plane(new T.Vector3(0, 0, 1), 0).applyMatrix4(sheet.matrixWorld);
		const hit = ray.ray.intersectPlane(plane, new T.Vector3());
		if (!hit) return;
		sheet.worldToLocal(hit);
		const scale = width / geometry.parameters.width;
		return {x: T.MathUtils.clamp(width / 2 + hit.x * scale, 0, width),
			y: T.MathUtils.clamp(height / 2 - hit.y * scale, 0, height)};
	}
	function footerAt(point: {x: number; y: number}) {
		if (point.y <= height - 70) return;
		if (point.x < width / 3) return 'aside';
		if (point.x > width * 2 / 3) return 'seal';
		return point.x < width / 2 ? 'previous' : 'next';
	}
	function selectAt(point: {x: number; y: number}, anchor?: number) {
		const index = T.MathUtils.clamp(Math.round((point.y - top) / leading), 0, rows - 1);
		const row = Math.min(page * rows + index, lines.length - 1);
		const line = lines[row]!;
		const c = stationery.texture.image.getContext('2d')!;
		c.save(); c.font = hand;
		const offset = nearestOffset(c, line.value, point.x - left);
		const column = c.measureText(line.value.slice(0, offset)).width;
		c.restore();
		const next = line.start + offset;
		setCaret(row, column, next, anchor);
		stationery.redraw();
		return next;
	}
	return {
		redraw: stationery.redraw,
		resetColumn() { placement = undefined; },
		moveCaret(key: 'ArrowUp' | 'ArrowDown' | 'Home' | 'End', extend: boolean) {
			const offset = caret(), row = rowAt(offset), line = lines[row]!;
			const anchor = body.selectionDirection === 'backward' ? body.selectionEnd : body.selectionStart;
			const c = stationery.texture.image.getContext('2d')!;
			c.save(); c.font = hand;
			if (key === 'Home' || key === 'End') {
				const end = key === 'End';
				const next = line.start + (end ? line.value.length : 0);
				setCaret(row, end ? c.measureText(line.value).width : 0, next, extend ? anchor : next);
			} else {
				const up = key === 'ArrowUp';
				const target = Math.max(0, Math.min(lines.length - 1, row + (up ? -1 : 1)));
				const x = placement?.caret === offset && placement.anchor === anchor ? placement.x :
					c.measureText(line.value.slice(0, offset - line.start)).width;
				const next = row === target ? (up ? 0 : body.value.length) :
					lines[target]!.start + nearestOffset(c, lines[target]!.value, x);
				setCaret(target, x, next, extend ? anchor : next);
			}
			c.restore();
			stationery.redraw();
		},
		place,
		show(viewer: T.Object3D, xr: boolean, heading: string) {
			placement = undefined;
			readingFrom = viewer;
			immersive = xr;
			date = heading;
			sheet.visible = true;
			place();
			stationery.redraw();
		},
		hide() { sheet.visible = false; readingFrom = undefined; },
		beginPointer(ray: T.Raycaster, extend: boolean) {
			const point = pointOnPaper(ray);
			if (!point) return;
			const footer = footerAt(point);
			if (footer) return {
				release(ray: T.Raycaster) {
					const end = pointOnPaper(ray);
					if (!end || footerAt(end) !== footer) return;
					if (footer === 'aside') aside();
					else if (footer === 'seal') seal();
					else {
						const target = T.MathUtils.clamp(page + (footer === 'previous' ? -1 : 1), 0, Math.ceil(lines.length / rows) - 1);
						if (target === page) return;
						setCaret(target * rows, 0, lines[target * rows]!.start);
						body.focus({preventScroll: true});
						stationery.redraw();
					}
				},
			};
			const existing = body.selectionDirection === 'backward' ? body.selectionEnd : body.selectionStart;
			body.focus({preventScroll: true});
			const clicked = selectAt(point, extend ? existing : undefined);
			const anchor = extend ? existing : clicked;
			function move(ray: T.Raycaster) {
				const at = pointOnPaper(ray, true);
				if (at) selectAt(at, anchor);
			}
			return {move, release: move};
		},
		dispose() {
			viewport?.removeEventListener('resize', place);
			viewport?.removeEventListener('scroll', place);
			sheet.removeFromParent(); sheet.geometry.dispose(); sheet.material.dispose(); stationery.texture.dispose();
		},
	};
}
