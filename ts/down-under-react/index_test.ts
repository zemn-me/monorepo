import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, renderHook } from '@testing-library/react';

import { useHemisphere, useSeason } from './index.js';

let timeZone: string;
const resolvedOptions = Intl.DateTimeFormat.prototype.resolvedOptions;

beforeEach(() => {
	timeZone = 'Europe/London';
	jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(
		function (this: Intl.DateTimeFormat) {
			return { ...resolvedOptions.call(this), timeZone };
		}
	);
	jest.useFakeTimers();
});

afterEach(() => {
	jest.restoreAllMocks();
	jest.useRealTimers();
});

it('updates both hooks when the time zone changes', () => {
	jest.setSystemTime(new Date('2026-01-15T12:00:00Z'));
	const { result, unmount } = renderHook(() => ({
		hemisphere: useHemisphere(),
		season: useSeason(),
	}));
	expect(result.current).toEqual({ hemisphere: 'north', season: 'winter' });

	timeZone = 'Australia/Sydney';
	act(() => jest.advanceTimersByTime(60_000));
	expect(result.current).toEqual({ hemisphere: 'south', season: 'summer' });
	unmount();
});

it('updates at a local season boundary without a remount', () => {
	jest.setSystemTime(new Date('2026-11-30T23:59:30Z'));
	const { result, unmount } = renderHook(useSeason);
	expect(result.current).toBe('autumn');
	act(() => jest.advanceTimersByTime(60_000));
	expect(result.current).toBe('winter');
	unmount();
});

it('checks immediately when a suspended page becomes active', () => {
	jest.setSystemTime(new Date('2026-01-15T12:00:00Z'));
	const { result, unmount } = renderHook(useSeason);
	expect(result.current).toBe('winter');
	timeZone = 'Pacific/Auckland';
	act(() => {
		window.dispatchEvent(new Event('focus'));
	});
	expect(result.current).toBe('summer');
	unmount();
});
