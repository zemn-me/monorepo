import { Vector3 } from 'three';
import { lampMapSize, lampRange } from '../../client/lightmap-codec.js';

// An octahedral projection covers all directions from a bulb. Inverse
// distance along the unnormalised ray is affine across a planar blocker
// within an octant, so a flat wall needs very few triangle vertices.
export function bakeLampDepth(sampleDepth:(direction:Vector3)=>number) {
	const map=new Float32Array(lampMapSize*lampMapSize);
	const dir=new Vector3();
	for(let y=0;y<lampMapSize;y++) for(let x=0;x<lampMapSize;x++){
		const u=2*(x+.5)/lampMapSize-1,v=2*(y+.5)/lampMapSize-1;
		dir.set(u,v,1-Math.abs(u)-Math.abs(v));
		if(dir.z<0) dir.set((1-Math.abs(v))*Math.sign(u),(1-Math.abs(u))*Math.sign(v),dir.z);
		const length=dir.length();
		const depth=sampleDepth(dir.divideScalar(length));
		if(!(depth>0 && depth<=lampRange)) throw Error('Invalid lamp depth');
		map[y*lampMapSize+x]=length/depth;
	}
	return map;
}
