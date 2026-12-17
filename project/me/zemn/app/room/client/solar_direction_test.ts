import { expect, test } from '@jest/globals';
import { studyClimate } from './weather.js';
import * as T from 'three';
import { buildGarden, solarDirection } from './garden.js';
test('at the equinox the sun rises to the left of a south-facing window and sets to the right', () => {
	expect(solarDirection(45, 0, -Math.PI / 2).x).toBeCloseTo(-1);
	expect(solarDirection(45, 0, Math.PI / 2).x).toBeCloseTo(1);
	const noon = solarDirection(45, 0, 0);
	expect(noon.z).toBeCloseTo(-Math.SQRT1_2);
	expect(noon.y).toBeCloseTo(Math.SQRT1_2);
	expect(solarDirection(-45, 0, 0).z).toBeGreaterThan(0);
	expect(solarDirection(45, 0, Math.PI).y).toBeLessThan(0);
});

test('Shanghai winter daylight spans a local morning and evening', () => {
	const climate = studyClimate.state(new Date('2026-12-14T18:00:00Z'), {
		zone: 'Asia/Shanghai',
		season: 0,
	});
	const localHour = (instant: number) =>
		new Intl.DateTimeFormat('en-GB', {
			timeZone: climate.zone,
			hour: '2-digit',
			hourCycle: 'h23',
		}).format(instant);
	expect(localHour(climate.sunrise!)).toBe('06');
	expect(localHour(climate.sunset!)).toBe('16');
	expect(new Date(climate.sunrise!).getUTCDate()).toBe(14);
	expect(new Date(climate.sunset!).getUTCDate()).toBe(15);
});

test('a polar winter day has no fabricated sunrise or sunset', () => {
	const climate = studyClimate.state(new Date('2026-12-21T12:00:00Z'), {
		zone: 'Europe/Oslo',
		season: 0,
	});
	expect(climate.sunrise).not.toBeNull();
	const arctic = studyClimate.state(new Date('2026-12-21T12:00:00Z'), {
		zone: 'America/Resolute',
		season: 0,
	});
	expect(arctic.polar).toBe('Polar night');
	expect(arctic.sunrise).toBeNull();
	expect(arctic.sunset).toBeNull();
});

test('drawing the curtains reduces indoor fill while the lawn and condenser retain the outdoor hemisphere', () => {
	const scene = new T.Scene();
	const garden = buildGarden(scene);
	const light = new T.HemisphereLight(0xffecce, 0xa38f78);
	const grille = scene.getObjectByName('Service garden condenser grille') as T.Mesh<T.CircleGeometry, T.MeshLambertMaterial>;
	const outdoorShaders = [garden.turf.material, grille.material].map(material => {
		const shader = { ...T.ShaderLib.lambert, uniforms: {} } as T.WebGLProgramParametersWithUniforms;
		material.onBeforeCompile(shader, {} as T.WebGLRenderer);
		return shader;
	});
	for (const uncovered of [1, 0.5, 0, 1]) {
		garden.setWindowLight(light, 0.8, uncovered);
		expect(light.intensity).toBeCloseTo(0.8 * (0.18 + 0.82 * uncovered));
		for (const shader of outdoorShaders) for (const [incident, blocked] of [
			[light.color, shader.uniforms.blockedSky!.value],
			[light.groundColor, shader.uniforms.blockedGround!.value],
		] as const) {
			const exterior = incident.clone().multiplyScalar(light.intensity).add(blocked);
			expect(exterior.toArray()).toEqual(incident.clone().multiplyScalar(0.8).toArray().map(
				channel => expect.closeTo(channel, 10)));
		}
	}
});
