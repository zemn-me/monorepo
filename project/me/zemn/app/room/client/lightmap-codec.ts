// All offsets and lengths are in 32-bit words. The compiler and decoder use
// the same diagonal and interpolation so error tests include float rounding.
export const lightmapVersion = 0x4c4d5032;

// A distinct field tag permits cached absolute-RGB bakes and the new
// differential representation to share one atlas decoder.
export const differentialField=-202617;
function unsign16(value:number) {
	return (value>>>1)^-(value&1);
}

export const patchSize=8;
export const lampMapSize=256, lampRange=32;

export function trianglePair(a:number,b:number,c:number,d:number,u:number,v:number) {
	return Math.fround(u>=v ? a+(b-a)*u+(d-b)*v : a+(c-a)*v+(d-c)*u);
}

// Each tile indexes a lattice of triangles. Their level comes from the
// maximum error over every Cycles sample in the tile, including shared edges.
// This reference sampler mirrors the continuous coordinates in the shader.
export function sampleShadow(mesh:Float32Array,base:number,width:number,x:number,y:number) {
	const tx=Math.floor(x/patchSize),ty=Math.floor(y/patchSize);
	const tile=base+2*(ty*Math.ceil(width/patchSize)+tx);
	const step=mesh[tile+1]!;
	const u=(x-tx*patchSize)/step,v=(y-ty*patchSize)/step;
	const pitch=patchSize/step+1;
	const i=base+mesh[tile]!+Math.floor(u)+pitch*Math.floor(v);
	return Math.max(0,trianglePair(mesh[i]!,mesh[i+1]!,mesh[i+pitch]!,mesh[i+pitch+1]!,u%1,v%1));
}

// Keep the adaptive visibility meshes interleaved. Adjacent radiance
// samples compress better when their exponent and mantissa bytes are
// grouped separately. Small blocks keep each plane in the compressor window.
const planarVersion=0x4c4d5033;
const blockWords=65536;

export function groupLightmapBytes(words:Int32Array,first:number) {
	if(words[0]!==lightmapVersion || first<3 || first>=words.length)
		throw Error('Invalid lightmap grouping boundary');
	const wire=new Int32Array(words.length+1);
	wire.set(words.subarray(0,first));
	wire[0]=planarVersion;
	wire[words.length]=first;
	const bytes=new Uint8Array(wire.buffer);
	for(let start=first;start<words.length;start+=blockWords) {
		const size=Math.min(blockWords,words.length-start);
		for(let i=0;i<size;i++) {
			const n=words[start+i]!,at=4*start+i;
			bytes[at]=n;
			bytes[at+size]=n>>>8;
			bytes[at+2*size]=n>>>16;
			bytes[at+3*size]=n>>>24;
		}
	}
	return wire;
}

function unpackLightmapBytes(wire:Int32Array) {
	const end=wire.length-1,first=wire[end]!;
	if(first<3 || first>=end) throw Error('Invalid lightmap byte planes');
	const bytes=new Uint8Array(wire.buffer,wire.byteOffset,wire.byteLength);
	const words=new Int32Array(end);
	words.set(wire.subarray(0,first));
	words[0]=lightmapVersion;
	for(let start=first;start<end;start+=blockWords) {
		const size=Math.min(blockWords,end-start);
		for(let i=0;i<size;i++) {
			const at=4*start+i;
			words[start+i]=bytes[at]! | bytes[at+size]!<<8 | bytes[at+2*size]!<<16 | bytes[at+3*size]!<<24;
		}
	}
	return words;
}

