import type { ContactMaterial } from './contact-material.js';
// The material models use the same 24 kHz bandwidth as the reference comparisons.
// Web Audio resamples these mono pressure signals to the output device's rate.
export const sampleRate = 24000;
const tau = 2 * Math.PI;
const between = (low: number, high: number) =>
	low + Math.random() * (high - low);
const samples = (seconds: number) =>
	new Float32Array(Math.round(seconds * sampleRate));
type Signal = Float32Array;
type Mode = [frequency: number, decay: number, strength: number];

function impact(out: Signal, time: number, modes: Mode[], level: number) {
	const start = Math.round(time * sampleRate);
	for (const [frequency, decay, strength] of modes) {
		const angle = (tau * frequency) / sampleRate;
		const damping = Math.exp(-1 / (sampleRate * decay));
		const coefficient = 2 * damping * Math.cos(angle);
		const feedback = damping * damping;
		let previous = 0,
			value = level * strength * Math.sin(angle);
		const end = Math.min(
			out.length,
			start + Math.round(sampleRate * decay * 7)
		);
		for (let i = start; i < end; i++) {
			out[i] = out[i]! + value;
			const next = coefficient * value - feedback * previous;
			previous = value;
			value = next;
		}
	}
}

function contact(
	out: Signal,
	time: number,
	level: number,
	decay: number,
	cutoff: number
) {
	const start = Math.round(time * sampleRate);
	const end = Math.min(
		out.length,
		start + Math.round(6 * decay * sampleRate)
	);
	const fall = Math.exp(-1 / (sampleRate * decay));
	const alpha = 1 - Math.exp((-tau * cutoff) / sampleRate);
	let low = 0,
		smooth = 0;
	for (let i = start; i < end; i++) {
		low += alpha * (between(-1, 1) - low);
		smooth += 0.055 * (low - smooth);
		out[i] = out[i]! + level * (low - smooth);
		level *= fall;
	}
}

function rub(
	out: Signal,
	time: number,
	duration: number,
	level: number,
	cutoff: number
) {
	const alpha = 1 - Math.exp((-tau * cutoff) / sampleRate);
	const start = Math.round(time * sampleRate),
		count = Math.round(duration * sampleRate);
	let low = 0,
		previous = 0;
	for (let i = 0; i < count; i++) {
		const noise = between(-1, 1);
		low += alpha * (noise - low);
		const pressure = Math.sin((Math.PI * i) / count) ** 1.4;
		out[start + i] =
			out[start + i]! +
			level * pressure * (0.78 * low + 0.22 * (noise - previous));
		previous = noise;
	}
}

// Two lossy stages model transmission through the instrument case or pane.
function damper(cutoff: number) {
	const alpha = 1 - Math.exp((-tau * cutoff) / sampleRate);
	let first = 0,
		second = 0;
	return (out: Signal) => {
		for (let i = 0; i < out.length; i++) {
			first += alpha * (out[i]! - first);
			second += alpha * (first - second);
			out[i] = second;
		}
	};
}

function finish(out: Signal, cutoff?: number) {
	if (cutoff) damper(cutoff)(out);
	let peak = 0.001;
	for (const value of out) peak = Math.max(peak, Math.abs(value));
	const gain = 0.79 / peak;
	for (let i = 0; i < out.length; i++) out[i] = out[i]! * gain;
	return out;
}

// A fingertip supplies a short, slightly variable impulse. Hard surfaces ring
// in several modes. Compliant coverings absorb the high frequencies and energy.
const tapProfiles: Record<
	ContactMaterial,
	{ modes: Mode[]; cutoff: number; contactTime: number; level: number }
