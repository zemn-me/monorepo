import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { act, render } from '@testing-library/react';

import { LocalSeason } from './local_season.js';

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
	const { container, unmount } = render(<LocalSeason />);
	expect(container.textContent).toBe('winter in the northern hemisphere');

	timeZone = 'Australia/Sydney';
	act(() => jest.advanceTimersByTime(60_000));
	expect(container.textContent).toBe('summer in the southern hemisphere');
	unmount();
});

it('updates at a local season boundary without a remount', () => {
	jest.setSystemTime(new Date('2026-11-30T23:59:30Z'));
	const { container, unmount } = render(<LocalSeason />);
	expect(container.textContent).toBe('autumn in the northern hemisphere');
	act(() => jest.advanceTimersByTime(60_000));
	expect(container.textContent).toBe('winter in the northern hemisphere');
	unmount();
});

it('checks immediately when a suspended page becomes active', () => {
	jest.setSystemTime(new Date('2026-01-15T12:00:00Z'));
	const { container, unmount } = render(<LocalSeason />);
	expect(container.textContent).toBe('winter in the northern hemisphere');
	timeZone = 'Pacific/Auckland';
	act(() => {
		window.dispatchEvent(new Event('focus'));
	});
	expect(container.textContent).toBe('summer in the southern hemisphere');
	unmount();
});
