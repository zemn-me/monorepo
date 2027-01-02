import { seededRandomFromString } from '#root/ts/math/random/seeded.js';
import { heatPumpMode } from './heat-pump.js';
import type { Wind } from './wind.js';
import * as T from 'three';

// Billboards share one draw call across the valley. Their trajectories are in
// full-size metres until projected into the miniature landscape.
export function chimneySmoke(outlets:readonly {mouth:T.Vector3,scale:number}[]) {
	const positions:number[]=[], corners:number[]=[], parcels:number[]=[];
	const geometry=new T.BufferGeometry();
	for(const [index,{mouth,scale}] of outlets.entries()) {
		const random=seededRandomFromString('Farway chimney '+index+'/'+mouth.toArray().join(','));
		for(let i=0;i<18;i++) {
			const phase=(i+random())/18, swirl=random()*2*Math.PI;
			for(const [x,y] of [[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]] as const) {
				positions.push(mouth.x,mouth.y,mouth.z);
				corners.push(x,y);
				parcels.push(scale,phase,swirl);
			}
		}
	}
	geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
	geometry.setAttribute('corner',new T.Float32BufferAttribute(corners,2));
	geometry.setAttribute('parcel',new T.Float32BufferAttribute(parcels,3));
	geometry.computeBoundingSphere();
	geometry.boundingSphere!.radius+=Math.max(...outlets.map(o=>o.scale))*100;
	const uniforms={clock:{value:0},wind:{value:new T.Vector2()},day:{value:1},strength:{value:0}};
	const material=new T.ShaderMaterial({
		uniforms,transparent:true,depthWrite:false,
		vertexShader:`
			attribute vec2 corner;
			attribute vec3 parcel;
			uniform float clock;
			uniform vec2 wind;
			varying vec2 uvSmoke;
			varying float age;
			void main(){
				age=fract(clock/8.+parcel.y);
				vec3 centre=position;
				float t=age*8.;
				centre.y+=parcel.x*(1.3*t-.045*t*t);
				vec4 view=modelViewMatrix*vec4(centre,1.);
				vec2 drift=wind*(t-1.+exp(-t));
				drift+=age*vec2(sin(t+parcel.z),cos(.8*t+parcel.z));
				view.xyz+=mat3(viewMatrix)*vec3(drift.x,0.,drift.y)*parcel.x;
				view.xy+=corner*parcel.x*(.26+1.55*age);
				uvSmoke=corner;
				gl_Position=projectionMatrix*view;
			}`,
		fragmentShader:`
			uniform float day,strength;
			varying vec2 uvSmoke;
			varying float age;
			void main(){
				float density=1.-smoothstep(.05,1.,dot(uvSmoke,uvSmoke));
				gl_FragColor=vec4(mix(vec3(.009,.012,.018),vec3(.22,.24,.25),day),
					.38*strength*density*(1.-age)*smoothstep(0.,.045,age));
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`,
	});
	const mesh=new T.Mesh(geometry,material);
	mesh.name='Chimney smoke';
	material.userData.finish='atmosphere';
	mesh.visible=false;
	let previous:number|undefined;
	return {mesh,advance(now:number,wind:Wind,target:number,daylight:number) {
		const dt=previous===undefined ? Infinity : Math.max(0,(now-previous)/1000);
		previous=now;
		uniforms.strength.value=T.MathUtils.damp(uniforms.strength.value,target,.65,dt);
		mesh.visible=uniforms.strength.value>.005;
		if(!mesh.visible) return;
		uniforms.clock.value=(now/1000)%8192;
		uniforms.wind.value.set(wind.x,wind.z);
		uniforms.day.value=daylight;
	}};
}

