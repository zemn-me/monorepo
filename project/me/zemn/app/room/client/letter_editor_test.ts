import { VisitorLetterDraft } from './letter-draft.js';
import { expect, test } from '@jest/globals';
import * as T from 'three';
import { visitorLayer } from './visitor-layer.js';
import { createLetterEditor } from './letter-editor.js';
import { createSceneWorkshop } from './scene-workshop.js';

function writingDesk() {
	const root = document.createElement('div');
	document.body.append(root);
	const texture = new T.Texture();
	const w = createSceneWorkshop(new T.Scene(), texture, texture, texture);
	const ink = new Map<string, T.Vector2>();
	const marks: number[][] = [];
	const fonts = new Map<string, string>();
	w.surface = (width, height, paint) => {
		const ctx = {
			save() {}, restore() {}, fillRect(...rect: number[]) { marks.push(rect); }, strokeRect() {}, measureText(text: string) { return {width: text.length * 12}; },
			fillText(text: string, x: number, y: number) { fonts.set(text, ctx.font); ink.set(text, new T.Vector2(x / width, y / height)); },
		} as unknown as CanvasRenderingContext2D;
		const redraw = () => { marks.length = 0; paint(ctx, width, height); };
		redraw();
		const canvas = document.createElement('canvas');
		Object.defineProperty(canvas, 'getContext', {value: () => ctx});
		return { width, height, redraw, texture: new T.CanvasTexture(canvas) };
	};
	return {w, root, ink, marks, fonts};
}

test('a dated sheet carries editable correspondence and dispatches only when sealed', () => {
	const {w, root, ink} = writingDesk();
	const draft = new VisitorLetterDraft();
	const editor = createLetterEditor(w, root, draft, 'owner@example.org', undefined);
	const viewer = new T.PerspectiveCamera();
	const body = root.querySelector('textarea')!;
	const canvas = document.createElement('canvas');
	canvas.tabIndex = 0;
	root.append(canvas);
	canvas.focus();
	const handoffs: URL[] = [];
	root.addEventListener('click', event => {
		if (event.target instanceof HTMLAnchorElement) { event.preventDefault(); handoffs.push(new URL(event.target.href)); }
	}, true);
	try {
		editor.open(viewer);
		const sheet = w.scene.getObjectByName('Correspondence paper')!;
		expect(sheet.visible).toBe(true);
		expect(ink.has('Dear Thomas,')).toBe(true);
		expect(ink.has('Yours,')).toBe(true);
		expect(document.activeElement).toBe(body);
		body.setRangeText('Tuesday at three?', body.selectionStart, body.selectionEnd, 'end');
		body.dispatchEvent(new Event('input'));
		expect(ink.has('Tuesday at three?')).toBe(true);
		body.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}));
		expect(sheet.visible).toBe(false);
		expect(document.activeElement).toBe(canvas);
		expect(handoffs).toHaveLength(0);
		editor.open(viewer);
		expect(body.value).toContain('Tuesday at three?');
		const at = sheet.localToWorld(new T.Vector3(0.11, -0.165, 0));
		editor.pick(new T.Raycaster(viewer.position, at.clone().sub(viewer.position).normalize()));
		expect(editor.active).toBe(false);
		expect(handoffs[0]?.searchParams.get('body')).toBe(new Intl.DateTimeFormat(w.languages, {dateStyle:'long'}).format(new Date()) + '\r\n\r\n' + body.value.replaceAll('\n', '\r\n'));
	} finally { editor.dispose(); root.remove(); }
});

test('unavailable manuscript page arrows preserve the native selection', () => {
	const {w, root, ink} = writingDesk();
	const editor = createLetterEditor(w, root, new VisitorLetterDraft(), 'owner@example.org', undefined);
	const viewer = new T.PerspectiveCamera();
	try {
		editor.open(viewer);
		const body = root.querySelector('textarea')!;
		const sheet = w.scene.getObjectByName('Correspondence paper')!;
		function clickFooter(x: number) {
			const at = sheet.localToWorld(new T.Vector3(x, -0.165, 0));
			editor.pick(new T.Raycaster(viewer.position, at.sub(viewer.position).normalize()));
		}
		body.value = 'A short letter';
		body.setSelectionRange(2, 8, 'backward');
		body.dispatchEvent(new Event('input'));
		expect(ink.has('1 / 1')).toBe(true);
		for (const x of [-0.018, 0.018]) {
			clickFooter(x);
			expect([body.selectionStart, body.selectionEnd, body.selectionDirection]).toEqual([2, 8, 'backward']);
		}
	} finally { editor.dispose(); root.remove(); }
});

