/* biome-ignore-all lint/suspicious/noConsole: writes generated TypeScript to stdout */
import { readFile } from 'node:fs/promises';

const mapping = JSON.parse(
	await readFile('py/time/hemisphere/tz_to_hemisphere.json', 'utf8')
) as Record<string, boolean>;

const southernTimeZones = Object.entries(mapping)
	.filter(([, northern]) => !northern)
	.map(([zone]) => zone.toLowerCase())
	.sort();

console.log(
	`export const southernTimeZones: ReadonlySet<string> = new Set(${JSON.stringify(southernTimeZones)});`
);
