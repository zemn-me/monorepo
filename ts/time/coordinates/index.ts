import { locations } from './zone_data.js';

/** Representative latitude and longitude in degrees, or undefined for a zone without a location. */
export function coordinatesForTimeZone(
	zone: string
): readonly [latitude: number, longitude: number] | undefined {
	return locations.get(zone);
}
