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

// RSPB Bird Song Identifier and Devon Wildlife Trust's chiffchaff account.
// Use the displayed season and sun, including the visitor's dial settings.
export function birdActivity(bird: GardenBird, sky: Pick<Climate,'season'|'elevation'|'kind'|'wet'>, wind: Wind) {
	const height = sky.elevation;
	if (!(height > -0.085)) return 0;
	const daylight = Math.min(1,(height+0.085)/0.11);
	const twilight = Math.exp(-(((height-0.055)/0.19)**2));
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
