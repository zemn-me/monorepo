import { doorMechanics, oakLeafMass } from './door-mechanics.js';
import { Spring } from './spring.js';
import * as T from 'three';

// Turned brass rose, spindle and grip. The mounting face is at z = 0.
export function turnedDoorKnob() {
	const section = [
		[0, 0], [31, 0], [31, 2], [29, 4], [19, 5], [14, 8],
		[11, 9], [9, 15], [9, 23], [12, 27], [21, 30],
		[26, 35], [29, 42], [29, 47], [27, 53], [21, 58], [13, 61], [0, 62],
	] as const;
	return new T.LatheGeometry(
		section.map(([radius, distance]) => new T.Vector2(radius / 1000, distance / 1000)),
		24
	).rotateX(Math.PI / 2);
}

// Section through the bolection bead, recessed quirk and raised field,
// swept around a rectangular panel. Both faces have the same moulding.
export function raisedDoorPanel(width:number,height:number) {
	const positions:number[]=[], uv:number[]=[], indices:number[]=[];
	const section=[[0,0.019],[0.003,0.024],[0.008,0.026],[0.013,0.024],
		[0.017,0.018],[0.019,0.009],[0.024,0.008],[0.049,0.016],[0.052,0.016]] as const;
	for(const side of [-1,1]) {
		let start=positions.length/3;
		for(const [inset,depth] of section) {
			const x=0.5-inset/width,y=0.5-inset/height;
			for(const [u,v] of [[-x,-y],[x,-y],[x,y],[-x,y]] as const) {
				positions.push(u,v,side*depth/0.041);
				uv.push(u+0.5,v+0.5);
			}
		}
		const triangle=(a:number,b:number,c:number)=>indices.push(a,side>0 ? b : c,side>0 ? c : b);
		for(let ring=1;ring<section.length;ring++,start+=4)
			for(let i=0;i<4;i++) {
				const j=(i+1)%4;
				triangle(start+i,start+j,start+4+j);
				triangle(start+i,start+4+j,start+4+i);
			}
		triangle(start,start+1,start+2);
		triangle(start,start+2,start+3);
	}
	const panel=new T.BufferGeometry();
	panel.setAttribute('position',new T.Float32BufferAttribute(positions,3));
	panel.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
	panel.setIndex(indices);
	panel.computeVertexNormals();
	return panel;
}

// The bevel rides over the keeper lip as the leaf closes. Both plates are
// open around the bolt so the edge hardware reads correctly from the hall.
export function fitDoorLatch(leaf:T.Group,frame:T.Object3D,dx:number,dz:number,height:number,metal:T.Material,hand:number,offsetX=0,offsetZ=0) {
	const edge=new T.Group(),keeper=new T.Group();
	edge.position.set(dx+offsetX,height,dz+offsetZ);
	edge.rotation.y=Math.atan2(-dz,dx);
	keeper.position.copy(leaf.position).add(edge.position);
	keeper.rotation.copy(edge.rotation);
	leaf.add(edge);
	frame.add(keeper);
	keeper.name='Latch strike';
	function plate(group:T.Group,x:number,length:number,width:number) {
		const outline=new T.Shape();
		outline.moveTo(-width/2,-length/2);
		outline.lineTo(width/2,-length/2);
		outline.lineTo(width/2,length/2);
		outline.lineTo(-width/2,length/2);
		outline.closePath();
		const slot=new T.Path();
		slot.moveTo(-.007,-.0095);
		slot.lineTo(-.007,.0095);
		slot.lineTo(.007,.0095);
		slot.lineTo(.007,-.0095);
		slot.closePath();
		outline.holes.push(slot);
		const plate=new T.Mesh(new T.ExtrudeGeometry(outline,{depth:.0012,bevelEnabled:false}),metal);
		plate.rotation.y=Math.PI/2;
		plate.position.x=x;
		group.add(plate);
	}

	plate(edge,.0009,.099,.026);
	plate(keeper,.0027,.068,.031);
	const lip=new T.Mesh(new T.BoxGeometry(.002,.039,.019),metal);
	lip.rotation.y=hand*.23;
	lip.position.set(.001,0,hand*.024);
	keeper.add(lip);
	const bevel=new T.Shape();
	bevel.moveTo(-.003,-.006);
	bevel.lineTo(.011,-.006);
	bevel.lineTo(.011,-.003);
	bevel.lineTo(.002,.006);
	bevel.lineTo(-.003,.006);
	bevel.closePath();
	const tongue=new T.Mesh(new T.ExtrudeGeometry(bevel,{depth:.015,bevelEnabled:false}),metal);
	tongue.geometry.rotateX(-Math.PI/2);
	tongue.geometry.translate(0,-.0075,0);
	if(hand<0) tongue.rotation.x=Math.PI;
	tongue.name='Spring latch bolt';
	edge.add(tongue);
	return keeper;
}

