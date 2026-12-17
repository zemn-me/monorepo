import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import type { LetterDraft } from './letter-draft.js';
import { visitorLayer } from './visitor-layer.js';

// The painted keys and their controller hit boxes share logical page coordinates.
export function createLetterKeyboard(w: SceneWorkshop, draft: LetterDraft, recipient: string,
	back: () => void, finish: () => void) {
	let field: keyof LetterDraft = 'body', cursor = 0, shifted = false;
	type Key = { press(): void; x: number; y: number; width: number; height: number };
	const keys: Key[] = [];
	function select(next: keyof LetterDraft) {
		field = next;
		cursor = Array.from(draft[field]).length;
	}
	function insert(value: string, remove = false) {
		const chars = Array.from(draft[field]);
		if (remove && cursor === 0) return;
		if (remove) cursor--;
		chars.splice(cursor, remove ? 1 : 0, ...value);
		cursor += Array.from(value).length;
		draft[field] = chars.join('');
	}
	const page = w.surface(800, 620, c => {
		keys.length = 0;
		c.fillStyle = '#f5ecd8';
		c.fillRect(0, 0, 800, 620);
		c.fillStyle = '#382d24';
		c.font = '26px Georgia';
		c.fillText(recipient, 16, 32, 768);
		function key(label: string, press: () => void, x: number, y: number, width: number, height: number) {
			keys.push({press, x, y, width, height});
			c.strokeStyle = '#8f7954';
			c.strokeRect(x + 2, y + 2, width - 4, height - 4);
			c.fillText(label, x + 9, y + height * 0.65, width - 18);
		}
		for (const [i, f] of (['subject', 'body'] as const).entries()) {
			const y = 42 + i * 57;
			const chars = Array.from(draft[f]);
			const value = f === field
				? chars.slice(Math.max(0, cursor - 38), cursor).join('') + '│' + chars.slice(cursor, cursor + 16).join('')
				: draft[f].slice(0, 54);
			key(w.text(f === 'body' ? 'Message' : 'Subject') + ' · ' + value.replaceAll('\n', ' ↵ '),
				() => select(f), 8, y, 784, 55);
		}
		const rows = [shifted ? '!@#$%&*()?' : '1234567890', 'qwertyuiop', 'asdfghjkl', "zxcvbnm,.'"];
		function row(entries: [string, () => void][], index: number) {
			const width = 784 / entries.length;
			entries.forEach(([label, press], i) => key(label, press, 8 + width * i, 164 + index * 64, width, 62));
		}
		rows.forEach((letters, i) => row(Array.from(shifted ? letters.toUpperCase() : letters,
			ch => [ch, () => insert(ch)]), i));
		row([['⇧', () => { shifted = !shifted; }], ['←', () => { cursor = Math.max(0, cursor - 1); }],
			['→', () => { cursor = Math.min(Array.from(draft[field]).length, cursor + 1); }],
			['⌫', () => insert('', true)]], 4);
		row([[w.text('Space'), () => insert(' ')], [w.text('New line'), () => {
			if (field === 'subject') select('body'); else insert('\n');
		}]], 5);
		row([[w.text('Return to desk'), back], [w.text('Finish in mail app'), finish]], 6);
	});
	const panel = new T.Mesh(new T.PlaneGeometry(0.68, 0.527),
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
			select('body');
			viewer.getWorldQuaternion(panel.quaternion);
			panel.position.set(0, -0.04, -0.8).applyQuaternion(panel.quaternion)
				.add(viewer.getWorldPosition(new T.Vector3()));
			for (const pointer of pointers) pointer.visible = false;
			panel.visible = true;
			panel.updateMatrixWorld(true);
			page.redraw();
		},
		hide() { panel.visible = false; },
		reset() {
			shifted = false;
			select('body');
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
			const x = uv.x * 800, y = (1 - uv.y) * 620;
			const key = keys.find(k => x >= k.x && x < k.x + k.width && y >= k.y && y < k.y + k.height);
			if (key) { key.press(); page.redraw(); }
		},
	};
}
