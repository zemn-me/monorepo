import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

import { type MaterialName, sampleMaterial, surfaces } from './material-fields.js';

const relief = new Set<MaterialName>(['orchard-grass','orchard-path','orchard-brick','bank-stone','hide']);
const byte = (v:number) => Math.min(255, Math.max(0, Math.round(v)));

async function writeMaps(folder:string, name:MaterialName) {
	const size = name==='bank-stone' ? 512 : 1024;
	const pixels = Buffer.alloc(size*size*3);
	const heights = relief.has(name) ? new Float32Array(size*size) : undefined;
	for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
		const i=y*size+x, sample=sampleMaterial(name,x/size,y/size);
		for(let channel=0;channel<3;channel++)
			pixels[3*i+channel]=byte(sample.roughness ?? sample.colour[channel]!);
		if(heights) heights[i]=sample.height;
	}
	const raw={width:size,height:size,channels:3 as const};
	async function save(file:string) {
		// Subsampling blends adjacent normal vectors and blunts raised edges.
		await sharp(pixels,{raw}).resize(192,192)
			.avif({ quality: 72, effort: 4, chromaSubsampling: '4:4:4' })
			.toFile(join(folder,file+'-entry.avif'));
		await sharp(pixels,{raw})
			.avif({ quality: 82, effort: 4, chromaSubsampling: '4:4:4' })
			.toFile(join(folder,file+'.avif'));
	}
	await save(name==='hide'?'hide-rough':name);
	if(!heights) return;
	// Periodic central differences yield tangent-space OpenGL normals.
	const gain=name==='orchard-brick'?1.25:name==='hide'?1.9:1.35;
	for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
		const i=y*size+x;
		const dx=gain*(heights[y*size+(x+size-1)%size]! - heights[y*size+(x+1)%size]!);
		const dy=gain*(heights[((y+1)%size)*size+x]! - heights[((y+size-1)%size)*size+x]!);
		const inverse=1/Math.hypot(dx,dy,1);
		pixels[3*i]=byte(127.5*(1+dx*inverse));
		pixels[3*i+1]=byte(127.5*(1+dy*inverse));
		pixels[3*i+2]=byte(127.5*(1+inverse));
	}
	await save(name==='hide'?'hide-nor_gl':name+'-normal');
}

async function generate(folder:string) {
	await mkdir(folder,{recursive:true});
	for(const name of surfaces) await writeMaps(folder,name);
}
void generate(process.argv[2]!);
