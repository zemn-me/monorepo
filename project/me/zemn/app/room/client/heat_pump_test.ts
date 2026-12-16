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
