import { expect, test } from '@jest/globals';
import {
	climateTransition,
	transitionMilliseconds,
} from './climate-transition.js';
import { studyClimate } from './weather.js';
import { nightSky } from './night-sky.js';

test('a changing location crosses the date line smoothly and can reverse in flight', () => {
	const start = {
		...studyClimate.state(new Date('2026-12-15T12:00:00Z'), {
			zone: 'UTC',
			season: 0,
		}),
		longitude: 179,
	};
	const end = { ...start, longitude: -179, skyEpoch: start.skyEpoch + 12 * 3600000 };
	const t = climateTransition(nightSky());
	t.set(start, 0);
	const firstClimate = t.current;
	const firstSun = t.sun.clone();
	t.set(end, 100);
	expect(t.sun.equals(firstSun)).toBe(true);
	t.sample(100 + transitionMilliseconds / 2);
	expect(Math.abs(t.current.longitude)).toBeCloseTo(180);
	expect(t.sun.length()).toBeCloseTo(1);
	expect(t.sun.angleTo(firstSun)).toBeGreaterThan(0.3);
	const mid = t.sun.clone();
	t.set(start, 100 + transitionMilliseconds / 2);
	expect(t.sun.distanceTo(mid)).toBeLessThan(0.000001);
	t.sample(100 + 2 * transitionMilliseconds);
	expect(t.current).toEqual({
		...firstClimate,
		elevation: expect.closeTo(firstClimate.elevation, 10),
		twilight: expect.closeTo(firstClimate.twilight, 10),
	});
	expect(t.sun.distanceTo(firstSun)).toBeLessThan(0.000001);
});

test('clock hands and solar readings cross midnight and can change destination mid-turn', () => {
	const date = new Date('2026-12-15T07:50Z');
	const initial = studyClimate.state(date, {
		zone: 'America/Los_Angeles',
		season: 0,
	});
	const next = studyClimate.state(date, { zone: 'Asia/Kolkata', season: 0 });
	const t = climateTransition(nightSky());
	t.set({ ...initial, sunriseMinute: 1430 }, 0);
	const firstClimate = t.current;
	t.set({ ...next, sunriseMinute: 10 }, 100);
	t.sample(100 + transitionMilliseconds / 2);
	expect(t.current.hour).toBeCloseTo(7 / 12);
	expect(t.current.localMinute).toBeCloseTo(35);
	expect(t.current.sunriseMinute).toBeCloseTo(0);
	const sunset = t.current.sunsetMinute;
	t.set(initial, 100 + transitionMilliseconds / 2);
	expect(t.current.sunsetMinute).toBeCloseTo(sunset!);
	expect(t.current.localMinute).toBeCloseTo(35);
	t.sample(100 + 1.5 * transitionMilliseconds);
	expect(t.current).toEqual({ ...firstClimate, sunriseMinute: initial.sunriseMinute });
});

test('the winter time dial follows solar altitude in both directions', () => {
	const date = new Date('2026-12-14T12:00Z');
	const location = { zone: 'Europe/London', season: 0 } as const;
	const noon = studyClimate.state(date, location, 'Noon', 'Clear');
	const midnight = studyClimate.state(date, location, 'Midnight', 'Clear');
	const transition = climateTransition(nightSky());
	transition.set(noon, 0);
	const midday = transition.current;
	expect(midday.daylight).toBeGreaterThan(.9);
	for (const [index, destination] of [midnight, noon].entries()) {
		const start = index * transitionMilliseconds;
		transition.set(destination, start);
		transition.sample(start + transitionMilliseconds / 2);
		expect(transition.sun.y).toBeLessThan(-.25);
		expect(transition.current.daylight).toBe(0);
		expect(transition.current.direct).toBe(0);
		expect(transition.current.twilight).toBeLessThan(.01);
		transition.sample(start + transitionMilliseconds);
	}
	expect(transition.current.daylight).toBeCloseTo(midday.daylight);
});

test('mantel stockings follow the local civil date from December 10 through December 26', () => {
	const london = { zone: 'Europe/London', season: 0 as const };
	const ny = { ...london, zone: 'America/New_York' };
	for (const date of ['2026-12-10', '2026-12-27']) {
		const midnight = new Date(date + 'T00:00:00Z');
		expect(studyClimate.state(midnight, london).christmasStockings).toBe(date.endsWith('10'));
		expect(studyClimate.state(midnight, ny).christmasStockings).toBe(date.endsWith('27'));
	}
});
