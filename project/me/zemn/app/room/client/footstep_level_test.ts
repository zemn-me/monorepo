import { seededRandom } from '#root/ts/math/random/seeded.js';
import { expect, test } from '@jest/globals';
import { soundLevels, sourceGain } from './sound-levels.js';
import { createStudyWalker, sampleRate } from './synthesis.js';

// Cascade the six real poles of the A-weighting curve using a bilinear
// transform. Normalize at 1 kHz, then meter the loudest 125 ms of the step.
function meterStep(samples: Float32Array, gain: number) {
	const signal = Float64Array.from(samples);
	let reference = 1;
	const omega = 2 * Math.PI * 1000 / sampleRate;
	for (const [i, hz] of [20.6, 20.6, 107.7, 737.9, 12194, 12194].entries()) {
		const k = Math.PI * hz / sampleRate;
		const pole = (1 - k) / (1 + k);
		const b = (i < 4 ? 1 : k) / (1 + k);
		const sign = i < 4 ? -1 : 1;
		reference *= b * Math.sqrt((2 + 2 * sign * Math.cos(omega)) /
			(1 + pole * pole - 2 * pole * Math.cos(omega)));
		let lastIn = 0, lastOut = 0;
		for (const [n, input] of signal.entries()) {
			lastOut = b * (input + sign * lastIn) + pole * lastOut;
			signal[n] = lastOut;
			lastIn = input;
		}
	}
	const window = sampleRate / 8;
	let sum = 0, peak = 0;
	for (const [n, sample] of signal.entries()) {
		sum += sample ** 2;
		if (n >= window) sum -= signal[n - window]! ** 2;
		peak = Math.max(sum, peak);
	}
	return 82 + 10 * Math.log10(peak / window) + 20 * Math.log10(gain / reference);
}

test.each([['wood', 40], ['fabric', 29], ['grass',34], ['stone',46], ['gravel',56]] as const)(
	'typical %s steps stay within 2 dB of the listening target',
	(material, target) => {
		const gain = sourceGain(soundLevels.footstep[material]);
		const walk = createStudyWalker(seededRandom(157));
		const levels = Array.from({ length: 25 }, (_, i) => meterStep(walk(material, i % 2 ? -1 : 1), gain));
		const median = levels.sort((a, b) => a - b)[12]!;
		expect(Math.abs(median - target)).toBeLessThan(2);
		// Central contacts vary audibly without large jumps in modeled level.
		const spread = levels[22]! - levels[2]!;
		expect(spread).toBeGreaterThan(0.2);
		expect(spread).toBeLessThan(6);
	}
);

test('approach speed controls heel force at a fixed stride interval', () => {
	const careful = createStudyWalker(seededRandom(73))('wood', 1, { speed: 0.70, interval: 0.38 });
	const brisk = createStudyWalker(seededRandom(73))('wood', 1, { speed: 1.65, interval: 0.38 });
	const heel = (pcm: Float32Array) => meterStep(pcm.subarray(0, sampleRate * 0.06), 1);
	expect(heel(brisk) - heel(careful)).toBeGreaterThan(2);
});

test('stride interval controls release timing at a fixed approach speed', () => {
	const careful = createStudyWalker(seededRandom(73))('wood', 1, { speed: 1.35, interval: 0.89 });
	const brisk = createStudyWalker(seededRandom(73))('wood', 1, { speed: 1.35, interval: 0.38 });
	// By 260 ms the brisk shoe has lifted while the careful sole is still rolling.
	const lateContact = (pcm: Float32Array) => meterStep(pcm.subarray(sampleRate * 0.26), 1);
	expect(lateContact(careful) - lateContact(brisk)).toBeGreaterThan(10);
});

test('rug pile absorbs more of the heel transient than bare boards', () => {
	const heelBrightness = (floor: 'wood' | 'fabric') => {
		const pcm = createStudyWalker(seededRandom(428))(floor, -1);
		// Relative first-difference energy measures brightness independently of gain.
		let difference = 0, energy = 0;
		for (let i = 1; i < sampleRate * 0.04; i++) {
			difference += (pcm[i]! - pcm[i - 1]!) ** 2;
			energy += pcm[i]! ** 2;
		}
		return difference / energy;
	};
	expect(heelBrightness('fabric')).toBeLessThan(0.5 * heelBrightness('wood'));
});
