/* biome-ignore-all lint/suspicious/noConsole: this file intentionally writes to the console */

import { readFile } from 'node:fs/promises';

import regexgen from 'regexgen';

const fc = readFile('py/time/hemisphere/tz_to_hemisphere.json').then(ct =>
	JSON.parse(ct.toString())
);

const southernHemiLocs = Object.entries(await fc)
	.filter(([, northern]) => !northern)
	.map(([zone]) => zone.toLowerCase());

const pattern = regexgen(southernHemiLocs).source;
console.log(`
const southern = /^(?:${pattern})$/i;
export const isSouthernHemisphereTz = (zone: string) => southern.test(zone);
export const isNorthernHemisphereTz = (zone: string) => !isSouthernHemisphereTz(zone);
`);
