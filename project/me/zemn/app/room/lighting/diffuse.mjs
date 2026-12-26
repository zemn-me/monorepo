import { hallBayPlanes } from '../client/country-house-plan.js';
import { electricFittings } from '../client/period-bulbs.js';
import { roofLamps, tableLampPower } from '../client/house-lighting.js';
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
	// Every surface can reflect any fixed fitting it can see, including
	// fittings across room boundaries. Switched lights retain their depth maps.
	const lamps=roofLamps.map(p=>({centre:new Vector3(p.east,p.height,p.north),kind:2,power:electricFittings.bracket.intensity}));
	for(const room of rooms) {
		lamps.push({centre:new Vector3().fromArray(room,8),kind:4,power:room[6]});
		for(let i=room[14];i<room[15];i++) {
			const kind=fixtures[4*i+3];
			if(kind===3) continue;
			const power=kind===4 ? room[6] : kind===5 ? electricFittings.basin.intensity :
				kind===7 ? electricFittings.opal.intensity : kind===1 || kind===2 ? electricFittings.bracket.intensity :
				electricFittings.table.intensity;
			lamps.push({centre:new Vector3().fromArray(fixtures,4*i),kind,power});
		}
	}
	const opening=new Vector3();
	for (let z=0;z<grid.depth;z++) for (let y=0;y<grid.height;y++) for (let x=0;x<grid.width;x++) {
		at.set(x+0.5+grid.west,y+0.5+grid.bottom,z+0.5+grid.south);
		const room=rooms.find(([w,s,e,n,b,t,,hall])=>at.y>=b && at.y<t && at.x>=w && at.x<e && at.z<n &&
			(at.z>=s || hall===1 && hallBayPlanes.every(p=>p.east*at.x+p.north*at.z>=p.offset)));
		let reflected=0, visibleArea=0, totalArea=0;
		for (const direction of directions) {
			const hit=tracer.surface(at,direction,Infinity);
			if (!hit) {
				if(!room && direction.y>0) visibleArea++;
				continue;
			}
			hit.point.addScaledVector(hit.normal,0.004);
			for(const {centre:lamp,kind,power} of lamps) {
				delta.subVectors(lamp,hit.point);
				const distance=delta.length();
				const cosine=delta.dot(hit.normal)/Math.max(0.001,distance);
				if (cosine>0 && visible(tracer,hit.point,lamp)) {
					const intensity=kind===6 ? tableLampPower(-delta.y/distance) : power;
					const near=kind===6 || kind===0 ? .14 : kind===2 || kind===1 ? .094 : .87;
					reflected+=hit.albedo*cosine*intensity/(near+distance*distance);
				}
			}
		}
		if(!room) totalArea=directions.length/2;
		for(let i=room?.[12] ?? 0;i<(room?.[13] ?? 0);i++) {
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
		field[x+grid.width*(y+grid.height*z)]=(1<<23)|(Math.round(127*sky)<<16)|Math.round(65535*bounce);
	}
	return Buffer.from(field.buffer);
}
