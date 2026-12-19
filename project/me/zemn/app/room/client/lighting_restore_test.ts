import { summer, winter } from '#root/ts/time/season.js';
import { expect, test } from '@jest/globals';
import * as T from 'three';
import { studyWindows } from './room-dimensions.js';
import { buildSashWindow } from './sash-window.js';
import { createSceneWorkshop } from './scene-workshop.js';
import { bakeStudyContacts } from './surface-contact.js';
import { buildWindowWeather } from './window-weather.js';

test('fixed lighting repaints both contact fields, both sash images and every reflection face after each loss', () => {
	const scene = new T.Scene(), texture = new T.Texture();
	const workshop = createSceneWorkshop(scene, texture, texture, texture);
	workshop.surface = (width, height) => ({width, height, redraw() {}, texture: new T.CanvasTexture({} as HTMLCanvasElement)});
	const bound = new T.WebGLCubeRenderTarget(16);
	let target: T.WebGLRenderTarget | null = bound, face = 4, level = 1;
	const writes = new Map<T.WebGLRenderTarget, number[]>();
	const disposed = new Set<T.WebGLRenderTarget>();
	const adapter = {
		coordinateSystem: T.WebGLCoordinateSystem, xr: {enabled: true},
		getRenderTarget: () => target, getActiveCubeFace: () => face, getActiveMipmapLevel: () => level,
		setRenderTarget(next: T.WebGLRenderTarget | null, f = 0, m = 0) { target = next; face = f; level = m; },
		render() {
			expect(adapter.xr.enabled).toBe(false);
			const t = target!;
			if (!writes.has(t)) {
				writes.set(t, []);
				t.addEventListener('dispose', () => disposed.add(t));
			}
			writes.get(t)!.push(face);
		},
	};
	const renderer = adapter as unknown as T.WebGLRenderer;
	const floor = new T.MeshStandardMaterial(), blotter = new T.MeshStandardMaterial();
	const foot = new T.Mesh(new T.BoxGeometry(0.1, 0.1, 0.1), floor);
	const inkstand = foot.clone();
	inkstand.position.y = 1.05;
	scene.add(foot, inkstand);
	const contacts = bakeStudyContacts(renderer, workshop, [floor], {x:0, z:0, height:1, width:1, depth:1, material:blotter}, [inkstand], [foot]);
	const finish = floor.onBeforeCompile;
	const targets: T.Object3D[] = [], windows = studyWindows.map(opening => buildSashWindow(workshop, targets, opening));
	const weather = buildWindowWeather(workshop, renderer, [new T.PointLight(),new T.PointLight(),new T.PointLight(),new T.PointLight()],
		() => {}, new T.DirectionalLight(), new T.HemisphereLight(), new T.Color(), windows, targets,
		{apple:new T.Group(),birch:new T.Group(),spruce:new T.Group()},
		{grass:texture,fields:texture,hay:texture,fieldwork:texture,haycut:texture,lunarAlbedo:texture,bankStone:texture,bankStoneNormal:texture,path:texture,grassNormal:texture,pathNormal:texture,
			boards:texture,slate:texture,stone:texture,wood:texture,brick:texture,brickNormal:texture,woodland:{bare:texture,leaf:texture,thorn:texture}});
	const widths = studyWindows.map(opening => opening.width);
	weather.updateClimate(new Date('2026-06-14T12:00Z'), {zone:'Europe/London',season:summer}, 0, 'Local', 'Clear');
	weather.advance(0, widths);
	expect(weather.progress).toBe(1);
	weather.primeReflection(0);
	function check() {
		expect([target, face, level, adapter.xr.enabled]).toEqual([bound,4,1,true]);
		expect([floor.aoMap, blotter.aoMap]).toEqual(contacts.targets.map(t => t.texture));
		expect(floor.onBeforeCompile).toBe(finish);
		expect(foot.parent).toBe(scene);
		expect(inkstand.parent).toBe(scene);
		for (const t of contacts.targets) expect(writes.get(t)).toEqual([0]);
		const [interior, ...sashes] = weather.reflections;
		for (const t of [weather.exterior, interior!]) expect(writes.get(t)).toEqual([0,1,2,3,4,5]);
		expect(sashes).toHaveLength(2);
		for (const sash of sashes) expect(writes.get(sash)).toEqual([0]);
		// Every intermediate depth target is released each time.
		const retained = new Set<T.WebGLRenderTarget>([...contacts.targets, weather.exterior, ...weather.reflections]);
		expect([...writes.keys()].filter(t => !retained.has(t)).every(t => disposed.has(t))).toBe(true);
	}
	check();
	for (const now of [1000, 2000]) {
		writes.clear(); // Context loss discards all framebuffer contents.
		contacts.repaint();
		weather.restoreLighting(now);
		check();
		writes.clear();
		weather.advance(now + 300, widths);
		expect(writes.size).toBe(0);
	}
	// A winter sunrise lies southeast of the study, sunset southwest.
	// Read the actual area lights after each instrument transition settles.
	const windowsills=scene.children.filter((o): o is T.RectAreaLight=>o instanceof T.RectAreaLight);
	function westernLight(hour: string, now: number) {
		const date=new Date('2026-12-15T'+hour+'Z');
		weather.updateClimate(date,{zone:'Europe/London',season:winter},now,'Local','Clear');
		weather.advance(now+2000,widths);
		return windowsills.map(light=>({colour:light.color.clone(), intensity:light.intensity}));
	}
	const dawn=westernLight('07:55',10_000), dusk=westernLight('15:55',20_000);
	expect(dawn[1]!.colour.b / dawn[1]!.colour.r).toBeGreaterThan(dusk[1]!.colour.b / dusk[1]!.colour.r);
	expect(dusk[1]!.intensity/dusk[0]!.intensity).toBeGreaterThan(dawn[1]!.intensity/dawn[0]!.intensity);

});
