import { plumbing } from './bathroom-plumbing.js';
import type { StudyAudio } from './room-audio.js';
import * as T from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { firstFloor, houseOrigin, storey } from './country-house-plan.js';
import { doorway } from './doorway.js';
import { shell } from './room-dimensions.js';
import { batchRigidParts } from './rigid-parts.js';
import { bathroomFinishes, lilyPanel } from './bathroom-finishes.js';
import type { SceneWorkshop } from './scene-workshop.js';

const [,west,south,east,north] = firstFloor.rooms.find(([name]) => name==='Bath')!;
const width=east-west-0.14, depth=north-south-0.14, height=storey-0.19;
const x0=houseOrigin.x-(east+west)/2, z0=houseOrigin.z+(north+south)/2;
const tileHeight=1.28, floorHeight=storey+0.018;
export const bathroomEntry={x:x0,z:z0-depth/2+0.37,elevation:floorHeight,yaw:Math.PI};

export function bathroomClear(x:number,z:number) {
	const u=x-x0, v=z-z0;
	// Allow standing room beside the bath, lavatory, basin and towel rail.
	return Math.abs(u)<width/2-0.23 && Math.abs(v)<depth/2-0.23 &&
		!(Math.abs(u)<1.17 && v>0.51) && !(u< -0.55 && v<0.8) && !(u>0.96 && v> -0.82);
}

export function bathPlaque(w:SceneWorkshop, targets:T.Object3D[]) {
	const {texture}=w.surface(768,240,(c,a,b)=>{
		c.fillStyle='#aa8749'; c.fillRect(0,0,a,b);
		c.strokeStyle=c.fillStyle='#2e2019'; c.lineWidth=6; c.strokeRect(14,14,a-28,b-28);
		c.textAlign='center'; c.font='bold 83px Georgia, serif';
		c.fillText(w.text('Bath Room'),a/2,151,570);
		for(const x of [49,a-49]) {
			c.beginPath(); c.arc(x,b/2,13,0,2*Math.PI); c.fill();
			c.fillStyle='#e3c286'; c.fillRect(x-9,b/2-2,18,4); c.fillStyle='#2e2019';
		}
	});
	const sign=new T.Mesh(new T.BoxGeometry(0.36,0.112,0.013),w.mat(0xffffff,{map:texture,metalness:0.4,roughness:0.38}));
	sign.name='Bath Room';
	sign.position.set(doorway.x,1.57,shell.north-0.006);
	sign.rotation.y=Math.PI;
	sign.userData.action='upstairs';
	w.scene.add(sign);
	targets.push(sign);
}

