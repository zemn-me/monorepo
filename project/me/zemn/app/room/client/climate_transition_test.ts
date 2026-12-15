import { expect, test } from '@jest/globals';
import {
	climateTransition,
	transitionMilliseconds,
} from './climate-transition.js';
import { studyClimate } from './weather.js';

test('a changing location crosses the date line smoothly and can reverse in flight', () => {
	const start = {
		...studyClimate.state(new Date('2026-12-15T12:00:00Z'), {
			zone: 'UTC',
			season: 0,
		}),
		longitude: 179,
		ha: 0,
	};
	const end = { ...start, longitude: -179, ha: Math.PI };
	const t = climateTransition();
	t.set(start, 0);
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
	expect(t.current).toEqual(start);
	expect(t.sun.distanceTo(firstSun)).toBeLessThan(0.000001);
});
