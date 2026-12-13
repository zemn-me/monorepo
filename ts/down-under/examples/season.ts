import { getSeason } from '#root/ts/down-under/index.js';

export function seasonalBanner() {
	return getSeason()(
		'/images/snow.jpg',
		'/images/blossoms.jpg',
		'/images/meadow.jpg',
		'/images/fall-leaves.jpg'
	);
}
