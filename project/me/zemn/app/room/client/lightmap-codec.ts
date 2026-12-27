// All offsets and lengths are in 32-bit words. The compiler and decoder use
// the same diagonal and interpolation so error tests include float rounding.
export const lightmapVersion = 0x4c4d5031;

export function trianglePair(a:number,b:number,c:number,d:number,u:number,v:number) {
	return Math.fround(u>=v ? a+(b-a)*u+(d-b)*v : a+(c-a)*v+(d-c)*u);
}

export function expandLightmap(input:Int32Array) {
	if(input[0]!==lightmapVersion) return input;
	const floats=new Float32Array(input.buffer,input.byteOffset,input.length);
	let pos=1;
	function take() {
		if(pos>=input.length) throw Error('Truncated lighting data');
		return input[pos++]!;
	}
	const size=take(),prefix=take(),charts=take();
	if(size<=0 || size>128*1024*1024 || prefix<0 || prefix>size || charts<0)
		throw Error('Invalid lighting header');
	const output=new Int32Array(size), values=new Float32Array(output.buffer);
	output.set(input.subarray(pos,pos+prefix));
	pos+=prefix;
	let cursor=prefix;
	for(let i=0;i<charts;i++) {
		const width=take(),height=take(),stride=take();
		const length=width*height*stride;
		if(width<=0 || height<=0 || (stride!==1 && stride!==4) || cursor+length>size)
			throw Error('Invalid shadow dimensions');
		for(let channel=0;channel<stride;channel++) {
			function fill(start:number,w:number,h:number) {
				const tag=take();
				if(tag===0 && w>=2 && h>=2) {
					const left=w>>1,top=h>>1,bottom=start+width*top*stride;
					fill(start,left,top);
					fill(start+left*stride,w-left,top);
					fill(bottom,left,h-top);
					fill(bottom+left*stride,w-left,h-top);
				} else if(tag===1) {
					const a=floats[pos++]!,b=floats[pos++]!,c=floats[pos++]!,d=floats[pos++]!;
					for(let y=0;y<h;y++) for(let x=0;x<w;x++)
						values[start+(x+y*width)*stride]=trianglePair(a,b,c,d,x/Math.max(1,w-1),y/Math.max(1,h-1));
				} else if(tag===2 || tag===3) {
					const constant=tag===3 ? take() : 0;
					for(let y=0;y<h;y++) for(let x=0;x<w;x++)
						output[start+(x+y*width)*stride]=tag===3 ? constant : take();
				} else throw Error('Invalid shadow patch');
			}
			fill(cursor+channel,width,height);
		}
		cursor+=length;
	}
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
