import { expect, test } from '@jest/globals';
import { centralRug, deskRug } from './room-dimensions.js';
import { firstReflections, positionAcousticPath } from './room-acoustics.js';
test('a floor reflection travels the mirrored path and is damped where it crosses the carpet', () => {
	const overFloor = (x: number) =>
		firstReflections({ x, y: 1, z: 0 }, { x, y: 1, z: 1 }).find(
			r => r.image.y < 0
		)!;
	const carpet = overFloor(0),
		wood = overFloor(((centralRug.x + centralRug.width / 2) + (deskRug.x - deskRug.width / 2)) / 2);
	expect(carpet.delay).toBeCloseTo((Math.sqrt(5) - 1) / 343, 6);
	expect(overFloor(deskRug.x).cutoff).toBe(carpet.cutoff);
	expect(overFloor(centralRug.x).cutoff).toBe(carpet.cutoff);
	expect(wood.delay).toBe(carpet.delay);
	expect(carpet.cutoff).toBeLessThan(wood.cutoff);
	expect(carpet.gain).toBeLessThan(wood.gain);
});

test('a footfall retains its source distance and changes sides when the listener turns', () => {
	const ear = {x: 0, y: 1.61, z: 0};
	const shoe = {x: 0.085, y: 0.012, z: 0};
	let x = 0, z = 0;
	const pan = {setPosition(lateral: number, _y: number, median: number) { x = lateral; z = median; }};
	for (const sign of [-1, 1]) {
		positionAcousticPath(pan, shoe, ear, {x: sign, y: 0, z: 0});
		expect(x).toBeCloseTo(sign * 0.085);
		expect(z).toBeCloseTo(-1.598);
		expect(Math.atan2(x, -z) * 180 / Math.PI).toBeCloseTo(sign * 3.045, 2);
	}
	positionAcousticPath(pan, {x: 1, y: ear.y, z: 0}, ear, {x: 1, y: 0, z: 0});
	expect(x).toBe(1);
	expect(z).toBeCloseTo(0);
});
