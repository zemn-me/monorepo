import { rugs, shell } from './room-dimensions.js';

export const studyResponse = (() => {
	const width = shell.west - shell.east,
		depth = shell.north - shell.south;
	const volume = width * depth * shell.ceiling;
	const area = 2 * (width * depth + (width + depth) * shell.ceiling);
	// Sabine decay with estimated furnished-room absorption, including the rug.
	const absorption =
		0.13 * area +
		0.35 * rugs.reduce((sum, rug) => sum + rug.width * rug.depth, 0) +
		13;
	const rt60 = (0.161 * volume) / absorption;
	const onset = (2 * ((4 * volume) / area)) / 343;
	return {rt60,onset,energy:0.15};
})();

export function diffuseResponse(rate:number, {rt60,onset,energy:target}=studyResponse) {
	const channels = Array.from({ length: 2 }, () => new Float32Array(Math.ceil((onset + rt60) * rate)));
	for (const out of channels) {
		let low = 0,
			energy = 0;
		const alpha = 1 - Math.exp((-2 * Math.PI * 1900) / rate);
		for (let i = Math.ceil(onset * rate); i < out.length; i++) {
			const t = i / rate - onset;
			const noise = Math.random() * 2 - 1;
			low += alpha * (noise - low);
			const sample =
				Math.min(1, t / 0.016) *
				(low * 10 ** ((-3 * t) / rt60) +
					(noise - low) * 10 ** ((-3 * t) / (0.55 * rt60)));
			out[i] = sample;
			energy += sample * sample;
		}
		const gain = target / Math.sqrt(energy);
		for (let i = 0; i < out.length; i++) out[i] = out[i]! * gain;
	}
	return channels;
}
