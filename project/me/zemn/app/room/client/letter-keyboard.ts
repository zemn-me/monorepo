import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { visitorLayer } from './visitor-layer.js';

// The painted keys and their controller hit boxes share logical page coordinates.
export function createLetterKeyboard(w: SceneWorkshop, body: HTMLTextAreaElement,
	back: () => void, finish: () => void) {
	let shifted = false;
	type Key = { press(): void; x: number; y: number; width: number; height: number };
	const keys: Key[] = [];
	function move(direction: number) {
		const { selectionStart, selectionEnd } = body;
		if (selectionStart !== selectionEnd) {
			const edge = direction < 0 ? selectionStart : selectionEnd;
			body.setSelectionRange(edge, edge);
			return;
		}
		const pos = selectionEnd;
		const ch = direction < 0 ? Array.from(body.value.slice(0, pos)).at(-1) : Array.from(body.value.slice(pos))[0];
		const next = pos + direction * (ch?.length ?? 0);
		body.setSelectionRange(next, next);
	}
	function insert(value: string, remove = false) {
		const end = body.selectionEnd;
		if (remove && body.selectionStart === end) move(-1);
		body.setRangeText(value, body.selectionStart, end, 'end');
		body.dispatchEvent(new Event('input'));
	}
	const page = w.surface(800, 480, c => {
		keys.length = 0;
		c.fillStyle = '#f5ecd8';
		c.fillRect(0, 0, 800, 480);
		c.fillStyle = '#382d24';
		c.font = '26px Georgia';

		function key(label: string, press: () => void, x: number, y: number, width: number, height: number) {
			keys.push({press, x, y, width, height});
			c.strokeStyle = '#8f7954';
			c.strokeRect(x + 2, y + 2, width - 4, height - 4);
			c.fillText(label, x + 9, y + height * 0.65, width - 18);
		}
		const rows = [shifted ? '!@#$%&*()?' : '1234567890', 'qwertyuiop', 'asdfghjkl', "zxcvbnm,.'"];
		function row(entries: [string, () => void][], index: number) {
			const width = 784 / entries.length;
			entries.forEach(([label, press], i) => key(label, press, 8 + width * i, 20 + index * 64, width, 62));
		}
		rows.forEach((letters, i) => row(Array.from(shifted ? letters.toUpperCase() : letters,
			ch => [ch, () => insert(ch)]), i));
		row([['⇧', () => { shifted = !shifted; }], ['←', () => move(-1)],
			['→', () => move(1)],
			['⌫', () => insert('', true)]], 4);
		row([[w.text('Space'), () => insert(' ')], [w.text('New line'), () => {
			insert('\n');
		}]], 5);
		row([[w.text('Lay aside'), back], [w.text('Seal letter'), finish]], 6);
	});
	const panel = new T.Mesh(new T.PlaneGeometry(0.44, 0.264),
		// Join the transparent pass so glazing and rain draw before the keyboard.
		new T.MeshBasicMaterial({ map: page.texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }));
	panel.layers.set(visitorLayer);
	panel.renderOrder = 1000;
	panel.visible = false;
	w.scene.add(panel);
	const ring = new T.RingGeometry(0.003, 0.006, 20);
	const ink = new T.MeshBasicMaterial({ color: 0x953f24, transparent: true, depthTest: false, depthWrite: false });
	const pointers = [new T.Mesh(ring, ink), new T.Mesh(ring, ink)];
	for (const pointer of pointers) {
		pointer.layers.set(visitorLayer);
		pointer.renderOrder = panel.renderOrder + 1;
		pointer.visible = false;
		panel.add(pointer);
	}
	const hits: T.Intersection[] = [];
	function intersection(ray: T.Raycaster) {
		hits.length = 0;
		if (panel.visible) panel.raycast(ray, hits);
		return hits[0];
	}
	return {
		show(viewer: T.Object3D) {
			viewer.getWorldQuaternion(panel.quaternion);
			panel.position.set(0, -0.20, -0.55).applyQuaternion(panel.quaternion)
				.add(viewer.getWorldPosition(new T.Vector3()));
			for (const pointer of pointers) pointer.visible = false;
			panel.visible = true;
			panel.updateMatrixWorld(true);
			page.redraw();
		},
		hide() { panel.visible = false; },
		dispose() { panel.removeFromParent(); panel.geometry.dispose(); panel.material.dispose(); ring.dispose(); ink.dispose(); page.texture.dispose(); },
		reset() {
			shifted = false;
			page.redraw();
		},
		aim(index: number, ray?: T.Raycaster) {
			const pointer = pointers[index]!;
			const hit = ray && intersection(ray);
			pointer.visible = !!hit;
			if (hit) pointer.position.copy(panel.worldToLocal(hit.point));
		},
		pick(ray: T.Raycaster) {
			const uv = intersection(ray)?.uv;
			if (!uv) return;
			const x = uv.x * 800, y = (1 - uv.y) * 480;
			const key = keys.find(k => x >= k.x && x < k.x + k.width && y >= k.y && y < k.y + k.height);
			if (key) { key.press(); page.redraw(); }
		},
	};
}
