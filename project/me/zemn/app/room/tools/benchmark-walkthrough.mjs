// Run with the workspace's Puppeteer installation and a running room server.
// PUPPETEER_EXECUTABLE_PATH can select the installed Chrome on the test device.
import puppeteer from 'puppeteer';

const url = new URL(process.argv[2] ?? 'http://localhost:3000/room');
url.searchParams.set('demo', 'walkthrough');
const browser = await puppeteer.launch({
	headless: false,
	defaultViewport: { width: 960, height: 720 },
});
try {
	const page = await browser.newPage();
	await page.bringToFront();
	const errors = [];
	page.on('pageerror', error => errors.push(String(error)));
	await page.goto(url.href, { waitUntil: 'domcontentloaded' });
	await page.waitForFunction(() =>
		performance.getEntriesByName('room:entrance draw').length > 0 ||
		document.querySelector('[data-letter-overlay] > [role="alert"]'),
		{ timeout: 300_000 });
	const startup = await page.evaluate(() => {
		const first = performance.getEntriesByName('room:entrance draw')[0];
		return first ? first.startTime + first.duration : null;
	});
	if (startup === null) throw new Error('Chrome could not enter the room');
	await page.waitForFunction(() => performance.getEntriesByName('room:house walkthrough').length > 0, {
		polling: 1000,
		timeout: 300_000,
	});
	const result = await page.evaluate(() => performance.getEntriesByName('room:house walkthrough').at(-1).detail);
	const display = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, devicePixelRatio }));
	console.log(JSON.stringify({ display, url: url.href, browser: await browser.version(), startupMs: startup, ...result, errors }, null, 2));
	if (!result.passed || errors.length) process.exitCode = 1;
} finally {
	await browser.close();
}