test('the sheet follows the moving end of a selection across a page break', () => {
	const {w, root, ink} = writingDesk();
	const editor = createLetterEditor(w, root, new VisitorLetterDraft(), 'owner@example.org', undefined);
	try {
		editor.open(new T.PerspectiveCamera());
		const body = root.querySelector('textarea')!;
		body.value = Array.from({length: 20}, (_, i) => 'Line ' + (i + 1)).join('\n');
		for (const direction of ['forward', 'backward'] as const) {
			ink.clear();
			body.setSelectionRange(0, body.value.length, direction);
			body.dispatchEvent(new Event('selectionchange'));
			expect(ink.has('Line 1')).toBe(direction === 'backward');
			expect(ink.has('Line 20')).toBe(direction === 'forward');
		}
	} finally { editor.dispose(); root.remove(); }
});

test('a visitor change clears the private sheet and the prepared mail handoff', () => {
	const {w, root} = writingDesk();
	const draft = new VisitorLetterDraft();
	const editor = createLetterEditor(w, root, draft, 'owner@example.org', undefined);
	try {
		editor.open(new T.Object3D());
		const body = root.querySelector('textarea')!;
		body.value = 'A private note';
		body.dispatchEvent(new Event('input'));
		draft.setVisitor('Alice');
		expect(editor.active).toBe(false);
		expect(body.value).toBe('');
		expect(root.querySelector('a')!.hasAttribute('href')).toBe(false);
		editor.open(new T.Object3D());
		expect(body.value).not.toContain('A private note');
	} finally { editor.dispose(); root.remove(); }
});

test('controller keys write on the same sheet and can lay it aside', () => {
	const {w, root, ink} = writingDesk();
	const viewer = new T.Object3D(), draft = new VisitorLetterDraft();
	const editor = createLetterEditor(w, root, draft, 'owner@example.org', {} as XRSession);
	try {
		editor.open(viewer);
		const keys = w.scene.children.find(o => o instanceof T.Mesh && o.children.length === 2) as T.Mesh<T.PlaneGeometry>;
		expect(keys.layers.isEnabled(visitorLayer)).toBe(true);
		const press = (label: string) => {
			const uv = ink.get(label)!;
			const {width, height} = keys.geometry.parameters;
			const at = keys.localToWorld(new T.Vector3((uv.x - 0.5)*width, (0.5 - uv.y)*height, 0));
			const ray = new T.Raycaster(viewer.position, at.clone().sub(viewer.position).normalize());
			editor.aim(0, ray);
			editor.pick(ray);
		};
		press('h'); press('i');
		expect(draft.body).toContain('\nhi\n');
		expect(ink.has('hi')).toBe(true);
		const body = root.querySelector('textarea')!;
		body.value = 'abcdef';
		for (const direction of ['forward', 'backward'] as const) {
			body.setSelectionRange(1, 4, direction);
			press('←');
			expect([body.selectionStart, body.selectionEnd]).toEqual([1, 1]);
			body.setSelectionRange(1, 4, direction);
			press('→');
			expect([body.selectionStart, body.selectionEnd]).toEqual([4, 4]);
		}
		press('→');
		expect(body.selectionStart).toBe(5);
		press('←');
		expect(body.selectionStart).toBe(4);
		body.setSelectionRange(1, 4, 'backward');
		press('h');
		expect(draft.body).toBe('ahef');
		body.setSelectionRange(1, 3);
		press('⌫');
		expect(draft.body).toBe('af');
		press('Lay aside');
		expect(editor.active).toBe(false);
	} finally { editor.dispose(); root.remove(); }
});

