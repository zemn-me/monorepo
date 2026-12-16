import { expect, test } from '@jest/globals';
import { soundLevels, sourceGain } from './sound-levels.js';
import { footfall, sampleRate } from './synthesis.js';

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

test.each([['wood', 40], ['fabric', 29]] as const)(
	'typical %s steps stay within 2 dB of the listening target',
	(material, target) => {
		const gain = sourceGain(soundLevels.footstep[material]);
		const levels = Array.from({ length: 25 }, () => meterStep(footfall(material), gain));
		const median = levels.sort((a, b) => a - b)[12]!;
		expect(Math.abs(median - target)).toBeLessThan(2);
	}
);
