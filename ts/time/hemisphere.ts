import { isSouthernHemisphereTz } from '#root/ts/time/hemisphere/index.js';

/** Returns true if the time zone is known to be in the southern hemisphere. */
export function isSouthernHemisphere(
	timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone
): boolean {
	return isSouthernHemisphereTz(timeZone);
}

/** Unknown time zones default to the northern hemisphere. */
export function isNorthernHemisphere(timeZone?: string): boolean {
	return !isSouthernHemisphere(timeZone);
}
