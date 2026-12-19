import { sampleRate } from './synthesis.js';
import type { Climate } from './weather.js';
import type { Wind } from './wind.js';

// Local ringing records at Seaton Wetlands in East Devon.
// https://axeestuaryringinggroup.blogspot.com/2022/03/
// Species, dominant octave band and preferred orchard territory in metres.
export const singers = [
	['robin',5, -7,-16], ['blackbird',4, 16,1], ['chiffchaff',5, 9,-26],
	['greatTit',5, 18,-8], ['blueTit',6, -12,-25], ['chaffinch',5, 21,12],
] as const;
export type GardenBird = typeof singers[number][0];

// Cornell Lab of Ornithology, eBird Observation Dataset via GBIF (CC BY 4.0),
// https://doi.org/10.15468/aomfnb. Inland East Devon around Farway, 2015–25.
// For each month count distinct eventIDs with PRESENT records, then repeat
// per scientificName. Includes incidental visits, so these are reporting
// rates, not a census or the probability of hearing a song.
// https://api.gbif.org/v1/occurrence/search?datasetKey=4fa7b334-ce0d-4e88-aaae-2e0c138d049e&decimalLatitude=50.72,50.88&decimalLongitude=-3.35,-2.95&year=2015,2025&occurrenceStatus=PRESENT&facet=eventID&facetLimit=1000&limit=0&month=1
const visits = [295,224,278,267,279,270,269,224,172,215,246,295] as const;
const reports = {
	robin:      [189,139,188,164,144,117,115,127,105,150,144,179],
	blackbird:  [186,127,149,152,169,168,111, 76, 40, 82,114,164],
	chiffchaff: [ 14,  9, 98,144,111,116, 71, 49, 55, 22,  4, 10],
	greatTit:   [162,129,157,134,111,109,104, 97, 73,113,138,173],
	blueTit:    [192,135,170,146,122,127,123,116, 84,131,163,190],
	chaffinch:  [140,129,150,125,121,130, 85, 83, 44, 86,109,126],
} as const satisfies Record<GardenBird, readonly number[] & {length: typeof visits.length}>;

export function reportingRate(bird: GardenBird, month: number) {
	return reports[bird][month]! / visits[month]!;
}

// Minutes relative to sunrise and sunset, rounded from Da Silva et al.
// https://pubmed.ncbi.nlm.nih.gov/25780238/ (European field sites).
// Chiffchaff was not studied there. Use a conservative daylight window.
const songWindow = {
	robin: [-58,30], blackbird: [-53,19], greatTit: [-31,-16],
	blueTit: [-16,-20], chaffinch: [-9,-26], chiffchaff: [0,0],
} as const;

// Model singing conditional on presence. Fade over ten minutes around
// each mean crossing, retaining a quieter interval around solar noon.
export function birdActivity(bird: GardenBird,
	sky: Pick<Climate,'season'|'elevation'|'kind'|'wet'|'solarHour'|'daylightHours'>, wind: Wind) {
	if (sky.daylightHours <= 0 || sky.elevation < -0.21) return 0;
	const [start,end] = songWindow[bird];
	const fromNoon = (sky.solarHour-12)*60, halfDay = sky.daylightHours*30;
	const singing = Math.min(fromNoon+halfDay-start, halfDay+end-fromNoon);
	const daylight = sky.daylightHours >= 24 ? 1 : Math.min(1,Math.max(0,0.5+singing/10));
	const twilight = Math.exp(-(((sky.elevation-0.055)/0.19)**2));
	const shelter = Math.max(0,1-Math.hypot(wind.x,wind.z)/9) *
		(sky.kind === 'rain' ? Math.max(0,1-sky.wet*1.35) : 1);
	const spring = sky.season==='Spring', summer = sky.season==='Summer';
	// Song rather than contact calls. Resident tits start singing before
	// spring, whereas the chaffinch cascade belongs to the breeding season.
	const seasonal = {
		robin: summer ? 0.27 : 0.8,
		blackbird: spring ? 1 : summer ? 0.65 : 0.08,
		chiffchaff: spring ? 0.85 : summer ? 0.32 : 0,
		greatTit: spring ? 0.64 : summer ? 0.26 : sky.season==='Winter' ? 0.12 : 0.04,
		blueTit: spring ? 0.48 : summer ? 0.2 : sky.season==='Winter' ? 0.08 : 0.03,
		chaffinch: spring ? 0.59 : summer ? 0.35 : 0,
	}[bird];
	return seasonal*daylight*shelter*(0.25+0.75*twilight);
}

