import { expect, test } from '@jest/globals';
import { createHearthDraught, indoorWindAt, windAt, rainExposure } from './wind.js';
test('a windy front has both continuous gusts and sustained lulls', () => {
	const front = { windX: 5, windZ: 7, gustPhase: 38 };
	let still = 0,
		longest = 0,
		peak = 0,
		previous = windAt(0, front);
	for (let second = 1; second < 300; second++) {
		const wind = windAt(second * 1000, front);
		still = wind.x === 0 && wind.z === 0 ? still + 1 : 0;
		longest = Math.max(still, longest);
		peak = Math.max(peak, Math.hypot(wind.x, wind.z));
		expect(
			Math.hypot(wind.x - previous.x, wind.z - previous.z)
		).toBeLessThan(2);
		previous = wind;
	}
	expect(longest).toBeGreaterThan(5);
	expect(peak).toBeGreaterThan(5);
});
test('wind from the garden wets the south sash more than the sheltered north wall', () => {
	const wind = { x: 0, z: 6 },
		calm = { x: 0, z: 0 };
	expect(rainExposure(wind, 0, 1)).toBeGreaterThan(rainExposure(calm, 0, 1));
	expect(rainExposure(wind, 0, -1)).toBeLessThan(rainExposure(calm, 0, -1));
	expect(rainExposure(wind, 1, 0)).toBe(rainExposure(calm, 1, 0));
});

test('a windward casement feeds the hearth as it opens and the jet weakens across the room', () => {
	const vent = { opening: { x: 0, z: 0, yaw: 0 }, openArea: 0 };
	const wind = { x: 0, z: 6 }, calm = { x: 0, z: 0 };
	const grate = { x: 1, z: 4 };
	expect(indoorWindAt(wind, [vent], grate)).toEqual(calm);
	const shut = createHearthDraught()(wind, calm, 1);
	vent.openArea = 1;
	const air = indoorWindAt(wind, [vent], grate);
	expect(air.z).toBeGreaterThan(0);
	expect(air.z).toBeLessThan(indoorWindAt(wind, [vent], calm).z);
	expect(indoorWindAt({ x: 0, z: -6 }, [vent], grate)).toEqual(calm);
	const update = createHearthDraught();
	const gust = update(wind, air, 1);
	expect(shut.draw).toBeGreaterThan(0);
	expect(shut.leanZ).toBe(0);
	expect(gust.draw).toBeGreaterThan(shut.draw);
	expect(gust.leanZ).toBeGreaterThan(0);
	expect(gust.heat).toBeLessThan(gust.draw);
	expect(update(calm, calm, 20).draw).toBeCloseTo(0);
});
