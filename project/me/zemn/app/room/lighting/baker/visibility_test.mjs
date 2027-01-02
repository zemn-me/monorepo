import assert from 'node:assert/strict';
import * as T from 'three';
import { fixtureTracer, visibleTriangles, transportOpacity, transportMaterial } from '#root/project/me/zemn/app/room/lighting/baker/visibility.mjs';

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

// An interactive table, with only the distant proxy visible at startup.
const table=new T.Group();
table.userData.operate=()=>{};
const legs=new T.LOD();
table.add(legs);
const fine=new T.InstancedMesh(new T.CylinderGeometry(.04,.04,.8,24),wall.material,2);
fine.setMatrixAt(0,new T.Matrix4().makeTranslation(-1,.4,0));
fine.setMatrixAt(1,new T.Matrix4().makeTranslation(1,.4,0));
legs.addLevel(fine,0);
legs.addLevel(new T.Mesh(new T.BoxGeometry(3,1,1)),5);
fine.visible=false;
const tableTracer=fixtureTracer({scene:table});
assert.equal([...tableTracer.surfaces()].length,2*fine.geometry.index.count/3);
for (const x of [-1,0,1]) {
	const hit=tableTracer.surface(new T.Vector3(x,.4,1),new T.Vector3(0,0,-1),2);
	assert.equal(!!hit,x!==0);
}
assert.equal(fine.visible,false);

// A bulb housing must not swallow its brass mount, nor a pane its frame.
const fitting=new T.Group();
fitting.userData.lampHousing=true;
const clear=new T.MeshStandardMaterial({transparent:true,opacity:.2});
const shade=new T.MeshBasicMaterial();
shade.userData.lampHousing=true;
const fixture=new T.Mesh(new T.BoxGeometry(),[clear,shade,...Array(4).fill(wall.material)]);
fitting.add(fixture);
const hidden=wall.clone();
hidden.visible=false;
fitting.add(hidden);
const faces=[...visibleTriangles({scene:fitting})];
assert.equal(faces.length,12);
assert.deepEqual(faces.map(({part,material})=>transportOpacity(part,material)),[.2,.2,0,0,...Array(8).fill(1)]);
assert.equal([...fixtureTracer({scene:fitting}).surfaces()].length,8);

assert.equal(transportMaterial(shade),undefined);
shade.userData.optics='linen';
assert.equal(transportMaterial(shade).kind,'linen');
const pane=new T.MeshPhysicalMaterial({transmission:.96,ior:1.52});
pane.userData.optics='reeded';
pane.userData.reed={pitch:.012,relief:.00048};
assert.deepEqual(transportMaterial(pane),{kind:'reeded',ior:1.52,pitch:.012,relief:.00048});
pane.userData={reflectingPane:true};
assert.equal(transportMaterial(pane).kind,'glass');

const {finishProfile,linearMean}=await import('#root/project/me/zemn/app/room/lighting/baker/visibility.mjs');
const enamel=new T.MeshStandardMaterial({roughness:.18});
enamel.userData.finish='ceramic';
assert.ok(finishProfile(wall,enamel).coat>0);
assert.equal(finishProfile({isReflector:true},new T.ShaderMaterial()).metalness,1);
assert.throws(()=>finishProfile(wall,new T.ShaderMaterial()),/Missing Cycles finish/);
const bronze=new T.MeshStandardMaterial({roughness:.4,metalness:.78});
assert.equal(finishProfile(wall,bronze).metalness,.78);
assert.equal(finishProfile(wall,bronze).roughness,.4);
assert.deepEqual(linearMean([255,0,0,255,0,255,0,0],.5),[1,0,0]);
assert.ok(Math.abs(linearMean([128,128,128,255])[0]-.216)<.001);
for(const kind of ['wood','fabric','plaster','stone','foliage']) {
	enamel.userData.finish=kind;
	assert.equal(finishProfile(wall,enamel).kind,kind);
}
enamel.userData.optics='water';
assert.equal(transportMaterial(enamel).ior,1.333);
assert.equal(transportOpacity(wall,enamel),0);