// The latch vector runs from the hinge to the free edge in the closed pose.
export function hangDoor(leaf:T.Group, dx:number, dz:number, swing:number, mass:number, study=false) {
	const motion=new Spring(), closed=leaf.rotation.y;
	let opening=false, frequency=22;
	const latch=new T.Vector3(dx,0,dz);
	const width=latch.length(), mechanics=doorMechanics(width,mass);
	const point=new T.Vector3();
	const inverse=new T.Matrix4(), pose=new T.Matrix4();
	const bolt=leaf.getObjectByName('Spring latch bolt');
	const door={
		leaf, study, mechanics,
		hingePoint: new T.Vector3(0,1.4,0),
		latchPoint: new T.Vector3(dx,1,dz),
		get ajar(){return opening || motion.value>0;},
		toggle(){
			opening=!opening;
			// A critically damped spring starting at rest reaches 90% of its
			// travel at frequency * time ≈ 3.89. Draw once per opening.
			frequency=mechanics.frequencyRatio*(opening ? 3.89/(.19+.36*Math.random()) : 22);
			motion.aim(opening ? 1 : 0);
			return opening;
		},
		advance(dt:number, acoustics?:(speed:number,contact?:'release'|'seat',opening?:boolean)=>void){
			const previous=motion.value, initialVelocity=motion.speed;
			const moving=motion.advance(dt,frequency), fraction=motion.value;
			if(bolt) {
				const release=Math.min(1,fraction/.025);
				bolt.position.x=-.012*release*(1-T.MathUtils.smoothstep(fraction,.06,.18));
			}
			leaf.rotation.y=closed+swing*fraction;
			leaf.updateWorldMatrix(true,false);
			// Crossing the working throw of the bolt is a contact. Reversing
			// halfway through the swing never strikes the frame.
			const clearance=.012/(width*Math.abs(swing));
			const contact=previous<=clearance && fraction>clearance ? 'release' :
				previous>clearance && fraction<=clearance ? 'seat' : undefined;
			if(dt>0 && acoustics) {
				let speed=Math.abs(swing*(fraction-previous))/dt;
				if(contact) {
					// Recover velocity at the keeper inside this frame. Averaging a
					// long frame would change the energy of the very same impact.
					const target=opening ? 1 : 0, offset=previous-target;
					const rate=initialVelocity+frequency*offset;
					let lo=0, hi=dt;
					for(let i=0;i<16;i++) {
						const t=(lo+hi)/2;
						const at=target+(offset+rate*t)*Math.exp(-frequency*t);
						if((at<clearance)===(fraction>previous)) lo=t;
						else hi=t;
					}
					const t=(lo+hi)/2;
					speed=Math.abs(swing*(initialVelocity-frequency*rate*t)*Math.exp(-frequency*t));
				}
				acoustics(speed,contact,fraction>previous);
				if(!moving) acoustics(0);
			}
			return moving;
		},
		blocks(x:number,y:number,z:number){
			if(!pose.equals(leaf.matrixWorld)) {
				pose.copy(leaf.matrixWorld);
				inverse.copy(pose).invert();
			}
			if(Math.abs(y-pose.elements[13]!)>2 || Math.abs(x-pose.elements[12]!)>1.8 ||
				Math.abs(z-pose.elements[14]!)>1.8) return false;
			point.set(x,y,z).applyMatrix4(inverse);
			if(point.y < -0.23 || point.y>1.98) return false;
			point.y=0;
			const t=T.MathUtils.clamp(point.dot(latch)/latch.lengthSq(),0,1);
			return point.addScaledVector(latch,-t).lengthSq()<0.22**2;
		},
	};
	leaf.traverse(part=>{
		if(part instanceof T.Mesh) Object.defineProperty(part.userData,'houseDoor',{value:door});
	});
	return door;
}
export type HouseDoor=ReturnType<typeof hangDoor>;

export type CupboardSound = (leaf:T.Object3D, position:T.Vector3, speed:number, opening:boolean, mass:number)=>void;

export function cupboardHinge(leaf:T.Group,width:number,height:number,thickness:number,pivotHeight:number) {
	const mass=oakLeafMass(width,height,thickness);
	const position=new T.Vector3();
	let sounding=false;
	return (velocity:number, sound?:CupboardSound)=>{
		if (!sound || (!sounding && velocity===0)) return;
		sounding=velocity!==0;
		leaf.localToWorld(position.set(0,pivotHeight,0));
		sound(leaf,position,Math.abs(velocity),velocity>0,mass);
	};
}

export function hingePanel(panel:T.Group,angle:number,hinge?:ReturnType<typeof cupboardHinge>) {
	const motion=new Spring(), closed=panel.rotation.y;
	let opened=false;
	panel.userData.operate=(_point:unknown,_drawer:unknown,sound?:CupboardSound)=>{
		opened=!opened;
		motion.aim(opened ? 1 : 0);
		return (dt:number)=>{
			const moving=motion.advance(dt,22);
			panel.rotation.y=closed+angle*motion.value;
			hinge?.(Math.abs(angle)*motion.speed,sound);
			return moving;
		};
	};
}
