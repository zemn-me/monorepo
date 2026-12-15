import { expect, test } from '@jest/globals';
import { studyClimate } from './weather.js';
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

test('Shanghai winter daylight spans a local morning and evening', () => {
	const climate = studyClimate.state(new Date('2026-12-14T18:00:00Z'), {
		zone: 'Asia/Shanghai',
		season: 0,
	});
	const localHour = (instant: number) =>
		new Intl.DateTimeFormat('en-GB', {
			timeZone: climate.zone,
			hour: '2-digit',
			hourCycle: 'h23',
		}).format(instant);
	expect(localHour(climate.sunrise!)).toBe('06');
	expect(localHour(climate.sunset!)).toBe('16');
	expect(new Date(climate.sunrise!).getUTCDate()).toBe(14);
	expect(new Date(climate.sunset!).getUTCDate()).toBe(15);
});

test('a polar winter day has no fabricated sunrise or sunset', () => {
	const climate = studyClimate.state(new Date('2026-12-21T12:00:00Z'), {
		zone: 'Europe/Oslo',
		season: 0,
	});
	expect(climate.sunrise).not.toBeNull();
	const arctic = studyClimate.state(new Date('2026-12-21T12:00:00Z'), {
		zone: 'America/Resolute',
		season: 0,
	});
	expect(arctic.polar).toBe('Polar night');
	expect(arctic.sunrise).toBeNull();
	expect(arctic.sunset).toBeNull();
});
