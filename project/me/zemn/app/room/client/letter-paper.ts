import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { visitorLayer } from './visitor-layer.js';

const width = 640, height = 790, left = 52, right = width - left;
const top = 169, leading = 38, rows = 14;
const hand = 'italic 27px "Snell Roundhand", "Segoe Print", "Bradley Hand", "Kaiti SC", Georgia, cursive';

export function letterPaper(w: SceneWorkshop, body: HTMLTextAreaElement, back: HTMLButtonElement, done: HTMLAnchorElement, aside: () => void, seal: () => void) {
	let date = '', page = 0;
	let readingFrom: T.Object3D | undefined;
	let immersive = false;
	let lines: {start: number; value: string}[] = [];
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
		c.fillText(date, right, 68);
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
		const caret = body.selectionDirection === 'backward' ? body.selectionStart : body.selectionEnd;
		const caretLine = lines.findLastIndex(line => line.start <= caret);
		page = Math.floor(Math.max(0, caretLine) / rows);
		for (const [i, line] of lines.slice(page * rows, (page + 1) * rows).entries()) {
			const y = top + i * leading;
			const from = Math.max(0, body.selectionStart - line.start);
			const to = Math.min(line.value.length, body.selectionEnd - line.start);
			if (from < to) {
				c.fillStyle = '#d9c9a5';
				const before = c.measureText(line.value.slice(0, from)).width;
				c.fillRect(left + before, y - 24, c.measureText(line.value.slice(0, to)).width - before, 31);
				c.fillStyle = '#263447';
			}
			c.fillText(line.value, left, y);
			if (i + page * rows === caretLine && document.activeElement !== back && document.activeElement !== done) {
				const x = left + c.measureText(line.value.slice(0, caret - line.start)).width;
				c.fillRect(x, y - 21, 1.5, 26);
			}
		}
		c.font = '17px Georgia';
		c.fillStyle = '#574735';
		c.fillText(back.textContent, left, height - 35);
		if (document.activeElement === back) c.fillRect(left, height - 30, c.measureText(back.textContent).width, 2);
		c.textAlign = 'center';
		c.fillText('‹   ' + (page + 1) + ' / ' + Math.ceil(lines.length / rows) + '   ›', width / 2, height - 35);
		c.textAlign = 'right';
		c.fillStyle = '#772f2b';
		c.fillText(done.textContent, right, height - 35);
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
		const distance = Math.max(0.4, 0.17 / (tangent * (camera?.aspect || 1)), 0.215 / tangent);
		readingFrom.getWorldQuaternion(sheet.quaternion);
		sheet.position.set(0, immersive ? 0.15 : 0, -distance).applyQuaternion(sheet.quaternion)
			.add(readingFrom.getWorldPosition(new T.Vector3()));
		sheet.rotateX(-0.06);
		sheet.updateMatrixWorld();
	}
	return {
		redraw: stationery.redraw,
		place,
		show(viewer: T.Object3D, xr: boolean, heading: string) {
			readingFrom = viewer;
			immersive = xr;
			date = heading;
			sheet.visible = true;
			place();
			stationery.redraw();
		},
		hide() { sheet.visible = false; readingFrom = undefined; },
		pick(ray: T.Raycaster) {
			const hits: T.Intersection[] = [];
			sheet.raycast(ray, hits);
			const uv = hits[0]?.uv;
			if (!uv) return false;
			const x = uv.x * width, y = (1 - uv.y) * height;
			if (y > height - 70 && x < width / 3) aside();
			else if (y > height - 70 && x > width * 2 / 3) seal();
			else {
				if (y > height - 70) {
					const target = T.MathUtils.clamp(page + (x < width / 2 ? -1 : 1), 0, Math.ceil(lines.length / rows) - 1);
					body.setSelectionRange(lines[target * rows]!.start, lines[target * rows]!.start);
				} else {
					const index = T.MathUtils.clamp(Math.round((y - top) / leading), 0, rows - 1);
					const line = lines[Math.min(page * rows + index, lines.length - 1)]!;
					const c = stationery.texture.image.getContext('2d')!;
					c.save(); c.font = hand;
					let offset = 0, prefix = '';
					for (const ch of line.value) {
						if (c.measureText(prefix + ch).width - c.measureText(ch).width / 2 > x - left) break;
						prefix += ch; offset += ch.length;
					}
					c.restore();
					body.setSelectionRange(line.start + offset, line.start + offset);
				}
				body.focus({preventScroll: true});
				stationery.redraw();
			}
			return true;
		},
		dispose() {
			sheet.removeFromParent(); sheet.geometry.dispose(); sheet.material.dispose(); stationery.texture.dispose();
		},
	};
}