> = {
	wood: {
		modes: [
			[230, 0.026, 0.48],
			[540, 0.017, 0.28],
			[1150, 0.009, 0.14],
		],
		cutoff: 2900,
		contactTime: 0.003,
		level: 0.58,
	},
	metal: {
		modes: [
			[860, 0.065, 0.27],
			[2040, 0.044, 0.19],
			[3510, 0.024, 0.12],
		],
		cutoff: 4900,
		contactTime: 0.0015,
		level: 0.52,
	},
	glass: {
		modes: [
			[550, 0.048, 0.38],
			[1460, 0.038, 0.23],
			[2820, 0.028, 0.13],
		],
		cutoff: 4200,
		contactTime: 0.002,
		level: 0.54,
	},
	plaster: {
		modes: [
			[320, 0.009, 0.35],
			[740, 0.006, 0.16],
		],
		cutoff: 1900,
		contactTime: 0.004,
		level: 0.48,
	},
	drapery: {
		modes: [[160, 0.018, 0.15]],
		cutoff: 3200,
		contactTime: 0.015,
		level: 0.62,
	},
	fabric: {
		modes: [[125, 0.009, 0.12]],
		cutoff: 820,
		contactTime: 0.009,
		level: 0.17,
	},
	leather: {
		modes: [
			[165, 0.016, 0.34],
			[410, 0.009, 0.12],
		],
		cutoff: 1350,
		contactTime: 0.006,
		level: 0.31,
	},
	paper: {
		modes: [
			[630, 0.008, 0.18],
			[1510, 0.005, 0.09],
		],
		cutoff: 3700,
		contactTime: 0.005,
		level: 0.28,
	},
	solid: {
		modes: [
			[380, 0.017, 0.33],
			[970, 0.009, 0.18],
		],
		cutoff: 2300,
		contactTime: 0.003,
		level: 0.44,
	},
};
export function surfaceTap(
	material: ContactMaterial,
	striker: 'finger' | 'book cover' = 'finger'
) {
	const { modes, cutoff, contactTime, level } = tapProfiles[material];
	// Loose folds brush together on contact, then settle with a softer second stroke.
	const stroke = material === 'drapery' ? between(0.14, 0.2) : 0;
	const out = samples(
		Math.max(
			1.7 * stroke,
			7 * Math.max(contactTime, ...modes.map(mode => mode[1]))
		)
	);
	const force = level * between(0.83, 1);
	// A broad book edge couples more strongly to low modes than a fingertip.
	const bandwidth = striker === 'book cover' ? cutoff * 0.55 : cutoff;
	contact(out, 0, 0.66 * force, contactTime, bandwidth);
	for (const [hz, decay, strength] of modes)
		impact(out, 0, [[hz, decay, strength]], force * between(0.68, 1));
	if (stroke) {
		rub(out, 0, stroke, force * 0.85, bandwidth);
		rub(out, stroke * 0.7, stroke, force * 0.35, bandwidth * 0.65);
	}
	damper(bandwidth)(out);
	return out;
}

export function footfall(material: ContactMaterial) {
	const { modes, cutoff, level } = tapProfiles[material];
	const toe = between(0.075, 0.105);
	const out = samples(
		toe + 0.1 + 6 * Math.max(...modes.map(mode => mode[1]))
	);
	const force = level * between(0.87, 1.1);
	// A shoe loads the surface at the heel, rolls forward, then brushes the sole.
	for (const [time, weight] of [
		[0, 1],
		[toe, 0.28],
	] as const) {
		impact(out, time, modes, force * weight);
		if (time === 0)
			impact(out, time, [[between(70, 92), 0.016, 0.16]], force);
		contact(out, time, force * weight, 0.005, cutoff);
	}
	rub(out, toe * 0.65, 0.078, force * 0.22, cutoff * 0.55);
	damper(cutoff * 0.78)(out);
	return out;
}

export function escapement(tock: boolean) {
	const out = samples(0.25);
	const modes: Mode[] = [
		[478, 0.029, 0.27],
		[579, 0.034, 0.26],
		[1030, 0.018, 0.18],
		[1390, 0.013, 0.18],
		[2310, 0.014, 0.37],
		[3450, 0.009, 0.17],
	];
	for (const [time, force] of [
		[0, 0.75],
		[0.007, 0.35],
		[tock ? 0.031 : 0.028, 1],
	] as const) {
		contact(out, time, force * 1.7, 0.01, tock ? 3100 : 3600);
		for (const mode of modes)
			impact(out, time, [mode], force * between(0.75, 1.25));
	}
	return finish(out, 3300);
}

export function pageTurn(duration: number) {
	// Finger motion follows the turn. Paper resonances decay in real time.
	const out = samples(duration + 0.08);
	const lift = duration * between(0.21, 0.29);
	const sweep = duration * 0.48;
	rub(out, duration * 0.03, duration * 0.2, 0.26, 2100);
	rub(out, lift, sweep, 0.42, 4600);
	for (const time of [
		lift + sweep * 0.26,
		lift + sweep * 0.41,
		duration * 0.96,
		duration,
	])
		contact(out, time, 0.43, 0.004, 7100);
	impact(
		out,
		duration,
		[
			[320, 0.011, 0.5],
			[820, 0.007, 0.29],
		],
		0.5
	);
	for (let i = 0; i < 65; i++)
		impact(
			out,
			between(lift, lift + sweep),
			[[between(1450, 4350), 0.002, 1]],
			between(0.03, 0.12)
		);
	return finish(out, 5250);
}

