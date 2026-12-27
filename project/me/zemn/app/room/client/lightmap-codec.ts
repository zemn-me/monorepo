// All offsets and lengths are in 32-bit words. The compiler and decoder use
// the same diagonal and interpolation so error tests include float rounding.
export const lightmapVersion = 0x4c4d5032;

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

export function expandLightmap(input:Int32Array) {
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
	output.set(input.subarray(pos,pos+cells+1),cursor);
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
			let at=offsets[index]!;
			if(at+4*samples>ends[index]!) throw Error('Lamp block overrun');
			for(let j=0;j<samples;j++) {
				const code=take(),x=(code&65535)>>>1;
				if(x>=width) throw Error('Invalid probe index');
				output[at++]=cell+x;
				if(code&1) {
					const gb=take();
					output[at++]=code&0xffff0000;
					output[at++]=gb<<16;
					output[at++]=gb&0xffff0000;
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
