import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localLampRecords, lampMapSize, lampRange } from '../../client/baked-local-lights.js';
import { chimneyBreast, shell } from '../../client/room-dimensions.js';
const data=readFileSync(new URL('../fixture-depth.bin',import.meta.url));
const atlas=new Int32Array(data.buffer,data.byteOffset,data.length/4);
// Native point and spot lobes at the grate share the same depth map. The
// masonry must block the rear hemisphere while the open mouth lights the rug.
const native=localLampRecords(atlas);
const grate=native.records.find(r=>Math.abs(r.point.x-chimneyBreast.x)<.01 && r.point.y<.30 && r.point.z>shell.north-.5);
assert.ok(grate,'Missing firelight bake');
const grateIndex=grate.index;
function lampDepth(x:number,y:number){
	const pixel=x+y*lampMapSize;
	const packed=atlas[native.offset+grateIndex*lampMapSize**2/2+(pixel>>1)]!;
	return ((packed>>((pixel%2)*12))&4095)*lampRange/4095;
}
for(const x of [lampMapSize/2-1,lampMapSize/2]) for(const y of [lampMapSize/2-1,lampMapSize/2]){
	const depth=lampDepth(x,y);
	assert.ok(depth>.06 && depth<shell.north-grate.point.z,'Fire shines through its back wall: '+depth);
}
for(const x of [0,lampMapSize-1]) for(const y of [0,lampMapSize-1])
	assert.ok(lampDepth(x,y)>.5,'Firelight cannot reach the room through the mouth');
