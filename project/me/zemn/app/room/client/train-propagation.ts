import type { Point } from './room-acoustics.js';
import { studyWindows, windowHead, windowSill } from './room-dimensions.js';
import { railwayScale } from './train-motion.js';
import type { Climate } from './weather.js';

export type TrainWeather = Pick<Climate,'temp'|'cloud'|'mist'|'wet'>;
export type TerrainHeight = (x: number, z: number) => number;
export const bands = [125,250,500,1000,2000,4000,8000] as const;
// Pilkington Optiphon, "Sound insulation data for standard products":
// Modern 4 mm float glass approximates the historic panes. Hold the 4 kHz value beyond the published bands.
const glassLoss = [17,20,26,32,33,26,26];
const westArea = studyWindows[1].width*(windowHead-windowSill);

export function sashTransmission(band: number, openArea: number) {
	const open = Math.min(1,Math.max(0,openArea/westArea));
	// Assume 0.4% equivalent open area at the joints of the old iron casements.
	const leakage = 0.004;
	const closed = leakage + (1-leakage)*10**(-glassLoss[band]!/10);
	return Math.sqrt(open+(1-open)*closed);
}

export const speedOfSound = (celsius: number) => 331.3*Math.sqrt((273.15+celsius)/273.15);

// ISO 9613-1, equations 3–5, at standard sea-level pressure. Return dB/m.
// The climate model supplies cloud, fog and wetness; relative humidity is
// estimated at 50% on a clear dry day, rising towards saturation in wet fog.
export function atmosphericLoss({temp,cloud,mist,wet}: TrainWeather) {
	const kelvin = Math.min(50,Math.max(-20,temp))+273.15, ratio = kelvin/293.15;
	const rh = Math.min(100,50+28*cloud+22*Math.max(mist,wet));
	const h = rh*10**(-6.8346*(273.16/kelvin)**1.261+4.6151);
	const oxygen = 24+40400*h*(0.02+h)/(0.391+h);
	const nitrogen = (9+280*h*Math.exp(-4.17*(ratio**(-1/3)-1)))/Math.sqrt(ratio);
	return bands.map(f => 8.686*f*f*(1.84e-11*Math.sqrt(ratio)+ratio**-2.5*(
		0.01275*Math.exp(-2239.1/kelvin)/(oxygen+f*f/oxygen)
		+0.1068*Math.exp(-3352/kelvin)/(nitrogen+f*f/nitrogen))));
}

function surveyScale(radius: number) {
	// The house and working lawn retain their dimensions; the first relief
	// ring begins at 48 scene metres. A walker on the line shares its scale.
	const u = Math.max(0,Math.min(1,(radius-16)/32));
	return 1+(1/railwayScale-1)*u*u*(3-2*u);
}

export function surveyPoint(point: Point) {
	const scale = surveyScale(Math.hypot(point.x,point.z));
	return {x:point.x*scale,y:1.62+(point.y-1.62)*scale,z:point.z*scale};
}

export function terrainEdge(eye: Point, chimney: Point, height: TerrainHeight) {
	const receiver = surveyPoint(eye), source = surveyPoint(chimney);
	const dx = source.x-receiver.x, dz = source.z-receiver.z, horizontal = Math.hypot(dx,dz);
	if (horizontal < 1) return -Infinity;
	const samples = Math.min(200,Math.ceil(Math.hypot(chimney.x-eye.x,chimney.z-eye.z)/0.7));
	let strongest = -Infinity;
	for (let i=1; i<samples; i++) {
		const t = i/samples, x = receiver.x+dx*t, z = receiver.z+dz*t;
		const radius = Math.hypot(x,z);
		let scale = radius <= 16 ? 1 : 1/railwayScale;
		if (radius > 16 && radius < 48/railwayScale) {
			// Invert the scene's radial compression to sample the straight
			// survey-space ray through the rendered pasture, even off axis.
			let lo = 16, hi = 48;
			for (let j=0; j<14; j++) {
				const mid = (lo+hi)/2;
				if (mid*surveyScale(mid)<radius) lo = mid;
				else hi = mid;
			}
			scale = radius/((lo+hi)/2);
		}
		const land = 1.62+(height(x/scale,z/scale)-1.62)*scale;
		const along = t*horizontal, clearance = land-(receiver.y+(source.y-receiver.y)*t);
		strongest = Math.max(strongest,clearance*Math.sqrt(2*horizontal/(along*(horizontal-along))));
	}
	return strongest;
}

// Single dominant knife edge, Fresnel approximation (ITU-R P.526 §4.1).
export function diffractionLoss(edge: number, hz: number, c: number) {
	const v = edge*Math.sqrt(hz/c);
	return v <= -0.78 ? 0 : 6.9+20*Math.log10(Math.hypot(v-0.1,1)+v-0.1);
}

const impulseCache = new WeakMap<BaseAudioContext,AudioBuffer[]>();
function octaveImpulses(ctx: BaseAudioContext) {
	const cached = impulseCache.get(ctx);
	if (cached) return cached;
	const half = Math.ceil(ctx.sampleRate*0.015), length = 2*half+1;
	let previous = new Float32Array(length);
	const responses = bands.map((f,band) => {
		const low = new Float32Array(length), cutoff = f*Math.SQRT2/ctx.sampleRate;
		if (band === bands.length-1) low[half] = 1;
		else {
			let sum = 0;
			for (let i=-half; i<=half; i++) {
				const sinc = i ? Math.sin(2*Math.PI*cutoff*i)/(Math.PI*i) : 2*cutoff;
				low[i+half] = sinc*(0.5+0.5*Math.cos(Math.PI*i/half));
				sum += low[i+half]!;
			}
			for (let i=0; i<length; i++) low[i] = low[i]!/sum;
		}
		// Successive differences telescope to a single delayed unit impulse
		// at unity gain: adjacent octave paths have exactly the same phase.
		const buffer = ctx.createBuffer(1,length,ctx.sampleRate), out = buffer.getChannelData(0);
		for (let i=0; i<length; i++) out[i] = low[i]!-previous[i]!;
		previous = low;
		return buffer;
	});
	impulseCache.set(ctx,responses);
	return responses;
}

export function trainPropagation(ctx: BaseAudioContext, output: AudioNode) {
	const input = ctx.createGain();
	const paths = octaveImpulses(ctx).map(buffer => {
		const filter = ctx.createConvolver(), level = ctx.createGain();
		filter.normalize = false;
		filter.buffer = buffer;
		level.gain.value = 0;
		input.connect(filter).connect(level).connect(output);
		return {filter,level};
	});
	return {
		input,
		update(range: number, edge: number, weather: TrainWeather, opening: number) {
			const absorption = atmosphericLoss(weather), c = speedOfSound(weather.temp);
			for (const [i,{level}] of paths.entries()) {
				const db = absorption[i]!*range+diffractionLoss(edge,bands[i]!,c);
				level.gain.setTargetAtTime(sashTransmission(i,opening)*10**(-db/20),ctx.currentTime,0.035);
			}
		},
		close() {
			input.disconnect();
			for (const {filter,level} of paths) { filter.disconnect(); level.disconnect(); }
		},
	};
}
