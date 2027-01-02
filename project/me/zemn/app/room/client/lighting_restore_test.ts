import { summer, winter } from '#root/ts/time/season.js';
import { expect, test } from '@jest/globals';
import * as T from 'three';
import { warmReflectionDetails } from './prepare-view.js';
import { studyWindows } from './room-dimensions.js';
import { buildSashWindow } from './sash-window.js';
import { createSceneWorkshop } from './scene-workshop.js';
import { bakeStudyContacts } from './surface-contact.js';
import { buildWindowWeather, directSunColour } from './window-weather.js';

test('the direct beam reddens with atmospheric path length and aerosol loading',()=>{
	const colour=(height:number,mist:number)=>directSunColour(new T.Color(),height,mist);
	const noon=colour(1,0),low=colour(0.1,0),horizon=colour(0,0),hazy=colour(0.1,1);
	for(const c of [noon,low,horizon,hazy]) {
		expect(c.r).toBe(1);
		expect(c.g).toBeLessThan(c.r);
		expect(c.b).toBeLessThan(c.g);
		expect(c.b).toBeGreaterThan(0);
	}
	expect(low.b).toBeLessThan(noon.b);
	expect(horizon.b).toBeLessThan(low.b);
	expect(hazy.g).toBeLessThan(low.g);
	expect(colour(-1,0)).toEqual(horizon);
});

test('fixed lighting repaints both contact fields, both sash images and every reflection face after each loss', async () => {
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
	const sun=new T.DirectionalLight();
	const weather = buildWindowWeather(workshop, renderer, [new T.PointLight(),new T.PointLight(),new T.PointLight(),new T.PointLight()],
		() => {}, sun, new T.HemisphereLight(), new T.Color(), windows, targets,
		{apple:new T.Group(),birch:new T.Group(),spruce:new T.Group()},
		{grass:texture,fields:texture,hay:texture,fieldwork:texture,haycut:texture,lunarAlbedo:texture,bankStone:texture,bankStoneNormal:texture,path:texture,grassNormal:texture,pathNormal:texture,
			boards:texture,slate:texture,stone:texture,wood:texture,brick:texture,brickNormal:texture,woodland:{bare:texture,leaf:texture,thorn:texture}});
	const widths = studyWindows.map(opening => opening.width);
	weather.updateClimate(new Date('2026-06-14T12:00Z'), {zone:'Europe/London',season:summer}, 0, 'Local', 'Clear', 'Local', true);
	expect(writes.has(weather.exterior)).toBe(false);
	expect(weather.progress).toBe(1);
	let prepared=false;
	// Even with every window dry, both bead shaders and the exterior
	// rain must get real screen and reflected draws during preparation.
	const samples:T.Object3D[]=[];
	scene.traverse(part=>{ if(part.userData.rainSurvey) samples.push(part); });
	expect(samples).toHaveLength(3);
	const beads=samples.filter((part):part is T.InstancedMesh=>part instanceof T.InstancedMesh);
	expect(new Set(beads.map(part=>(part.material as T.ShaderMaterial).fragmentShader)).size).toBe(2);
	const visible=new Set<T.Object3D>();
	warmReflectionDetails(scene,mirror=>{
		scene.traverseVisible(part=>visible.add(part));
		for(const part of samples) {
			expect(mirror.has(part) && visible.has(part)).toBe(true);
			expect(part.frustumCulled).toBe(false);
		}
	});
	visible.clear();
	scene.traverseVisible(part=>visible.add(part));
	expect(beads.some(part=>visible.has(part))).toBe(false);
	const entranceProgress:number[]=[];
	await weather.prepareStudyReflections(0, async () => {}, async () => {
		const [cube,...sashes]=weather.reflections;
		expect(scene.environment).toBe(cube!.texture);
		expect(writes.get(cube!)).toEqual([0,1,2,3,4,5]);
		expect(sashes.every(sash=>!writes.has(sash))).toBe(true);
		prepared=true;
	}, fraction=>entranceProgress.push(fraction));
	expect(entranceProgress).toEqual(Array.from({length:10},(_,i)=>(i+1)/10));
	expect(prepared).toBe(true);
	expect(writes.has(weather.houseReflection)).toBe(false);
	weather.setPassage(true,false);
	for(let face=0;face<6;face++) expect(weather.advanceHouseReflection()).toBe(true);
	expect(writes.get(weather.houseReflection)).toEqual([0,1,2,3,4,5]);
	weather.setPassage(false,false);
	weather.setPassage(true,false);
	expect(weather.advanceHouseReflection()).toBe(false);
	weather.setPassage(false,false);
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
		const retained = new Set<T.WebGLRenderTarget>([...contacts.targets, weather.exterior, weather.houseReflection, ...weather.reflections]);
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
		const sky=scene.getObjectByName('Solar sky') as T.Mesh<T.BufferGeometry,T.ShaderMaterial>;
		expect(sky.material.uniforms.sunColor!.value).toEqual(sun.color);
		return windowsills.map(light=>({colour:light.color.clone(), intensity:light.intensity}));
	}
	// Sample above the winter horizon, while the directional light represents the Sun.
	const dawn=westernLight('08:35',10_000), dusk=westernLight('15:15',20_000);
	expect(dawn[1]!.colour.b / dawn[1]!.colour.r).toBeGreaterThan(dusk[1]!.colour.b / dusk[1]!.colour.r);
	expect(dusk[1]!.intensity/dusk[0]!.intensity).toBeGreaterThan(dawn[1]!.intensity/dawn[0]!.intensity);

	// Open the house and finish the fixed landing reflection.
	// Opening the door again must never move the study's windows or
	// replace the reflection used by the desk and other study furniture.
	const fixedWindows = windowsills.map(light => {
		light.updateMatrixWorld();
		return light.matrixWorld.clone();
	});
	const studyEnvironment = scene.environment;
	weather.setPassage(true);
	writes.clear();
	weather.advance(24_000, widths);
	expect(writes.get(weather.houseReflection)).toBeUndefined();
	const captures=()=>Array.from(writes.values()).reduce((sum,faces)=>sum+faces.length,0);
	let lastCapture=-Infinity;
	for (let frame = 0; frame < 180; frame++) {
		const before=captures();
		weather.advance(24_400 + frame * 17, widths);
		const captured=captures()>before;
		if(captured) {
			expect((frame-lastCapture)*17).toBeGreaterThanOrEqual(60);
			lastCapture=frame;
		}
	}
	expect(writes.get(weather.houseReflection)).toEqual([0, 1, 2, 3, 4, 5]);
	writes.clear();
	weather.setPassage(false);
	weather.setPassage(true);
	for(let frame=0;frame<60;frame++) weather.advance(28_000+17*frame,widths);
	expect(writes.get(weather.houseReflection)).toBeUndefined();
	expect(scene.environment).toBe(studyEnvironment);
	windowsills.forEach((light, index) => {
		light.updateMatrixWorld();
		expect(light.matrixWorld.elements).toEqual(fixedWindows[index]!.elements);
	});

});
