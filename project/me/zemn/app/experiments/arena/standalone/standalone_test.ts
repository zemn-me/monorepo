import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runfiles } from '@bazel/runfiles';
import { expect, test } from '@jest/globals';
import { Browser, By, Key } from 'selenium-webdriver';
import type { Driver as ChromeDriver } from 'selenium-webdriver/chrome';
import { Driver } from '#root/ts/selenium/webdriver.js';

test('plays from a single SVG file with network access disabled', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'arena-svg-'));
	const file = join(folder, 'arena.svg');
	const driver = Driver().forBrowser(Browser.CHROME).build();
	try {
		await copyFile(
			runfiles.resolve(
				(process.env.TEST_WORKSPACE ?? 'monorepo') +
					'/project/me/zemn/app/experiments/arena/standalone/arena.svg'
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
		expect(await driver.executeScript('return document.contentType')).toBe(
			'image/svg+xml'
		);
		expect(
			await driver.findElements(
				By.css('foreignObject, script[href], script[src], image')
			)
		).toHaveLength(0);
		const path = await driver.findElement(By.css('#drawing path'));
		const start = await path.getAttribute('d');
		await driver.actions().keyDown(Key.ARROW_RIGHT).perform();
		await driver.wait(
			async () => (await path.getAttribute('d')) !== start,
			5000
		);
		await driver.actions().keyUp(Key.ARROW_RIGHT).perform();
	} finally {
		await driver.quit();
		await rm(folder, { recursive: true, force: true });
	}
}, 30000);