// Working models after Tedbridge Farmhouse (NHLE 1333320) and the former
// New Inn at Farway (Devon HER MDV10683). Dimensions are in full-size metres.
export function buildValleyCottages(garden:T.Group, ground:(x:number,z:number)=>number,
	valleyScale:(x:number,z:number)=>number) {
	const fabric=new T.Group();
	fabric.name='Farway cottages';
	garden.add(fabric);
	function surface(material:T.MeshLambertMaterial) {
		const positions:number[]=[], colours:number[]=[];
		const geometry=new T.BufferGeometry();
		const colour=new T.Color();
		const mesh=new T.Mesh(geometry,material);
		fabric.add(mesh);
		return {
			quad(p:T.Vector3[], shade:number) {
				colour.setHex(shade);
				for(const i of [0,1,2,0,2,3]) {
					const v=p[i]!;
					positions.push(v.x,v.y,v.z);
					colours.push(colour.r,colour.g,colour.b);
				}
			},
			finish(){
				geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
				geometry.setAttribute('color',new T.Float32BufferAttribute(colours,3));
				geometry.computeVertexNormals();
				geometry.computeBoundingSphere();
				return geometry;
			}
		};
	}
	const shell=surface(new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}));
	// Field edges with clear sightlines past the foreground trees and railway.
	const sites=[
		{x:60,z:-31,length:14.5,hip:2.7,yaw:.14},
		{x:69,z:23,length:10,hip:.45,yaw:-.33},
		{x:60,z:-67,length:12,hip:2.2,yaw:.22},
	];
	// One texel per room switches both casements together. The garden shader
	// already attenuates this emission in daylight.
	const roomCount=sites.length*6;
	const pixels=new Uint8Array(roomCount*4);
	const emission=new T.DataTexture(pixels,roomCount,1);
	emission.needsUpdate=true;
	const panes=new T.MeshLambertMaterial({vertexColors:true,emissive:0xffb560,emissiveIntensity:.95,emissiveMap:emission});
	const lamps=surface(panes);
	const uv:number[]=[];
	const outlets:{mouth:T.Vector3,scale:number}[]=[];
	const rooms:{id:string,interval:number,offset:number,upstairs:boolean,previous:number}[]=[];
	for(const [index,{x,z,length,hip,yaw}] of sites.entries()){
		const turn=Math.atan2(-x,-z)+yaw, c=Math.cos(turn),s=Math.sin(turn);
		const elevation=ground(x,z),scale=valleyScale(x,z);
		const point=(u:number,y:number,v:number)=>new T.Vector3(x+scale*(u*c+v*s),elevation+scale*y,z+scale*(-u*s+v*c));
		const half=length/2, depth=2.8, eaves=3.8, ridge=6.2;
		function block(u:number,y:number,v:number,w:number,h:number,d:number,colour:number) {
			const bottom=[point(u-w/2,y,v+d/2),point(u+w/2,y,v+d/2),point(u+w/2,y,v-d/2),point(u-w/2,y,v-d/2)];
			const top=bottom.map(p=>new T.Vector3(p.x,p.y+h*scale,p.z));
			for(let k=0;k<4;k++) {
				const j=(k+1)%4;
				shell.quad([bottom[k]!,bottom[j]!,top[j]!,top[k]!],colour);
			}
			shell.quad(top,colour);
		}
		// Sink the footings into the slope. Keep the eaves and ridge level.
		block(0,-1.8,0,length,eaves+1.8,depth*2,[0xd5c7a5,0xe0d8c6,0xcabda8][index]!);
		const l=half+.36,d=depth+.38;
		const a=point(-l,eaves,d),b=point(l,eaves,d),f=point(l,eaves,-d),g=point(-l,eaves,-d);
		const left=point(-l+hip,ridge,0), right=point(l-hip,ridge,0);
		const thatch=[0x837255,0x6e6754,0x908064][index]!;
		shell.quad([a,b,right,left],thatch);
		shell.quad([f,g,left,right],thatch);
		shell.quad([g,a,left,left],thatch);
		shell.quad([b,f,right,right],thatch);
		block(-half+1.7,4.1,-.25,.95,3,.72,0x8d6350);
		block(-half+1.7,7.1,-.25,1.08,.20,.85,0x795744);
		outlets.push({mouth:point(-half+1.7,7.30,-.25),scale});
		const door=-half*.22;
		block(door,0,depth,.94,1.95,.15,0x4a5145);
		for (const [i,u] of [-half*.70,half*.18,half*.74].entries()) {
			for(const y of [.8,2.65]) {
				const id=`Farway/${x}/${z}/${i}/${y}`;
				const random=seededRandomFromString(id);
				const interval=24+Math.floor(random()*26);
				const texel=(rooms.length+.5)/roomCount;
				rooms.push({id,interval,offset:Math.floor(random()*interval),upstairs:y>2,previous:NaN});
				for(const offset of [-.28,.28]){
					const low=u+offset-.24, high=u+offset+.24;
					lamps.quad([point(low,y,depth+.025),point(high,y,depth+.025),
						point(high,y+.85,depth+.025),point(low,y+.85,depth+.025)],0x384849);
					for(let vertex=0;vertex<6;vertex++) uv.push(texel,.5);
				}
			}
		}
	}
	shell.finish();
	lamps.finish().setAttribute('uv',new T.Float32BufferAttribute(uv,2));
	let previousMinute=NaN;
	const smoke=chimneySmoke(outlets);
	smoke.mesh.name='Cottage chimney smoke';
	let mode:ReturnType<typeof heatPumpMode>='idle';
	fabric.add(smoke.mesh);
	function lightWindows(civilMinute:number) {
		if(civilMinute===previousMinute) return;
		previousMinute=civilMinute;
		for(const [i,room] of rooms.entries()) {
			const slot=Math.floor((civilMinute+room.offset)/room.interval);
			if(slot===room.previous) continue;
			room.previous=slot;
			// Sample once per occupation interval, using its start time so that
			// arriving midway or winding the clock back yields the same windows.
			const hour=T.MathUtils.euclideanModulo(slot*room.interval-room.offset,1440)/60;
			const chance=hour<5 ? .025 : hour<8 ? .36 : hour<16 ? .12 :
				hour<21 ? (room.upstairs ? .28 : .76) :
				hour<23 ? (room.upstairs ? .64 : .38) : .14;
			const value=seededRandomFromString(room.id+'/'+slot)()<chance ? 255 : 0;
			if(pixels[i*4]===value) continue;
			pixels.fill(value,i*4,i*4+4);
			emission.needsUpdate=true;
		}
	}
	return {lightWindows,advanceSmoke(now:number,wind:Wind,temp:number,daylight:number) {
		mode=heatPumpMode(temp,mode,16);
		smoke.advance(now,wind,Number(mode==='heating'),daylight);
	}};
}
