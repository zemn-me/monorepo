import { birdCall, type GardenBird } from './garden-birds.js';
import { diffuseResponse } from './diffuse-response.js';
import { octaveImpulses } from './train-propagation.js';
import * as synth from './synthesis.js';

type OneShot =
	| ['bird', GardenBird]
	| [name: 'step', ...args: Parameters<ReturnType<typeof synth.createStudyWalker>>]
	| [name: 'tap', material: Parameters<typeof synth.surfaceTap>[0]]
	| [name: 'tapWater', layer:synth.WaterLayer, span:number]
	| [name: 'curtain', stroke: Parameters<typeof synth.curtainDraw>[0]]
	| [name: 'paper', duration: number]
	| [name: 'book', grams: number, landing: boolean]
	| [name: 'clock' | 'switch', alternate: boolean]
	| [name: 'doorHardware', closing: boolean, width: number, energy: number, mass: number]
	| [name: 'openingHinge' | 'hingeFriction' | 'runner' | 'bootScrape' | 'drawerStop' | 'lockedDrawerPull' | 'fireCrackle' | 'fireDraft' | 'cisternFlush' | 'blower'];
export type SoundRequest = OneShot
	| ['reverb', rate: number, profile?:Parameters<typeof diffuseResponse>[1]]
	| ['rain', surfaces: { glass: boolean; wet: number }[]]
	| ['train', rate: number];
export type SoundJob = { id: number; request: SoundRequest };
export type SoundReply = { id: number; channels: Float32Array[] };

const walk = synth.createStudyWalker();
const rain: ReturnType<typeof synth.rainOnGlass>[] = [];

function render(request: Exclude<SoundRequest, ['train', rate: number]>) {
	switch (request[0]) {
		case 'reverb': return diffuseResponse(request[1],request[2]);
		case 'rain': return request[1].map(({glass, wet}, i) => {
			const surface = rain[i] ??= glass ? synth.rainOnGlass() : synth.rainThroughWall();
			return surface(wet);
		});
		case 'bird': return [birdCall(request[1])];
		case 'step': return [walk(request[1], request[2], request[3])];
		case 'tap': return [synth.surfaceTap(request[1])];
		case 'tapWater': return [synth.tapWater(request[1],request[2])];
		case 'curtain': return [synth.curtainDraw(request[1])];
		case 'paper': return [synth.pageTurn(request[1])];
		case 'book': return [synth.binding(request[1], request[2])];
		case 'doorHardware': return [synth.doorHardware(request[1],request[2],request[3],request[4])];
		case 'clock': return [synth.escapement(request[1])];
		case 'switch': return [synth.lightSwitch(request[1])];
		default: return [synth[request[0]]()];
	}
}

function reply(id: number, channels: Float32Array[]) {
	const result: SoundReply = { id, channels };
	self.postMessage(result, { transfer: channels.map(channel => channel.buffer) });
}

let train: ReturnType<typeof synth.trainPressure> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
self.onmessage = ({data}: MessageEvent<SoundJob | 'pauseTrain'>) => {
	if (data === 'pauseTrain') {
		clearTimeout(timer);
		timer = undefined;
		return;
	}
	const {id, request} = data;
	if (request[0] !== 'train') {
		reply(id, render(request));
		return;
	}
	const rate = request[1];
	const pressure = train ??= synth.trainPressure();
	// Give interaction and weather messages a turn while preparing the long pass.
	function advance() {
		for (let i = 0; i < 12; i++) {
			const pcm = pressure();
			if (pcm) {
				reply(id, [pcm.exhaust, pcm.whistle, ...octaveImpulses(rate)]);
				train = undefined;
				timer = undefined;
				return;
			}
		}
		timer = setTimeout(advance, 0);
	}
	advance();
};
