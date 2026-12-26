import { DrawerRunners, type DrawerMotion } from './drawer-runners.js';
import { Vector3, type Group } from 'three';
import type { Workshop, Finish } from './service-rooms.js';

type Bench = Pick<Workshop,'fitting'|'part'|'oval'>;
const oak:Finish={surface:'timber',colour:0xa77b4c};
const walnut:Finish={surface:'timber',colour:0x64412a};
const brass:Finish={surface:'gilt',colour:0xc29961};

// The pivot is on the face. The box, pulls and contents travel together
// along its local runners even when the cabinet stands against a side wall.
export function caseDrawer(bench:Bench, name:string, x:number, y:number, face:number,
	width:number, height:number, depth:number, side:number, load?:()=>void) {
	const {fitting,part,oval}=bench;
	const middle=face-side*depth/2;
	const drawer=fitting(name,x,y,face,()=>{
		part(walnut,x,y,face,width,height,0.028);
		part(oak,x,y-height/2+0.019,middle,width-0.038,0.012,depth-0.024);
		for(const edge of [-1,1]) {
			part(oak,x+edge*(width/2-0.013),y-0.007,middle,0.016,height-0.034,depth-0.03);
			const at=x+edge*width*0.29;
			part(brass,at,y,face+side*0.023,0.093,0.044,0.019,oval);
			part(brass,at,y-0.003,face+side*0.044,0.055,0.024,0.031,oval);
		}
		part(oak,x,y-0.007,face-side*(depth-0.015),width-0.041,height-0.034,0.016);
		load?.();
	});
	slideOnRunners(drawer,width,depth,side*depth*0.76);
}

export function slideOnRunners(drawer:Group, width:number, depth:number, distance:number, pose?:(fraction:number)=>void) {
	const closed=drawer.position.clone();
	const travel=new Vector3(0,0,distance).applyQuaternion(drawer.quaternion);
	const runners=new DrawerRunners(drawer,width,depth);
	let open=false;
	drawer.userData.operate=(_point:Vector3, motion?:DrawerMotion)=>{
		open=!open;
		return (dt:number)=>{
			const moving=runners.advance(open,dt,motion);
			drawer.position.copy(closed).addScaledVector(travel,runners.fraction);
			pose?.(runners.fraction);
			return moving;
		};
	};
}
