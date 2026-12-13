import assert from 'node:assert/strict';

import {
	autumn,
	getSeason,
	spring,
	summer,
	winter,
} from '#root/ts/down-under/index.js';

const january = new Date('2023-01-15T12:00:00Z');
assert.equal(getSeason(january, 'America/New_York'), winter);
assert.equal(getSeason(january, 'Australia/Sydney'), summer);

const may = new Date('2023-05-15T12:00:00Z');
assert.equal(getSeason(may, 'Pacific/Auckland'), autumn);
assert.equal(getSeason(may, 'Europe/London'), summer);

// March has started in London, but it is still February in Los Angeles.
const march = new Date('2026-03-01T00:30:00Z');
assert.equal(getSeason(march, 'Europe/London'), spring);
assert.equal(getSeason(march, 'America/Los_Angeles'), winter);
