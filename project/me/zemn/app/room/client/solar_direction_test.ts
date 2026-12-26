import { leaveEyepiece, sightThrough } from './telescope-optics.js';
import { solarGlare } from './solar-glare.js';
import { getSeason } from '#root/ts/time/season.js';
import { expect, jest, test } from '@jest/globals';
import { localSky, lunarIlluminance, nightSky } from './night-sky.js';
import { studyClimate } from './weather.js';
import * as T from 'three';
import { buildGarden } from './garden.js';
import { transitionMilliseconds } from './climate-transition.js';

test('at the equinox the sun rises to the left of a south-facing window and sets to the right', () => {
	const sun = (hour: number, latitude = 45) =>
		localSky(new Date(Date.UTC(2026, 2, 20, hour, 7)), latitude, 0).solar;
	expect(sun(6).x).toBeCloseTo(-1);
	expect(sun(18).x).toBeCloseTo(1);
	const noon = sun(12);
	expect(noon.z).toBeCloseTo(-Math.SQRT1_2);
	expect(noon.y).toBeCloseTo(Math.SQRT1_2);
	expect(sun(12, -45).z).toBeGreaterThan(0);
	expect(sun(0).y).toBeLessThan(0);
});

test('direct lunar lux follows phase, atmospheric path and both orbital distances',()=>{
	const full=lunarIlluminance(1,0,384400,1);
	expect(full).toBeCloseTo(.27,2);
	expect(lunarIlluminance(1,90,384400,1)).toBeCloseTo(.025,3);
	expect(lunarIlluminance(0,0,384400,1)).toBe(0);
	expect(lunarIlluminance(.10,0,384400,1)).toBeLessThan(full/2);
	expect(lunarIlluminance(1,0,363300,.983)/lunarIlluminance(1,0,405500,1.017))
		.toBeCloseTo((405500/363300)**2*(1.017/.983)**2,6);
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
])('the season dial changes daylight and foliage while preserving civil time in $zone', environment => {
	const date = new Date('2026-12-16T12:30:00Z');
	const climate = (setting: 'Winter' | 'Summer' | 'Local') =>
		studyClimate.state(date, environment, 'Noon', 'Clear', setting);
	const summer = climate('Summer'), winter = climate('Winter');
	expect(summer.daylightHours).toBeGreaterThan(winter.daylightHours);
	expect(summer.leafCover).toBe(1);
	expect(winter.leafCover).toBe(0);
	// The dial preserves progress through unequal seasons (summer starts in May).
	expect(winter.orchardMonth).toBe(environment.zone === 'Europe/London' ? 11 : 0);
	expect(summer.orchardMonth).toBe(environment.zone === 'Europe/London' ? 4 : 5);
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
	const scene = new T.Scene(), texture = new T.Texture();
	const garden = buildGarden(scene, {}, {
		grass: texture, fields: texture, hay: texture, fieldwork: texture, haycut: texture, lunarAlbedo: texture,
		bankStone: texture, bankStoneNormal: texture, grassNormal: texture, pathNormal: texture,
		path: texture, boards: texture, slate: texture, stone: texture, wood: texture,
		brick: texture, brickNormal: texture, woodland: { bare: texture, leaf: texture, thorn: texture },
	});
	const crown = scene.getObjectByName('Orchard foliage') as T.InstancedMesh<T.BufferGeometry, T.MeshLambertMaterial>;
	const litter = scene.getObjectByName('Leaves on the orchard walk') as T.InstancedMesh;
	const sun = new T.DirectionalLight(), sky = new T.HemisphereLight();
	const { transition } = garden;
	function draw(now: number) {
		transition.sample(now);
		garden.update(date, {} as T.WebGLRenderer, sun, sky, false);
		return [crown.count, litter.count, crown.material.color.getHex()];
	}

	transition.set(winter, 0);
	const bare = draw(0);
	expect(bare).toEqual([0, 0, 0xe1e8c7]);
	transition.set(autumn, 0);
	expect(draw(0)).toEqual(bare);
	const halfway = transitionMilliseconds / 2;
	const middle = draw(halfway);
	expect(middle).toEqual([
		Math.round(crown.instanceMatrix.count / 2), Math.round(litter.instanceMatrix.count / 2),
		new T.Color(0xe1e8c7).lerp(new T.Color(0xd8a567), 0.5).getHex(),
	]);
	expect(crown.visible && litter.parent!.visible).toBe(true);

	transition.set(winter, halfway);
	expect(draw(halfway)).toEqual(middle);
	expect(draw(halfway + transitionMilliseconds)).toEqual(bare);
	expect(crown.visible || litter.parent!.visible).toBe(false);
	transition.set(autumn, 2 * transitionMilliseconds);
	expect(draw(3 * transitionMilliseconds)).toEqual([
		crown.instanceMatrix.count, litter.instanceMatrix.count, 0xd8a567,
	]);
});