test('an overlay-capable headset can compose characters with the native keyboard', () => {
	const {w, root, ink} = writingDesk();
	const draft = new VisitorLetterDraft();
	const editor = createLetterEditor(w, root, draft, 'owner@example.org', {domOverlayState: {type: 'screen'}} as XRSession);
	try {
		editor.open(new T.Object3D());
		const button = root.querySelector<HTMLButtonElement>('[data-letter-keyboard]')!;
		expect(button.hidden).toBe(false);
		button.click();
		const body = root.querySelector('textarea')!;
		expect(document.activeElement).toBe(body);
		body.setRangeText('晚安', body.selectionStart, body.selectionEnd, 'end');
		body.dispatchEvent(new Event('input'));
		expect(ink.has('晚安')).toBe(true);
		editor.close();
		expect(button.hidden).toBe(true);
	} finally { editor.dispose(); root.remove(); }
});


test('tabbing through the letter underlines the selected action on paper and wraps in both directions', () => {
	const {w, root, marks} = writingDesk();
	const editor = createLetterEditor(w, root, new VisitorLetterDraft(), 'owner@example.org', undefined);
	try {
		editor.open(new T.PerspectiveCamera());
		const body = root.querySelector('textarea')!;
		const back = root.querySelector('dialog button')!, done = root.querySelector('a')!;
		const tab = (shiftKey = false) => {
			const event = new KeyboardEvent('keydown', {key: 'Tab', shiftKey, bubbles: true, cancelable: true});
			document.activeElement!.dispatchEvent(event);
			expect(event.defaultPrevented).toBe(true);
			return document.activeElement;
		};
		const asideMark = [52, 760, 'Lay aside'.length * 12, 2];
		const sealWidth = 'Seal letter'.length * 12;
		const sealMark = [588 - sealWidth, 760, sealWidth, 2];
		expect(tab()).toBe(back);
		expect(marks).toContainEqual(asideMark);
		expect(tab()).toBe(done);
		expect(marks).toContainEqual(sealMark);
		expect(marks).not.toContainEqual(asideMark);
		expect(tab()).toBe(body);
		expect(marks).not.toContainEqual(sealMark);
		expect(tab(true)).toBe(done);
		expect(tab(true)).toBe(back);
		expect(tab(true)).toBe(body);
	} finally { editor.dispose(); root.remove(); }
});

test('held writing paper composes in front of opaque walls and window glazing at close range', () => {
	const {w, root} = writingDesk();
	const editor = createLetterEditor(w, root, new VisitorLetterDraft(), 'owner@example.org', undefined);
	const viewer = new T.PerspectiveCamera();
	const wall = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshStandardMaterial());
	const glass = new T.Mesh(wall.geometry, new T.MeshStandardMaterial({transparent: true, opacity: 0.6}));
	wall.position.z = -0.24;
	glass.position.z = -0.23;
	glass.renderOrder = 2;
	w.scene.add(wall, glass);
	try {
		editor.open(viewer);
		w.scene.updateMatrixWorld(true);
		const sheet = w.scene.getObjectByName('Correspondence paper') as T.Mesh<T.PlaneGeometry, T.MeshStandardMaterial>;
		const ray = new T.Raycaster(new T.Vector3(), new T.Vector3(0, 0, -1));
		ray.layers.enable(visitorLayer);
		const hits = ray.intersectObjects([wall, glass, sheet]);
		expect(hits[0]?.object).toBe(glass);
		expect(hits.at(-1)?.object).toBe(sheet);
		expect(sheet.material.transparent).toBe(true);
		expect(sheet.material.depthTest).toBe(false);
		expect(sheet.renderOrder).toBeGreaterThan(glass.renderOrder);
	} finally { editor.dispose(); root.remove(); }
});

test('vertical keys follow soft manuscript wraps and carry a selection across a short row', () => {
	const {w, root} = writingDesk();
	const draft = new VisitorLetterDraft();
	draft.body = 'a'.repeat(60) + '\nXY\n' + 'b'.repeat(60);
	const editor = createLetterEditor(w, root, draft, 'owner@example.org', undefined);
	const body = root.querySelector('textarea')!;
	const press = (key: string, shiftKey = false) => {
		const event = new KeyboardEvent('keydown', {key, shiftKey, bubbles: true, cancelable: true});
		body.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
		return [body.selectionStart, body.selectionEnd, body.selectionDirection];
	};
	try {
		editor.open(new T.PerspectiveCamera());
		body.setSelectionRange(10, 10);
		// The paper holds 44 glyphs per line at the fixture's measured width.
		expect(press('ArrowDown').slice(0, 2)).toEqual([54, 54]);
		expect(press('ArrowDown').slice(0, 2)).toEqual([63, 63]);
		expect(press('ArrowDown').slice(0, 2)).toEqual([74, 74]);
		expect(press('ArrowUp', true)).toEqual([63, 74, 'backward']);
		expect(press('ArrowUp', true)).toEqual([54, 74, 'backward']);
		expect(press('ArrowDown', true)).toEqual([63, 74, 'backward']);
		expect(press('ArrowDown', true).slice(0, 2)).toEqual([74, 74]);
		expect(press('ArrowDown', true)).toEqual([74, 118, 'forward']);
	} finally { editor.dispose(); root.remove(); }
});

