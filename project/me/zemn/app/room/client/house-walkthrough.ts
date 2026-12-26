import * as T from 'three';
import { strideLength, walkingSpeed } from './walking-motion.js';
import { eastWing, gardenFront, hallDepth, libraryPoint, mainStair as stair, passage, stairApproach, stairBalconyHeight, stairCrossHead, stairRise, stairUpperDoor, storey, studyDepth, studyDoor, toStudy, wingWidth } from './country-house-plan.js';

// East and north are measured from the same survey origin as the walls.
// Heights are metres above the ground-floor boards.
interface WalkReport {
	frames:number; elapsed:number; fps:number; within25:number; over50:number; worst:number; passed:boolean;
}
export function houseWalkPath() {
	const route:T.Vector3[]=[];
	const point=(east:number,north:number,height:number)=>{
		const site=libraryPoint(east,north),p=toStudy(site.x,site.z);
		route.push(new T.Vector3(p.x,height-storey,p.z));
	};
	const upper=(e:number,n:number)=>point(e,n,storey);
	const lower=(e:number,n:number)=>point(e,n,0);
	const corridor=(hallDepth+passage)/2;
	upper(studyDoor,studyDepth-2.5);
	upper(studyDoor,studyDepth+.8);
	upper(studyDoor, corridor);
	upper(5,corridor); upper(5,hallDepth+1.5); // Look into the guest bedroom.
	upper(5,corridor); upper(stairUpperDoor,corridor);
	const upperFlight=passage-.07-stair.returnWidth/2;
	upper(stairUpperDoor,upperFlight); upper(stair.returnHead,upperFlight);
	point(stair.balconyWest,upperFlight,stairBalconyHeight);
	point(stairApproach,upperFlight,stairBalconyHeight);
	const landing=stair.turn+stair.width/2,foot=stair.west+stair.width/2;
	point(stairApproach,landing,stairBalconyHeight);
	point(stairCrossHead,landing,stairBalconyHeight);
	point(stair.west+stair.width,landing,stair.lower*stairRise);
	point(foot,landing,stair.lower*stairRise);
	point(foot,stair.turn,stair.lower*stairRise);
	lower(foot,stair.foot); lower(foot,stair.foot-.35); lower(foot,stair.drawingDoor);
	lower(wingWidth-1.6,stair.drawingDoor); // Drawing room, then through the stair screen.
	lower(foot,stair.drawingDoor); lower(foot,stair.screenDoor);
	lower(stair.balconyEast+.8,stair.screenDoor);
	lower(18,6); lower(20, gardenFront+.9); lower(22,6);
	lower(eastWing+1.5,6); lower(eastWing+2.6,8); // Dining room.
	return route;
}

export function houseWalkthrough(finish:(report:WalkReport)=>void) {
	const route=houseWalkPath();
	const lengths=[0];
	for(let i=1;i<route.length;i++) lengths.push(lengths[i-1]!+route[i]!.distanceTo(route[i-1]!));
	const length=lengths[lengths.length-1]!;
	const sample=(distance:number,out:T.Vector3)=>{
		// Retrace the connected route at each end. The three-minute test
		// duration is independent of the distance between rooms.
		const phase=distance%(2*length);
		const d=phase<=length ? phase : 2*length-phase;
		let i=1;
		while(i<route.length-1 && d>lengths[i]!) i++;
		return out.lerpVectors(route[i-1]!,route[i]!, (d-lengths[i-1]!)/(lengths[i]!-lengths[i-1]!));
	};
	const position=new T.Vector3(), look=new T.Vector3();
	const rotation=new T.Quaternion(),basis=new T.Matrix4();
	let start:number|undefined,previous=0,frames=0,onTime=0,over50=0,worst=0,lastStep=0,distance=0;
	return (now:number,camera:T.Camera,move:(p:T.Vector3,step:boolean)=>void)=>{
		start??=now;
		const elapsed=now-start;
		if(frames>0) {
			const interval=now-previous;
			if(interval<=25) onTime++;
			if(interval>50) over50++;
			worst=Math.max(worst,interval);
		}
		const dt=frames ? Math.min(.06,(now-previous)/1000) : 0;
		previous=now;
		frames++;
		distance+=walkingSpeed*dt;
		sample(distance,position);
		const step=distance-lastStep>=strideLength;
		if(step) lastStep+=strideLength;
		move(position,step);
		sample(distance+.55,look);
		if(look.distanceToSquared(position)>.00001) {
			look.y+=1.59;
			rotation.setFromRotationMatrix(basis.lookAt(camera.position,look,camera.up));
			if(frames===1) camera.quaternion.copy(rotation);
			else camera.quaternion.rotateTowards(rotation,dt*2.2);
		}
		if(elapsed<180000) return true;
		const fps=(frames-1)*1000/elapsed, within25=onTime/(frames-1);
		const detail={frames:frames-1,elapsed,fps,within25,over50,worst,passed:fps>=80 && within25>=.99 && over50<=3 && worst<=100};
		performance.measure('room:house walkthrough',{start,end:now,detail});
		finish(detail);
		return false;
	};
}
