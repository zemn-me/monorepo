import * as T from 'three';
import { flushSeconds } from './synthesis.js';
import type { StudyAudio } from './room-audio.js';

export function plumbing(sound:StudyAudio, water:T.Mesh|undefined, pull:T.Mesh, bowl:T.Vector3) {
	const taps: {stream:T.Mesh; outlet:number; basin:boolean; fill:(depth:number)=>void; close:()=>void}[]=[];
	const resting=pull.position.y;
	let flushTime=0, stopFlush:(()=>void)|undefined;
	let draining=false, level=0;
	function tap(parts:T.Mesh[],stream:T.Mesh,outlet:number,span:number,litresPerMinute:number,basin=false) {
		let voice:ReturnType<NonNullable<StudyAudio>['runningWater']>|undefined;
		const close=()=>{
			voice?.stop();
			voice=undefined;
			stream.visible=false;
		};
		stream.visible=false;
		stream.castShadow=false;
		const toggle=()=>{
			if (stream.visible) return close();
			if (!basin && level>=1) return;
			if (!basin) draining=false;
			stream.visible=true;
			const at=(y:number)=>stream.parent!.localToWorld(new T.Vector3(stream.position.x,y,stream.position.z));
			voice=sound?.runningWater(at(outlet),at(basin ? .726 : .22),span,litresPerMinute,!basin,basin ? 0 : .33*level);
		};
		for(const part of parts)part.userData.useFitting=toggle;
		taps.push({stream,outlet,basin,close,fill:depth=>voice?.fill(depth)});
	}
	pull.userData.useFitting=()=>{
		if (flushTime>0) return true;
		flushTime=flushSeconds;
		const point=pull.getWorldPosition(new T.Vector3());
		sound?.switchSound(point,true);
		stopFlush=sound?.cisternFlush(pull.parent!.localToWorld(bowl.clone()));
		return true;
	};
	function closeBath() {
		for(const tap of taps)if(!tap.basin)tap.close();
	}
	if(water) water.userData.useFitting=()=>{
		closeBath();
		draining=true;
	};
	function advance(dt:number) {
		if (flushTime>0) {
			flushTime=Math.max(0,flushTime-dt);
			pull.position.y=resting-0.068*Math.sin(Math.min(1,(flushSeconds-flushTime)/0.6)*Math.PI);
			if (!flushTime) stopFlush=undefined;
		}
		let flow=0;
		for(const tap of taps)if(!tap.basin && tap.stream.visible)flow+=0.05;
		const previous=level;
		level=T.MathUtils.clamp(level+dt*(draining ? -0.1 : flow),0,1);
		if(level>=1 && flow)closeBath();
		if(water) {
			water.visible=level>0;
			water.position.y=0.22+level*0.33;
			const radius=0.25+0.065*Math.min(1,level*5)+0.048*level;
			water.scale.set(2.12*radius,radius,1);
		}
		for(const {stream,outlet,basin,fill} of taps) {
			if(previous!==level && stream.visible && !basin) fill(.33*level);
			const bottom=basin || !water ? 0.726 : water.position.y;
			stream.scale.y=outlet-bottom;
			stream.position.y=(outlet+bottom)/2;
		}
	}
	function stop() {
		for (const tap of taps) tap.close();
		stopFlush?.();
		stopFlush=undefined;
		flushTime=0;
		pull.position.y=resting;
	}
	return {tap,advance,stop};
}
