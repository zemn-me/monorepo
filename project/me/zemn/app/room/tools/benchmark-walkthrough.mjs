// Usage: node benchmark-walkthrough.mjs [room URL] [100|25|10] [warm]
// PUPPETEER_EXECUTABLE_PATH selects the installed Chrome on the test device.
import puppeteer from 'puppeteer';

const url = new URL(process.argv[2] ?? 'http://localhost:3000/room');
const mbps = Number(process.argv[3] ?? 100);
const warm = process.argv[4] === 'warm';
if (![100,25,10].includes(mbps)) throw Error('Expected 100, 25 or 10 Mbps');
// Track startup against the accepted Chrome baseline separately. Shader
// cache state can vary even when the HTTP cache is cleared.
const baselineMs = warm ? 4800 : mbps === 100 ? 5600 : mbps === 25 ? 6800 : 10100;
url.searchParams.set('demo', 'walkthrough');
// Sign in to the target origin in a dedicated test profile, then close Chrome
// before running. Clearing the HTTP cache preserves its login session.
const userDataDir = process.env.ROOM_BENCHMARK_PROFILE;
if (!userDataDir) throw Error('Set ROOM_BENCHMARK_PROFILE to a signed-in test Chrome user data directory');
const browser = await puppeteer.launch({
	userDataDir,
	headless: false,
	defaultViewport: null,
	protocolTimeout: 360_000,
});
try {
	const runs = [];
	for (let run = warm ? 0 : 1; run <= 3; run++) {
		const page = await browser.newPage();
		const cdp = await page.createCDPSession();
		// We only count encoded bytes. Retaining decoded panorama bodies
		// in DevTools introduces stalls at the end of each transfer.
		await cdp.send('Network.enable',{maxTotalBufferSize:1,maxResourceBufferSize:1});
		if (!warm || !run) await cdp.send('Network.clearBrowserCache');
		await cdp.send('Network.emulateNetworkConditions', {
			offline: false, latency: 30, downloadThroughput: mbps*125000, uploadThroughput: mbps*125000,
		});
		const errors = [];
		page.on('pageerror', error => errors.push(String(error)));
		page.on('console', message => {
			if (message.type() === 'error') errors.push(message.text());
		});
		const requests = new Map(), received = new Set();
		let total = 0, lighting = 0, js = 0, repeatedBakeBytes = 0;
		cdp.on('Network.responseReceived', ({requestId, response, type}) => {
			const path = new URL(response.url).pathname;
			if (response.status >= 400) errors.push([response.status,path]);
			const category = type === 'Script' || /\.m?js$/.test(path) ? 'js' :
				/\.(bin|protobuf)$/.test(path) ? 'lighting' : 'other';
			requests.set(requestId, {category, path, bytes:0});
		});
		// Count in-flight payloads at both checkpoints. loadingFinished gives
		// the final wire length including response overhead, so add only the
		// difference after accounting for incremental dataReceived events.
		function account(request, bytes) {
			total += bytes;
			if (request?.category === 'lighting') lighting += bytes;
			if (request?.category === 'js') js += bytes;
		}
		cdp.on('Network.dataReceived', ({requestId, encodedDataLength: bytes}) => {
			const request = requests.get(requestId);
			if (!request || bytes <= 0) return;
			request.bytes += bytes;
			account(request, bytes);
		});
		cdp.on('Network.loadingFinished', ({requestId, encodedDataLength: bytes}) => {
			const request = requests.get(requestId);
			account(request, bytes - (request?.bytes ?? 0));
			if (bytes > 0 && request?.category === 'lighting') {
				if (received.has(request.path)) repeatedBakeBytes += bytes;
				received.add(request.path);
			}
			requests.delete(requestId);
		});
		await page.bringToFront();
		await page.goto(url.href, {waitUntil:'domcontentloaded', timeout:300000});
		const ready = await page.waitForFunction(() => {
			if (document.querySelector('[data-walkthrough-stopped]'))
				throw Error('Walkthrough requires a signed-in test profile');
			if (document.querySelector('[data-letter-overlay] > [role="alert"]'))
				throw Error('Chrome could not enter the room');
			if (performance.getEntriesByName('room:entrance draw').length &&
				!document.querySelector('dialog progress')) return performance.now();
		}, {timeout:300000});
		const initial = {total,lighting,js};
		const startupMs = await ready.jsonValue();
		console.error({run,startupMs,initial});
		if (!run) {
			await page.close();
			continue;
		}
		await page.waitForFunction(() => {
			if (document.querySelector('[data-walkthrough-stopped]'))
				throw Error('Walkthrough interrupted or signed out');
			return performance.getEntriesByName('room:house walkthrough').length;
		},
			{polling:1000,timeout:330000});
		const {display,result} = await page.evaluate(() => ({
			display:{width:innerWidth,height:innerHeight,devicePixelRatio},
			result:performance.getEntriesByName('room:house walkthrough').at(-1).detail,
		}));
		const background = (total-initial.total)*1000/result.elapsed;
		const within = (entry,bake,script,walk,rate) =>
			initial.total <= entry*1e6 && initial.lighting <= bake*1e6 && initial.js <= script*1e6 &&
			total <= walk*1e6 && background <= rate*1e6;
		const limitsMet = within(15,6,2.5,100,.5);
		const goalsMet = within(8,3,1.5,50,.25);
		const passed = goalsMet && result.passed && errors.length === 0;
		runs.push({run,finishedAt:new Date().toISOString(),display,startupMs,baselineMs,startupDeltaMs:startupMs-baselineMs,initial,total,lighting,js,repeatedBakeBytes,background,limitsMet,goalsMet,frames:result,errors,passed});
		await page.close();
	}
	const passed = runs.every(run => run.passed);
	console.log(JSON.stringify({url:url.href,browser:await browser.version(),mbps,warm,runs,passed},null,2));
	if (!passed) process.exitCode = 1;
} finally {
	await browser.close();
}
