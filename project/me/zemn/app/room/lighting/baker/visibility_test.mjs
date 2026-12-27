import assert from 'node:assert/strict';
import * as T from 'three';
import { fixtureTracer } from '#root/project/me/zemn/app/room/lighting/baker/visibility.mjs';

const wall = new T.Mesh(new T.BoxGeometry(0.1,4,4),new T.MeshBasicMaterial({color:new T.Color(.72,.72,.72)}));
wall.position.set(2,2,2);
const scene = new T.Group();
scene.add(wall);
const excluded=fixtureTracer({scene,exclude:p=>p===wall});
assert.equal(excluded.surface(new T.Vector3(0.5,1.5,1.5),new T.Vector3(1,0,0),4),undefined);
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
