import { expect, test } from '@jest/globals';
import { sampleRate, surfaceTap } from './synthesis.js';

test('a metal fitting still rings after a cloth tap has died away', () => {
	const metal = surfaceTap('metal');
	const cloth = surfaceTap('fabric');
	const afterContact = Math.round(0.24 * sampleRate);
	expect(cloth.length).toBeGreaterThanOrEqual(.10 * sampleRate);
	expect(cloth.length).toBeLessThan(afterContact);
	expect(
		metal.subarray(afterContact).some(sample => Math.abs(sample) > 0.0001)
	).toBe(true);
});

test('a hanging curtain rustles as the folds settle after contact', () => {
	const rustle = surfaceTap('drapery');
	const tail = rustle.subarray(
		Math.round(0.12 * sampleRate),
		Math.round(0.19 * sampleRate)
	);
	const energy = tail.reduce((sum, sample) => sum + sample * sample, 0);
	expect(Math.sqrt(energy / tail.length)).toBeGreaterThan(0.002);
});