export function binding(grams: number, landing: boolean) {
	const out = samples(0.36),
		mass = Math.max(0.001, grams / 1000);
	const hz = 145 * Math.sqrt(0.22 / mass),
		time = landing ? 0.065 : 0.055;
	rub(out, 0.009, landing ? 0.055 : 0.16, 0.17, 1550);
	rub(out, 0.09, 0.12, 0.13, 3400);
	impact(
		out,
		time,
		[
			[hz, 0.019, 0.8],
			[hz * 2.4, 0.012, 0.38],
		],
		landing ? 0.84 : 0.13
	);
	contact(out, time, landing ? 0.58 : 0.17, 0.009, 2700);
	for (const t of [0.143, 0.152, 0.181]) contact(out, t, 0.18, 0.003, 3950);
	if (!landing)
		for (let i = 0; i < 44; i++) {
			const t = between(0.018, 0.25),
				pressure = Math.sin(((t - 0.018) / 0.232) * Math.PI);
			impact(
				out,
				t,
				[
					[hz, 0.013, 0.6],
					[hz * 2.7, 0.006, 0.21],
				],
				0.13 * pressure * Math.random()
			);
		}
	if (landing) {
		const shelf = surfaceTap('wood', 'book cover');
		const start = Math.round(time * sampleRate);
		for (let i = 0; i < Math.min(shelf.length, out.length - start); i++)
			out[start + i] = out[start + i]! + shelf[i]! * Math.sqrt(mass);
	}
	return finish(out, (landing ? 1500 : 1650) * (0.22 / mass) ** 0.25);
}

export function runner() {
	// Fold the decay of end-of-loop contacts back onto the start.
	const out = samples(1.05);
	for (let i = 0; i < 260; i++) {
		const t = Math.random(),
			pressure = (0.7 + 0.3 * Math.cos(tau * 3 * t)) * between(0.3, 1);
		impact(
			out,
			t,
			[
				[193, 0.004, 0.25],
				[384, 0.003, 0.19],
				[725, 0.002, 0.2],
				[between(650, 1550), 0.003, 0.26],
			],
			pressure
		);
		contact(out, t, 0.7 * pressure, 0.003, 4100);
	}
	for (let i = sampleRate; i < out.length; i++)
		out[i - sampleRate] = out[i - sampleRate]! + out[i]!;
	const loop = out.subarray(0, sampleRate);
	const filter = damper(7400);
	filter(loop.slice(-512));
	filter(loop);
	return finish(loop);
}

export function drawerStop() {
	const out = samples(0.33);
	for (const [t, force] of [
		[0, 1],
		[0.018, 0.53],
		[0.064, 0.36],
		[0.089, 0.23],
	] as const) {
		impact(
			out,
			t,
			[
				[147, 0.024, 0.6],
				[318, 0.016, 0.36],
				[780, 0.01, 0.22],
			],
			force
		);
		contact(out, t, force * 1.15, 0.008, 3600);
	}
	return finish(out);
}

// A short pull takes up play in the fitting, seats the bolt against its
// keeper, then lets the hardware settle back against the drawer front.
export function lockedDrawerPull() {
	const out = samples(0.45);
	const stop = between(0.055, 0.095);
	const release = stop + between(0.105, 0.215);
	const brass: Mode[] = [[1430, 0.008, 0.35], [2810, 0.004, 0.16]];
	impact(out, 0, brass, between(0.12, 0.24));
	rub(out, 0.005, stop - 0.005, 0.07, 1500);
	impact(out, stop, [[215, 0.019, 0.65], [485, 0.012, 0.4]], 0.85);
	impact(out, stop, brass, between(0.5, 0.75));
	contact(out, stop, 0.75, 0.004, 3200);
	impact(out, release, brass, between(0.19, 0.32));
	contact(out, release, 0.26, 0.003, 2100);
	return finish(out, 5300);
}

export function lightSwitch(chain: boolean) {
	const out = samples(0.33);
	if (chain) {
		for (const t of [0.003, 0.018, 0.034, 0.058, 0.17, 0.21, 0.253]) {
			const hz = between(2350, 3900);
			impact(
				out,
				t,
				[
					[hz, 0.005, 0.12],
					[hz * 1.56, 0.003, 0.06],
				],
				0.9
			);
		}
		contact(out, 0.11, 1.1, 0.004, 4500);
		impact(
			out,
			0.113,
			[
				[780, 0.009, 0.35],
				[1630, 0.004, 0.25],
			],
			0.8
		);
	} else {
		contact(out, 0, 0.8, 0.004, 2900);
		impact(
			out,
			0.008,
			[
				[615, 0.012, 0.35],
				[1290, 0.005, 0.21],
			],
			0.6
		);
	}
	return finish(out);
}

// Many drops excite one patch of wall. Keep the envelope and transmission
// filter running across buffers so neither the patter nor its tail repeats.
export function rainThroughWall() {
	const transmit = damper(620);
	const decay = Math.exp(-1 / (sampleRate * 0.022));
	let envelope = 0,
		untilImpact = 0;
	return (wet: number) => {
		const frame = samples(0.4);
		const rate = 24 + 65 * wet;
		for (let i = 0; i < frame.length; i++) {
			if (untilImpact <= 0) {
				envelope += between(0.08, 0.42) ** 2;
				untilImpact +=
					(-Math.log1p(-Math.random()) * sampleRate) / rate;
			}
			untilImpact--;
			frame[i] = between(-1, 1) * (0.018 + envelope);
			envelope *= decay;
		}
		transmit(frame);
		return frame;
	};
}