test('clicking after the last glyph on a wrapped page keeps the caret on that row until ArrowDown', () => {
	const {w, root, marks} = writingDesk();
	const draft = new VisitorLetterDraft();
	draft.body = 'a'.repeat(44 * 17);
	const editor = createLetterEditor(w, root, draft, 'owner@example.org', undefined);
	const body = root.querySelector('textarea')!;
	const viewer = new T.PerspectiveCamera();
	try {
		editor.open(viewer);
		body.setSelectionRange(0, 0);
		body.dispatchEvent(new Event('selectionchange'));
		const sheet = w.scene.getObjectByName('Correspondence paper')!;
		// Aim at the outer margin alongside row 14 (baseline 663 on the 640×790 sheet).
		const at = sheet.localToWorld(new T.Vector3((605 - 320) * .29 / 640, (395 - 663) * .29 / 640, 0));
		editor.pick(new T.Raycaster(viewer.position, at.sub(viewer.position).normalize()));
		body.dispatchEvent(new Event('selectionchange'));
		expect(body.selectionStart).toBe(44 * 14);
		expect(marks).toContainEqual([580, 642, 1.5, 26]);
		body.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowDown', bubbles: true, cancelable: true}));
		expect(body.selectionStart).toBe(44 * 15);
		expect(marks).toContainEqual([580, 148, 1.5, 26]);
	} finally { editor.dispose(); root.remove(); }
});

test.each(['Win32', 'MacIntel'])('line-boundary keys select the painted line on %s', platform => {
	const original = Object.getOwnPropertyDescriptor(navigator, 'platform');
	Object.defineProperty(navigator, 'platform', {configurable: true, value: platform});
	const {w, root, marks} = writingDesk();
	const draft = new VisitorLetterDraft();
	draft.body = 'm'.repeat(200);
	const editor = createLetterEditor(w, root, draft, 'owner@example.org', undefined);
	const body = root.querySelector('textarea')!;
	const apple = platform === 'MacIntel';
	const key = (name: string, modifiers: KeyboardEventInit = {}) => {
		const e = new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true, ...modifiers});
		body.dispatchEvent(e);
		return e.defaultPrevented;
	};
	try {
		editor.open(new T.PerspectiveCamera());
		body.cols = 9;
		body.setSelectionRange(55, 55);
		expect(key(apple ? 'ArrowRight' : 'End', {metaKey: apple})).toBe(true);
		expect(body.selectionEnd).toBe(88);
		expect(marks).toContainEqual([580, 186, 1.5, 26]);
		expect(key(apple ? 'ArrowLeft' : 'Home', {shiftKey: true, metaKey: apple})).toBe(true);
		expect([body.selectionStart, body.selectionEnd, body.selectionDirection]).toEqual([44, 88, 'backward']);
		expect(key(apple ? 'ArrowRight' : 'End', {shiftKey: true, metaKey: apple})).toBe(true);
		expect([body.selectionStart, body.selectionEnd]).toEqual([88, 88]);
		expect(key(apple ? 'ArrowUp' : 'Home', apple ? {metaKey: true} : {ctrlKey: true})).toBe(false);
		expect(key('ArrowLeft', {altKey: true})).toBe(false);
		if (apple) expect(key('End')).toBe(false);
	} finally {
		editor.dispose(); root.remove();
		if (original) Object.defineProperty(navigator, 'platform', original);
		else Reflect.deleteProperty(navigator, 'platform');
	}
});

