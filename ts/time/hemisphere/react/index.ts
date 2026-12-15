import {
	isNorthernHemisphere,
	isSouthernHemisphere,
	getSeason,
	type Season,
} from '#root/ts/down-under/index.js';
import { useSyncExternalStore } from 'react';

// Browsers have no portable time-zone-change event. A single short timer
// detects changes while active; focus and visibility events handle resumption.
const listeners = new Set<() => void>();
let stop: (() => void) | undefined;

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	if (stop === undefined) {
		const notify = () => {
			for (const current of listeners) current();
		};
		const interval = setInterval(notify, 60_000);

		if (typeof window !== 'undefined') {
			window.addEventListener('focus', notify);
			window.addEventListener('pageshow', notify);
			document.addEventListener('visibilitychange', notify);
		}

		stop = () => {
			clearInterval(interval);
			if (typeof window !== 'undefined') {
				window.removeEventListener('focus', notify);
				window.removeEventListener('pageshow', notify);
				document.removeEventListener('visibilitychange', notify);
			}
		};
	}

	return () => {
		listeners.delete(listener);
		if (listeners.size === 0) {
			stop?.();
			stop = undefined;
		}
	};
}

const serverSnapshot = () => undefined;

const localTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** The current browser time zone, refreshed on the same schedule as the local season. */
export function useLocalTimeZone(): string | undefined {
	return useSyncExternalStore(subscribe, localTimeZone, serverSnapshot);
}

export function useIsNorthernHemisphere(): boolean | undefined {
	return useSyncExternalStore(subscribe, isNorthernHemisphere, serverSnapshot);
}

export function useIsSouthernHemisphere(): boolean | undefined {
	return useSyncExternalStore(subscribe, isSouthernHemisphere, serverSnapshot);
}

/** Returns the local season, or undefined during server rendering. */
export function useSeason(): Season | undefined {
	return useSyncExternalStore(subscribe, getSeason, serverSnapshot);
}
