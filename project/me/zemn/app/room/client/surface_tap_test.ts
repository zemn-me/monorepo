import { expect, test } from '@jest/globals';
import { sampleRate, surfaceTap } from './synthesis.js';

test('a metal fitting still rings after a cloth tap has died away', () => {
	const metal = surfaceTap('metal');
	const cloth = surfaceTap('fabric');
	const afterContact = Math.round(0.08 * sampleRate);
	expect(cloth.length).toBeLessThan(afterContact);
	expect(
		metal.subarray(afterContact).some(sample => Math.abs(sample) > 0.0001)
	).toBe(true);
});