export function rainOnGlass() {
	const duration = 0.4;
	const tail = samples(0.12);
	const filter = damper(2250);
	let low = 0,
		broad = 0,
		rumble = 0,
		nextDrop = 0;
	const modes: [number, number, number][] = [
		[195, 1, 1],
		[351, 2, 1],
		[572, 1, 2],
		[824, 3, 1],
		[1215, 2, 3],
		[1820, 4, 3],
	];
	return (wet: number) => {
		const frame = samples(duration);
		const out = new Float32Array(frame.length + tail.length);
		out.set(tail);
		const density = 12 + 34 * wet;
		while (nextDrop < duration) {
			const radius = Math.min(2.3, 0.4 - Math.log(1 - Math.random()) / 2);
			const force = radius ** 1.8,
				x = Math.random(),
				y = Math.random();
			contact(
				out,
				nextDrop,
				force,
				0.0025 + 0.0015 * radius,
				3900 / radius
			);
			for (const [hz, m, n] of modes) {
				const coupling =
					Math.sin(m * Math.PI * x) * Math.sin(n * Math.PI * y);
				impact(
					out,
					nextDrop,
					[[hz, 0.01 * (400 / hz) ** 0.35, 0.16 * coupling]],
					force
				);
			}
			nextDrop += -Math.log(1 - Math.random()) / density;
		}
		nextDrop -= duration;
		tail.set(out.subarray(frame.length));
		for (let i = 0; i < frame.length; i++) {
			const noise = between(-1, 1);
			low += 0.052 * (noise - low);
			broad += 0.48 * (noise - broad);
			rumble += 0.02 * (low - rumble);
			frame[i] = 0.28 * (out[i]! + 0.55 * (low - rumble) + 0.095 * broad);
		}
		filter(frame);
		return frame;
	};
}

// A cross-flow blower produces broadband air noise and a quieter blade-pass tone.
// Warm the filter with the tail of the noise so its state is continuous at the loop.
export function blower() {
	const out = samples(2);
	for (let i = 0; i < out.length; i++) out[i] = between(-1, 1);
	let air = 0,
		low = 0;
	for (let i = -1024; i < out.length; i++) {
		const noise = out[(i + out.length) % out.length]!;
		air += 0.25 * (noise - air);
		low += 0.025 * (air - low);
		if (i >= 0) {
			const t = (tau * i) / sampleRate;
			out[i] =
				(air - low) * (0.6 + 0.04 * Math.sin(19 * t)) +
				0.028 * Math.sin(171 * t) +
				0.012 * Math.sin(342 * t);
		}
	}
	return out;
}

// Low turbulent draft through the grate, with slower changes in combustion.
export function fireDraft() {
	const out = samples(5), overlap = samples(0.12);
	let low = 0, body = 0, flutter = 0;
	for (let i = 0; i < out.length + overlap.length; i++) {
		const noise = between(-1, 1);
		low += 0.048 * (noise - low);
		body += 0.17 * (noise - body);
		flutter += 0.0007 * (between(-1, 1) - flutter);
		const pressure = (low + 0.32 * (body - low)) *
			(0.66 + 0.13 * Math.sin(tau * i / out.length * 7) + 4 * flutter);
		if (i < out.length) out[i] = pressure;
		else overlap[i - out.length] = pressure;
	}
	for (let i = 0; i < overlap.length; i++) {
		const t = i / overlap.length;
		out[i] = overlap[i]! * (1 - t) + out[i]! * t;
	}
	return out;
}

export function fireCrackle() {
	const out = samples(0.27);
	const strength = between(0.3, 1) ** 2;
	const count = 1 + Math.floor(Math.random() ** 2 * 5);
	let start = 0;
	for (let pop = 0; pop < count; pop++) {
		const decay = between(0.002, 0.012);
		const amplitude = strength * (pop ? between(0.18, 0.65) : 1);
		let filtered = 0;
		const colour = between(0.2, 0.8);
		for (let i = 0; i < 6 * decay * sampleRate && start + i < out.length; i++) {
			filtered += colour * (between(-1, 1) - filtered);
			out[start+i] = out[start+i]! + amplitude * filtered * Math.exp(-i / (sampleRate * decay));
		}
		impact(out, start / sampleRate, [[between(290, 820), decay, 0.19]], amplitude);
		start += Math.round(between(0.009, 0.043) * sampleRate);
	}
	return out;
}
