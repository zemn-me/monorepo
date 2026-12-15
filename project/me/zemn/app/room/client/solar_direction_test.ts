import { expect, test } from '@jest/globals';
import { solarDirection } from './garden.js';
test('at the equinox the sun rises to the left of a south-facing window and sets to the right', () => {
	expect(solarDirection(45, 0, -Math.PI / 2).x).toBeCloseTo(-1);
	expect(solarDirection(45, 0, Math.PI / 2).x).toBeCloseTo(1);
	const noon = solarDirection(45, 0, 0);
	expect(noon.z).toBeCloseTo(-Math.SQRT1_2);
	expect(noon.y).toBeCloseTo(Math.SQRT1_2);
	expect(solarDirection(-45, 0, 0).z).toBeGreaterThan(0);
	expect(solarDirection(45, 0, Math.PI).y).toBeLessThan(0);
});
