import { tableLampPower } from '../client/house-lighting.js';
import { Vector3 } from 'three';

// Deterministic equal-area samples of incoming surface radiance. The field
// is isotropic. Direct light keeps its full-resolution normal and shadow.
const directions=Array.from({length:32},(_,i)=>{
	const y=1-2*(i+0.5)/32;
	const radius=Math.sqrt(1-y*y), angle=i*Math.PI*(3-Math.sqrt(5));
	return new Vector3(radius*Math.cos(angle),y,radius*Math.sin(angle));
});

function visible(tracer,start,end) {
	tracer.ray.origin.copy(start);
	tracer.ray.direction.subVectors(end,start);
	const distance=tracer.ray.direction.length();
	if (distance<=0.002) return true;
	tracer.ray.direction.divideScalar(distance);
	return !tracer.blocked((distance-0.001)**2);
}

export function bakeRoomReturn(tracer,grid,rooms,windows,fixtures) {
	const field=new Int32Array(grid.width*grid.height*grid.depth);
	const at=new Vector3(), delta=new Vector3();
	const fixturesByRoom=new Map(rooms.map(room=>{
		const lamps=[{centre:new Vector3().fromArray(room,8),table:false}];
		for(let i=room[14];i<room[15];i++)
			if(fixtures[4*i+3]===4 || fixtures[4*i+3]===6)
				lamps.push({centre:new Vector3().fromArray(fixtures,4*i),table:fixtures[4*i+3]===6});
		return [room,lamps];
	}));
	const opening=new Vector3();
	for (let z=0;z<grid.depth;z++) for (let y=0;y<grid.height;y++) for (let x=0;x<grid.width;x++) {
		at.set(x+0.5,y+0.5+grid.bottom,z+0.5);
		const room=rooms.find(([w,s,e,n,b,t])=>at.x>=w && at.x<e && at.z>=s && at.z<n && at.y>=b && at.y<t);
		if (!room) continue;
		const lamps=fixturesByRoom.get(room);
		let reflected=0, visibleArea=0, totalArea=0;
		for (const direction of directions) {
			const hit=tracer.surface(at,direction,12);
			if (!hit) continue;
			hit.point.addScaledVector(hit.normal,0.004);
			for(const {centre:lamp,table} of lamps) {
				delta.subVectors(lamp,hit.point);
				const distance=delta.length();
				const cosine=delta.dot(hit.normal)/Math.max(0.001,distance);
				if (cosine>0 && visible(tracer,hit.point,lamp))
					// The packed return is normalized to the room pendant power.
					reflected+=hit.albedo*cosine*(table ? tableLampPower(-delta.y/distance)/room[6] : 1)/
						((table ? .14 : .87)+distance*distance);
			}
		}
		for(let i=room[12];i<room[13];i++) {
			const k=8*i, area=windows[k+3];
			for(const offset of [-0.25,0.25]) {
				opening.fromArray(windows,k);
				if(windows[k+6]) opening.x+=offset*windows[k+4];
				else opening.z+=offset*windows[k+4];
				if(visible(tracer,at,opening)) visibleArea+=area/2;
			}
			totalArea+=area;
		}
		const sky=totalArea ? visibleArea/totalArea : 0;
		const bounce=Math.min(1,reflected/directions.length);
		field[x+grid.width*(y+grid.height*z)]=(Math.round(127*sky)<<16)|Math.round(65535*bounce);
	}
	return Buffer.from(field.buffer);
}
