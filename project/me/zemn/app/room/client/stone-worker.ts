import { paintHouseCarpet, type HouseCarpet } from './house-carpets.js';
import { expandLightmap } from './lightmap-codec.js';
import { generateStone } from './stone-pixels.js';

export type RugJob={design:HouseCarpet;width:number;height:number};

self.onmessage=(event:MessageEvent<number|RugJob|ArrayBuffer>)=>{
	if(event.data instanceof ArrayBuffer) {
		const data=expandLightmap(new Int32Array(event.data));
		self.postMessage(data.buffer,{transfer:[data.buffer as ArrayBuffer]});
		return;
	}
	if(typeof event.data==='number') {
		const pixels=generateStone(event.data);
		self.postMessage(pixels,{transfer:[pixels.buffer]});
		return;
	}
	const {design,width,height}=event.data;
	const c=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
	if(!c) throw Error('Missing worker canvas');
	paintHouseCarpet(design,c);
	const image=c.getImageData(0,0,width,height);
	self.postMessage(image,{transfer:[image.data.buffer]});
};
