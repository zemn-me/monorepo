import { autumn, getSeason, spring, summer, winter } from '#root/ts/down-under/index.js';

export function seasonalBanner() {
	switch (getSeason()) {
		case winter: return '/images/snow.jpg';
		case spring: return '/images/blossoms.jpg';
		case summer: return '/images/meadow.jpg';
		case autumn: return '/images/fall-leaves.jpg';
	}
}
