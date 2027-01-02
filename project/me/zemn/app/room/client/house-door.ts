import { doorMechanics, type HingeLeaf, type HingeMaterial } from './door-mechanics.js';
import { Spring } from './spring.js';
import * as T from 'three';

// Adapted from Algernon Grant's late Victorian solid brass lavatory plate, AG426.
// Widen the plate for the single-line inscription, retaining its 45 mm height.
export function bathroomPlateFace(ctx: CanvasRenderingContext2D, width:number, height:number) {
	ctx.fillStyle='#fff';
	ctx.fillRect(0,0,width,height);
	ctx.fillStyle='#352c23';
	ctx.font='bold 58px Georgia, serif';
	ctx.textAlign='center';
	ctx.textBaseline='middle';
	ctx.fillText('BATHROOM',width/2,height/2+2,width*.79);
	for(const [x,angle] of [[21,.45],[width-21,-.71]] as const) {
		ctx.save();
		ctx.translate(x,height/2);
		ctx.rotate(angle);
		ctx.beginPath();
		ctx.arc(0,0,7,0,2*Math.PI);
		ctx.strokeStyle='#aa946c';
		ctx.lineWidth=2;
		ctx.stroke();
		ctx.fillRect(-6,-1,12,2);
		ctx.restore();
	}
}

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

const latchContact=new WeakMap<T.Object3D,()=>number>();

// The bevel rides over the keeper lip as the leaf closes. Both plates are
// open around the bolt so the edge hardware reads correctly from the hall.
export function fitDoorLatch(leaf:T.Group,frame:T.Object3D,dx:number,dz:number,height:number,metal:T.Material,swing:number,offsetX=0,offsetZ=0) {
	// Local +X runs from hinge to latch. A positive Y swing moves the
	// opening leaf towards local -Z, whatever the orientation of the wall.
	const approachSide=-Math.sign(swing);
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
	// The flat tongue continues the strike face past the rebate. Its rolled
	// edge curves away from the leaf so the approaching bevel slides onto it.
	const fold=new T.Shape();
	fold.moveTo(.0027,0);
	fold.lineTo(.0027,.029);
	fold.quadraticCurveTo(.0027,.036,.007,.041);
	fold.lineTo(.008,.0403);
	fold.quadraticCurveTo(.0039,.0355,.0039,.029);
	fold.lineTo(.0039,0);
	fold.closePath();
	const lip=new T.Mesh(new T.ExtrudeGeometry(fold,{depth:.039,bevelEnabled:false,curveSegments:6}),metal);
	lip.name='Strike lip';
	lip.geometry.rotateX(Math.PI/2);
	lip.geometry.translate(0,.0195,0);
	if(approachSide<0) lip.rotation.x=Math.PI;
	lip.position.z=approachSide*.0155;
	keeper.add(lip);
	// Draw the bolt in plan in the same coordinates as the strike. The long
	// projection is on the trailing side. The diagonal brass face therefore
	// looks into the jamb as the door swings shut, even from fully open.
	const halfWidth=.006, projection=.015, heel=.002;
	const bevel=new T.Shape();
	bevel.moveTo(-.003,-approachSide*halfWidth);
	bevel.lineTo(heel,-approachSide*halfWidth);
	bevel.lineTo(projection,approachSide*halfWidth);
	bevel.lineTo(-.003,approachSide*halfWidth);
	bevel.closePath();
	const tongue=new T.Mesh(new T.ExtrudeGeometry(bevel,{depth:.015,bevelEnabled:false}),metal);
	tongue.geometry.rotateX(Math.PI/2);
	tongue.geometry.translate(0,.0075,0);
	tongue.name='Spring latch bolt';
	edge.add(tongue);

	const ray=new T.Raycaster(),origin=new T.Vector3(),direction=new T.Vector3(),centre=new T.Vector3();
	const hits:T.Intersection[]=[];
	latchContact.set(tongue,()=>{
		edge.updateWorldMatrix(true,false);
		keeper.updateWorldMatrix(true,true);
		// Only sample the bevel during the last few centimetres of closure.
		if(origin.setFromMatrixPosition(edge.matrixWorld).distanceToSquared(
			centre.setFromMatrixPosition(keeper.matrixWorld))>.08**2) return 0;
		direction.set(1,0,0).transformDirection(edge.matrixWorld);
		let travel=0;
		for(let i=0;i<=8;i++) {
			const t=i/8, nose=heel+(projection-heel)*t;
			origin.set(-.005,0,approachSide*halfWidth*(2*t-1)).applyMatrix4(edge.matrixWorld);
			ray.set(origin,direction);
			ray.far=.005+nose;
			hits.length=0;
			ray.intersectObjects(keeper.children,false,hits);
			if(hits.length) travel=Math.max(travel,ray.far-hits[0]!.distance);
		}
		return travel;
	});
	return keeper;
}

export type HingeSound = (leaf:object, position:T.Vector3, speed:number, opening:boolean,
	mass:number, kind:HingeLeaf, material:HingeMaterial)=>void;

interface HingeInstallation {
	width:number;
	mass:number;
	pivotHeight:number;
	kind:HingeLeaf;
	material:HingeMaterial;
}
type HingeContact = (speed:number,contact?:'release'|'seat',opening?:boolean)=>void;

