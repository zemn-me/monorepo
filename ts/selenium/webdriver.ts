/**
 * @fileoverview wires up selenium webdriver
 */
import { statSync } from 'fs';
import * as Selenium from 'selenium-webdriver';
import * as Chrome from 'selenium-webdriver/chrome';

import { chromeDriverPath } from '#root/ts/bin/host/chromedriver/path.js';
import { chromiumPath } from '#root/ts/bin/host/chromium/path.js';

// ensure our deps actually exist

if (!statSync(chromeDriverPath).isFile())
	throw new Error(`Can't find chrome driver at ${chromeDriverPath}.`);

if (!statSync(chromiumPath).isFile())
	throw new Error(`Can't find chrome at ${chromeDriverPath}.`);

/**
 * @returns a Chrome ServiceBuilder injected with defaults.
 */
export const chromeService = (): Chrome.ServiceBuilder =>
	new Chrome.ServiceBuilder(chromeDriverPath);

/**
 * Returns a Selenium WebDriver set up with defaults.
 *
 */
export const Driver = (...chromeArguments: string[]): Selenium.Builder => {
	const options = new Chrome.Options();
	options.setChromeBinaryPath(chromiumPath);
	options.addArguments('--disable-dev-shm-usage', '--headless', '--no-sandbox', ...chromeArguments);

	return new Selenium.Builder()
		.setChromeService(chromeService())
		.setChromeOptions(options);
};
