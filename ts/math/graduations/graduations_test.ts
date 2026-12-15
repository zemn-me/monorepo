import { expect, test } from '@jest/globals';
import { graduations } from './index.js';

test('cropping a fractional scale preserves the major marks on both sides of its origin', () => {
	expect([
		...graduations({
			min: -0.6,
			max: 1.2,
			tick: 0.25,
			major: 0.5,
			tickOrigin: 0.5,
		}),
	]).toEqual([
		{ value: -0.5, major: true },
		{ value: -0.25, major: false },
		{ value: 0, major: true },
		{ value: 0.25, major: false },
		{ value: 0.5, major: true },
		{ value: 0.75, major: false },
		{ value: 1, major: true },
	]);
});
