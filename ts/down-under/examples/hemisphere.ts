import assert from 'node:assert/strict';

import { getHemisphere, north, south } from '#root/ts/down-under/index.js';

assert.equal(getHemisphere('America/New_York'), north);
assert.equal(getHemisphere('Australia/Sydney'), south);
assert.equal(getHemisphere('Pacific/Auckland'), south);
assert.equal(getHemisphere('America/Sao_Paulo'), south);

// IANA aliases and case-insensitive names work too.
assert.equal(getHemisphere('America/Buenos_Aires'), south);
assert.equal(getHemisphere('australia/sydney'), south);

// UTC and unrecognized names default to north.
assert.equal(getHemisphere('UTC'), north);
assert.equal(getHemisphere('not/Australia/Sydney'), north);
