import { expect, test } from '@jest/globals';
import * as T from 'three';
import { CurtainMotion } from './curtain-motion.js';
import { hangCurtains } from './curtains.js';
import { createSceneWorkshop } from './scene-workshop.js';

test('the keyboard buttons operate each actual curtain, and mirror a pull on the cloth', () => {
	const host = document.createElement('div');
	document.body.append(host);
	const map = new T.Texture();
	const workshop = createSceneWorkshop(new T.Scene(), map, map, map);
	workshop.surface = (width, height) => ({width, height, texture: new T.CanvasTexture(document.createElement('canvas')), redraw() {}});
	const panels: T.Object3D[] = [];
	const curtains = hangCurtains(workshop, panels, host);
	const [south, west] = Array.from(host.querySelectorAll('button'));
	expect([south?.textContent, west?.textContent]).toEqual(['South window curtains', 'West window curtains']);
	expect(south!.tabIndex).toBe(0);
	south!.focus();
	expect(document.activeElement).toBe(south);
	const [southOpen, westOpen] = curtains(0);
	south!.click();
	expect(south!.getAttribute('aria-pressed')).toBe('true');
	expect(west!.getAttribute('aria-pressed')).toBe('false');
	const [southDrawn, westDrawn] = curtains(1);
	expect(southDrawn).toBeLessThan(southOpen!);
	expect(westDrawn).toBe(westOpen);
	panels[0]!.userData.toggleCurtain();
	expect(south!.getAttribute('aria-pressed')).toBe('false');
	expect(curtains(20)).toEqual([southOpen, westOpen]);
	curtains.disconnect();
	expect(host.querySelector('button')).toBeNull();
	host.remove();
});

test('reduced motion snaps button and cloth pulls to their endpoints on the next frame', () => {
	const previous = Object.getOwnPropertyDescriptor(window, 'matchMedia');
	const preference = { matches: false };
	Object.defineProperty(window, 'matchMedia', { configurable: true, value: (query: string) => {
		expect(query).toBe('(prefers-reduced-motion: reduce)');
		return preference;
	} });
	try {
		const host = document.createElement('div');
		const map = new T.Texture();
		const workshop = createSceneWorkshop(new T.Scene(), map, map, map);
		workshop.surface = (width, height) => ({ width, height, texture: new T.CanvasTexture(document.createElement('canvas')), redraw() {} });
		const panels: T.Mesh[] = [];
		const curtains = hangCurtains(workshop, panels, host);
		const south = host.querySelector('button')!;
		south.click();
		const [open] = curtains(0);
		curtains(0.1);
		const cloth = panels[0]!.morphTargetInfluences!;
		expect(cloth[0]).toBeGreaterThan(0);
		expect(cloth[0]).toBeLessThan(1);
		const gust = { x: 0, z: 3 };
		const openSash = [{ openArea: 0.8 }];
		curtains(0.1, gust, openSash);
		expect(cloth[1]).toBeGreaterThan(0);
		preference.matches = true;
		const [dimmed] = curtains(0);
		expect(cloth[0]).toBe(1);
		panels[0]!.userData.toggleCurtain();
		expect(curtains(0)[0]).toBe(open);
		expect(cloth[0]).toBe(0);
		expect(south.getAttribute('aria-pressed')).toBe('false');
		south.click();
		expect(curtains(0)[0]).toBe(dimmed);
		expect(cloth[0]).toBe(1);
		for (let i = 0; i < 5; i++) {
			curtains(0.1, gust, openSash);
			expect(cloth[1]).toBe(0);
		}
		preference.matches = false;
		curtains(0.1, gust, openSash);
		expect(cloth[1]).toBeGreaterThan(0);
		curtains.disconnect();
	} finally {
		if (previous) Object.defineProperty(window, 'matchMedia', previous);
		else Reflect.deleteProperty(window, 'matchMedia');
	}
});

test('a longer pull takes longer and reversing it preserves the carrier velocity', () => {
	const short = new CurtainMotion(.55, 2), long = new CurtainMotion(2, 2);
	const pole = {x:1, y:2, z:3};
	let stopped = false;
	for (const motion of [short,long]) {
		motion.pull(true,false,pole,() => () => { stopped = true; });
		motion.step(1.2);
	}
	expect(short.value).toBeGreaterThan(.9);
	expect(long.value).toBeLessThan(.6);
	const speed = long.speed;
	long.pull(false,false,pole,(position,stroke) => {
		expect(position).toBe(pole);
		expect(stroke.velocity).toBeCloseTo(speed * 2);
		expect(stroke.remaining).toBeCloseTo(-long.value * 2);
		return undefined;
	});
	expect(stopped).toBe(true);
	expect(long.speed).toBe(speed);
	long.step(.8);
	expect(long.speed).toBeLessThan(0);
});
