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
export function drawCurtains(width:number,height:number,cloth:T.Material,brass:T.Material,onOpening:(fraction:number)=>void,fullness=1) {
	const group=new T.Group();
	group.name='Window curtains';
	group.userData.windowCurtain=true;
	const half=width/2+.16, gathered=Math.min(.38,width*.23)*fullness;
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
			panel.scale.set(spread,height,fullness*(1-.56*travel));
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

// A spring roller pays the linen out from a fixed head, with the lath
// following the lower hem. The pull cord stays within reach when raised.
export function rollerBlind(width:number,height:number,linen:T.Material,wood:T.Material,metal:T.Material,onOpening:(fraction:number)=>void) {
	const group=new T.Group();
	group.name='WC roller blind';
	group.userData.windowCurtain=true;
	const sheet=new T.Mesh(new T.BoxGeometry(width,1,.018),linen);
	const hem=new T.Mesh(new T.BoxGeometry(width,.037,.032),wood);
	const roll=new T.Mesh(new T.CylinderGeometry(1,1,width,16),linen);
	roll.rotation.z=Math.PI/2;
	const cord=new T.Mesh(new T.CylinderGeometry(.004,.004,height*.70,8),metal);
	cord.position.set(width/2-.065,-height*.35,.043);
	const pull=new T.Mesh(new T.SphereGeometry(1,12,8),wood);
	pull.scale.set(.019,.038,.019);
	pull.position.set(cord.position.x,-height*.70,cord.position.z);
	group.add(sheet,hem,roll,cord,pull);
	const motion=new CurtainMotion(height,height);
	let raised=false;
	function update() {
		const drop=.06+(height-.06)*(1-motion.value);
		sheet.scale.y=drop;
		sheet.position.y=-drop/2;
		hem.position.y=-drop+.02;
		const radius=Math.sqrt(.023**2+(height-drop)*.001/Math.PI);
		roll.scale.set(radius,1,radius);
		onOpening(1-drop/height);
	}
	group.userData.operate=(sound?:CurtainSound)=>{
		raised=!raised;
		motion.pull(raised,!!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
			group.getWorldPosition(new T.Vector3()),sound);
		return (dt:number)=>{
			const moving=motion.step(dt);
			update();
			return moving;
		};
	};
	update();
	return group;
}
