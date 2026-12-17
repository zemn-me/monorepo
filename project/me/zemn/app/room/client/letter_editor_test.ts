import { VisitorLetterDraft } from './letter-draft.js';
import { expect, test } from '@jest/globals';
import * as T from 'three';
import { visitorLayer } from './visitor-layer.js';
import { createLetterEditor } from './letter-editor.js';
import { createSceneWorkshop } from './scene-workshop.js';

test('editing, changing focus and returning to the desk preserve a letter until an explicit mail handoff', () => {
	const root = document.createElement('div');
	document.body.append(root);
	const tex = new T.Texture();
	const w = createSceneWorkshop(new T.Scene(), tex, tex, tex);
	const editor = createLetterEditor(w, root, { subject: '', body: '' }, 'owner@example.org', undefined);
	const dialog = root.querySelector('dialog')!;
	// jsdom has no top layer. Keep the substitute local to this dialog.
	dialog.showModal = () => { dialog.open = true; };
	dialog.close = () => { dialog.open = false; };
	const opened: URL[] = [];
	root.addEventListener('click', event => {
		if (event.target instanceof HTMLAnchorElement) {
			event.preventDefault();
			opened.push(new URL(event.target.href));
		}
	}, true);
	try {
		const viewer = new T.Object3D();
		editor.open(viewer);
		const subject = dialog.querySelector('input')!, body = dialog.querySelector('textarea')!;
		subject.focus();
		subject.value = 'Coffee & tea?';
		subject.dispatchEvent(new Event('input'));
		body.focus();
		body.value = 'Tuesday\n三点';
		body.dispatchEvent(new Event('input'));
		dialog.querySelector('button')!.click();
		expect(editor.active).toBe(false);
		expect(opened).toHaveLength(0);
		editor.open(viewer);
		expect(subject.value).toBe('Coffee & tea?');
		expect(body.value).toBe('Tuesday\n三点');
		body.value += '!';
		body.dispatchEvent(new Event('input'));
		body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		expect(editor.active).toBe(false);
		expect(opened).toHaveLength(0);
		editor.open(viewer);
		dialog.querySelector('a')!.click();
		expect(editor.active).toBe(false);
		expect(opened).toHaveLength(1);
		expect(opened[0]!.pathname).toBe('owner@example.org');
		expect(opened[0]!.searchParams.get('body')).toBe('Tuesday\r\n三点!');
	} finally {
		editor.dispose();
		root.remove();
	}
});

test('changing visitor closes the desktop letter and clears its fields and mail handoff', () => {
	const root = document.createElement('div');
	const tex = new T.Texture();
	const workshop = createSceneWorkshop(new T.Scene(), tex, tex, tex);
	const draft = new VisitorLetterDraft();
	const editor = createLetterEditor(workshop, root, draft, 'owner@example.org', undefined);
	const dialog = root.querySelector('dialog')!;
	dialog.showModal = () => { dialog.open = true; };
	dialog.close = () => { dialog.open = false; };
	const subject = dialog.querySelector('input')!, body = dialog.querySelector('textarea')!;
	const finish = dialog.querySelector('a')!, viewer = new T.Object3D();
	try {
		for (const [from, to] of [[undefined, 'Alice'], ['Alice', 'Bob'], ['Bob', undefined]] as const) {
			draft.setVisitor(from);
			editor.open(viewer);
			expect(subject.value).toBe('');
			expect(body.value).toBe('');
			subject.value = 'Plans';
			body.value = 'A personal note';
			subject.dispatchEvent(new Event('input'));
			body.dispatchEvent(new Event('input'));
			draft.setVisitor(from);
			expect(dialog.open).toBe(true);
			expect(new URL(finish.href).searchParams.get('body')).toBe('A personal note');
			draft.setVisitor(to);
			expect(editor.active).toBe(false);
			expect(dialog.open).toBe(false);
			expect([subject.value, body.value, draft.subject, draft.body]).toEqual(['', '', '', '']);
			expect(finish.hasAttribute('href')).toBe(false);
		}
	} finally { editor.dispose(); }
});

test('a controller ray can edit either field, put the letter down and finish it without a DOM overlay', () => {
	const root = document.createElement('div');
	document.body.append(root);
	const tex = new T.Texture(), w = createSceneWorkshop(new T.Scene(), tex, tex, tex);
	const viewer = new T.Object3D();
	viewer.position.set(-0.8, 1.64, 2.3);
	viewer.rotation.y = 0.75;
	const labels = new Map<string, T.Vector2>();
	w.surface = (width, height, paint) => {
		const redraw = () => {
			labels.clear();
			paint({
				fillRect() {}, strokeRect() {},
				fillText(label: string, x: number, y: number) { labels.set(label, new T.Vector2(x / width, y / height)); },
			} as unknown as CanvasRenderingContext2D, width, height);
		};
		redraw();
		return { width, height, redraw, texture: new T.CanvasTexture({} as HTMLCanvasElement) };
	};
	const draft = new VisitorLetterDraft();
	const editor = createLetterEditor(w, root, draft, 'owner@example.org', {} as XRSession);
	const opened: URL[] = [];
	root.addEventListener('click', e => {
		if (e.target instanceof HTMLAnchorElement) { e.preventDefault(); opened.push(new URL(e.target.href)); }
	}, true);
	function press(label: string) {
		const key = labels.get(label)!;
		const panel = w.scene.children.find(child => child instanceof T.Mesh) as T.Mesh<T.PlaneGeometry>;
		const { width, height } = panel.geometry.parameters;
		const at = panel.localToWorld(new T.Vector3((key.x - 0.5) * width, (0.5 - key.y) * height, 0));
		const ray = new T.Raycaster(viewer.position, at.clone().sub(viewer.position).normalize());
		editor.aim(0, ray);
		const pointer = panel.children.find(part => part.visible)!;
		expect(pointer.getWorldPosition(new T.Vector3()).distanceTo(at)).toBeLessThan(1e-6);
		editor.pick(ray);
	}
	try {
		editor.open(viewer);
		const panel = w.scene.children.find(child => child instanceof T.Mesh)!;
		const probe = new T.PerspectiveCamera();
		expect(probe.layers.test(panel.layers)).toBe(false);
		const visitor = new T.PerspectiveCamera();
		visitor.layers.enable(visitorLayer);
		expect(visitor.layers.test(panel.layers)).toBe(true);
		press('h'); press('o'); press('←'); press('i'); press('→'); press('⌫');
		press('Return to desk');
		expect(editor.active).toBe(false);
		expect(opened).toHaveLength(0);
		editor.open(viewer);
		press('Subject · '); press('⇧'); press('A');
		press('Finish in mail app');
		expect(editor.active).toBe(false);
		expect(opened.map(url => [...url.searchParams])).toEqual([[['subject', 'A'], ['body', 'hi']]]);
		editor.open(viewer);
		draft.setVisitor(undefined);
		expect(editor.active).toBe(true);
		expect([...labels.keys()].join(' ')).toContain('hi');
		draft.setVisitor('Alice');
		expect(editor.active).toBe(false);
		expect(panel.visible).toBe(false);
		expect(labels.has('Subject · ')).toBe(true);
		expect([...labels.keys()].some(key => key.includes('hi'))).toBe(false);
		editor.open(viewer);
		press('Finish in mail app');
		expect([...opened[1]!.searchParams]).toEqual([['subject', ''], ['body', '']]);
	} finally {
		editor.dispose();
		root.remove();
	}
});
