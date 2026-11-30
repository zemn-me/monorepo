import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runfiles } from '@bazel/runfiles';
import { expect, test } from '@jest/globals';
import { Browser, By, Key } from 'selenium-webdriver';
import type { Driver as ChromeDriver } from 'selenium-webdriver/chrome';
import { Driver } from '#root/ts/selenium/webdriver.js';

test.each(['doom.svg', 'doom-geometry.svg'])(
	'%s plays a level and toggles the automap offline',
	async filename => {
		const folder = await mkdtemp(join(tmpdir(), 'doom-svg-'));
		const file = join(folder, filename);
		const driver = Driver().forBrowser(Browser.CHROME).build();
		try {
			await copyFile(
				runfiles.resolve(
					(process.env.TEST_WORKSPACE ?? 'monorepo') +
						'/project/me/zemn/app/experiments/arena/standalone/doom/' +
						filename
				),
				file
			);
			await (driver as unknown as ChromeDriver).sendDevToolsCommand(
				'Network.emulateNetworkConditions',
				{
					offline: true,
					latency: 0,
					downloadThroughput: 0,
					uploadThroughput: 0,
				}
			);
			await driver.get(pathToFileURL(file).href);
			await driver.wait(
				async () =>
					(
						await driver.findElements(
							By.css('#screen path[d]:not([d=""])')
						)
					).length > 16,
				10000
			);
			expect(
				await driver.executeScript('return document.contentType')
			).toBe('image/svg+xml');
			expect(
				await driver.findElements(
					By.css(
						'image, canvas, foreignObject, iframe, video, object, script[src], script[href]'
					)
				)
			).toHaveLength(0);

			// The automap replaces the textured room with mostly black space.
			// Each horizontal run covers its length times its stroke width.
			const blackPixels = () =>
				driver.executeScript<number>(`
			const screen = document.getElementById('screen');
			const black = screen.querySelector('path[stroke="#000000"]');
			return black.getTotalLength() * Number(screen.getAttribute('stroke-width'));
		`);
			await driver.wait(async () => (await blackPixels()) < 32000, 5000);
			if (filename === 'doom-geometry.svg') {
				const face = await driver.findElement(
					By.css('#world path[fill][d$="Z"]')
				);
				const initial = await face.getAttribute('d');
				await driver.actions().keyDown(Key.ARROW_RIGHT).perform();
				await driver.wait(
					async () => (await face.getAttribute('d')) !== initial,
					5000
				);
				await driver.actions().keyUp(Key.ARROW_RIGHT).perform();
			}
			await driver.actions().sendKeys(Key.TAB).perform();
			await driver.wait(async () => (await blackPixels()) > 32000, 5000);
			if (filename === 'doom-geometry.svg') {
				expect(
					await driver.findElement(By.id('world')).isDisplayed()
				).toBe(false);
			}
			await driver.actions().sendKeys(Key.TAB).perform();
			await driver.wait(async () => (await blackPixels()) < 32000, 5000);
		} finally {
			await driver.quit();
			await rm(folder, { recursive: true, force: true });
		}
	},
	30000
);
