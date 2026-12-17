import { getSeason } from '#root/ts/time/season.js';
import { expect, test } from '@jest/globals';
import { studyClimate } from './weather.js';
import * as T from 'three';
import { buildGarden, solarDirection } from './garden.js';
import { climateTransition, transitionMilliseconds } from './climate-transition.js';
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

test.each([
	{ zone: 'Europe/London', season: 0 as const },
	{ zone: 'Australia/Sydney', season: 2 as const },
])('the season dial changes daylight and the garden season while preserving civil time in $zone', environment => {
	const date = new Date('2026-12-16T12:30:00Z');
	const climate = (setting: 'Winter' | 'Summer' | 'Local') =>
		studyClimate.state(date, environment, 'Noon', 'Clear', setting);
	const summer = climate('Summer'), winter = climate('Winter');
	expect(summer.daylightHours).toBeGreaterThan(winter.daylightHours);
	expect(summer.season).toBe('Summer');
	expect(winter.season).toBe('Winter');
	expect(summer.hour).toBe(12);
	expect(climate('Local')).toEqual(studyClimate.state(date, environment, 'Noon', 'Clear'));
});

test.each([
	{ zone: 'Europe/London', actual: '2026-05-16T09:13:00+01:00', spring: '2026-03-08T09:13:00+00:00' },
	{ zone: 'Australia/Sydney', actual: '2026-11-16T09:13:00+11:00', spring: '2026-09-09T09:13:00+10:00' },
	{ zone: 'Europe/London', actual: '2024-02-29T09:13:00+00:00', spring: '2024-04-30T09:13:00+01:00' },
])('the dial maps $actual into local spring in $zone', ({ zone, actual, spring }) => {
	const date = new Date(actual), projected = new Date(spring);
	const climate = studyClimate.state(date, { zone, season: getSeason(date, zone) }, 'Local', 'Local', 'Spring');
	expect(climate).toEqual(studyClimate.state(projected, { zone, season: getSeason(projected, zone) }));
});

test('the orchard changes gradually and can return to winter mid-transition', () => {
	const date = new Date('2026-12-16T12:00:00Z');
	const local = { zone: 'UTC', season: 0 } as const;
	const winter = studyClimate.state(date, local, 'Noon', 'Snow', 'Winter');
	const autumn = studyClimate.state(date, local, 'Noon', 'Clear', 'Autumn');
	const scene = new T.Scene();
	const garden = buildGarden(scene);
	const crowns = scene.getObjectByName('Orchard foliage') as T.InstancedMesh<T.BufferGeometry, T.MeshLambertMaterial>;
	const litter = scene.getObjectByName('Leaves on the orchard walk') as T.InstancedMesh;
	const sun = new T.DirectionalLight(), sky = new T.HemisphereLight();
	const transition = climateTransition();
	function draw(now: number) {
		transition.sample(now);
		garden.update(transition.current, date, {} as T.WebGLRenderer, sun, sky, transition.sun, false);
		return [crowns.count, litter.count, crowns.material.color.getHex()];
	}

	transition.set(winter, 0);
	const bare = draw(0);
	expect(bare).toEqual([0, 0, 0x748b55]);
	transition.set(autumn, 0);
	expect(draw(0)).toEqual(bare);
	const halfway = transitionMilliseconds / 2;
	const middle = draw(halfway);
	expect(middle).toEqual([
		Math.round(crowns.instanceMatrix.count / 2),
		Math.round(litter.instanceMatrix.count / 2),
		new T.Color(0x748b55).lerp(new T.Color(0xb0803e), 0.5).getHex(),
	]);
	expect(crowns.visible && litter.visible).toBe(true);

	transition.set(winter, halfway);
	expect(draw(halfway)).toEqual(middle);
	expect(draw(halfway + transitionMilliseconds)).toEqual(bare);
	expect(crowns.visible || litter.visible).toBe(false);
	transition.set(autumn, 2 * transitionMilliseconds);
	expect(draw(3 * transitionMilliseconds)).toEqual([
		crowns.instanceMatrix.count, litter.instanceMatrix.count, 0xb0803e,
	]);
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
