import { expect, it } from '@jest/globals';

import {
	autumn,
	getHemisphere,
	getSeason,
	north,
	south,
	spring,
	summer,
	winter,
} from './index.js';

it('recognises northern and southern time zones', () => {
	expect(getHemisphere('America/New_York')).toBe(north);
	expect(getHemisphere('Australia/Sydney')).toBe(south);
	expect(getHemisphere('Pacific/Auckland')).toBe(south);
	expect(getHemisphere('America/Sao_Paulo')).toBe(south);
	expect(getHemisphere('America/Buenos_Aires')).toBe(south);
	expect(getHemisphere('australia/sydney')).toBe(south);
});

it('defaults to north for UTC and unknown time zones', () => {
	expect(getHemisphere('UTC')).toBe(north);
	expect(getHemisphere('not/Australia/Sydney')).toBe(north);
});

it('preserves the original seasonal calendar', () => {
	expect(getSeason(new Date('2023-01-15T12:00:00Z'), 'America/New_York')).toBe(
		winter
	);
	expect(getSeason(new Date('2023-01-15T12:00:00Z'), 'Australia/Sydney')).toBe(
		summer
	);
	expect(getSeason(new Date('2023-05-15T12:00:00Z'), 'Pacific/Auckland')).toBe(
		autumn
	);
	expect(getSeason(new Date('2023-05-15T12:00:00Z'), 'Europe/London')).toBe(
		summer
	);
});

it('uses the requested time zone rather than the host calendar', () => {
	const date = new Date('2026-03-01T00:30:00Z');
	expect(getSeason(date, 'Europe/London')).toBe(spring);
	expect(getSeason(date, 'America/Los_Angeles')).toBe(winter);
});
