import * as T from 'three';

const fabric=new T.PlaneGeometry(1,1,40,12);
const positions=fabric.getAttribute('position'),uv=fabric.getAttribute('uv');
for(let i=0;i<positions.count;i++) {
	const u=uv.getX(i), drop=1-uv.getY(i);
	const fold=Math.cos(10*Math.PI*u+drop*.55*Math.sin(8*u+drop));
	positions.setXYZ(i,u-.5,.5-drop+.003*drop*fold,.039*fold);
}
fabric.computeVertexNormals();
const ring=new T.TorusGeometry(.029,.003,6,18);
function encode(mesh) {
 const data={};
 for(const [name,attribute] of Object.entries({...mesh.attributes,index:mesh.index})) {
  const a=attribute.array;
  data[name]=Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
 }
 return data;
}
console.log('export const foldedCloth = '+JSON.stringify(encode(fabric))+';');
console.log('export const headingRing = '+JSON.stringify(encode(ring))+';');
