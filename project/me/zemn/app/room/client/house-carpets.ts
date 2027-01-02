import { berringtonFlowers, hammersmithGarden, stourheadLotus } from './floral-carpets.js';
import { blicklingAxminster, hardwickUshak } from './house-medallion-rugs.js';
import { hearthCartouches, oaxacanFlatweave, weave } from './woven-rugs.js';

type Loom = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

// One loom-width repeat. Standen NT 1215339 records the mottled centre and
// coloured borders of a runner after Dearle. The field is deliberately quiet.
function passageRunner(c: Loom, width: number, height: number, moss: boolean) {
	const field = moss ? '#69694d' : '#955349';
	const wool = moss ? '#a29368' : '#bc7956';
	c.fillStyle = field;
	c.fillRect(0, 0, width, height);
	let state = 1898;
	function yarn() {
		state = (Math.imul(1664525, state) + 1013904223) >>> 0;
		return state / 4294967296;
	}
	c.fillStyle = wool;
	c.globalAlpha = .33;
	for (let i = 0; i < width * height / 20; i++) {
		const x = yarn()*width, y = yarn()*height, length = 1+yarn()*7;
		c.fillRect(x,y,length,1);
		if (x+length>width) c.fillRect(x-width,y,length,1);
	}
	c.globalAlpha = 1;
	for (const edge of [0, height]) {
		c.save();
		c.translate(0,edge);
		if (edge) c.scale(1,-1);
		for (const [fraction, ink] of [[.16,'#443b36'],[.15,'#c0a57a'],[.135,'#4c5960'],[.055,'#914d41'],[.032,'#b9a07b'],[.02,'#58463c']] as const) {
			c.fillStyle = ink;
			c.fillRect(0,0,width,height*fraction);
		}
		const step = width/12, mid = height*.095;
		for (let i = -1; i <= 12; i++) {
			const x = i*step;
			c.strokeStyle = '#bf9b67'; c.lineWidth = height*.004;
			c.beginPath(); c.moveTo(x,mid); c.bezierCurveTo(x+step*.25,mid-height*.047,x+step*.75,mid+height*.047,x+step,mid); c.stroke();
			for (const side of [-1,1]) {
				c.fillStyle = side===1 ? '#ccab79' : '#b37962';
				c.beginPath(); c.ellipse(x+step*.5+side*step*.14,mid+side*height*.014,step*.13,height*.009,-side*.4,0,2*Math.PI); c.fill();
			}
		}
		c.restore();
	}
}

export const designs = {
	blossom: berringtonFlowers, lotus: stourheadLotus, garden: hammersmithGarden, ushak: hardwickUshak,
	bouquet: blicklingAxminster, hearth: hearthCartouches, flatweave: oaxacanFlatweave,
	roseRunner: (c: Loom,w:number,h:number) => passageRunner(c,w,h,false),
	mossRunner: (c: Loom,w:number,h:number) => passageRunner(c,w,h,true),
};
export type HouseCarpet = keyof typeof designs;

export function runner(design: HouseCarpet) {
	return design === 'roseRunner' || design === 'mossRunner';
}

export function paintHouseCarpet(design: HouseCarpet, c: Loom) {
	const { width, height } = c.canvas;
	designs[design](c,width,height);
	weave(c,width,height,design==='flatweave');
}
