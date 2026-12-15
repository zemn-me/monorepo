import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { locations } from '#root/ts/time/coordinates/zone_data.js';

// Beck et al.'s 1980–2016 global grid has 12 cells per degree, north to south.
// Read the authors' palette legend alongside the raster rather than assigning
// climate classes by hand. White is the unclassified/ocean colour.
const [rasterPath, legendPath] = process.argv.slice(2);
if (!rasterPath || !legendPath)
	throw new Error('Expected raster and legend paths');
const palette = new Map<string, string>();
const legend = await readFile(legendPath, 'utf8');
for (const row of legend.split(/\r?\n/)) {
	const match = /^\s*\d+:\s+(\w+)\s+.*?\[\s*(\d+)\s+(\d+)\s+(\d+)\s*\]/.exec(
		row
	);
	if (match) palette.set(match.slice(2).join(','), match[1]!);
}
if (palette.size !== 30) throw new Error('Incomplete Köppen–Geiger legend');
const {
	data,
	info: { width, height, channels },
} = await sharp(rasterPath)
	.toColourspace('srgb')
	.removeAlpha()
	.raw()
	.toBuffer({ resolveWithObject: true });
if (width !== 4320 || height !== 2160 || channels !== 3)
	throw new Error('Unexpected climate grid dimensions');
const classes: [string, string][] = [];
for (const [zone, [lat, lon]] of locations) {
	const x = Math.floor((((lon + 180) % 360) * width) / 360);
	const y = Math.min(height - 1, Math.floor(((90 - lat) * height) / 180));
	const offset = channels * (y * width + x);
	const rgb = data.subarray(offset, offset + channels).join(',');
	if (rgb === '255,255,255') continue;
	const climate = palette.get(rgb);
	if (!climate) throw new Error(`Unknown raster colour ${rgb} at ${zone}`);
	classes.push([zone, climate]);
}
process.stdout.write(
	`export const climates = new Map<string, string>(${JSON.stringify(classes)});\n`
);
