import assert from 'node:assert/strict';

import { isNorthernHemisphere, isSouthernHemisphere } from '#root/ts/down-under/index.js';

assert.equal(isNorthernHemisphere('America/New_York'), true);
assert.equal(isSouthernHemisphere('Australia/Sydney'), true);
assert.equal(isNorthernHemisphere('Australia/Sydney'), false);
assert.equal(isSouthernHemisphere('Pacific/Auckland'), true);
assert.equal(isSouthernHemisphere('America/Sao_Paulo'), true);

// Country-specific names use their own coordinates from zone.tab.
assert.equal(isSouthernHemisphere('Africa/Luanda'), true);
assert.equal(isNorthernHemisphere('Africa/Lagos'), true);

// Zone names are case-insensitive.
assert.equal(isSouthernHemisphere('australia/sydney'), true);

// UTC and unrecognized names default to north.
assert.equal(isNorthernHemisphere('UTC'), true);
assert.equal(isSouthernHemisphere('UTC'), false);
assert.equal(isNorthernHemisphere('not/Australia/Sydney'), true);
