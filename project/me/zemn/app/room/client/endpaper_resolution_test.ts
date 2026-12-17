import { expect, jest, test } from '@jest/globals';
import { createEndpaperPrinter, endpaperDesign } from './endpaper.js';

test('adaptive endpapers rerender strokes in a larger bitmap while preserving logical page dimensions', () => {
	const paper = {scale() {}, translate() {}, rotate() {}, fillRect() {}, beginPath() {}, closePath() {}, lineTo() {}, stroke() {}, fill() {}};
	const ctx = jest.spyOn(HTMLCanvasElement.prototype, 'getContext')
		.mockReturnValue(paper as unknown as CanvasRenderingContext2D);
	try {
		let edition = 'reading-room';
		while (endpaperDesign(edition).technique !== 'stone') edition += '.';
		const printer = createEndpaperPrinter();
		printer.prepare(edition);
		let scale = 1;
		const output: {bitmap: HTMLCanvasElement; width: number; height: number}[] = [];
		const page = {
			fillRect() {}, strokeRect() {},
			createLinearGradient: () => ({addColorStop() {}}),
			getTransform: () => ({a: scale, b: 0, c: 0, d: scale}),
			drawImage(bitmap: HTMLCanvasElement, _x: number, _y: number, width: number, height: number) {
				output.push({bitmap, width, height});
			},
		} as unknown as CanvasRenderingContext2D;
		const complete = () => {
			// Work is sliced across frames. The step completes when the front is ready.
			for (let frame = 0; frame < 2000; frame++) {
				if (printer.advance() === false) {
					printer.draw(page, edition, false);
					return output.at(-1)!;
				}
			}
			throw Error('The front endpaper did not finish printing');
		};
		const original = complete();
		expect([original.bitmap.width, original.bitmap.height]).toEqual([1536, 864]);
		scale = 4 / 3;
		printer.draw(page, edition, false);
		expect(output.at(-1)?.bitmap).toBe(original.bitmap);
		const zoomed = complete();
		expect([zoomed.bitmap.width, zoomed.bitmap.height]).toEqual([2048, 1152]);
		expect([zoomed.width, zoomed.height]).toEqual([1536, 864]);
		scale = 1;
		printer.draw(page, edition, false);
		expect(output.at(-1)?.bitmap).toBe(zoomed.bitmap);
	} finally {
		ctx.mockRestore();
	}
});
