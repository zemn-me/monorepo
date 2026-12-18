import * as T from 'three';
import { buildHearth } from './hearth.js';
import { createSceneWorkshop } from './scene-workshop.js';
import { expect, test } from '@jest/globals';
import { heatPumpMode } from './heat-pump.js';

test('a warming day moves from heating through standby into cooling without cycling near a threshold', () => {
	let mode: ReturnType<typeof heatPumpMode> = 'idle';
	const modes = [20, 21.5, 22, 22.5, 24, 22.5, 22].map(temp => {
		mode = heatPumpMode(temp, mode);
		return mode;
	});
	expect(modes).toEqual([
		'heating',
		'heating',
		'idle',
		'idle',
		'cooling',
		'cooling',
		'idle',
	]);
});

test('the summer front clears the live grate, then returns after the fire dies away', () => {
	const scene = new T.Scene();
	const surface = new T.Texture();
	const workshop = createSceneWorkshop(scene, surface, surface, surface);
	workshop.surface = (width, height) => ({ width, height, texture: new T.CanvasTexture({} as HTMLCanvasElement), redraw() {} });
	const fire = buildHearth(workshop);
	const calm = { draw: 0, heat: 0, leanX: 0, leanZ: 0 };
	const cover = scene.getObjectByName('Cast-iron summer front')!;
	const light = scene.getObjectByName('Firelight') as T.PointLight;
	fire.advance(false, 0.05, calm);
	expect(cover.visible).toBe(true);
	expect(light.intensity).toBe(0);
	fire.advance(true, 1, calm);
	expect(cover.visible).toBe(false);
	expect(light.intensity).toBeGreaterThan(0);
	fire.advance(false, 0.05, calm);
	expect(cover.visible).toBe(false);
	fire.advance(false, 2, calm);
	expect(light.intensity).toBe(0);
	expect(cover.visible).toBe(true);
});

test('the single mantel wick stays lit and leans into the room draught with a cold grate', () => {
	const scene = new T.Scene();
	const surface = new T.Texture();
	const workshop = createSceneWorkshop(scene, surface, surface, surface);
	workshop.surface = (width, height) => ({ width, height, texture: new T.CanvasTexture({} as HTMLCanvasElement), redraw() {} });
	const hearth = buildHearth(workshop);
	const flames = scene.getObjectsByProperty('name', 'Mantel candle flame') as T.Mesh[];
	const lights = scene.getObjectsByProperty('name', 'Mantel candlelight') as T.PointLight[];
	expect(flames).toHaveLength(1);
	expect(lights).toHaveLength(1);
	hearth.advance(false, 0.1, { draw: 0.8, heat: 0, leanX: 0.16, leanZ: 0 });
	const flame = flames[0]!;
	const light = lights[0]!;
	expect(flame.material).toBeInstanceOf(T.MeshBasicMaterial);
	expect(flame.rotation.z).toBeLessThan(-0.1);
	expect(light.intensity).toBeGreaterThan(0);
	expect(light.position.distanceTo(flame.position)).toBeLessThan(0.02);
});
