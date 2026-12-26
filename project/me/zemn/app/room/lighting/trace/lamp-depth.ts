import { Vector3 } from 'three';
import { lampMapSize, lampRange } from '../../client/baked-local-lights.js';

// Directions are in the shader's world frame. The scene adapter performs
// any conversion to bake coordinates before tracing the ray.
export function bakeLampDepth(sampleDepth:(direction:Vector3)=>number) {
	const map=new Int32Array(lampMapSize*lampMapSize/2);
	const dir=new Vector3();
	for(let y=0;y<lampMapSize;y++) for(let x=0;x<lampMapSize;x++){
		const u=2*(x+.5)/lampMapSize-1,v=2*(y+.5)/lampMapSize-1;
		dir.set(u,v,1-Math.abs(u)-Math.abs(v));
		if(dir.z<0) dir.set((1-Math.abs(v))*Math.sign(u),(1-Math.abs(u))*Math.sign(v),dir.z);
		dir.normalize();
		const depth=sampleDepth(dir);
		const word=Math.round(4095*depth/lampRange),pixel=y*lampMapSize+x;
		map[pixel>>1]=map[pixel>>1]! |word<<((pixel%2)*12);
	}
	return Buffer.from(map.buffer);
}
