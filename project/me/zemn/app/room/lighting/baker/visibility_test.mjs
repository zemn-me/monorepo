import assert from 'node:assert/strict';
import * as T from 'three';
import { bakeFixtureVisibility,fixtureTracer } from '#root/project/me/zemn/app/room/lighting/baker/visibility.mjs';

const wall = new T.Mesh(new T.BoxGeometry(0.1,4,4),new T.MeshBasicMaterial());
wall.position.set(2,2,2);
const scene = new T.Group();
scene.add(wall);
const grid = {west:0,bottom:0,south:0,columns:1,levels:1,rows:1,scale:1};
const config = {scene,grid,sources:[[0.5,1.5,1.5],[3.5,1.5,1.5]]};
const atlas = bakeFixtureVisibility(config);
const offset = -atlas.readInt32LE(0);
assert.equal(offset,1);
for (let z=0;z<4;z++) for (let y=0;y<4;y++) for (let x=0;x<4;x++) {
	const mask = atlas.readInt32LE(4*(offset+x+4*y+16*z));
	assert.equal(mask,x<2 ? 2 : 1);
}
assert.deepEqual(bakeFixtureVisibility({...config,exclude:p=>p===wall}),Buffer.alloc(4));

const tracer=fixtureTracer({scene});
const face=tracer.surface(new T.Vector3(0.5,1.5,1.5),new T.Vector3(1,0,0),4);
assert.ok(Math.abs(face.point.x-1.95)<1e-6);
assert.equal(face.normal.x,-1);
assert.ok(face.albedo>0 && face.albedo<1);
assert.equal(tracer.surface(new T.Vector3(0.5,1.5,1.5),new T.Vector3(-1,0,0),4),undefined);
