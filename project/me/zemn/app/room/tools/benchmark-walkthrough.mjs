// Run with the workspace's Puppeteer installation and a running room server.
// PUPPETEER_EXECUTABLE_PATH can select the installed Chrome on the test device.
import puppeteer from 'puppeteer';

const url = new URL(process.argv[2] ?? 'http://localhost:3000/room');
const startupLimitMs = 180_000;
const walkthroughTimeoutMs = 300_000;
url.searchParams.set('demo', 'walkthrough');
const browser = await puppeteer.launch({
	headless: false,
	// The protocol must outlive the three-minute in-page measurement.
	protocolTimeout: walkthroughTimeoutMs + 10_000,
	// Keep Chrome's own window dimensions and the display's native pixel ratio.
	defaultViewport: null,
});
try {
	const page = await browser.newPage();
	await page.bringToFront();
	const errors = [];
	page.on('pageerror', error => errors.push(String(error)));
	await page.goto(url.href, { waitUntil: 'domcontentloaded' });
	const ready = await page.waitForFunction(() => {
		if (document.querySelector('[data-letter-overlay] > [role="alert"]'))
			throw new Error('Chrome could not enter the room');
		if (performance.getEntriesByName('room:entrance draw').length &&
			!document.querySelector('dialog progress')) return performance.now();
	}, { timeout: startupLimitMs });
	const startup = await ready.jsonValue();
	console.error(`Entered the room after ${Math.round(startup)} ms`);
	await page.waitForFunction(() => performance.getEntriesByName('room:house walkthrough').length > 0, {
		polling: 1000,
		timeout: walkthroughTimeoutMs,
	});
	const result = await page.evaluate(() => performance.getEntriesByName('room:house walkthrough').at(-1).detail);
	const display = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, devicePixelRatio }));
	const passed = startup < startupLimitMs && result.passed && errors.length === 0;
	console.log(JSON.stringify({
		display, url: url.href, browser: await browser.version(),
		startupMs: startup, startupLimitMs, ...result, errors, passed,
	}, null, 2));
	if (!passed) process.exitCode = 1;
} finally {
	await browser.close();
}