// The same spring drives the mesh and the audible motion. Positive progress
// always means opening, including on a left-handed leaf with a negative swing.
export function hingedLeaf(leaf:T.Group,swing:number,installation:HingeInstallation) {
	const closed=leaf.rotation.y, point=new T.Vector3();
	return Object.assign(hingedMotion(swing,installation,angle=>{leaf.rotation.y=closed+angle;},
		()=>leaf.localToWorld(point.set(0,installation.pivotHeight,0)),leaf),{leaf});
}

export function hingedMotion(swing:number,installation:Omit<HingeInstallation,'pivotHeight'>,
	setAngle:(angle:number)=>void,worldPivot:()=>T.Vector3,key:object={}) {
	const {width,mass,kind,material}=installation;
	const mechanics=doorMechanics(width,mass);
	const motion=new Spring();
	let opening=false, frequency=22, sounding=false;
	function setOpen(open:boolean,immediate=false) {
		if(open!==opening) {
			opening=open;
			// A hand limits the pace even for a very light cupboard lid.
			const ratio=mechanics.frequencyRatio;
			const response=ratio<=1 ? ratio : 1+.6*(1-1/ratio);
			frequency=response*(open ? 3.89/(.19+.36*Math.random()) : 22);
			if(kind==='cupboard') frequency=Math.min(21,frequency);
		}
		motion.aim(open ? 1 : 0,immediate);
		if(immediate) setAngle(swing*motion.value);
	}
	return {
		mechanics, setOpen,
		get ajar(){return opening || motion.value>0;},
		get progress(){return motion.value;},
		toggle(){setOpen(!opening);return opening;},
		advance(dt:number,sound?:HingeSound,contact?:HingeContact){
			if(!sounding && motion.speed===0 && motion.value===(opening ? 1 : 0)) return false;
			const previous=motion.value, initialVelocity=motion.speed;
			const moving=motion.advance(dt,frequency), fraction=motion.value;
			setAngle(swing*fraction);
			if(dt>0 && sound && (moving || sounding)) {
				sounding=moving;
				sound(key,worldPivot(),Math.abs(swing*motion.speed),motion.speed>0,mass,kind,material);
			}
			if(dt>0 && contact) {
				const clearance=.012/(width*Math.abs(swing));
				const event=previous<=clearance && fraction>clearance ? 'release' :
					previous>clearance && fraction<=clearance ? 'seat' : undefined;
				let speed=Math.abs(swing*(fraction-previous))/dt;
				if(event) {
					// Resolve the spring velocity at the keeper even on a long frame.
					const offset=previous-(opening ? 1 : 0);
					const rate=initialVelocity+frequency*offset;
					let lo=0, hi=dt;
					for(let i=0;i<16;i++) {
						const t=(lo+hi)/2;
						const at=(opening ? 1 : 0)+(offset+rate*t)*Math.exp(-frequency*t);
						if((at<clearance)===(fraction>previous)) lo=t;
						else hi=t;
					}
					const t=(lo+hi)/2;
					speed=Math.abs(swing*(initialVelocity-frequency*rate*t)*Math.exp(-frequency*t));
				}
				contact(speed,event,fraction>previous);
				if(!moving) contact(0);
			}
			return moving;
		},
	};
}

// The latch vector runs from the hinge to the free edge in the closed pose.
export function hangDoor(leaf:T.Group, dx:number, dz:number, swing:number, mass:number, study=false, showKey?: (unlocked:boolean)=>void) {
	const latch=new T.Vector3(dx,0,dz);
	const hinge=hingedLeaf(leaf,swing,{width:latch.length(),mass,pivotHeight:1.4,kind:'door',material:'timber'});
	const point=new T.Vector3();
	const inverse=new T.Matrix4(), pose=new T.Matrix4();
	const bolt=leaf.getObjectByName('Spring latch bolt');
	const closingTravel=bolt && latchContact.get(bolt);
	let opening=false;
	let locked=false;
	const door={
		leaf, study, mechanics:hinge.mechanics, toggle(){
			if (locked) return false;
			opening=hinge.toggle();
			return opening;
		},
		setLocked(value:boolean) {
			locked=value;
			showKey?.(!locked);
			if (!locked || !hinge.ajar) return;
			opening=false;
			hinge.setOpen(false,true);
			if (bolt) bolt.position.x=0;
			leaf.updateWorldMatrix(true,true);
		},
		get ajar(){return hinge.ajar;},
		latchPoint: new T.Vector3(dx,1,dz),
		advance(dt:number,contact?:HingeContact,sound?:HingeSound){
			const moving=hinge.advance(dt,sound,contact);
			if(bolt) {
				const fraction=hinge.progress;
				bolt.position.x=opening ? -.015*Math.min(1,fraction/.025)*(1-T.MathUtils.smoothstep(fraction,.06,.18))
					: -(closingTravel?.() ?? 0);
			}
			leaf.updateWorldMatrix(true,false);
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

export function hingePanel(panel:T.Group,angle:number,installation:Omit<HingeInstallation,'kind'>) {
	const hinge=hingedLeaf(panel,angle,{...installation,kind:'cupboard'});
	panel.userData.operate=(_point:unknown,_drawer:unknown,sound?:HingeSound)=>{
		hinge.toggle();
		return (dt:number)=>hinge.advance(dt,sound);
	};
}
