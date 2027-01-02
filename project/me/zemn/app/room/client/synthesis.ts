import { exhaustsPerTurn, referenceExhaustHz } from './train-motion.js';
import type { StepMotion } from './walking-motion.js';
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
	cutoff: number,
	random = Math.random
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
		low += alpha * ((2 * random() - 1) - low);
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
	cutoff: number,
	random = Math.random
) {
	const alpha = 1 - Math.exp((-tau * cutoff) / sampleRate);
	const start = Math.round(time * sampleRate),
		count = Math.round(duration * sampleRate);
	let low = 0,
		previous = 0;
	for (let i = 0; i < count; i++) {
		const noise = (2 * random() - 1);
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
	Exclude<ContactMaterial, 'fabric' | 'drapery'>,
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
	stone: {
		// A finger on bedded masonry excites a brief contact tick. The
		// surrounding wall damps the low modes that ring in a timber frame.
		modes: [[790, 0.004, 0.19], [2180, 0.0025, 0.12]],
		cutoff: 3900,
		contactTime: 0.0018,
		level: 0.52,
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
// happy_boozer, “Rubbing cloth.wav”, freesound.org/s/411534/.
// Above 250 Hz the recorded hand strokes have a broad friction spectrum,
// weighted toward 250–1000 Hz, with fine yarn noise extending above 8 kHz.
function clothTouch(duration: number) {
	const out = samples(duration);
	let fibres = 0, pressure = 0, grain = 0, hiss = 0;
	const softness = between(.12,.17);
	for (let i=0; i<out.length; i++) {
		const noise = between(-1,1);
		fibres += softness * (noise-fibres);
		hiss += .68 * (noise-hiss);
		pressure += .10 * (fibres-pressure);
		grain += .004 * (between(-1,1)-grain);
		const envelope = Math.sin(Math.PI*(i/(out.length-1)))**1.6;
		out[i] = .28 * envelope * (.9 + 3*grain) * (.56*pressure + .45*fibres + .095*hiss);
	}
	return out;
}

export function surfaceTap(
	material: ContactMaterial,
	striker: 'finger' | 'book cover' = 'finger'
) {
	if (material === 'fabric') return clothTouch(between(.10,.23));
	if (material === 'drapery') {
		const duration = between(.14,.20);
		const brush = clothTouch(duration), settle = clothTouch(duration);
		const offset = Math.round(.7 * brush.length);
		const out = new Float32Array(offset + settle.length);
		out.set(brush);
		for (let i=0; i<settle.length; i++) out[offset+i] = out[offset+i]! + .5*settle[i]!;
		return out;
	}
	const { modes, cutoff, contactTime, level } = tapProfiles[material];
	const out = samples(7 * Math.max(contactTime, ...modes.map(mode => mode[1])));
	const force = level * between(0.83, 1);
	// A broad book edge couples more strongly to low modes than a fingertip.
	const bandwidth = striker === 'book cover' ? cutoff * 0.55 : cutoff;
	contact(out, 0, 0.66 * force, contactTime, bandwidth);
	for (const [hz, decay, strength] of modes)
		impact(out, 0, [[hz, decay, strength]], force * between(0.68, 1));
	damper(bandwidth)(out);
	return out;
}

export type WalkingMaterial = 'wood' | 'fabric' | 'grass' | 'gravel' | 'stone';

// Soft surfaces absorb the sharp leading edge of the shoe.
const carpetImpact = { modes: [[125, .009, .12]] as Mode[], cutoff: 820, level: .17 };
const carpetShoe = { heelDecay: 0.006, heelBandwidth: 2600, soleBandwidth: 1600 };

// A hard heel makes a brief edge click followed by a broader pressure
// pulse. Excite overlapping, damped bands with the same irregular contact
// instead of starting a bank of pure tones in phase. The room supplies
// the later reflections. Compare Freesound 161756 and 804599 (boards),
// 118985 and 555296 (hard floors), and 779884 (loose gravel).
function leatherContact(out: Signal, time: number, force: number, material: 'wood' | 'stone' | 'gravel',
	sole: boolean, random: () => number) {
	const wood = material === 'wood', loose = material === 'gravel';
	const start = Math.round(time * sampleRate);
	const end = Math.min(out.length, start + Math.round(.16 * sampleRate));
	const hardness = (.88 + .24 * random()) * (sole ? .72 : 1);
	// A narrow heel releases its impact before the broad sole lands.
	const decay = Math.exp(-1 / (sampleRate * (sole ? (wood ? .033 : .024) : (wood ? .019 : .015))));
	const click = Math.exp(-1 / (sampleRate * (sole ? .014 : .007)));
	const pole = (hz: number) => 1 - Math.exp(-tau * hz / sampleRate);
	const low = pole(210), mid = pole((loose ? 560 : wood ? 680 : 580) * hardness), high = pole((sole || loose ? 2450 : 3550) * hardness);
	let bass = 0, body = 0, edge = 0, smooth = 0, rumble = 0, rise = 0;
	let impulse = force, pressure = force;
	for (let i = start; i < end; i++) {
		const noise = 2 * random() - 1;
		edge += high * (noise - edge);
		smooth += high * (edge - smooth);
		body += mid * (smooth - body);
		bass += low * (body - bass);
		rumble += .02 * (bass - rumble);
		rise += (sole ? .035 : .14) * (1 - rise);
		out[i] = out[i]! + rise * (pressure * ((wood ? 2.2 : loose ? .35 : 1.1) * (bass - rumble) + body - bass)
			+ impulse * (loose ? .14 : sole ? .32 : wood ? .75 : .72) * (smooth - body));
		pressure *= decay;
		impulse *= click;
	}
}

export function createStudyWalker(random = Math.random) {
	let weightShift = 0;
	const range = (low: number, high: number) => low + random() * (high - low);
	return (material: WalkingMaterial, side: 1 | -1, motion?: StepMotion) => {
		const speed = Math.min(2.2, Math.max(0.25, motion?.speed ?? 1.35));
		const interval = Math.min(1, Math.max(0.29, motion?.interval ?? 0.46));
		weightShift = 0.72 * weightShift + range(-0.045, 0.045);
		const weight = 1 + weightShift + 0.025 * side;
		const drive = 1 + 0.30 * (speed - 1.35) + 0.11 * (0.46 / interval - 1);
		const heel = weight * drive * range(0.96, 1.04);
		const roll = interval * (0.21 + weightShift * 0.12 + side * 0.006);
		const release = roll + interval * range(0.21, 0.25);
		const toe = weight * (0.27 + 0.13 * (drive - 1) - 0.018 * side);
		const out = samples(release + 0.18);

		if (material === 'grass') {
			// The turf yields under the heel and brushes the shoe as it lifts.
			impact(out, 0, [[range(75, 105), .016, .021]], heel);
			for (const [at, load] of [[0, heel], [roll, weight * .48], [release, toe]] as const) {
				contact(out, at, .12 * load, .021, 580, random);
				rub(out, at, range(.07, .105), .079 * load, 1200, random);
				for (let i = 0; i < 6; i++)
					contact(out, at + range(.006, .078), range(.018, .05) * load, .006, range(1100, 3100), random);
			}
			return out;
		}

		if (material !== 'fabric') {
			// Vary the heel-to-ball interval with cadence, without merging the
			// contacts at a brisk walk or delaying the ball until lift-off.
			const sole = Math.min(.13, roll * range(.77, 1.16));
			const load = heel * (material === 'wood' ? 1 : .88);
			leatherContact(out, 0, load, material, false, random);
			leatherContact(out, sole, load * range(.52, .88), material, true, random);
			if (material === 'gravel') {
				// A diminishing scatter of small contacts as the sole rolls.
				for (const [at, strength] of [[0, heel], [sole, weight * .55], [release, toe]] as const) {
					const grains = Math.round(range(9, 17) * Math.sqrt(strength));
					for (let i = 0; i < grains; i++) {
						const t = at + range(.001, .08), size = range(.75, 1.5);
						contact(out, t, strength * range(.09, .24), .004 * size, 850 / size, random);
					}
				}
				damper(1360)(out);
			} else {
				// The shoe unloads progressively, without a third heel click.
				rub(out, sole, release - sole, toe * range(.035, .105), 1250, random);
			}
			return out;
		}

		const { modes, cutoff, level } = carpetImpact;
		const heelCutoff = Math.min(cutoff, carpetShoe.heelBandwidth * drive);
		impact(out, 0, modes, level * heel);
		impact(out, 0, [[range(70, 92), 0.016, 0.16]], level * weight);
		contact(out, 0, level * heel, carpetShoe.heelDecay / drive, heelCutoff, random);
		impact(out, roll, modes, level * weight * 0.29);
		const soleCutoff = Math.min(cutoff * 0.55, carpetShoe.soleBandwidth);
		rub(out, roll * 0.65, release - roll * 0.65, level * toe * 0.65, soleCutoff, random);
		contact(out, release, level * toe, 0.006, soleCutoff, random);
		damper(heelCutoff * 0.78)(out);
		return out;
	};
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

// Irregular stick-slip impulses excite the pin and hinge plate. Wrap the
// resonator tails across the loop boundary so a held swing has no seam.
export function openingHinge() {
	const out=hingeFriction();
	// Local pin friction sings briefly over the quieter bearing noise.
	const start=between(.08,.15), duration=between(.11,.16), hz=between(3380,3480);
	let phase=0;
	for(let i=0;i<out.length;i++) {
		out[i]=out[i]!*0.18;
		const t=(i/sampleRate-start)/duration;
		if(t<0 || t>=1) continue;
		phase+=tau*(hz+90*t+10*Math.sin(12*t))/sampleRate;
		out[i]=out[i]!+.62*Math.sin(Math.PI*t)**2*(Math.sin(phase)+.08*Math.sin(2*phase));
	}
	return finish(out);
}

export function hingeFriction() {
	const out=samples(.5), length=Math.round(.4*sampleRate);
	const pin=between(370,580);
	const modes:Mode[]=[[pin,.004,.38],[pin*2.13,.002,.12],[between(160,220),.012,.48]];
	// A worn patch grips for a few degrees, then releases. A steady
	// pulse train throughout the swing sounds like a small motor.
	for(let patch=between(.01,.06);patch<.4;patch+=between(.09,.17)) {
		const duration=between(.024,.074);
		for(let t=patch;t<Math.min(.4,patch+duration);t+=between(.003,.013)) {
			const load=Math.sin(Math.PI*(t-patch)/duration)*between(.4,1);
			impact(out,t,modes,load);
			contact(out,t,load,.003,2100);
		}
	}
	for(let i=length;i<out.length;i++) out[i-length]=out[i-length]!+out[i]!;
	return finish(out.subarray(0,length));
}

// The bevel scrapes across the keeper, then the spring drives the bolt
// home just after the timber seats against the stop.
export function doorHardware(closing:boolean,width:number,energy:number,mass:number) {
	const out=samples(.37);
	const metal:Mode[]=[[between(1280,1570),.005,.36],[between(2540,3150),.003,.28]];
	const scale=.9/Math.max(.55,Math.min(1.4,width));
	const timber:Mode[]=[[between(97,123)*scale,.044,.86],[202*scale,.020,.31],[305*scale,.019,.4]];
	if(closing) {
		// At the free edge the effective mass is I / width² = mass / 3.
		// With fixed stop compliance the compression time grows with sqrt(m).
		const compression=Math.sqrt(mass/45);
		const seat=between(.012,.024);
		const latch=samples(.37);
		rub(latch,0,seat,.20,3200);
		// A broad timber stop loads along its length. The initial crack
		// excites the panel, then the jamb and the lock case answer it.
		const jamb:Mode[]=[[between(76,91)*scale,.053,.60],[between(253,296)*scale,.032,.59],
			[between(510,690)*scale,.020,.43],[between(830,980)*scale,.014,.26]];
		impact(out,seat,timber,.62);
		impact(out,seat,jamb,.85);
		contact(out,seat,2.3,.007*compression,Math.min(11000,8900/compression));
		const bolt=seat+between(.023,.044);
		impact(latch,bolt,metal,.92);
		contact(latch,bolt,1.65,.004,8100);
		const settle=bolt+between(.012,.036);
		impact(out,settle,jamb,.45);
		contact(out,settle,.85,.006*compression,5700/compression);
		// Scale timber pressure by sqrt(impact energy) relative to a 45 kg
		// leaf seating at 0.22 m/s at its edge. The latch has its own spring.
		// Normalize at reference energy so normalization cannot erase mass.
		damper(9600)(out);
		damper(9600)(latch);
		let peak=.001;
		for(let i=0;i<out.length;i++) peak=Math.max(peak,Math.abs(out[i]!+latch[i]!));
		const pressure=Math.sqrt(energy/(.5*(45/3)*.22**2));
		for(let i=0;i<out.length;i++) out[i]=(.79/peak)*(pressure*out[i]!+latch[i]!);
		return out;
	} else {
		// Play in the spindle comes up before the bright bolt release.
		// The lightly loaded door panel receives very little impact here.
		const release=between(.052,.092);
		const caseModes:Mode[]=[[between(825,980),.012,.29],[between(2950,3220),.008,.76],[between(4950,5350),.005,.34]];
		impact(out,0,caseModes,.22);
		rub(out,.004,release-.004,.23,4400);
		impact(out,release,caseModes,1);
		contact(out,release,1.15,.006,7800);
		// For a given latch impulse the panel velocity scales as impulse / mass.
		impact(out,release,timber,.078*45/mass);
		for(let t=release+between(.018,.038),force=.43;force>.09;t+=between(.024,.054),force*=.56) {
			impact(out,t,caseModes,force);
			contact(out,t,force,.004,6200);
		}
	}
	return finish(out,9600);
}

// A leather sole slides over a fixed iron edge. Grains caught in the tread
// produce short, uneven contacts over the longer rubbing sound.
export function bootScrape() {
	const stroke=between(.24,.39), out=samples(stroke+.12);
	impact(out,0,[[510,.021,.22],[1160,.014,.14]],.12);
	for(let t=.008;t<stroke;t+=between(.004,.012)) {
		const pressure=Math.sin(Math.PI*t/stroke);
		contact(out,t,pressure*between(.07,.16),.008,between(1100,3200));
	}
	return out;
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

// The reference pressure trace contains four exhaust strokes for each
// turn of the two-cylinder engine. Playback follows the driving wheels.
export function trainPressure() {
	const revolutions = 12;
	const exhaust = samples(revolutions * exhaustsPerTurn / referenceExhaustHz), whistle = samples(2.3);
	let low = 0, hiss = 0, rumble = 0, phase = 0;
	let exhausted = 0, whistled = 0;
	// Yield between blocks even on a fast device. The room can suspend and
	// resume preparation without discarding pressure history or noise samples.
	const block = 1536;
	return () => {
		if (exhausted < exhaust.length) {
			const end = Math.min(exhaust.length,exhausted+block);
			for (; exhausted < end; exhausted++) {
				const turn = exhausted * revolutions / exhaust.length;
				const beat = exhaustsPerTurn*turn + 0.046*Math.sin(tau*turn) + 0.055*Math.sin(tau*turn/3);
				const pair = beat % 2;
				// The strong blast leaves a tail of turbulent exhaust under its partner.
				const strong = (pair/0.35)*Math.exp(1-pair/0.35);
				const offbeat = Math.max(0,pair-1.04);
				const weak = Math.min(offbeat/0.09,1)*Math.exp(-5.4*offbeat);
				const flow = strong*(1+0.11*Math.sin(tau*turn/4)) + 0.18*weak;
				const noise = 2*Math.random()-1;
				low += 0.086*(noise-low);
				hiss += 0.36*(noise-hiss);
				rumble += 0.025*(noise-rumble);
				exhaust[exhausted] = (0.20+0.18*flow)*rumble + (0.045+flow)*(1.1*low + 0.53*hiss)
					+ 0.025*strong*Math.sin(tau*16*pair);
			}
			return;
		}
		const end = Math.min(whistle.length,whistled+block);
		for (; whistled < end; whistled++) {
			const t = whistled / sampleRate, pressure = Math.min(1,t/0.18,(2.3-t)/0.31);
			phase += tau*(803 + 38*pressure + 2.2*Math.sin(tau*3.7*t))/sampleRate;
			whistle[whistled] = pressure*(0.53*Math.sin(phase)+0.14*Math.sin(2*phase)+0.046*Math.sin(3*phase))
				* (0.97+0.03*Math.sin(tau*6.7*t));
		}
		if (whistled === whistle.length) return {exhaust,whistle};
	};
}

function resonance(hz:number,q:number) {
	const angle=tau*hz/sampleRate, alpha=Math.sin(angle)/(2*q);
	const feed=alpha/(1+alpha), first=2*Math.cos(angle)/(1+alpha), second=(1-alpha)/(1+alpha);
	let x1=0,x2=0,y1=0,y2=0;
	return (x:number)=>{
		const y=feed*(x-x2)+first*y1-second*y2;
		x2=x1;x1=x;y2=y1;y1=y;
		return y;
	};
}

export const flushSeconds = 7;

// The spectrogram of DrTrumpet’s Toilet-flush.ogg (Wikimedia Commons)
// shows a brief 400–500 Hz surge, then broad spray with a persistent
// resonance near 2 kHz. The last half-second breaks into separate splashes.
export function cisternFlush() {
	const out=samples(flushSeconds);

	const pipe=resonance(between(395,455),2.8), bowl=resonance(between(1860,2020),4.7);
	const spray=resonance(3800,.85), upper=resonance(7800,.85);
	const ramp=(v:number)=>Math.max(0,Math.min(1,v));
	const onset=between(.22,.29), breakTime=between(5.12,5.44);
	let eddy=0;
	for(let i=0;i<out.length;i++) {
		const t=i/sampleRate-onset, noise=between(-1,1);
		eddy+=.002*(noise-eddy);
		const surge=ramp(t/.54)**2*Math.exp(-Math.max(0,t-.56)*8.8);
		const flow=ramp((t-.46)/.33)*(1-.30*ramp((t-2.9)/2.1))
			*Math.exp(-Math.max(0,t-breakTime)*5);
		out[i]=((5.5*surge+.16*flow)*pipe(noise)+flow*(.74*bowl(noise)+.49*spray(noise)+.17*upper(noise)))
			*(1+3.8*eddy);
	}
	// Individual air pockets and falling water become audible as the siphon breaks.
	for(let t=breakTime+.12;t<6.82;t+=between(.04,.19)) {
		const hz=between(520,1900), strength=between(.12,.40)*Math.exp(-.55*(t-breakTime));
		impact(out,t,[[hz,.014,1],[hz*1.72,.009,.5]],strength);
		contact(out,t,strength,.026,4100);
	}
	return finish(out);
}

export type WaterLayer = 'jet' | 'splash' | 'pool';

// Generate an independent pressure loop for the spout, the vessel surface
// or the growing pool. The effective vessel span is sqrt(length * width).
export function tapWater(layer:WaterLayer,span:number) {
	const out=samples(3.7);
	const shell=resonance(285/span,2.5);
	const spray=resonance(5400,.95), air=resonance(7600,1.2);
	const bubbles=resonance(2300/Math.sqrt(span),2);
	let eddy=0,last=0;
	for(let i=0;i<out.length;i++) {
		const n=between(-1,1);
		eddy+=.004*(n-eddy);
		const hiss=n-last;last=n;
		if(layer==='jet') out[i]=.28*spray(n)+.25*hiss;
		else if(layer==='splash')
			out[i]=(1+5*eddy)*(.64*spray(n)+.42*air(n)+.09*shell(n));
		else out[i]=(1+7*eddy)*(.85*bubbles(n)+.14*spray(n)+.32*shell(n));
	}
	if(layer!=='jet') {
		for(let t=0;t<3.68;t+=between(.002,.014)){
			const hz=between(1100,3400)/Math.sqrt(span);
			impact(out,t,[[hz,between(.001,.005),1]],between(.06,.23)*(layer==='pool' ? 1 : .32));
		}
	}
	// Wrap the end into the start for a gapless loop with no periodic dip.
	const seam=480,end=out.length-seam;
	for(let i=0;i<seam;i++) {
		const phase=Math.PI*.5*i/seam;
		out[i]=out[end+i]!*Math.cos(phase)+out[i]!*Math.sin(phase);
	}
	return finish(out.subarray(0,end));
}

// Ring-on-pole reference: freesound.org/people/shelbyshark/sounds/521218/
// The spectrogram separates short metallic bands near 1.8 and 8.9 kHz
// from a low, continuous sliding noise. Space contacts by travel so their
// cadence follows the same spring as the cloth, including during reversals.
export function curtainDraw({remaining, velocity, frequency}: import('./curtain-motion.js').CurtainStroke) {
	const out = samples(8 / frequency + .12);
	const rate = velocity - frequency * remaining;
	let low = 0, cloth = 0, nextContact = between(.015,.05);
	for (let i = 0; i < out.length; i++) {
		const t = i / sampleRate;
		const speed = (velocity - frequency * rate * t) * Math.exp(-frequency * t);
		const strength = Math.min(1.5, Math.abs(speed));
		low += .024 * (between(-1,1) - low);
		cloth += .026 * (low - cloth);
		out[i] = out[i]! + cloth * strength * 1.25;
		nextContact -= Math.abs(speed) / sampleRate;
		if (nextContact > 0) continue;
		nextContact = between(.03,.12);
		// Gathering brings neighbouring rings together; drawing them apart is quieter.
		const strike = Math.sqrt(strength) * between(.045,.09) * (speed < 0 ? 1.15 : .85);
		contact(out,t,strike,.018,3400);
		impact(out,t,[[between(1750,1900),.012,.55],[between(8750,9100),.009,.8]],strike);
	}
	return out;
}
