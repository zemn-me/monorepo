import { expect, test } from '@jest/globals';
import * as T from 'three';
import { buildHeatPump } from './heat-pump.js';
import { correspondenceAddress } from './entry.js';
import { mailDraft } from './letter-editor.js';
import { createSceneWorkshop } from './scene-workshop.js';
import { fitWritingCase } from './writing-case.js';
import { buildWritingDesk } from './writing-desk.js';

function workshop() {
	const texture = new T.Texture<HTMLImageElement>();
	const w = createSceneWorkshop(new T.Scene(), texture, texture, texture);
	w.surface = (width, height) => ({ width, height, texture: new T.CanvasTexture({} as HTMLCanvasElement), redraw() {} });
	return { w, texture };
}

test('the exposed pen and blank paper can be selected on the blotter', () => {
	const { w, texture } = workshop();
	const targets: T.Object3D[] = [];
	buildWritingDesk(w, texture, { author: 'A', role: '', host: '', skills: '', email: 'a@example.org' },
		[], targets, buildHeatPump(w), { visitor: () => undefined });
	w.finishStaticMeshes();
	w.scene.updateMatrixWorld(true);
	for (const [x, z, name] of [[0.70, -0.47, 'Writing pen'], [0.39, -0.69, 'Blank writing paper']] as const) {
		const ray = new T.Raycaster(new T.Vector3(x, 1.1, z), new T.Vector3(0, -1, 0));
		const hit = ray.intersectObjects(w.scene.children, true)[0]!.object;
		expect(hit.name).toBe(name);
		expect(targets).toContain(hit);
		expect(hit.userData.writeLetter).toBe(true);
	}
});

test('the lid exposes the visiting card as a writing target and conceals it again', () => {
	const { w } = workshop();
	const targets: T.Object3D[] = [];
	const profile = { author: 'A', role: '', host: '', skills: '', email: 'a@example.org', biography: [], links: [] };
	const advance = fitWritingCase(w, targets, profile, 0, 0, 0);
	const card = targets.find(part => part.name === 'Visiting card in writing case')!;
	const handle = targets.find(part => part !== card)!;
	advance(1);
	expect(card.userData.writeLetter).toBe(false);
	handle.userData.useFitting();
	advance(1);
	expect(card.userData.writeLetter).toBe(true);
	handle.userData.useFitting();
	advance(1);
	expect(card.userData.writeLetter).toBe(false);
});

test('without an address the exposed card still closes the writing case', () => {
	const { w } = workshop();
	const targets: T.Object3D[] = [];
	const profile = { author: 'A', role: '', host: '', skills: '', email: correspondenceAddress([]), biography: [], links: [] };
	const advance = fitWritingCase(w, targets, profile, 0, 0, 0);
	const card = targets.find(part => part.name === 'Visiting card in writing case')!;
	card.userData.useFitting();
	advance(1);
	expect(card.parent!.rotation.x).toBeLessThan(-0.4);
	expect(card.userData.writeLetter).toBe(false);
	card.userData.useFitting();
	advance(1);
	expect(card.parent!.rotation.x).toBeCloseTo(0);
});

test('the mail draft keeps header-like text inside its field and preserves Unicode and line breaks', () => {
	const url = new URL(mailDraft('a+desk@example.org', {
		subject: 'A&B\r\nBcc: other', body: '一?#%\n&cc=x\ud800',
	}));
	expect(url.protocol).toBe('mailto:');
	expect(decodeURIComponent(url.pathname)).toBe('a+desk@example.org');
	expect([...url.searchParams]).toEqual([['subject', 'A&B Bcc: other'], ['body', '一?#%\r\n&cc=x�']]);
	expect(url.hash).toBe('');
});
