import { expect, it } from '@jest/globals';
import { climateForTimeZone } from './index.js';

it('samples hot desert, dry-summer and oceanic climates from the historical grid', () => {
	expect(climateForTimeZone('America/Lima')).toBe('BWh');
	expect(climateForTimeZone('America/Santiago')).toBe('Csa');
	expect(climateForTimeZone('Europe/London')).toBe('Cfb');
});

it('uses the same climate for an IANA alias and its representative city', () => {
	expect(climateForTimeZone('US/Pacific')).toBe('Csa');
	expect(climateForTimeZone('America/Los_Angeles')).toBe('Csa');
});

it('leaves fixed offsets and unknown zones unclassified', () => {
	expect(climateForTimeZone('Etc/GMT+5')).toBeUndefined();
	expect(climateForTimeZone('unknown')).toBeUndefined();
});
