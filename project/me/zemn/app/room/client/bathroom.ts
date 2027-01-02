import { circuitSwitch } from './light-switch.js';
import { soundsLike } from './contact-material.js';
import { soapBar, soapDish } from './soap-dish.js';
import { plumbing } from './bathroom-plumbing.js';
import type { StudyAudio } from './room-audio.js';
import * as T from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { axis, libraryPoint, washroomPlans } from './country-house-plan.js';
import { batchRigidParts } from './rigid-parts.js';
import { bathroomFinishes, lilyPanel } from './bathroom-finishes.js';
import type { SceneWorkshop } from './scene-workshop.js';

export function washroomAt(x:number,z:number,feet:number) {
	for (const inAttic of [true,false]) {
		const {plan,floorHeight}=inAttic ? washroomPlans.bathroom : washroomPlans.lavatory;
		if(Math.abs(feet-floorHeight)>0.05) continue;
		const corner=libraryPoint(plan.west,plan.south);
		if(x>=corner.x && x<=corner.x+plan.north-plan.south &&
			z>=corner.z && z<=corner.z+plan.east-plan.west) return inAttic ? 'Bath Room' : 'Lavatory';
	}
}

export function buildBathroom(w:SceneWorkshop,sound:StudyAudio = null, inAttic=true) {
	const {plan,height,floorHeight,basin,pendant,brackets,window}=inAttic ? washroomPlans.bathroom : washroomPlans.lavatory;
	const width=plan.east-plan.west, depth=plan.north-plan.south;
	const {x:x0,z:z0}=libraryPoint(axis,(plan.north+plan.south)/2);
	const tileHeight=1.28;
	const entry={x:x0-depth/2+0.37,z:z0,elevation:floorHeight,yaw:-Math.PI/2,pitch:-0.17};
	function supports(x:number,z:number) {
		return Math.abs(x-x0)<=depth/2 && Math.abs(z-z0)<=width/2;
	}
	function clear(x:number,z:number) {
		const u=z0-z, v=x-x0;
		return Math.abs(u)<width/2-0.23 && Math.abs(v)<depth/2-0.23 &&
			!(Math.abs(u)<1.17 && v>depth/2-1.18) &&
			!(u< -width/2+0.75 && v<0.8) && !(u>width/2-0.34 && v> -0.82);
	}
	const room=new T.Group();
	room.position.set(x0,floorHeight,z0);
	room.rotation.y=Math.PI/2;
	w.scene.add(room);
	const {mat}=w;
	const brass=w.brass.clone(), timber=w.timber.clone();
	const {wall,dado,paving}=bathroomFinishes(w);
	const porcelain=mat(0xfffae7,{roughness:0.2}), cream=mat(0xe6dbbf), dark=mat(0x163f3c);
	const enamel=mat(0x174744,{roughness:0.22}), iron=mat(0x272927);
	porcelain.userData.finish=enamel.userData.finish='ceramic';
	iron.userData.finish='metal';
	for(const [key,m] of Object.entries({dado,paving,wall})) {
		m.userData.swatch=key;
		m.userData.finish=key==='wall'?'plaster':'ceramic';
	}
	const linen=soundsLike(mat(0xf1e7d1),'fabric'), stripe=soundsLike(mat(0x913b32),'fabric');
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
	const soap=mat(0xe2bf83,{roughness:.52});
	function placeSoap(x:number,surface:number,z:number) {
		mesh(soapDish,porcelain,x,surface,z);
		mesh(soapBar,soap,x,surface,z).rotation.y=.12;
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
			const z=sign*(depth-projection)/2;
			const openingWidth=sign<0 ? 1.10 : window.width;
			const bottom=sign<0 ? 0 : window.sill-floorHeight;
			const top=sign<0 ? 2.22 : window.head-floorHeight;
			const low=y-h/2, high=y+h/2;
			if(low<top && high>bottom) {
				for(const side of [-1,1]) box(finish,side*(width+openingWidth)/4,y,z,(width-openingWidth)/2,h,projection);
				if(low<bottom) box(finish,0,(low+bottom)/2,z,openingWidth,bottom-low,projection);
				if(high>top) box(finish,0,(top+high)/2,z,openingWidth,high-top,projection);
			} else box(finish,0,y,z,width,h,projection);
			// Return each moulding between the two end lengths at the corners.
			box(finish,sign*(width-projection)/2,y,0,projection,h,depth-2*projection);
		}
	}
	const back=depth/2;
	// Centre the framed panel between the dado cap and cornice.
	const bottom=1.37, top=height-0.25;
	const panelY=(top+bottom)/2, scale=Math.min(1,(top-bottom)/1.238);
	box(dark,width/2-.046,panelY,0,.062,1.238*scale,1.84*scale);
	box(brass,width/2-.081,panelY,0,.013,1.19*scale,1.79*scale);
	mesh(new T.PlaneGeometry(1.75*scale,1.15*scale),lilyPanel(w),width/2-.09,panelY,0).rotation.y=-Math.PI/2;

	const side=-width/2, wc=inAttic ? -0.93 : -0.73;
	const pull=ball(porcelain,side+0.246,1.15,wc+0.424,0.023,0.065,0.023);
	const water=mesh(new T.CircleGeometry(1,64),mat(0x88c4bd,{transparent:true,opacity:0.65,roughness:0.1}),0,0.22,0);
	const tubSpan=.876*Math.sqrt(2.12),basinSpan=.542*Math.sqrt(1.35);
	const pipes=plumbing(sound,water,pull,new T.Vector3(side+0.432,0.4,wc));
	const flow=mat(0xbbe3dc,{transparent:true,opacity:0.63});
	// Cast iron roll-top. The two profiles meet on the underside of the lip.
	const bathZ=back-0.58;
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
	// A slatted bridge rests across the rolled edges, clear of both taps.
	for(const x of [.37,.425,.48]) box(timber,x,.65,bathZ,.048,.018,.80);
	placeSoap(.425,.659,bathZ);
	water.position.z=bathZ;
	water.rotation.x=-Math.PI/2;
	water.name='Bath water';
	water.material.userData.optics='water';
	water.castShadow=false;
	for(const x of [-0.092,0.092]) {
		const pipeZ=bathZ+0.466;
		rod(brass,x,0.395,pipeZ,0.017,0.79);
		pipes.tap([
			rod(brass,x,0.75,pipeZ-0.112,0.022,0.224,'z'),
			rod(brass,x,0.727,pipeZ-0.224,0.023,0.074),
			ball(brass,x,0.757,pipeZ,0.04,0.053,0.04),
			rod(brass,x,0.83,pipeZ,0.012,0.108,'x'),rod(brass,x,0.83,pipeZ,0.012,0.108,'z'),
			ball(porcelain,x,0.839,pipeZ,0.021,0.015,0.021),
		],rod(flow,x,0.5,pipeZ-0.224,0.011,1),0.694,tubSpan,12);
	}

	if(inAttic) {
		// A wall-fed rose at the end of the roll-top shares the drain and
		// overflow limit with the bath taps. Draw the jets in one batch.
		const riser=width/2-0.18;
		for(const y of [0.96,1.96]) rod(brass,riser+0.08,y,bathZ,0.024,0.16,'x');
		rod(brass,riser,1.52,bathZ,0.016,1.1);
		rod(brass,(riser+0.53)/2,2.07,bathZ,0.016,riser-0.53,'x');
		rod(brass,0.53,2.024,bathZ,0.018,0.098);
		const rose=mesh(new T.CylinderGeometry(0.032,0.108,0.061,24),brass,0.53,1.951,bathZ);
		rose.name='Shower rose';
		const valve=ball(porcelain,riser-0.05,1.08,bathZ,0.054,0.037,0.037);
		rod(brass,riser-0.026,1.08,bathZ,0.022,0.052,'x');
		const spray=new T.InstancedMesh(new T.CylinderGeometry(0.0014,0.0021,1,5),flow,29);
		for(let i=0;i<spray.count;i++) {
			const r=0.094*Math.sqrt(i/spray.count);
			spray.setMatrixAt(i,new T.Matrix4().makeTranslation(r*Math.cos(2.4*i),0,r*Math.sin(2.4*i)));
		}
		spray.position.set(0.53,0,bathZ);
		room.add(spray);
		pipes.tap([rose,valve],spray,1.92,tubSpan,7);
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
		],rod(flow,side+0.293,0.8,z,0.007,1),0.902,basinSpan,6,true);
	}
	box(timber,side+0.125,1.102,basin,0.19,0.029,0.87);
	placeSoap(side+.126,1.1165,basin);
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
	for (const x of [-0.60,0.60])box(cream,x,1.139,doorZ,0.092,2.278,0.12);
	box(cream,0,2.254,doorZ,1.30,0.098,0.12);
	const opal=mat(0xeee7d5,{emissive:0xffedbd,emissiveIntensity:1});
	rod(brass,0,height-0.16,0,0.013,0.32);
	rod(brass,0,height-0.03,0,0.085,0.04);
	rod(brass,0,height-0.32,0,0.085,0.052);
	opal.userData.lampHousing=true;
	opal.userData.optics='opal';
	ball(opal,...pendant,0.155,0.143,0.155).castShadow=false;
	for(const [x,y,z] of brackets) {
		rod(brass,side+0.128,1.63,z,0.013,0.177,'x');
		rod(brass,side+0.216,1.69,z,0.019,0.135);
		ball(opal,x,y,z,0.072,0.104,0.072).castShadow=false;
	}
	const circuit=inAttic ? '2/Bath Room' : '1/Lavatory';
	circuitSwitch(w,room,[.76,1.23,doorZ-.054],0,circuit,'Washroom light switch',on=>{
		opal.emissiveIntensity=on ? 1 : 0;
		room.userData.setRoomPower?.(circuit,on);
	});
	pipes.advance(0);
	batchRigidParts(room);
	room.updateWorldMatrix(true,true);
	function preview(visible:boolean) {
		room.visible=visible;
	}
	return {room, supports, preview, floor, floorMaterial:'stone' as const, entry,clear, advance(dt:number) {
		pipes.advance(dt);
	}, stop() {
		room.visible=false;
		pipes.stop();
	}, dispose() { pipes.stop(); mirror.dispose(); }};
}
