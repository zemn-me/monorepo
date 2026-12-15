import { expect, it } from '@jest/globals';

import { coordinatesForTimeZone } from './index.js';

it('reads degrees and minutes for Dubai', () => {
	expect(coordinatesForTimeZone('Asia/Dubai')).toEqual([25.3, 55.3]);
});

it('keeps the location of Antigua even though it shares civil time with Puerto Rico', () => {
	expect(coordinatesForTimeZone('America/Antigua')).toEqual([17.05, -61.8]);
});

it('resolves a backward link to a location with second precision', () => {
	const point = coordinatesForTimeZone('US/Pacific');
	expect(point).toEqual(coordinatesForTimeZone('America/Los_Angeles'));
	expect(point?.[0]).toBeCloseTo(34.05222222, 7);
	expect(point?.[1]).toBeCloseTo(-118.24277778, 7);
});

it('has no representative city for a fixed offset or an unknown name', () => {
	expect(coordinatesForTimeZone('Etc/GMT+5')).toBeUndefined();
	expect(coordinatesForTimeZone('unknown')).toBeUndefined();
});