// This enclosed first-floor chamber has its own light pass. Its lights and
// reflections cost nothing in the study, and its walls screen the orchard.
export function buildBathroom(w:SceneWorkshop,sound:StudyAudio = null) {
	const scene=new T.Scene(), room=new T.Group();
	room.position.set(x0,floorHeight,z0);
	scene.add(room);
	const {mat,brass,timber}=w;
	const {wall,dado,paving}=bathroomFinishes(w);
	const porcelain=mat(0xfffae7,{roughness:0.2}), cream=mat(0xe6dbbf), dark=mat(0x163f3c);
	const enamel=mat(0x174744,{roughness:0.22}), iron=mat(0x272927);
	const linen=mat(0xf1e7d1), stripe=mat(0x913b32);
	const unit=new T.BoxGeometry(), sphere=new T.SphereGeometry(1,24,16);
	function mesh(geo:T.BufferGeometry,finish:T.Material,x:number,y:number,z:number) {
		const part=new T.Mesh(geo,finish);
		part.position.set(x,y,z);
		part.castShadow=part.receiveShadow=true;
		room.add(part);
		return part;
	}
	function box(m:T.Material,x:number,y:number,z:number,a:number,b:number,d:number) {
		const part=mesh(unit,m,x,y,z);
		part.scale.set(a,b,d);
		return part;
	}
	function ball(m:T.Material,x:number,y:number,z:number,a:number,b:number,d:number) {
		const part=mesh(sphere,m,x,y,z);
		part.scale.set(a,b,d);
		return part;
	}
	function spindle(m:T.Material,x:number,z:number,profile:number[][]) {
		return mesh(new T.LatheGeometry(profile.map(([r,y])=>new T.Vector2(r,y)),48),m,x,0,z);
	}
	function rod(m:T.Material,x:number,y:number,z:number,r:number,length:number,axis:'x'|'y'|'z'='y') {
		const pipe=mesh(new T.CylinderGeometry(r,r,length,16),m,x,y,z);
		if(axis==='x')pipe.rotation.z=Math.PI/2;
		if(axis==='z')pipe.rotation.x=Math.PI/2;
		return pipe;
	}
	const floor=mesh(new T.PlaneGeometry(width,depth),paving,0,0,0);
	floor.rotation.x=-Math.PI/2;
	floor.name='Octagonal bathroom tiles';
	box(cream,0,height,0,width,0.04,depth);
	for(const sign of [-1,1]) {
		for(const [finish,y,h,projection] of [
			[dado,tileHeight/2,tileHeight,0.024],[wall,(height+tileHeight)/2,height-tileHeight,0.02],
			[dark,0.063,0.126,0.061],[dado,0.138,0.024,0.075],
			[dark,1.19,0.046,0.042],[cream,1.21,0.009,0.044],
			[dark,1.282,0.052,0.073],[cream,1.324,0.026,0.092],
			[cream,height-0.11,0.17,0.055],[cream,height-0.19,0.032,0.082],
			[cream,height-0.05,0.088,0.16],
		] as const) {
			box(finish,0,y,sign*(depth-projection)/2,width,h,projection);
			box(finish,sign*(width-projection)/2,y,0,projection,h,depth);
		}
	}
	const back=depth/2;
	box(dark,0,2.016,back-0.046,1.84,1.238,0.062);
	box(brass,0,2.016,back-0.081,1.79,1.19,0.013);
	mesh(new T.PlaneGeometry(1.75,1.15),lilyPanel(w),0,2.016,back-0.09).rotation.y=Math.PI;

	// Cast iron roll-top. The two profiles meet on the underside of the lip.
	const bathZ=1.11;
	function tub(m:T.Material,profile:number[][]) {
		const part=spindle(m,0,bathZ,profile);
		part.scale.x=2.12;
		return part;
	}
	tub(enamel,[[0,0.15],[0.25,0.15],[0.308,0.18],[0.345,0.25],[0.4,0.585],[0.43,0.596]]);
	tub(porcelain,[[0.43,0.596],[0.438,0.61],[0.437,0.628],[0.422,0.642],[0.39,0.64],
		[0.372,0.622],[0.315,0.29],[0.283,0.231],[0.24,0.217],[0,0.217]]);
	for(const x of [-0.5,0.5]) for(const dz of [-0.16,0.16]) {
		const z=bathZ+dz;
		ball(brass,x,0.121,z,0.055,0.082,0.054);
		ball(brass,x,0.045,z,0.062,0.045,0.065);
		for(const toe of [-1,0,1])ball(brass,x+toe*0.032,0.03,z-0.033,0.023,0.029,0.046);
	}
	rod(brass,-0.42,0.219,bathZ,0.044,0.006);
	const water=mesh(new T.CircleGeometry(1,64),mat(0x88c4bd,{transparent:true,opacity:0.65,roughness:0.1}),0,0.22,bathZ);
	water.rotation.x=-Math.PI/2;
	water.name='Bath water';
	water.castShadow=false;
	const side=-width/2, basin=0.165, wc=-0.93;
	const pull=ball(porcelain,side+0.246,1.15,wc+0.424,0.023,0.065,0.023);
	const pipes=plumbing(sound,water,pull);
	const flow=mat(0xbbe3dc,{transparent:true,opacity:0.63});
	for(const x of [-0.092,0.092]) {
		const pipeZ=bathZ+0.466;
		rod(brass,x,0.395,pipeZ,0.017,0.79);
		pipes.tap([
			rod(brass,x,0.75,pipeZ-0.112,0.022,0.224,'z'),
			rod(brass,x,0.727,pipeZ-0.224,0.023,0.074),
			ball(brass,x,0.757,pipeZ,0.04,0.053,0.04),
			rod(brass,x,0.83,pipeZ,0.012,0.108,'x'),rod(brass,x,0.83,pipeZ,0.012,0.108,'z'),
			ball(porcelain,x,0.839,pipeZ,0.021,0.015,0.021),
		],rod(flow,x,0.5,pipeZ-0.224,0.011,1),0.694);
	}

	// Pedestal washbasin and bevelled looking glass on the east wall.
	spindle(porcelain,side+0.32,basin,[[0.16,0],[0.16,0.04],[0.135,0.066],[0.083,0.115],
		[0.068,0.5],[0.114,0.65],[0.19,0.73]]);
	const bowl=spindle(porcelain,side+0.34,basin,[[0.12,0.65],[0.226,0.764],[0.266,0.806],
		[0.271,0.846],[0.246,0.861],[0.222,0.84],[0.19,0.78],[0.08,0.718],[0,0.71]]);
	bowl.scale.z=1.35;
	rod(brass,side+0.34,0.716,basin,0.029,0.009);
	box(porcelain,side+0.126,0.812,basin,0.205,0.076,0.72);
	for(const z of [basin-0.133,basin+0.133]) {
		pipes.tap([
			rod(brass,side+0.135,0.907,z,0.019,0.14),
			rod(brass,side+0.213,0.93,z,0.014,0.16,'x'),
			rod(brass,side+0.293,0.918,z,0.015,0.043),
			rod(brass,side+0.135,0.972,z,0.01,0.082,'z'),
			ball(porcelain,side+0.135,0.983,z,0.016,0.012,0.016),
		],rod(flow,side+0.293,0.8,z,0.007,1),0.902,true);
	}
	box(timber,side+0.125,1.102,basin,0.19,0.029,0.87);
	for(const [i,z] of [basin-0.324,basin-0.226,basin+0.302].entries()) {
		const m=[dark,mat(0x714122),porcelain][i]!;
		const h=1.213+i*0.023;
		rod(m,side+0.128,(1.117+h)/2,z,0.037,h-1.117);
		rod(cream,side+0.128,1.163,z,0.0376,0.049);
		rod(brass,side+0.128,h+0.017,z,0.021,0.034);
	}
	ball(brass,side+0.076,1.695,basin,0.035,0.49,0.367);
	const mirror=new Reflector(new T.CircleGeometry(1,64),{textureWidth:512,textureHeight:512,color:0xdcd7bd,multisample:0});
	mirror.rotation.y=Math.PI/2;
	mirror.scale.set(0.342,0.464,1);
	mirror.position.set(side+0.113,1.695,basin);
	room.add(mirror);

	// High-level cistern, flush pipe and chain.
	box(timber,side+0.16,1.99,wc,0.25,0.37,0.59);
	for(const y of [1.8,2.18])box(timber,side+0.168,y,wc,0.275,0.046,0.635);
	box(brass,side+0.29,2,wc,0.012,0.063,0.16);
	rod(brass,side+0.19,1.086,wc,0.027,1.42);
	rod(brass,side+0.246,1.88,wc+0.31,0.01,0.24,'z');
	rod(brass,side+0.246,1.531,wc+0.424,0.003,0.692);
	const pan=spindle(porcelain,side+0.432,wc,[[0.143,0],[0.151,0.03],[0.105,0.115],
		[0.115,0.19],[0.18,0.319],[0.183,0.399],[0,0.4]]);
	pan.scale.x=1.29;
	box(porcelain,side+0.224,0.368,wc,0.234,0.071,0.29);
	ball(timber,side+0.43,0.422,wc,0.25,0.032,0.196);
	rod(brass,side+0.21,0.423,wc,0.024,0.24,'z');

	// Heated towel rail and folded cotton with woven borders.
	const rail=width/2-0.147;
	for(const z of [-0.56,0.3]) {
		rod(brass,rail,0.59,z,0.023,1.18);
		for(const y of [0.23,1.08])rod(brass,rail+0.063,y,z,0.014,0.126,'x');
		ball(brass,rail,1.192,z,0.034,0.034,0.034);
	}
	for(const y of [0.24,0.415,0.59,0.765,0.94,1.115])rod(brass,rail,y,-0.13,0.016,0.86,'z');
	for(const [z,length] of [[-0.33,0.6],[0.08,0.735]] as const) {
		box(linen,rail-0.029,1.115-length/2,z,0.027,length,0.34);
		rod(linen,rail-0.008,1.114,z,0.033,0.34,'z');
		box(linen,rail+0.018,0.91,z,0.014,0.41,0.34);
		for(const rise of [0.035,0.055,0.107])box(stripe,rail-0.044,1.115-length+rise,z,0.004,0.009,0.34);
	}
	box(linen,0,0.005,0.263,1.19,0.01,0.58).userData.action='mat';
	for(const x of [-0.54,-0.51,0.51,0.54])box(stripe,x,0.011,0.263,0.014,0.002,0.572).userData.action='mat';

	const doorZ=-depth/2+0.078;
	const leaf=box(timber,0,1.103,doorZ,1,2.206,0.053);
	leaf.name='Return to study';
	for (const x of [-0.54,0.54])box(cream,x,1.139,doorZ,0.092,2.278,0.12);
	box(cream,0,2.254,doorZ,1.18,0.098,0.12);
	const doorParts=[leaf,ball(brass,0.416,1.046,doorZ+0.088,0.044,0.044,0.044),
		rod(brass,0.416,1.046,doorZ+0.044,0.024,0.057,'z')];
	for(const x of [-0.216,0.216])for(const y of [0.56,1.616])
		doorParts.push(box(timber,x,y,doorZ+0.033,0.355,0.901,0.027));
	for(const part of doorParts)part.userData.action='study';

	const opal=new T.MeshBasicMaterial({color:0xffedbd,toneMapped:false});
	rod(brass,0,2.748,0,0.013,0.446);
	rod(brass,0,2.938,0,0.085,0.04);
	rod(brass,0,2.54,0,0.085,0.052);
	ball(opal,0,2.431,0,0.155,0.143,0.155).castShadow=false;
	const lamp=new T.PointLight(0xffdeb3,5.2,6);
	lamp.position.set(0,2.425,0);
	lamp.castShadow=true;
	lamp.shadow.mapSize.set(512,512);
	lamp.shadow.normalBias=0.005;
	lamp.shadow.bias=-0.0004;
	lamp.shadow.autoUpdate=false;
	lamp.shadow.needsUpdate=true;
	room.add(lamp,new T.HemisphereLight(0xfff4de,0xd2bb9a,0.57));
	for(const z of [basin-0.49,basin+0.49]) {
		rod(brass,side+0.128,1.63,z,0.013,0.177,'x');
		rod(brass,side+0.216,1.69,z,0.019,0.135);
		ball(opal,side+0.216,1.81,z,0.072,0.104,0.072).castShadow=false;
		const light=new T.PointLight(0xffe1b6,0.66,2.7);
		light.position.set(side+0.216,1.81,z);
		room.add(light);
	}
	pipes.advance(0);
	batchRigidParts(room);
	scene.updateMatrixWorld(true);
	return {scene, floor, advance:pipes.advance, stop:pipes.stop, dispose() { pipes.stop(); mirror.dispose(); lamp.shadow.dispose(); }};
}
