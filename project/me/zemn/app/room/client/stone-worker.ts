import { paintStudyRug, type StudyRug } from './woven-rugs.js';
import { paintHouseCarpet, type HouseCarpet } from './house-carpets.js';
import { diffuseMixer, expandLightmap } from './lightmap-codec.js';
import { generateStone } from './stone-pixels.js';

export type RugJob={design:HouseCarpet;width:number;height:number};

// Store panoramas only for the lifetime of this visit. Recompression is
// private to the worker. The server still negotiates the wire encoding.
type Panorama={url:string;pixels?:ArrayBuffer;blob?:Blob};
const panoramas=new Map<string,ArrayBuffer>();
let used=0;
async function panorama({url,pixels,blob}:Panorama) {
	if(blob) {
		const buffer=await blob.arrayBuffer();
		self.postMessage(buffer,{transfer:[buffer]});
		return;
	}
	if(pixels) {
		if(panoramas.has(url) || typeof CompressionStream==='undefined') return;
		const stream=new Response(pixels).body!.pipeThrough(new CompressionStream('deflate'));
		const packed=await new Response(stream).arrayBuffer();
		if(panoramas.has(url)) return;
		panoramas.set(url,packed);
		used+=packed.byteLength;
		while(used>80*1024*1024) {
			const oldest=panoramas.keys().next().value!;
			used-=panoramas.get(oldest)!.byteLength;
			panoramas.delete(oldest);
		}
		return;
	}
	const packed=panoramas.get(url);
	if(!packed) return self.postMessage(null);
	panoramas.delete(url);
	panoramas.set(url,packed);
	const stream=new Response(packed).body!.pipeThrough(new DecompressionStream('deflate'));
	const data=await new Response(stream).arrayBuffer();
	self.postMessage(data,{transfer:[data]});
}

type DiffuseJob={expand:ArrayBuffer} |
	{offsets:Uint32Array;texels:Uint32Array;previous:Float64Array;sum:Float64Array} |
	{power:Float64Array;pixels:Float32Array};
let coefficients:Int32Array|undefined,mix:ReturnType<typeof diffuseMixer>|undefined;
self.onmessage=(event:MessageEvent<number|RugJob|StudyRug|ArrayBuffer|Panorama|DiffuseJob>)=>{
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
	if('expand' in event.data) {
		coefficients=expandLightmap(new Int32Array(event.data.expand));
		// Copy on the worker. The main thread keeps the fallback bake.
		const copy=coefficients.slice().buffer;
		self.postMessage(copy,{transfer:[copy]});
		return;
	}
	if('offsets' in event.data) {
		const {offsets,texels,previous,sum}=event.data;
		mix=diffuseMixer(coefficients!,offsets,texels,previous,sum);
		return;
	}
	if('power' in event.data) {
		const {power,pixels}=event.data;
		mix!(power,pixels);
		self.postMessage(pixels,{transfer:[pixels.buffer as ArrayBuffer]});
		return;
	}
	if('url' in event.data) {
		const request=event.data;
		void panorama(request).catch(()=>{if(!request.pixels) self.postMessage(null);});
		return;
	}
	const {width,height}=event.data;
	const c=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
	if(!c) throw Error('Missing worker canvas');
	if('pattern' in event.data) paintStudyRug(c,event.data);
	else paintHouseCarpet(event.data.design,c);
	const image=c.getImageData(0,0,width,height);
	self.postMessage(image,{transfer:[image.data.buffer]});
};
