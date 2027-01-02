import { eyepieceField, objectiveRadius, sightThrough } from './telescope-optics.js';
import { skyYaw } from './estate-site.js';
import { circuitSwitch } from './light-switch.js';
import { electricFittings } from './period-bulbs.js';
import * as T from 'three';
import { libraryPoint, tower } from './country-house-plan.js';
import type { SceneWorkshop } from './scene-workshop.js';
import { batchRigidParts } from './rigid-parts.js';

const openBearing=tower.slit*2+0.055;

export function stormShutter(scene:T.Scene) {
	const slide=scene.getObjectByName('Storm shutter')!;
	return (weather:string,dt:number)=>{
		const target=weather==='rain'||weather==='snow' ? 0 : openBearing;
		slide.rotation.y+=T.MathUtils.clamp(target-slide.rotation.y,-dt*0.32,dt*0.32);
	};
}

export function buildObservatory(w:SceneWorkshop) {
	const room=new T.Group();
	const {x,z}=libraryPoint(tower.east,tower.north);
	const {radius:r,deck:elevation}=tower;
	room.position.set(x,elevation,z);
	w.scene.add(room);
	const sky=w.scene.getObjectByName('Solar sky')!;
	const lamp=new T.PointLight(0xdf3740,electricFittings.ruby.intensity,5);
	lamp.userData.shadeTransmission=electricFittings.ruby.transmission;
	const bearing=-Math.PI/6;
	lamp.position.set(2.46*Math.sin(bearing),0.74,2.46*Math.cos(bearing));
	room.add(lamp);
	const {brass,timber}=w;
	const iron=w.mat(0x242928), enamel=w.mat(0x244136), ivory=w.mat(0xf2deb0);
	const lining=new T.MeshStandardMaterial({roughness:0.74,color:0x41514d,side:T.DoubleSide});
	function part(parent:T.Group,g:T.BufferGeometry,m:T.Material,u:number,y:number,v:number) {
		const mesh=new T.Mesh(g,m);
		mesh.position.set(u,y,v);
		parent.add(mesh);
		return mesh;
	}
	// Run the deck grain along individual six-inch boards. Bake fixed
	// contact into the surface, avoiding a shadow pass for the small lamp.
	const boards=timber.clone();
	boards.customProgramCacheKey=()=> 'observing-floor';
	boards.onBeforeCompile=shader=>{
		shader.vertexShader='varying vec2 deckPoint;\n'+shader.vertexShader.replace('#include <uv_vertex>',`
			#include <uv_vertex>
			deckPoint=position.xz;
			float plank=floor(position.z/0.1524);
			vMapUv=vec2(position.x/2.4+0.31*plank,position.z/0.83+0.17*plank);
		`);
		shader.fragmentShader='varying vec2 deckPoint;\n'+shader.fragmentShader.replace('#include <map_fragment>',`
			#include <map_fragment>
			float row=deckPoint.y/0.1524;
			vec2 joint=abs(fract(vec2(deckPoint.x/2.4+0.43*floor(row),row)+0.5)-0.5)*vec2(2.4,0.1524);
			float seam=min(joint.x,joint.y);
			float cut=smoothstep(0.0,0.003+fwidth(seam),seam);
			float grain=0.94+0.07*sin(floor(row)*43.0);
			float radial=length(deckPoint);
			float pier=smoothstep(0.415,0.62,radial);
			float wall=1.0-smoothstep(2.4,2.7,radial);
			vec2 hatchEdge=abs(deckPoint+vec2(0.0,1.48))-vec2(0.62,0.48);
			float hatch=smoothstep(0.0,0.063,length(max(hatchEdge,0.0)));
			diffuseColor.rgb*=grain*mix(0.29,1.0,cut)*mix(0.21,1.0,pier*wall*hatch);
		`);
	};
	const floor=part(room,new T.CylinderGeometry(r,r,0.12,64),boards,0,-0.06,0);
	floor.name='Observing floor';
	part(room,new T.CylinderGeometry(r-0.055,r-0.055,1,64,1,true),lining,0,0.5,0);
	for(const y of [0.08,0.95]) part(room,new T.TorusGeometry(r-0.05,0.05,8,64),brass,0,y,0).rotation.x=Math.PI/2;
	for(let i=0;i<24;i++){
		const angle=i*Math.PI/12;
		part(room,new T.BoxGeometry(0.06,0.86,0.065),timber,2.64*Math.sin(angle),0.5,2.64*Math.cos(angle)).rotation.y=angle;
	}
	// Hooded ruby working light fed from below deck along a fixed upright.
	const bracket=new T.Group();
	bracket.rotation.y=bearing;
	room.add(bracket);
	part(bracket,new T.CylinderGeometry(0.012,0.012,0.67,8),brass,0,0.335,2.59);
	part(bracket,new T.BoxGeometry(0.082,0.055,0.19),brass,0,0.62,2.53);
	const shade=w.mat(0x831d23,{emissive:0xcf323a,emissiveIntensity:1.8});
	shade.userData.lampHousing=true;
	shade.userData.optics='ruby';
	part(bracket,new T.CylinderGeometry(0.066,0.066,0.16,16),shade,0,0.74,2.46);
	for(const y of [0.65,0.83]) part(bracket,new T.CylinderGeometry(0.083,0.09,0.034,16),brass,0,y,2.46);
	batchRigidParts(bracket);
	const plate=circuitSwitch(w,bracket,[0,.36,2.58],Math.PI,'observatory','Observatory ruby light switch',on=>{
		lamp.intensity=on ? electricFittings.ruby.intensity : 0;
		shade.emissiveIntensity=on ? 1.8 : 0;
	});
	for(const fitting of bracket.children) if(fitting!==plate) fitting.userData.useFitting=plate.userData.operate;
	const trap=part(room,new T.BoxGeometry(1.24,0.04,0.96),enamel,0,0.02,-1.48);
	trap.name='Library stair hatch';
	trap.userData.action='descendLadder';
	const hardware=new T.Group();
	room.add(hardware);
	const screw=new T.CylinderGeometry(0.009,0.009,0.004,8);
	for(const u of [-0.54,0.54]) {
		part(hardware,new T.BoxGeometry(0.062,0.012,0.9),brass,u,0.046,-1.50);
		part(hardware,new T.BoxGeometry(0.11,0.022,0.15),brass,u,0.011,-2.035);
		for(const dx of [-0.039,0,0.039]) {
			part(hardware,new T.CylinderGeometry(0.022,0.022,0.036,12),brass,u+dx,0.032,-1.96).rotation.z=Math.PI/2;
		}
		for(const v of [-1.08,-1.36,-1.64,-1.92]) part(hardware,screw,iron,u,0.053,v);
		for(const dx of [-0.032,0.032]) part(hardware,screw,iron,u+dx,0.023,-2.07);
	}
	// Captive ring, its far side held by a saddle through the face plate.
	part(hardware,new T.BoxGeometry(0.15,0.008,0.09),brass,0,0.044,-1.275);
	part(hardware,new T.CylinderGeometry(0.026,0.026,0.066,16),brass,0,0.057,-1.275).rotation.z=Math.PI/2;
	for(const u of [-0.055,0.055]) part(hardware,screw,iron,u,0.049,-1.275);
	part(hardware,new T.TorusGeometry(0.095,0.016,8,32),brass,0,0.056,-1.18).rotation.x=Math.PI/2;
	batchRigidParts(hardware);
	for(const fitting of hardware.children) fitting.userData.action='descendLadder';
	const shutter=w.scene.getObjectByName('Observatory shutter')!;
	const dome=new T.Group();
	room.add(dome);
	const slide=shutter.getObjectByName('Storm shutter') as T.Mesh;
	part(dome,new T.SphereGeometry(r-0.018,64,24,tower.slit,2*Math.PI-2*tower.slit,0,Math.PI/2),lining,0,1,0);
	for(let i=0;i<=16;i++){
		const meridian=new T.Group();
		meridian.rotation.y=tower.slit+i*(2*Math.PI-2*tower.slit)/16;
		part(meridian,new T.TorusGeometry(r-0.035,0.033,8,32,Math.PI/2),i%16 ? iron : brass,0,1,0).rotation.y=Math.PI;
		dome.add(meridian);
	}
	for(const [y,a,b,h,m] of [[0.07,0.4,0.46,0.14,iron],[0.65,0.105,0.24,1.06,enamel],
		[1.22,0.17,0.17,0.14,brass],[1.4,0.085,0.085,0.28,iron]] as const)
		part(room,new T.CylinderGeometry(a,b,h,32),m,0,y,0);
	// Fixed journal boxes carry radial axles. The dome's circular tyre
	// runs on their rollers and leaves the observing floor clear.
	const raceRadius=r-0.14;
	part(dome,new T.TorusGeometry(raceRadius,0.022,8,96),iron,0,1.035,0).rotation.x=Math.PI/2;
	for(let station=0;station<8;station++){
		const angle=station*Math.PI/4;
		const truck=new T.Group();
		truck.rotation.y=angle;
		room.add(truck);
		for(const offset of [-0.06,0.06]){
			part(truck,new T.BoxGeometry(0.13,0.13,0.024),iron,0,0.9,raceRadius+offset);
			part(truck,new T.CylinderGeometry(0.019,0.019,0.03,8),brass,0,0.932,raceRadius+offset).rotation.x=Math.PI/2;
		}
		part(truck,new T.CylinderGeometry(0.082,0.082,0.096,20),iron,0,0.932,raceRadius).rotation.x=Math.PI/2;
		batchRigidParts(truck);
	}
	// The trunnion is carried at both ends by cheeks on the revolving head.
	for(const side of [-1,1]){
		part(dome,new T.BoxGeometry(0.095,0.22,0.04),enamel,0,1.43,side*0.143);
		part(dome,new T.CylinderGeometry(0.059,0.059,0.048,24),enamel,0,1.54,side*0.143).rotation.x=Math.PI/2;
	}
	part(dome,new T.BoxGeometry(0.126,0.045,0.33),enamel,0,1.32,0);
	const telescope=new T.Group();
	telescope.position.y=1.54;
	telescope.rotation.z=-Math.PI*0.18;
	dome.add(telescope);
	// A broad source at the rotating slit, with spill onto the opposite lining.
	const aperture=new T.PointLight(0xe1ecff,0,7);
	aperture.userData.skyAperture=true;
	aperture.userData.orbitRadius=1.87;
	aperture.position.set(-aperture.userData.orbitRadius,2.55,0);
	room.add(aperture);
	const barrel=new T.CylinderGeometry(0.115,0.115,1.68,32,96);
	const colours=[];
	const vertices=barrel.getAttribute('position');
	for(let i=0;i<vertices.count;i++) {
		const u=-0.22-vertices.getY(i);
		const gap=Math.min(u+0.96,Math.abs(u+0.45)-0.05,Math.abs(u)-0.08,Math.abs(u-0.55)-0.08);
		const shade=0.36+0.64*T.MathUtils.smoothstep(gap,0,0.056);
		colours.push(shade,shade,shade);
	}
	barrel.setAttribute('color',new T.Float32BufferAttribute(colours,3));
	ivory.vertexColors=true;
	part(telescope,barrel,ivory,-0.22,0,0).rotation.z=Math.PI/2;
	for(const [u,length,radius,m] of [[-1.08,0.24,0.146,brass],
		[-1.208,0.02,objectiveRadius,iron],[-0.45,0.1,0.124,brass],[0,0.16,0.138,enamel],
		[0.55,0.16,0.13,brass],[0.75,0.24,0.06,brass]] as const)
		part(telescope,new T.CylinderGeometry(radius,radius,length,32),m,u,0,0).rotation.z=Math.PI/2;
	batchRigidParts(telescope);
	// Divided circles on the azimuth bearing and trunnion, read against
	// fixed ivory indices. Keep the moving scales out of the room batch.
	const degree=Math.PI/180;
	function circle(parent:T.Group,radius:number) {
		const dial=new T.Group();
		parent.add(dial);
		part(dial,new T.CylinderGeometry(radius,radius,0.023,64),brass,0,0,0);
		for(let i=0;i<360;i+=2) {
			const angle=i*degree,length=i%10 ? 0.012 : 0.031;
			const at=radius-length/2-0.003;
			part(dial,new T.BoxGeometry(0.0026,0.002,length),iron,
				Math.sin(angle)*at,0.012,Math.cos(angle)*at).rotation.y=angle;
		}
		batchRigidParts(dial);
		return dial;
	}
	const azimuth=circle(room,0.269);
	azimuth.position.y=1.284;
	part(dome,new T.BoxGeometry(0.121,0.01,0.015),ivory,0.193,1.309,0);
	const altitude=circle(telescope,0.154);
	altitude.position.z=0.164;
	altitude.rotation.x=Math.PI/2;
	part(dome,new T.BoxGeometry(0.014,0.144,0.014),ivory,0,1.474,0.187);
	part(dome,new T.CylinderGeometry(0.03,0.03,0.39,20),brass,0,1.54,0).rotation.x=Math.PI/2;
	let heading=0, altitudeGoal=-telescope.rotation.z;
	function slew(yaw:number,rise:number) {
		heading+=yaw;
		altitudeGoal=T.MathUtils.clamp(altitudeGoal+rise,3*degree,78*degree);
	}
	telescope.userData.slew=slew;
	// Two pairs of tangent screws give one quarter degree per click.
	for(const side of [-1,1]) {
		for(const vertical of [false,true]) {
			const knob=part(dome,new T.CylinderGeometry(0.038,0.038,0.052,20),brass,
				vertical ? 0.097*side : 0.195,vertical ? 1.54 : 1.283,vertical ? 0.215 : side*0.114);
			if(vertical) knob.rotation.x=Math.PI/2;
			knob.name=(vertical ? 'Altitude' : 'Azimuth')+(side>0 ? ' advance' : ' reverse');
			knob.userData.useFitting=()=>slew(vertical ? 0 : side*degree/4,vertical ? side*degree/4 : 0);
		}
	}
	for(const piece of telescope.children) piece.userData.useFitting=()=>slew(15*degree,0);
	// The finder uses the very same topocentric direction as the sky.
	// Resolve it in the mount frame so rotating the house preserves aim.
	const finder=part(telescope,new T.CylinderGeometry(0.041,0.041,0.54,24),brass,0.316,0.203,0);
	finder.rotation.z=Math.PI/2;
	finder.name='Lunar finder';
	for(const u of [0.121,0.475]) part(telescope,new T.CylinderGeometry(0.017,0.017,0.092,12),iron,u,0.148,0);
	const glass=part(telescope,new T.CylinderGeometry(0.036,0.036,0.014,24),iron,0.59,0.203,0);
	glass.rotation.z=Math.PI/2;
	finder.userData.acquire=glass.userData.acquire=()=>{
		const moon=(sky as T.Mesh<T.BufferGeometry,T.ShaderMaterial>).material.uniforms.moon?.value as T.Vector3|undefined;
		if(!moon || moon.y<Math.sin(3*degree) || moon.y>Math.sin(78*degree)) return false;
		const local=moon.clone().applyQuaternion(room.getWorldQuaternion(new T.Quaternion()).invert());
		const delta=Math.atan2(local.z,-local.x)-heading;
		slew(Math.atan2(Math.sin(delta),Math.cos(delta)),Math.asin(local.y)-altitudeGoal);
		return true;
	};
	const ocular=part(telescope,new T.CylinderGeometry(0.054,0.047,0.115,24),iron,0.924,0,0);
	ocular.name='Telescope eyepiece';
	ocular.rotation.z=Math.PI/2;
	// In a headset the ocular is a real surface. Render through the
	// objective, including the moving shutter, without moving either eye.
	const lensMaterial=new T.MeshBasicMaterial({color:0x0b1014,toneMapped:false});
	const lens=part(telescope,new T.CircleGeometry(0.043,32),lensMaterial,0.982,0,0);
	lens.rotation.y=Math.PI/2;
	const objective=new T.PerspectiveCamera(eyepieceField,1,0.036,2000);
	let image:T.WebGLRenderTarget|undefined;
	let engaged=false, refresh=0;
	function toggleLens() {
		engaged=!engaged;
		refresh=0;
		lensMaterial.color.setHex(engaged ? 0xffffff : 0x0b1014);
	}
	lens.userData.eyepiece=ocular.userData.eyepiece=toggleLens;
	const point=new T.Vector3();
	function project(renderer:T.WebGLRenderer,viewer:T.Object3D,now:number) {
		if(!engaged || now<refresh) return;
		viewer.getWorldPosition(point);
		if(lens.getWorldPosition(objective.position).distanceToSquared(point)>4) {
			toggleLens();
			return;
		}
		if(!image) {
			image=new T.WebGLRenderTarget(384,384);
			lensMaterial.map=image.texture;
			lensMaterial.needsUpdate=true;
		}
		sightThrough(telescope,objective);
		const previous=renderer.getRenderTarget(),xr=renderer.xr.enabled;
		lens.visible=false;
		try {
			renderer.xr.enabled=false;
			renderer.setRenderTarget(image);
			renderer.render(w.scene,objective);
			refresh=now+1000/24;
		} finally {
			renderer.setRenderTarget(previous);
			renderer.xr.enabled=xr;
			lens.visible=true;
		}
	}
	// An observer at the ruby lamp can enter the telescope pointing in
	// the night book. The shelf sits below the moving dome race.
	const desk=new T.Group();
	desk.rotation.y=bearing;
	room.add(desk);
	part(desk,new T.BoxGeometry(0.64,0.035,0.33),timber,0,0.55,2.44);
	for(const u of [-0.22,0.22]){
		part(desk,new T.BoxGeometry(0.028,0.028,0.37),iron,u,0.43,2.46).rotation.x=-0.6;
	}
	part(desk,new T.BoxGeometry(0.44,0.021,0.264),enamel,0,0.579,2.43);
	batchRigidParts(desk);
	const entries:{number:number; altitude:number; azimuth:number}[]=[];
	const paper=w.surface(768,448,ink=>{
		ink.fillStyle='#e0cfaa';
		ink.fillRect(0,0,768,448);
		ink.fillStyle='#362c22';
		ink.font='36px Georgia';
		ink.fillText('Pointings',42,58);
		ink.font='22px Georgia';
		ink.fillText('No.                Altitude                     Azimuth',42,108);
		for(let row=0;row<7;row++){
			ink.fillRect(36,119+row*44,696,1);
			const entry=entries[row];
			if(entry){
				ink.fillText(String(entry.number),42,151+row*44);
				ink.fillText(entry.altitude.toFixed(2)+'°',190,151+row*44);
				ink.fillText(entry.azimuth.toFixed(2)+'°',414,151+row*44);
			}
		}
	});
	const register=part(desk,new T.PlaneGeometry(0.43,0.254),new T.MeshStandardMaterial({map:paper.texture,roughness:1}),0,0.591,2.43);
	register.rotation.set(-Math.PI/2,0,Math.PI);
	register.name='Observing register';
	let observations=0;
	register.userData.useFitting=()=>{
		const direction=new T.Vector3(-1,0,0).transformDirection(telescope.matrixWorld);
		const azimuth=(T.MathUtils.radToDeg(skyYaw+Math.atan2(-direction.x,direction.z))+360)%360;
		const altitude=T.MathUtils.radToDeg(Math.asin(direction.y));
		entries.unshift({number:++observations,altitude,azimuth});
		entries.length=Math.min(entries.length,7);
		paper.redraw();
	};
	batchRigidParts(room);
	const entry={x:x+1.84,z:z+0.4,yaw:Math.PI/2-0.21,elevation,pitch:0.15};
	function clear(u:number,v:number){
		const d=Math.hypot(u-x,v-z);
		return d<r-0.26 && d>1.28;
	}
	return {room,project,dispose(){paper.texture.dispose();image?.dispose();},supports:(u:number,v:number)=>Math.hypot(u-x,v-z)<=r, floor,floorMaterial:'wood' as const,entry,clear,advance(dt:number){
		dome.rotation.y+=(heading-dome.rotation.y)*(1-Math.exp(-5*dt));
		telescope.rotation.z+=(-altitudeGoal-telescope.rotation.z)*(1-Math.exp(-5*dt));
		shutter.rotation.y=dome.rotation.y-Math.PI/2;
		const day=(sky as T.Mesh<T.BufferGeometry,T.ShaderMaterial>).material.uniforms.day!.value;
		const opening=slide.rotation.y/openBearing;
		aperture.intensity=6*day*opening;
		aperture.position.set(-aperture.userData.orbitRadius*Math.cos(dome.rotation.y),2.55,aperture.userData.orbitRadius*Math.sin(dome.rotation.y));
		room.localToWorld(aperture.position);
		aperture.parent!.worldToLocal(aperture.position);
	},stop(){if(engaged) toggleLens();room.visible=false;heading=dome.rotation.y;}};
}
