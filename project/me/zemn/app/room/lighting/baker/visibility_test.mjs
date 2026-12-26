import assert from 'node:assert/strict';
import * as T from 'three';
import { bakeFixtureVisibility,fixtureTracer } from '#root/project/me/zemn/app/room/lighting/baker/visibility.mjs';

const wall = new T.Mesh(new T.BoxGeometry(0.1,4,4),new T.MeshBasicMaterial({color:new T.Color(.72,.72,.72)}));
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
assert.ok(Math.abs(face.albedo-.72)<1e-6);
assert.equal(tracer.surface(new T.Vector3(0.5,1.5,1.5),new T.Vector3(-1,0,0),4),undefined);


const panels=new T.InstancedMesh(wall.geometry,wall.material,2);
panels.setMatrixAt(0,new T.Matrix4().makeTranslation(1,0,0));
panels.setMatrixAt(1,new T.Matrix4().makeTranslation(4,0,0));
panels.setColorAt(0,new T.Color(.25,.25,.25));
panels.setColorAt(1,new T.Color(.75,.75,.75));
const wood=fixtureTracer({scene:panels});
for(const [x,expected] of [[0,.18],[3,.54]]) {
	const sample=wood.surface(new T.Vector3(x,0,0),new T.Vector3(1,0,0),2);
	assert.ok(Math.abs(sample.albedo-expected)<1e-6);
}