test('the Dallas eclipse places the lunar disc high in the south-southwest', () => {
	// Maximum totality in Dallas, 2024 April 8, 13:42 CDT.
	const sky = localSky(new Date('2024-04-08T18:42:26Z'), 32.78, -96.8);
	expect(T.MathUtils.radToDeg(Math.asin(sky.moon.y))).toBeCloseTo(64.6, 1);
	const bearing = T.MathUtils.euclideanModulo(Math.atan2(-sky.moon.x, sky.moon.z), 2*Math.PI);
	expect(T.MathUtils.radToDeg(bearing)).toBeCloseTo(187.9, 1);
	expect(T.MathUtils.radToDeg(2*sky.moonRadius)).toBeCloseTo(.56, 2);
});

test('the celestial north pole rises above London and falls below the Sydney horizon', () => {
	const date = new Date('2026-12-18T00:00:00Z');
	function poleAltitude(latitude: number, longitude: number) {
		const pole = new T.Vector3(0,0,1).applyMatrix3(localSky(date, latitude, longitude).horizon);
		return T.MathUtils.radToDeg(Math.asin(pole.y));
	}
	expect(poleAltitude(51.5, -.1)).toBeCloseTo(51.5, 0);
	expect(poleAltitude(-33.87, 151.21)).toBeCloseTo(-33.87, 0);
});

test('the midnight dial selects the sky for local midnight across the date line', () => {
	const date = new Date('2026-12-17T18:00:00Z');
	const w = studyClimate.state(date, {zone: 'Pacific/Auckland', season: 2}, 'Midnight');
	expect(new Date(w.skyEpoch).toISOString()).toBe('2026-12-17T11:00:00.000Z');
});

test('the Sun disappears at totality and a ring remains at an annular eclipse', () => {
	const sky = nightSky();
	function sunlight(instant: string, latitude: number, longitude: number) {
		const climate = studyClimate.state(new Date(instant), {zone: 'UTC', season: 0});
		sky.update({...climate, latitude, longitude}, 1);
		return sky.uniforms.solarVisibility.value;
	}
	// Indianapolis before first contact, during partial eclipse and at totality.
	expect(sunlight('2024-04-08T17:40:00Z', 39.77, -86.15)).toBe(1);
	const partial = sunlight('2024-04-08T18:30:00Z', 39.77, -86.15);
	expect(partial).toBeGreaterThan(.4);
	expect(partial).toBeLessThan(.8);
	expect(sunlight('2024-04-08T19:07:58Z', 39.77, -86.15)).toBe(0);
	expect(sunlight('2023-10-14T16:36:54Z', 35.08, -106.65)).toBeCloseTo(.10, 1);
});