test('dragging in either direction selects a passage across a soft wrap and keeps its native editing range', () => {
	const {w, root} = writingDesk();
	const draft = new VisitorLetterDraft();
	draft.body = 'a'.repeat(44) + 'b'.repeat(44);
	const editor = createLetterEditor(w, root, draft, 'owner@example.org', undefined);
	const body = root.querySelector('textarea')!;
	const viewer = new T.PerspectiveCamera();
	try {
		editor.open(viewer);
		const sheet = w.scene.getObjectByName('Correspondence paper')!;
		const ray = (x: number, y: number) => {
			const at = sheet.localToWorld(new T.Vector3((x - 320) * .29 / 640, (395 - y) * .29 / 640, 0));
			return new T.Raycaster(viewer.position, at.sub(viewer.position).normalize());
		};
		const first = ray(52 + 36 * 12, 169), last = ray(52 + 7 * 12, 207);
		const forward = editor.beginPointer(first, false)!;
		forward.move!(last);
		expect([body.selectionStart, body.selectionEnd, body.selectionDirection]).toEqual([36, 51, 'forward']);
		forward.release(last);
		const backward = editor.beginPointer(last, false)!;
		backward.move!(first);
		backward.release(first);
		expect([body.selectionStart, body.selectionEnd, body.selectionDirection]).toEqual([36, 51, 'backward']);
		expect(editor.beginPointer(ray(-100, 207), false)).toBeUndefined();
		expect(body.value.slice(body.selectionStart, body.selectionEnd)).toBe('a'.repeat(8) + 'b'.repeat(7));
		body.setRangeText('ink', body.selectionStart, body.selectionEnd, 'end');
		body.dispatchEvent(new Event('input'));
		expect(draft.body).toBe('a'.repeat(36) + 'ink' + 'b'.repeat(37));
		expect(editor.active).toBe(true);
	} finally { editor.dispose(); root.remove(); }
});

test('a deliberately blank letter survives laying it aside and replacing the editor until the visitor changes', () => {
	const {w, root} = writingDesk();
	const draft = new VisitorLetterDraft();
	const makeEditor = () => createLetterEditor(w, root, draft, 'owner@example.org', undefined);
	let editor = makeEditor();
	const viewer = new T.PerspectiveCamera();
	try {
		editor.open(viewer);
		const body = root.querySelector('textarea')!;
		expect(body.value).toContain('Dear Thomas,');
		body.value = '';
		body.dispatchEvent(new Event('input'));
		editor.close();
		editor.open(viewer);
		expect(body.value).toBe('');
		editor.dispose();
		editor = makeEditor();
		editor.open(viewer);
		const replacement = root.querySelector('textarea')!;
		expect(replacement.value).toBe('');
		draft.setVisitor('new writer');
		editor.open(viewer);
		expect(replacement.value).toContain('Dear Thomas,');
	} finally { editor.dispose(); root.remove(); }
});

test('the manuscript reflows above a phone keyboard at a readable projected size', () => {
	const {w, root, fonts} = writingDesk();
	Object.defineProperties(root, { clientWidth: {value: 390}, clientHeight: {value: 844} });
	const camera = new T.PerspectiveCamera(60, 390 / 844, 0.01, 100);
	const editor = createLetterEditor(w, root, new VisitorLetterDraft(), 'owner@example.org', undefined);
	const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
	const viewport = Object.assign(new EventTarget(), {height: 844, offsetTop: 0});
	Object.defineProperty(window, 'visualViewport', {value: viewport, configurable: true});
	try {
		editor.open(camera);
		const sheet = w.scene.getObjectByName('Correspondence paper') as T.Mesh<T.PlaneGeometry>;
		const body = root.querySelector('textarea')!;
		const caret = body.selectionStart;
		for (const height of [844, 320, 844]) {
			viewport.height = height;
			viewport.dispatchEvent(new Event('resize'));
			const point = (y: number) => {
				const p = new T.Vector3(0, y * sheet.geometry.parameters.height, 0);
				return (1 - sheet.localToWorld(p).project(camera).y) * 422;
			};
			expect(point(0.5)).toBeGreaterThan(0);
			expect(point(-0.5)).toBeLessThan(height);
			const size = Number(fonts.get('Dear Thomas,')?.match(/(\d+)px/)?.[1]);
			expect(size * (point(-0.5) - point(0.5)) / 790).toBeGreaterThanOrEqual(16);
			expect(body.selectionStart).toBe(caret);
		}
	} finally {
		editor.dispose();
		root.remove();
		if (original) Object.defineProperty(window, 'visualViewport', original);
		else Reflect.deleteProperty(window, 'visualViewport');
	}
});
