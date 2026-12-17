import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import puppeteer from 'puppeteer';
import { chromiumPath } from '#root/ts/bin/host/chromium/path.js';

const source = readFileSync(new URL('../../animal-carpet.js', import.meta.url));
const browser = await puppeteer.launch({
	executablePath: chromiumPath,
	pipe: true,
	headless: true,
	// The browser reads only this local module inside the Bazel test sandbox.
	args: ['--no-sandbox', '--disable-gpu'],
});
try {
	const page = await browser.newPage();
	const samples = await page.evaluate(
		async (moduleUrl) => {
			const { animalCarpet } = await import(moduleUrl);
			return [1, 2].map((density) => {
				const canvas = document.createElement('canvas');
				canvas.width = 1024 * density;
				canvas.height = 660 * density;
				const c = canvas.getContext('2d', { willReadFrequently: true })!;
				c.scale(density, density);
				animalCarpet(c, 1024, 660);
				function pixel(x: number, y: number) {
					return [
						...c!.getImageData(
							Math.floor((x * canvas.width) / 1536),
							Math.floor((y * canvas.height) / 1128),
							1,
							1
						).data,
					];
				}
				const guard = Array.from(
					{ length: 12 },
					(_, i) => pixel(16, 36 + i)[1]!
				);
				return {
					dyes: [
						pixel(16, 300),
						pixel(150, 180),
						pixel(162, 201),
						pixel(768, 564),
					],
					ribContrast: Math.max(...guard) - Math.min(...guard),
				};
			});
		},
		`data:text/javascript;base64,${source.toString('base64')}`
	);
	for (const { dyes, ribContrast } of samples) {
		assert.ok(ribContrast >= 3, 'wool ribs cross the plain guard stripe');
		// The dark guard, madder field, tan deer flank and gold flower centre.
		const palette = [
			[57, 70, 68],
			[130, 61, 55],
			[186, 154, 104],
			[190, 149, 94],
		];
		for (const [index, expected] of palette.entries()) {
			const pixel = dyes[index]!;
			assert.equal(pixel[3], 255);
			assert.ok(
				expected.every((channel, i) => Math.abs(pixel[i]! - channel) < 14),
				`expected ${expected} through the wool ribs, got ${pixel}`
			);
		}
	}
} finally {
	await browser.close();
}
