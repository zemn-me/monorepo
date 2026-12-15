import { climates } from './zone_climates.js';

/** Historical Köppen–Geiger class at the IANA representative point, when mapped on land. */
export function climateForTimeZone(zone: string): string | undefined {
	return climates.get(zone);
}
