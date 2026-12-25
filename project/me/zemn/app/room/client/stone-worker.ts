import { generateStone } from './stone-pixels.js';

self.onmessage=(event:MessageEvent<number>)=>{
	const pixels=generateStone(event.data);
	self.postMessage(pixels,{transfer:[pixels.buffer]});
};
