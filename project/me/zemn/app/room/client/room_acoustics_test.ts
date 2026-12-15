import { expect, test } from '@jest/globals';
import { firstReflections } from './room-acoustics.js';
test('a floor reflection travels the mirrored path and is damped where it crosses the carpet', () => {
	const overFloor = (x: number) =>
		firstReflections({ x, y: 1, z: 0 }, { x, y: 1, z: 1 }).find(
			r => r.image.y < 0
		)!;
	const carpet = overFloor(0),
		wood = overFloor(2.1);
	expect(carpet.delay).toBeCloseTo((Math.sqrt(5) - 1) / 343, 6);
	expect(overFloor(3).cutoff).toBe(carpet.cutoff);
	expect(overFloor(-3.5).cutoff).toBe(carpet.cutoff);
	expect(wood.delay).toBe(carpet.delay);
	expect(carpet.cutoff).toBeLessThan(wood.cutoff);
	expect(carpet.gain).toBeLessThan(wood.gain);
});
