import { isSouthernHemisphere } from '#root/ts/down-under/index.js';

export function skyMapUrl() {
	return isSouthernHemisphere() ? '/sky/southern' : '/sky/northern';
}