test('the moon and star field move continuously through an interrupted dial change', () => {
	const sky = nightSky();
	const date = new Date('2026-12-18T12:00:00Z');
	const start = studyClimate.state(date, {zone: 'Europe/London', season: 0}, 'Noon');
	const end = studyClimate.state(date, {zone: 'Australia/Sydney', season: 2}, 'Midnight');
	const pole = () => new T.Vector3(0, 0, 1).applyMatrix3(sky.uniforms.horizon.value);
	sky.update(start, 1);
	const firstMoon = sky.uniforms.moon.value.clone(), firstPole = pole();
	sky.update(end, 0);
	expect(sky.uniforms.moon.value.distanceTo(firstMoon)).toBeLessThan(1e-6);
	sky.update(end, .5);
	const midMoon = sky.uniforms.moon.value.clone(), midPole = pole();
	expect(midMoon.angleTo(firstMoon)).toBeGreaterThan(.2);
	expect(midPole.angleTo(firstPole)).toBeGreaterThan(.2);
	sky.update(start, 0);
	expect(sky.uniforms.moon.value.distanceTo(midMoon)).toBeLessThan(1e-6);
	expect(pole().distanceTo(midPole)).toBeLessThan(1e-6);
	sky.update(start, 1);
	expect(sky.uniforms.moon.value.distanceTo(firstMoon)).toBeLessThan(1e-6);
	expect(pole().distanceTo(firstPole)).toBeLessThan(1e-6);
});

test('the baked sky keeps faint stars and advances scintillation without uploading the catalogue', () => {
	const sky = nightSky();
	const climate = studyClimate.state(new Date('2026-12-14T18:00:00Z'), {zone:'Europe/London', season:0});
	sky.update(climate, 1);
	const positions = sky.points.geometry.getAttribute('position') as T.BufferAttribute;
	const magnitudes = sky.points.geometry.getAttribute('magnitude') as T.BufferAttribute;
	const stars = positions.count - 5;
	expect(stars).toBeGreaterThan(15000);
	expect(positions.updateRanges).toEqual([{start: 3 * stars, count: 15}]);
	expect(magnitudes.updateRanges).toEqual([{start: stars, count: 5}]);
	let faint = 0, brightest = 0, maxError = 0;
	const direction = new T.Vector3();
	for (let i = 0; i < stars; i++) {
		if (magnitudes.getX(i) > 6) faint++;
		if (magnitudes.getX(i) < magnitudes.getX(brightest)) brightest = i;
		maxError = Math.max(maxError, Math.abs(direction.fromBufferAttribute(positions, i).length() - 1));
	}
	expect(faint).toBeGreaterThan(9500);
	expect(maxError).toBeLessThan(0.00003);
	// Sirius, J2000. A byte-order or coordinate error displaces it.
	direction.fromBufferAttribute(positions, brightest);
	expect(T.MathUtils.radToDeg(Math.atan2(direction.y, direction.x))).toBeCloseTo(101.29, 1);
	expect(T.MathUtils.radToDeg(Math.asin(direction.z))).toBeCloseTo(-16.72, 1);
	const versions = [positions.version, magnitudes.version];
	sky.advance(1200);
	expect(sky.uniforms.scintillationTime.value).toBeCloseTo(1.2);
	sky.advance(1250);
	expect(sky.uniforms.scintillationTime.value).toBeCloseTo(1.25);
	expect([positions.version, magnitudes.version]).toEqual(versions);
});

test('the afternoon Moon keeps its true angular diameter and lunar north in the observer frame', () => {
	const date = new Date('2026-07-20T15:00:00Z');
	const sky = localSky(date, 51.5, -0.12);
	expect(sky.solar.y).toBeGreaterThan(0);
	expect(sky.moon.y).toBeGreaterThan(0);
	expect(T.MathUtils.radToDeg(2 * sky.moonRadius)).toBeCloseTo(0.5, 1);
	expect(sky.moonNorth.length()).toBeCloseTo(1);
	const elsewhere = localSky(date, -33.87, 151.21);
	const axis = sky.moonNorth.applyMatrix3(sky.horizon.clone().transpose());
	expect(axis.applyMatrix3(elsewhere.horizon).distanceTo(elsewhere.moonNorth)).toBeLessThan(1e-6);
});

