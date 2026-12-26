import { CurtainMotion, type CurtainSound } from './curtain-motion.js';
import * as T from 'three';
import { soundsLike } from './contact-material.js';

import { foldedCloth, headingRing } from './curtain-mesh.js';

function loadGeometry(data:typeof foldedCloth) {
 const buffer=(text:string)=>Uint8Array.from(atob(text),c=>c.charCodeAt(0)).buffer;
 const geometry=new T.BufferGeometry();
 geometry.setIndex(new T.BufferAttribute(new Uint16Array(buffer(data.index)),1));
 for(const key of ['position','normal','uv'] as const)
  geometry.setAttribute(key,new T.BufferAttribute(new Float32Array(buffer(data[key])),key==='uv' ? 2 : 3));
 return geometry;
}
const fabric=loadGeometry(foldedCloth), ring=loadGeometry(headingRing);

// A pair shares one draw travel. At the heading each ring remains over
// its own pleat as the leading edges meet in the middle of the glass.
export function drawCurtains(width:number,height:number,cloth:T.Material,brass:T.Material,onOpening:(fraction:number)=>void) {
	const group=new T.Group();
	group.name='Window curtains';
	group.userData.windowCurtain=true;
	const half=width/2+.16, gathered=Math.min(.38,width*.23);
	soundsLike(cloth,'drapery');
	const panels=[new T.Mesh(fabric,cloth),new T.Mesh(fabric,cloth)];
	const rings=new T.InstancedMesh(ring,brass,12);
	rings.boundingSphere=new T.Sphere(new T.Vector3(0,height/2+.024,0),half+.04);
	const pose=new T.Object3D();
	pose.rotation.y=Math.PI/2;
	group.add(...panels,rings);
	const motion=new CurtainMotion(half-gathered,height);
	let travel=0,closed=false;
	function update() {
		const spread=T.MathUtils.lerp(gathered,half,travel);
		for(const [index,panel] of panels.entries()) {
			const side=index===0 ? -1 : 1;
			panel.position.set(side*(half-spread/2),0,0);
			panel.scale.set(spread,height,1-.56*travel);
			panel.castShadow=panel.receiveShadow=true;
			for(let i=0;i<=5;i++) {
				pose.position.set(side*(half-spread*(.01+.98*i/5)),height/2+.024,0);
				pose.updateMatrix();
				rings.setMatrixAt(index*6+i,pose.matrix);
			}
		}
		rings.instanceMatrix.needsUpdate=true;
		onOpening(Math.min(1,2*(half-spread)/width));
	}
	group.userData.operate=(sound?:CurtainSound)=>{
		closed=!closed;
		motion.pull(closed, !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
			group.localToWorld(new T.Vector3(0,height/2+.024,0)), sound);
		return (dt:number)=>{
			const moving=motion.step(dt);
			travel=motion.value;
			update();
			return moving;
		};
	};
	update();
	return group;
}
