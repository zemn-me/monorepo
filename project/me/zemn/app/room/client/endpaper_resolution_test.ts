import { expect, jest, test } from '@jest/globals';
import * as T from 'three';
import { adaptPaintedSurfaces } from './painted-surface.js';
import { createSceneWorkshop } from './scene-workshop.js';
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

test('a close look after context restoration resizes just the current painted texture allocation', () => {
	const context = {clearRect() {}, beginPath() {}, save() {}, scale() {}, restore() {}};
	const ctx = jest.spyOn(HTMLCanvasElement.prototype, 'getContext')
		.mockReturnValue(context as unknown as CanvasRenderingContext2D);
	try {
		const scene = new T.Scene(), base = new T.Texture();
		const workshop = createSceneWorkshop(scene, base, base, base);
		const {texture} = workshop.surface(64, 64, () => {});
		const geometry = new T.PlaneGeometry(1, 1), material = new T.MeshStandardMaterial({map: texture});
		const mesh = new T.Mesh(geometry, material);
		scene.add(mesh);
		const camera = new T.PerspectiveCamera(60, 1, 0.035, 160);
		camera.position.z = 0.45;
		camera.updateMatrixWorld();
		const renderer = {
			capabilities: {maxTextureSize: 2048}, getRenderTarget: () => null, renderBufferDirect() {},
			getCurrentViewport: (v: T.Vector4) => v.set(0, 0, 1000, 1000),
		} as unknown as T.WebGLRenderer;
		let generation = 0;
		const deletions: [number, number][] = [];
		function upload(owner: number) {
			// Three registers a separate dispose listener for each renderer context.
			const release = () => {
				texture.removeEventListener('dispose', release);
				deletions.push([owner, generation]);
			};
			texture.addEventListener('dispose', release);
			texture.onUpdate?.(texture);
		}
		upload(generation);
		workshop.releasePaintedTextures();
		upload(++generation);
		const advance = adaptPaintedSurfaces(renderer);
		for (let i = 0; i < 65; i++) {
			advance(100 + i * 17, camera);
			renderer.renderBufferDirect(camera, scene, geometry, material, mesh, {start: 0, count: 6, materialIndex: 0});
		}
		expect(texture.image.width).toBe(2048);
		expect(deletions).toEqual([[0, 0], [1, 1]]);
	} finally {
		ctx.mockRestore();
	}
});