test('a meteor retains its sampled brightness through the flight and the next one can be brighter', () => {
	const sky = nightSky();
	sky.uniforms.night.value = 1;
	const random = jest.spyOn(Math, 'random').mockReturnValue(0.5);
	try {
		sky.advance(0);
		random.mockReturnValue(0);
		sky.advance(38000 + 375);
		const median = sky.uniforms.meteorLight.value;
		expect(median).toBeCloseTo(1 / 50.5, 6);
		sky.advance(38000 + 562.5);
		expect(sky.uniforms.meteorLight.value).toBeCloseTo(median * Math.SQRT1_2, 6);
		sky.advance(39000);
		expect(sky.uniforms.meteorLight.value).toBe(0);
		sky.advance(39000 + 16000 + 375);
		expect(sky.uniforms.meteorLight.value).toBe(1);
	} finally {
		random.mockRestore();
	}
});

test('glare leaves multisampled XR eyes and reflection captures untouched', () => {
	const sun = solarGlare({
		solar: {value:new T.Vector3(0,0,-1)}, sunColor:{value:new T.Color()},
		solarRadius:{value:0.0046}, cloud:{value:0}, drift:{value:0},
	});
	const eye = new T.PerspectiveCamera(60,1,0.1,100);
	const scene = new T.Scene(), target = new T.WebGLRenderTarget(64,64,{samples:4});
	const copyFramebufferToTexture = jest.fn();
	let layer:object={textureWidth:64};
	const renderer = {
		xr:{enabled:true,isPresenting:true,getBaseLayer:()=>layer,getCamera:()=>({cameras:[eye]})},
		getRenderTarget:()=>target,
		getCurrentViewport:(v:T.Vector4)=>v.set(0,0,64,64),
		copyFramebufferToTexture,
		renderBufferDirect:jest.fn(),
	};
	function draw(camera:T.PerspectiveCamera) {
		sun.glare.onBeforeRender(renderer as unknown as T.WebGLRenderer,scene,camera,
			sun.glare.geometry,sun.glare.material,new T.Group());
	}
	draw(eye);
	target.samples=0;
	layer={};
	draw(eye);
	layer={textureWidth:64};
	draw(new T.PerspectiveCamera());
	expect(copyFramebufferToTexture).not.toHaveBeenCalled();
	draw(eye);
	expect(copyFramebufferToTexture).toHaveBeenCalledTimes(2);
	sun.dispose();
	target.dispose();
});

test('the telescope follows its objective and collects faint starlight only in its own view', () => {
	const sky=nightSky(), tube=new T.Group(), rig=new T.Group();
	tube.position.set(14,8,-12);
	tube.rotation.set(.1,1.3,-.4);
	rig.position.set(-2,3,17);
	rig.rotation.y=-.7;
	const camera=new T.PerspectiveCamera();
	rig.add(camera);
	sightThrough(tube,camera);
	const objective=tube.localToWorld(new T.Vector3(-1.27,0,0));
	expect(camera.getWorldPosition(new T.Vector3()).distanceTo(objective)).toBeLessThan(1e-6);
	const axis=new T.Vector3(-1,0,0).transformDirection(tube.matrixWorld);
	expect(camera.getWorldDirection(new T.Vector3()).dot(axis)).toBeCloseTo(1,8);
	const renderer={getPixelRatio:()=>1} as T.WebGLRenderer;
	function gain(view:T.Camera) {
		sky.points.onBeforeRender(renderer,new T.Scene(),view,sky.points.geometry,sky.points.material,new T.Group());
		return sky.uniforms.stellarGain.value;
	}
	expect(gain(camera)).toBeGreaterThan(1);
	expect(gain(new T.PerspectiveCamera())).toBe(1);
	leaveEyepiece(camera);
	expect(gain(camera)).toBe(1);
});
