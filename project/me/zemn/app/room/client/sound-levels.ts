import type { ContactMaterial } from './contact-material.js';

// One metre in the direct field, before distance and room reflections.
// Measure the median dry synth using A-weighted RMS over its loudest
// 125 ms for impacts, or the full reference buffer for sustained sounds.
export interface SoundLevel {
	readonly targetDbA: number;
	readonly measuredDbFSA: number;
}

function level(targetDbA: number, measuredDbFSA: number): SoundLevel {
	return { targetDbA, measuredDbFSA };
}

export function sourceGain({ targetDbA, measuredDbFSA }: SoundLevel) {
	const fullScaleDbA = 82;
	return 10 ** ((targetDbA - fullScaleDbA - measuredDbFSA) / 20);
}

export const soundLevels = {
	// Median of 128 alternating neutral strides at 1.35 m/s.
	footstep: { wood: level(43, -24.6), fabric: level(29, -57.7),
		grass: level(34, -38.5), gravel: level(56, -32.2), stone: level(46, -34.5) },
	// Mix a leather sole drawn over iron alongside a stone footstep; dry median of 64 strokes.
	bootScrape: level(45, -33.7),
	outdoorBoards: level(47, -24.6),
	tap: {
		fabric: level(24, -34.6), drapery: level(27, -34.6),
		leather: level(28, -46.9), paper: level(31, -43.3),
		plaster: level(35, -39.7), stone: level(36, -40.7), solid: level(38, -37.1),
		wood: level(40, -32.4), glass: level(42, -27), metal: level(44, -27.5),
	} satisfies Record<ContactMaterial, SoundLevel>,
	// Approximate one-metre source levels from Beason (2020), p. 56,
	// used as mix targets before outdoor propagation and glazing loss.
	birds: {
		robin: level(90,-13.8), blackbird: level(87,-11.8), chiffchaff: level(80,-15.3),
		// Brumm et al. (2025), table 1, https://doi.org/10.1098/rspb.2025.1088
		// One-metre means paired with medians of 128 synthesized phrases.
		greatTit: level(82.6,-14), blueTit: level(77.7,-19.9), chaffinch: level(82.9,-12.7),
	},
	train: level(98, -17.6),
	rainGlass: level(36, -34),
	rainWall: level(25, -41.2),
	// One-metre mix target; median peak A-weighted 125 ms over 12 dry flushes.
	flush: level(65, -15.4),
	// Estimated one-metre levels at 6 L/min and 0.18 m free fall. Recordings
	// inform timbre only. See CMHC NH18-1/29 (1990), section on faucet noise.
	tapJet: level(48, -11.9),
	vesselSplash: level(55, -12.7),
	poolSplash: level(53, -14.6),
	blowerHigh: level(41, -18.8),
	fireDraft: level(34.3, -25.9),
	fireCrackle: level(34.7, -32.5),
	clock: level(28, -19.4),
	page: level(34, -15.9),
	bookDown: level(47, -27.2),
	bookUp: level(35, -19.8),
	// Median dry levels from 64 renders at a 0.90 m leaf width.
	doorHinge: level(35,-27.0),
	openingHinge: level(39,-14.2),
	doorRelease: level(45,-22.1),
	doorSeat: level(54,-24.1),
	// Ring-on-pole pull. The field recording has no absolute SPL calibration.
	curtain: level(39, -33),
	drawerSlide: level(39, -24),
	drawerClose: level(51, -24.3),
	drawerOpen: level(45, -24.3),
	lockedDrawer: level(43, -25.9),
	chain: level(40, -22.1),
	wallSwitch: level(38, -22.3),
};

// Acoustic power of the impact scales approximately with hydraulic power
// (mass flow * g * fall). Web Audio gains are pressure amplitudes.
export function tapGains(litresPerMinute:number,fall:number,waterDepth:number) {
	const jet=Math.sqrt(litresPerMinute/6);
	const impact=jet*Math.sqrt(Math.max(.01,fall)/.18);
	const wet=1-Math.exp(-Math.max(0,waterDepth)/.035);
	return {jet, splash:impact*Math.sqrt(1-wet),pool:impact*Math.sqrt(wet)};
}
