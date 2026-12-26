import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises';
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
			const geometry = filename === 'doom-geometry.svg';
			await driver.wait(
				async () =>
					geometry
						? await driver.executeScript<boolean>(
								`return !!document.querySelector('#screen > g[visibility="visible"] clipPath path[d]') && !!document.querySelector('#screen image[href^="blob:"]')`
							)
						: await driver.executeScript<boolean>(
								`return document.querySelectorAll('#screen path[d]:not([d=""])').length > 16`
							),
				10000
			);
			expect(
				await driver.executeScript('return document.contentType')
			).toBe('image/svg+xml');
			expect(
				await driver.findElements(
					By.css(
						'canvas, foreignObject, iframe, video, object, script[src], script[href]'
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
			const mapVisible = async () =>
				geometry
					? await driver.executeScript<boolean>(
							`return document.querySelector('#screen > g[visibility="visible"] svg').style.display==='none'`
						)
					: (await blackPixels()) > 32000;
			await driver.wait(async () => !(await mapVisible()), 5000);
			if (geometry) {
				expect(
					await driver.executeScript(`const world=document.querySelector('#screen > g[visibility="visible"] svg');
 const images=[...world.querySelectorAll('g[clip-path] > image')].filter(image=>image.parentNode.style.display!=='none');
 const urls=new Set(images.map(image=>image.getAttribute('href')));
 return images.length>1 && urls.size===1 && images[0].getAttribute('href').startsWith('blob:');`)
				).toBe(true);
				const outlines = () =>
					driver.executeScript<string>(
						`return [...document.querySelectorAll('#screen > g[visibility="visible"] clipPath path')].map(p=>p.getAttribute('d')).join(' ')`
					);
				const initial = await outlines();
				await driver.actions().keyDown(Key.ARROW_RIGHT).perform();
				// Stall one real wall-image load across two paint opportunities.
				expect(
					await driver.executeAsyncScript<boolean>(`const done = arguments[arguments.length - 1];
const screen = document.getElementById('screen');
const visible = () => screen.querySelector('g[visibility="visible"]');
const image = visible().querySelector('g[clip-path] > image');
image.addEventListener('load', event => {
  event.stopImmediatePropagation();
  const previous = visible().outerHTML;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const held = visible().outerHTML === previous;
    image.dispatchEvent(new Event('load'));
    done(held);
  }));
}, { capture: true, once: true });`)
				).toBe(true);

				await driver.wait(
					async () => (await outlines()) !== initial,
					5000
				);
				await driver.actions().keyUp(Key.ARROW_RIGHT).perform();
			} else {
				expect(await driver.findElements(By.css('image'))).toHaveLength(
					0
				);
			}
			await driver.actions().sendKeys(Key.TAB).perform();
			await driver.wait(mapVisible, 5000);
			await driver.actions().sendKeys(Key.TAB).perform();
			await driver.wait(async () => !(await mapVisible()), 5000);
			await (driver as unknown as ChromeDriver).sendDevToolsCommand(
				'Browser.setDownloadBehavior',
				{ behavior: 'allow', downloadPath: folder }
			);
			const screenshotButton = await driver.findElement(
				By.id('screenshot')
			);
			await driver.wait(() => screenshotButton.isDisplayed(), 5000);
			await screenshotButton.click();
			const downloaded = await driver.wait(
				async () =>
					(await readdir(folder)).find(
						file =>
							file.startsWith('doom-screenshot-') &&
							file.endsWith('.svg')
					),
				5000
			);
			await driver.get(pathToFileURL(join(folder, downloaded!)).href);
			expect(
				await driver.executeScript(`return document.contentType === 'image/svg+xml'
    && document.documentElement.width.baseVal.value === 640
    && document.documentElement.height.baseVal.value === 480
    && !!document.querySelector('path[d]')
    && !document.querySelector('script, #pad, #screenshot')
    && [...document.querySelectorAll('[href]')].every(node =>
     node.getAttribute('href').startsWith('#') || node.getAttribute('href').startsWith('data:image/'))`)
			).toBe(true);
			expect(
				(await driver.findElements(By.css('image'))).length > 0
			).toBe(geometry);
		} finally {
			await driver.quit();
			await rm(folder, { recursive: true, force: true });
		}
	},
	30000
);
