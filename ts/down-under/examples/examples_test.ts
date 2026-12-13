import { afterEach, expect, it, jest } from '@jest/globals';

import { skyMapUrl } from './hemisphere.js';
import { seasonalBanner } from './season.js';

const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;

function useLocalZone(timeZone: string) {
	jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(
		function (this: Intl.DateTimeFormat) {
			return { ...resolvedOptions.call(this), timeZone };
		}
	);
}

afterEach(() => {
	jest.useRealTimers();
	jest.restoreAllMocks();
});

it.each([
	['2023-01-15T12:00:00Z', 'America/New_York', '/images/snow.jpg'],
	['2023-01-15T12:00:00Z', 'Australia/Sydney', '/images/meadow.jpg'],
	['2023-05-15T12:00:00Z', 'Pacific/Auckland', '/images/fall-leaves.jpg'],
	['2023-05-15T12:00:00Z', 'Europe/London', '/images/meadow.jpg'],
	['2026-03-01T00:30:00Z', 'Europe/London', '/images/blossoms.jpg'],
	['2026-03-01T00:30:00Z', 'America/Los_Angeles', '/images/snow.jpg'],
])('chooses the banner for %s in %s', (instant, zone, banner) => {
	useLocalZone(zone);
	jest.useFakeTimers({ now: new Date(instant) });
	expect(seasonalBanner()).toBe(banner);
});

it.each([
	['America/New_York', '/sky/northern'],
	['Australia/Sydney', '/sky/southern'],
	['Pacific/Auckland', '/sky/southern'],
	['America/Buenos_Aires', '/sky/southern'],
	['America/Sao_Paulo', '/sky/southern'],
	['Africa/Luanda', '/sky/southern'],
	['Africa/Lagos', '/sky/northern'],
	['australia/sydney', '/sky/southern'],
	['UTC', '/sky/northern'],
	['not/Australia/Sydney', '/sky/northern'],
])('chooses the sky map for %s', (zone, url) => {
	useLocalZone(zone);
	expect(skyMapUrl()).toBe(url);
});
