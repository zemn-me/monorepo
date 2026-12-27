import { birdCall, birdActivity, reportingRate, singers } from './garden-birds.js';
import { sashTransmission } from './train-propagation.js';
import { seededRandom } from '#root/ts/math/random/seeded.js';
import { expect, test } from '@jest/globals';
import { soundLevels, tapGains, sourceGain } from './sound-levels.js';
import { cisternFlush, tapWater, createStudyWalker, sampleRate } from './synthesis.js';

// Cascade the six real poles of the A-weighting curve using a bilinear
// transform. Normalize at 1 kHz, then meter the loudest 125 ms of the sound.
function meterSound(samples: Float32Array, gain: number) {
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

test.each([['wood', 43], ['fabric', 29], ['grass',34], ['stone',46], ['gravel',56]] as const)(
	'typical %s steps stay within 2 dB of the listening target',
	(material, target) => {
		const gain = sourceGain(soundLevels.footstep[material]);
		const walk = createStudyWalker(seededRandom(157));
		const levels = Array.from({ length: 25 }, (_, i) => meterSound(walk(material, i % 2 ? -1 : 1), gain));
		const median = levels.sort((a, b) => a - b)[12]!;
		expect(Math.abs(median - target)).toBeLessThan(2);
		// Central contacts vary audibly without large jumps in modeled level.
		const spread = levels[22]! - levels[2]!;
		expect(spread).toBeGreaterThan(0.2);
		expect(spread).toBeLessThan(6);
	}
);

test.each(['wood', 'stone', 'gravel', 'grass'] as const)(
	'%s heel strikes do not ring at a single pitch',
	material => {
		const walk = createStudyWalker(seededRandom(157));
		// A ringing heel repeats its waveform at the resonant period.
		// Look for periods from 2 to 10 ms in the first 60 ms of contact.
		const peaks = Array.from({length: 15}, (_, i) => {
			const heel = walk(material, i % 2 ? -1 : 1).subarray(0, sampleRate * .06);
			const energy = heel.reduce((sum, x) => sum + x*x, 0);
			let peak = 0;
			for (let lag = sampleRate * .002; lag < sampleRate * .01; lag++) {
				let sum = 0;
				for (let j = lag; j < heel.length; j++) sum += heel[j]! * heel[j-lag]!;
				peak = Math.max(peak, Math.abs(sum) / energy);
			}
			return peak;
		});
		expect(peaks.sort((a,b) => a-b)[7]!).toBeLessThan(.4);
	}
);

test.each(['wood', 'stone', 'gravel'] as const)(
	'%s has distinct heel and sole contacts at normal and brisk walking speeds',
	material => {
		const walk = createStudyWalker(seededRandom(157));
		for (const motion of [{speed: 1.35, interval: .46}, {speed: 1.65, interval: .38}]) {
			let pairs = 0;
			for (let i = 0; i < 24; i++) {
				const pcm = walk(material, i % 2 ? -1 : 1, motion);
				// Compare equal 20 ms windows before the shoe starts to lift.
				const energy = (ms: number) => pcm.subarray(ms * sampleRate / 1000, (ms + 20) * sampleRate / 1000)
					.reduce((sum, x) => sum + x*x, 0);
				const heel = energy(0);
				const gap = energy(40);
				let sole = 0;
				for (let ms = 60; ms <= 120; ms += 5) sole = Math.max(sole, energy(ms));
				// A dip of at least 6 dB and both strikes within 12 dB of one another.
				const quieter = Math.min(heel, sole);
				if (quieter > gap * 4 && quieter * 16 > Math.max(heel, sole)) pairs++;
			}
			expect(pairs).toBeGreaterThan(18);
		}
	}
);

test('approach speed controls heel force at a fixed stride interval', () => {
	const careful = createStudyWalker(seededRandom(73))('wood', 1, { speed: 0.70, interval: 0.38 });
	const brisk = createStudyWalker(seededRandom(73))('wood', 1, { speed: 1.65, interval: 0.38 });
	const heel = (pcm: Float32Array) => meterSound(pcm.subarray(0, sampleRate * 0.06), 1);
	expect(heel(brisk) - heel(careful)).toBeGreaterThan(2);
});

test('stride interval controls release timing at a fixed approach speed', () => {
	const careful = createStudyWalker(seededRandom(73))('wood', 1, { speed: 1.35, interval: 0.89 });
	const brisk = createStudyWalker(seededRandom(73))('wood', 1, { speed: 1.35, interval: 0.38 });
	// By 260 ms the brisk shoe has lifted while the careful sole is still rolling.
	const lateContact = (pcm: Float32Array) => meterSound(pcm.subarray(sampleRate * 0.26), 1);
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

test.each(singers.map(([bird])=>bird))('%s calls vary without losing calibration', bird => {
	const rng = seededRandom(427);
	const profile = soundLevels.birds[bird];
	const readings = Array.from({length:12}, () => meterSound(birdCall(bird,rng),sourceGain(profile))).sort((a,b)=>a-b);
	expect(readings[11]! - readings[0]!).toBeGreaterThan(0.1);
	expect(Math.abs(readings[6]!-profile.targetDbA)).toBeLessThan(1.5);
});

test('the Devon chorus tracks the displayed sun, season, weather and individual casements', () => {
	const dawn = {season:'Spring',solarHour:6.5,daylightHours:12,elevation:0.055,kind:'fair',wet:0} as const;
	const calm = {x:0,z:0};
	expect(birdActivity('robin',dawn,calm)).toBeGreaterThan(birdActivity('robin',{...dawn,elevation:0.9},calm));
	expect(birdActivity('robin',{...dawn,season:'Winter'},calm)).toBeGreaterThan(0);
	expect(birdActivity('chiffchaff',{...dawn,season:'Winter'},calm)).toBe(0);
	expect(birdActivity('chiffchaff',dawn,calm)).toBeGreaterThan(0);
	for (const bird of ['greatTit','blueTit','chaffinch'] as const) {
		const spring = birdActivity(bird,dawn,calm);
		const winter = birdActivity(bird,{...dawn,season:'Winter'},calm);
		expect(spring).toBeGreaterThan(winter);
		if (bird==='chaffinch') expect(winter).toBe(0);
		else expect(winter).toBeGreaterThan(0);
	}
	expect(birdActivity('blackbird',{...dawn,elevation:-0.4},calm)).toBe(0);
	expect(birdActivity('robin',{...dawn,kind:'rain',wet:1},calm)).toBe(0);
	expect(birdActivity('blackbird',dawn,{x:8,z:5})).toBe(0);
	expect(sashTransmission(5,1,2.2)).toBeGreaterThan(sashTransmission(5,1,2.72));
	expect(sashTransmission(5,1,2.2)).toBeGreaterThan(5*sashTransmission(5,0,2.2));
});

test('inland Devon sightings are normalized by visits separately from singing', () => {
	expect(reportingRate('chiffchaff',0)).toBeCloseTo(14/295);
	expect(reportingRate('chiffchaff',3)).toBeCloseTo(144/267);
	for (const [bird] of singers) for (let month=0; month<12; month++) {
		expect(reportingRate(bird,month)).toBeGreaterThanOrEqual(0);
		expect(reportingRate(bird,month)).toBeLessThanOrEqual(1);
	}
});

test('robins sing before the tits arrive and after the chaffinch falls silent', () => {
	const dawn = {season:'Spring',solarHour:5.25,daylightHours:12,elevation:-0.13,kind:'fair',wet:0} as const;
	const calm = {x:0,z:0};
	expect(birdActivity('robin',dawn,calm)).toBeGreaterThan(0);
	expect(birdActivity('greatTit',dawn,calm)).toBe(0);
	const dusk = {...dawn,solarHour:18.1,elevation:-0.03};
	expect(birdActivity('robin',dusk,calm)).toBeGreaterThan(0);
	expect(birdActivity('chaffinch',dusk,calm)).toBe(0);
	expect(birdActivity('robin',{...dawn,daylightHours:0},calm)).toBe(0);
});

test('the cistern flush has a sustained wash followed by a quiet siphon break',()=>{
	const levels=[];
	for(let i=0;i<5;i++) {
		const pcm=cisternFlush(),gain=sourceGain(soundLevels.flush);
		levels.push(meterSound(pcm,gain));
		const wash=meterSound(pcm.subarray(2*sampleRate,4*sampleRate),gain);
		const tail=meterSound(pcm.subarray(6*sampleRate),gain);
		expect(wash-tail).toBeGreaterThan(7);
	}
	expect(Math.abs(levels.sort((a,b)=>a-b)[2]!-soundLevels.flush.targetDbA)).toBeLessThan(3);
});

test('tap calibration preserves separate outlet and vessel levels as the bath fills',()=>{
	const sink=tapGains(6,.18,0), bath=tapGains(12,.474,0),filled=tapGains(12,.16,.314);
	expect(sink).toEqual({jet:1,splash:1,pool:0});
	expect(bath.splash).toBeGreaterThan(2*sink.splash);
	expect(filled.splash).toBeLessThan(.03);
	expect(filled.pool).toBeGreaterThan(1);
	// Use the same A-weighted meter as the walking tests. Steady loops
	// are calibrated by RMS; their loudest 125 ms can be slightly higher.
	for(const [layer,profile] of [['jet',soundLevels.tapJet],['splash',soundLevels.vesselSplash],['pool',soundLevels.poolSplash]] as const) {
		const levels=Array.from({length:5},()=>meterSound(tapWater(layer,1.28),sourceGain(profile))).sort((a,b)=>a-b);
		expect(Math.abs(levels[2]!-profile.targetDbA)).toBeLessThan(3);
	}
});