// Model short pressure pulses through the syrinx. Each pulse has its own
// airflow envelope, frequency sweep, flutter and turbulent component.
export function birdCall(bird: GardenBird, random = Math.random) {
	const samples = new Float32Array(4*sampleRate);
	let cursor = 0;
	function pulse(start: number, end: number, bend: number, seconds: number, rest: number, strength: number) {
		const length = Math.round(seconds*sampleRate);
		let phase = 0, jitter = 0;
		const flutter = 25+random()*27;
		for (let i=0; i<length && cursor<samples.length; i++) {
			const t = i/length, air = Math.sin(Math.PI*t);
			const noise = 2*random()-1;
			jitter = 0.94*jitter+0.06*noise;
			const hz = start+(end-start)*t+bend*air+70*jitter+34*Math.sin(2*Math.PI*flutter*i/sampleRate);
			phase += 2*Math.PI*hz/sampleRate;
			// Fade the second harmonic before it would alias on high whistles.
			const overtone = Math.max(0,Math.min(1,(sampleRate/4-hz)/500));
			samples[cursor++] = strength*air*(1-0.36*t)*
				(Math.sin(phase)+0.048*overtone*Math.sin(2*phase)+0.04*noise);
		}
		cursor += Math.round(rest*sampleRate);
	}
	const voice = 0.92+0.15*random();
	// Phrase shapes from the RSPB Bird Song Identifier and Sounds of
	// Parks and Gardens (Finches and Tits). Keep one voice per phrase.
	if (bird==='greatTit') {
		const pairs = 3+Math.floor(3*random());
		const pace = 0.9+0.2*random();
		for (let i=0; i<pairs; i++) {
			pulse(3880*voice,4260*voice,170,0.099*pace,0.042*pace,0.35+0.08*random());
			pulse(3130*voice,2520*voice,-180,0.115*pace,0.082*pace,0.39+0.06*random());
		}
	} else if (bird==='blueTit') {
		for (let i=0; i<2; i++)
			pulse(7030*voice,7600*voice,390,0.104+0.024*random(),0.079,0.32+0.06*random());
		const trill = 6+Math.floor(5*random());
		for (let i=0; i<trill; i++)
			pulse((6890-62*i)*voice,(4710-48*i)*voice,420,0.038+0.006*random(),
				i===trill-1 ? 0.14 : 0.018,0.33-0.013*i);
	} else if (bird==='chaffinch') {
		const count = 9+Math.floor(3*random());
		for (let i=0; i<count; i++) {
			const progress = i/(count-1);
			const start = (5100-2050*progress+100*random())*voice;
			pulse(start,start-890,280,0.083-0.028*progress,0.055-0.03*progress,0.34+0.1*random());
		}
		pulse(2540*voice,4280*voice,580,0.12,0.02,0.42);
		pulse(3930*voice,2200*voice,-470,0.102,0.034,0.38);
		pulse(2340*voice,3800*voice,740,0.151,0.17,0.46);
	} else if (bird==='chiffchaff') {
		const count = 6+Math.floor(5*random());
		for (let i=0; i<count; i++) {
			const high = i%2===0 || random()<0.14;
			pulse((high ? 4800 : 3800)*voice,(high ? 3050 : 2450)*voice,300+420*random(),
				0.068+0.04*random(),0.12+0.12*random(),0.32+0.13*random());
		}
	} else {
		const robin = bird==='robin';
		const groups = robin ? 4 : 3;
		for (let i=0; i<groups; i++) {
			const base = voice*(robin ? 2600+1500*random() : 1450+670*random());
			const duration = robin ? 0.1 : 0.18;
			const count = 2+Math.floor(2*random());
			for (let j=0; j<count; j++)
				pulse(base+400*random(),base+1200*(random()-0.5),900*(random()-0.38),
					duration*(0.62+random()*0.68),0.018+random()*0.057,0.32+random()*0.17);
			if (robin || i===groups-1) {
				const runs = 3+Math.floor(random()*5);
				for (let k=0;k<runs;k++) {
					const high = base+1150-95*k;
					pulse(high,high-680-420*random(),350,0.023+0.02*random(),0.009+0.02*random(),0.23-0.018*k);
				}
			}
			cursor += Math.round(sampleRate*(0.13+random()*0.19));
		}
	}
	return samples.subarray(0,cursor);
}
