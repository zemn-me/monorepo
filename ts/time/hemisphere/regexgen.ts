/* biome-ignore-all lint/suspicious/noConsole: this file intentionally writes to the console */

import { readFile } from 'node:fs/promises';

import regexgen from 'regexgen';

const mapping: Record<string, boolean> = JSON.parse(
	await readFile('py/time/hemisphere/tz_to_hemisphere.json', 'utf8')
);
const north: string[] = [];
const south: string[] = [];
for (const [zone, northern] of Object.entries(mapping)) {
	(northern ? north : south).push(zone.toLowerCase());
}

// An empty list must match no zone, including the empty string.
function patternFor(zones: string[]): string {
	return zones.length ? regexgen(zones).source : '(?!)';
}

const northernPattern = patternFor(north);
let pattern = patternFor(south);
if (northernPattern.length < pattern.length) {
	// Negating the northern pattern alone would classify unknown zones as southern.
	const knownZones = patternFor([...north, ...south]);
	const byExclusion = `(?!(?:${northernPattern})$)(?:${knownZones})`;
	if (byExclusion.length < pattern.length) pattern = byExclusion;
}

console.log(`
const southern = /^(?:${pattern})$/i;
export const isSouthernHemisphereTz = (zone: string) => southern.test(zone);
`);
