import { isNorthernHemisphereTz } from './hemisphere/is_hemisphere.js';

/**
 * Returns true if the user is in the northern hemisphere, or false
 * if known to be in the southern hemisphere.
 */
export function isNorthernHemisphere(
	timeZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone
): boolean {
	return isNorthernHemisphereTz(timeZone);
}

export const north = 'north', south = 'south';
export type Hemisphere = typeof north | typeof south;

export function getHemisphere(timeZone?: string): Hemisphere {
	return isNorthernHemisphere(timeZone) ? north : south;
}