export function expandLightmap(input:Int32Array) {
	if(input[0]===entryVersion) return expandEntry(input);
	if(input[0]===planarVersion) input=unpackLightmapBytes(input);
	if(input[0]!==lightmapVersion) return input;
	const floats=new Float32Array(input.buffer,input.byteOffset,input.length);
	let pos=1;
	function take() {
		if(pos>=input.length) throw Error('Truncated lighting data');
		return input[pos++]!;
	}
	const size=take(),prefix=take();
	if(size<=0 || size>128*1024*1024 || prefix<0 || prefix>size)
		throw Error('Invalid lighting header');
	const output=new Int32Array(size), values=new Float32Array(output.buffer);
	output.set(input.subarray(pos,pos+prefix));
	pos+=prefix;
	let cursor=prefix;
	const cells=take(),count=take();
	if(cells<=0 || cursor+1+cells>size || count<1 || count>input.length-pos)
		throw Error('Invalid light volume');
	const differential=input[pos]===differentialField;
	output.set(input.subarray(pos,pos+cells+1),cursor);
	if(differential) output[cursor]=-202616;
	pos+=cells+1;
	cursor+=cells+1;
	const start=cursor;
	const offsets:number[]=[],ends:number[]=[];
	for(let i=0;i<count;i++) {
		output.set(input.subarray(pos,pos+5),cursor);
		const length=input[pos+4]!;
		if(length<0 || length%4 || cursor+5+length>size) throw Error('Invalid lamp length');
		pos+=5;
		offsets.push(cursor+5);
		cursor+=5+length;
		ends.push(cursor);
	}
	for(let cell=0;cell<cells;) {
		const width=take(),active=take(),rank=take();
		if(width<=0 || cell+width>cells || active<0 || active>count || rank<0 || rank>active)
			throw Error('Invalid light basis');
		const basis=pos;
		pos+=rank*width*3;
		for(let i=0;i<active;i++) {
			const index=take(),samples=take(),weights=pos;
			if(index<0 || index>=count || samples<1 || samples>width) throw Error('Invalid lamp block');
			pos+=rank;
			let at=offsets[index]!,lastX=0,green=0;
			if(at+4*samples>ends[index]!) throw Error('Lamp block overrun');
			for(let j=0;j<samples;j++) {
				const code=take(),x=lastX+((code&65535)>>>1);
				if(differential) lastX=x;
				if(x>=width) throw Error('Invalid probe index');
				output[at++]=cell+x;
				if(code&1) {
					const gb=take();
					if(differential) {
						green=(green+unsign16(gb&65535))&65535;
						output[at++]=(green+unsign16(code>>>16))<<16;
						output[at++]=green<<16;
						output[at++]=(green+unsign16(gb>>>16))<<16;
					} else {
						output[at++]=code&0xffff0000;
						output[at++]=gb<<16;
						output[at++]=gb&0xffff0000;
					}
				} else {
					for(let k=0;k<3;k++) {
						let sum=0;
						for(let r=0;r<rank;r++)
							sum+=floats[weights+r]!*floats[basis+(r*width+x)*3+k]!;
						values[at++]=Math.max(0,sum);
					}
				}
			}
			offsets[index]=at;
		}
		cell+=width;
	}
	if(pos!==input.length || cursor!==size-2 || offsets.some((v,i)=>v!==ends[i])) throw Error('Incorrect lighting length');
	output[cursor]=cursor-start;
	output[cursor+1]=0x44524633;
	return output;
}

// The study and the complete house share shader addresses. The entry
// message contains only populated ranges, including all fitting identities.
export const entryVersion=0x4c4d5034;
function expandEntry(input:Int32Array) {
	const size=input[1]!;
	if(size<=0 || size>128*1024*1024) throw Error('Invalid entry atlas size');
	const output=new Int32Array(size);
	let last=0;
	for(let i=2;i<input.length;) {
		const start=input[i++]!,count=input[i++]!;
		if(start<last || !count || count<0 || start+count>size || i+count>input.length)
			throw Error('Invalid entry lighting range');
		output.set(input.subarray(i,i+count),start);
		last=start+count;
		i+=count;
	}
	if(last!==size || output[size-1]!==0x44524633) throw Error('Incomplete entry atlas');
	return output;
}

// The worker owns a private sum. Only complete RGBA slices cross the
// thread boundary, so the renderer never observes a partly updated sky.
export function diffuseMixer(coefficients:Int32Array,offsets:Uint32Array,texels:Uint32Array,
	previous:Float64Array,sum:Float64Array) {
	const rgb=new Float32Array(coefficients.buffer,coefficients.byteOffset,coefficients.length);
	return (power:Float64Array,pixels:Float32Array)=>{
		for(let i=0;i<offsets.length;i+=2) {
			const k=3*(i/2);
			const r=power[k]!-previous[k]!,g=power[k+1]!-previous[k+1]!,b=power[k+2]!-previous[k+2]!;
			if(!r && !g && !b) continue;
			for(let j=offsets[i]!;j<offsets[i+1]!;j+=4) {
				const index=coefficients[j]!*3;
				sum[index]=sum[index]!+r*(Math.PI*rgb[j+1]!);
				sum[index+1]=sum[index+1]!+g*(Math.PI*rgb[j+2]!);
				sum[index+2]=sum[index+2]!+b*(Math.PI*rgb[j+3]!);
			}
		}
		previous.set(power);
		for(let i=0;i<texels.length;i++) {
			const p=4*texels[i]!;
			for(let k=0;k<3;k++) pixels[p+k]=Math.max(0,sum[3*i+k]!);
		}
	};
}
