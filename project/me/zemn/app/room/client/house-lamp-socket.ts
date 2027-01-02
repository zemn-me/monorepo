import * as T from 'three';
import { cableRoute } from './cable-route.js';
import { switchedSocket } from './light-switch.js';

type Wall = 'north' | 'south' | 'east' | 'west';
type Supply = {wall:Wall; edge:number; inset:number; slide?:number};

// Distances from the lamp base to its table edge, and from the survey line
// to the finished face of the masonry or panelling at socket height.
function supply(room:string,index:number):Supply {
	switch(room) {
		case 'Drawing room': return index===0 ? {wall:'east',edge:.41,inset:.07} : {wall:'west',edge:.57,inset:.32,slide:-.6};
		case 'Hall': return index===0 ? {wall:'west',edge:.27,inset:.181} : {wall:'east',edge:.33,inset:.19};
		case 'Library': return {wall:'north',edge:.215,inset:.32};
		case 'Book passage': return {wall:'south',edge:.30,inset:.07};
		case 'Corridor':
		case 'Pantry lobby':
		case 'Landing': return {wall:'south',edge:.295,inset:.07};
		case 'West attic bedroom':
		case 'Middle attic bedroom':
		case 'East attic bedroom': return {wall:'north',edge:.25,inset:.07,slide:index===0 ? .36 : .47};
		case 'Nursery': return {wall:'north',edge:.29,inset:.07,slide:index===1 ? -.4 : 0};
		case 'East bedroom':
		case 'Guest room': return {wall:'north',edge:index===0 ? .13 : .28,inset:.32,
			slide:room==='Guest room' && index===0 ? .6 : room==='East bedroom' && index===1 ? -.6 : 0};
		default: throw new Error('Missing socket placement for '+room);
	}
}

export function houseLampSocket(room:T.Group,name:string,index:number,width:number,depth:number,
	x:number,z:number,finishes:Parameters<typeof switchedSocket>[0],setPower:(on:boolean)=>void) {
	const {wall,edge,inset,slide=0}=supply(name,index);
	const across=wall==='east' || wall==='west';
	const yaw={east:Math.PI/2,west:-Math.PI/2,north:Math.PI,south:0}[wall];
	const inward=new T.Vector3(Math.sin(yaw),0,Math.cos(yaw));
	const seat=new T.Vector3(across ? (wall==='east' ? -width : 0) : -x+.39,1.02,
		across ? z+.4 : (wall==='north' ? depth : 0)).addScaledVector(inward,inset);
	seat.addScaledVector(new T.Vector3(inward.z,0,-inward.x),slide);
	const label=name==='Book passage' ? 'Passage lamp switch' : name+' lamp '+(index+1)+' socket';
	const {plate,boot,toggle}=switchedSocket(finishes,[],room,seat.toArray(),yaw,label,setPower);
	plate.userData.operate=toggle;
	const end=room.worldToLocal(boot.localToWorld(new T.Vector3(0,-.011,0)));
	const base=new T.Vector3(-x,.769,z);
	const lip=base.clone().addScaledVector(inward,-edge-.023);
	const low=lip.clone().addScaledVector(inward,-.035);
	low.y=Math.max(.039,.63-.4*Math.hypot(low.x-end.x,low.z-end.z));
	const rise=end.clone().addScaledVector(inward,.055);
	rise.y=low.y;
	const path=cableRoute([base,lip,low,rise,end],.023);
	const cord=new T.Mesh(new T.TubeGeometry(path,Math.ceil(path.getLength()/.025),.004,8,false),finishes.black);
	cord.name=label+' flex';
	room.add(cord);
	return plate;
}
