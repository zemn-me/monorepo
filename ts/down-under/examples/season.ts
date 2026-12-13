import { getSeason } from '#root/ts/down-under/index.js';

export function seasonalBanner() {
	const banners = {
		winter: '/images/snow.jpg',
		spring: '/images/blossoms.jpg',
		summer: '/images/meadow.jpg',
		autumn: '/images/fall-leaves.jpg',
	};
	return banners[getSeason()];
}
