import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as T from 'three';

// Round out a box of ticking but pull the two panels back into the welt
// around its equator. Use the same mesh for cushions of different sizes.
export function stuffedCushion() {
	const geometry=new T.SphereGeometry(0.5,36,24);
	const p=geometry.getAttribute('position');
	const rounded=(v:number)=>0.5*Math.sign(v)*Math.pow(2*Math.abs(v),0.56);
	for(let i=0;i<p.count;i++) {
		const u=p.getX(i),v=p.getY(i),w=p.getZ(i);
		const seam=1-0.042*Math.exp(-240*v*v);
		const y=rounded(v)*(1-0.054*Math.cos(22*u+3*w)*Math.sin(21*w)*(1-4*v*v));
		p.setXYZ(i,rounded(u)*seam,y,rounded(w)*seam);
	}
	geometry.computeVertexNormals();
	return geometry;
}

// The centre button draws a gathered circular end into the ticking.
// The underside bears on the quilt and the middle sags between the welts.
export function gatheredBolster() {
	const cap:[number,number][]=[[0,0.476],[0.071,0.479],[0.13,0.493],[0.245,0.499],
		[0.369,0.492],[0.436,0.476],[0.452,0.464],[0.433,0.457],[0.481,0.438]];
	const profile=[...cap.map(([r,h])=>new T.Vector2(r,-h)),
		...Array.from({length:25},(_,i)=>new T.Vector2(0.5,(i-12)/29)),
		...cap.reverse().map(([r,h])=>new T.Vector2(r,h))];
	const shape=new T.LatheGeometry(profile,64);
	const p=shape.getAttribute('position');
	for(let i=0;i<p.count;i++) {
		const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
		const tuck=Math.sin(13*Math.atan2(x,z)+y)*Math.min(1,6*Math.hypot(x,z))*T.MathUtils.smoothstep(Math.abs(y),0.36,0.48);
		const scale=1+0.046*tuck;
		p.setXYZ(i,Math.max(-0.435,x*scale-0.053*(1-4*y*y)),y+0.007*tuck,z*scale+0.035*Math.sin(7*y));
	}
	shape.computeVertexNormals();
	return shape;
}

export function featherPillow() {
	const shape=stuffedCushion(),p=shape.getAttribute('position');
	for(let i=0;i<p.count;i++) {
		const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
		const dent=Math.exp(-12*(x*x+z*z));
		const fold=Math.sin(36*x+3*z)*Math.sin(14*z+2*x);
		p.setY(i,Math.max(-0.37,y*(1-0.29*dent+0.076*fold)+0.64*(x*x+z*z)-0.094));
	}
	shape.computeVertexNormals();
	return shape;
}

// One unbroken surface, including the turnover at the foot and side drops.
export function counterpane(phase=0) {
	const mesh=new T.PlaneGeometry(1,1,76,46);
	const p=mesh.getAttribute('position');
	for(let i=0;i<p.count;i++) {
		const u=p.getX(i),v=-p.getY(i);
		// Leave a full cell beyond each edge before the first hanging
		// triangle. Only the outward pleat displacement follows the drop.
		const across=Math.abs(u),side=Math.max(0,across-0.42),foot=Math.max(0,-v-0.44);
		const drop=Math.max(side,foot*4/3);
		const crease=0.012*Math.cos(u*34+v*7+phase)+0.007*Math.sin(19*v+5*u);
		const skirt=(0.23*Math.sin(41*v+3*u+phase+1.1*Math.cos(23*v))+0.08*Math.cos(u*72));
		const gather=drop*(0.229*Math.cos(26*u-17*v+phase)+0.163*Math.sin(39*v+7*u));
		const fold=phase ? 0.052*Math.exp(-(((v-0.21-u*0.32)*12)**2)) : 0;
		const y=fold+gather+0.006*Math.cos(99*u+2*Math.sin(18*v))*Math.cos(58*v+Math.sin(26*u))+crease-4.45*drop;
		p.setXYZ(i,Math.sign(u)*(Math.min(across,0.42)+side*(0.42+skirt)),
			y,Math.max(v,-0.44)-foot*(0.43+skirt)-(phase ? Math.max(0,v)*(0.31+0.41*u) : 0));
	}
	mesh.computeVertexNormals();
	return mesh;
}

// An accordion fold follows one continuous length of wool. The outer rolls
// have a broad radius; both selvedges sag over the uneven counterpane.
export function foldedTravellingRug() {
	const geometry=new T.PlaneGeometry(1,1,48,84);
	const positions=geometry.getAttribute('position');
	const colours=new Float32Array(positions.count*3);
	const dyed=new T.Color(),stripe=new T.Color(0xb8a67a);
	for(let i=0;i<positions.count;i++) {
		const u=positions.getX(i),v=0.5-positions.getY(i),path=v*3.3;
		const course=Math.min(2,Math.floor(path/1.1));
		const phase=path-course*1.1;
		const direction=course%2 ? -1 : 1;
		const roll=Math.PI*T.MathUtils.clamp((phase-1)/0.1,0,1);
		const z=direction*((Math.min(phase,1)-0.5)*0.405+Math.sin(roll)*0.018);
		const edge=Math.pow(2*Math.abs(u),5);
		const wrinkle=Math.sin(u*13+z*11)+0.46*Math.sin(28*u-7*z);
		const y=course*0.030+0.015*(1-Math.cos(roll))+0.007*wrinkle-0.024*edge;
		positions.setXYZ(i,u*1.61+0.009*course+0.005*Math.sin(z*9),y,z+0.025*u+0.012*Math.cos(9*u+course));
		const border=Math.abs(Math.abs(u)-0.439);
		dyed.setHex(0xffffff).lerp(stripe,border<0.009 ? 0.84 : 0);
		dyed.multiplyScalar(0.88+0.12*Math.cos(roll));
		dyed.toArray(colours,3*i);
	}
	geometry.setAttribute('color',new T.BufferAttribute(colours,3));
	geometry.computeVertexNormals();
	return geometry;
}

// Small landscape studies for the family rooms. Draw the washes, distant
// ridges and foreground hatching only on first entry into the house.
export function paintLandscape(seed:number,botanical=false) {
	const canvas=document.createElement('canvas');
	canvas.width=640;
	canvas.height=400;
	const c=canvas.getContext('2d');
	if(!c) return;
	let state=seed+991;
	function random(){
		state=(Math.imul(1664525,state)+1013904223)>>>0;
		return state/4294967296;
	}
	const sky=c.createLinearGradient(0,0,0,249);
	sky.addColorStop(0,seed%2 ? '#8299a5' : '#a99987');
	sky.addColorStop(1,'#f0dbb0');
	c.fillStyle=sky;
	c.fillRect(0,0,640,400);
	for(let i=0;i<100;i++) {
		c.fillStyle='rgba(255,245,204,0.105)';
		c.beginPath();
		c.ellipse(random()*640,random()*194,18+random()*78,random()*14,-0.08,0,2*Math.PI);
		c.fill();
	}
	for(const [layer,colour] of ['#998c7e','#747d78','#737143','#4b5743','#343b31'].entries()) {
		const phase=random()*7;
		c.fillStyle=colour;
		c.beginPath();
		c.moveTo(0,400);
		for(let x=0;x<=640;x+=2) c.lineTo(x,187+layer*40+Math.sin(x/104+phase)*39+11*Math.sin(x/43+phase)+random()*7);
		c.lineTo(640,400);
		c.fill();
	}
	if(seed%3===0) {
		// A farmstead, rendered in warm limewash against the ridge.
		for(let i=0;i<3;i++) {
			const x=199+i*88,y=248+random()*66;
			c.fillStyle='#ded4b3';
			c.fillRect(x,y,94,43);
			c.fillStyle='#644839';
			c.fillRect(x+66,y+18,13,25);
			c.fillRect(x+11,y+11,14,14);
			c.fillRect(x+70,y-43,11,36);
			c.fillStyle=i===1 ? '#805143' : '#42484a';
			c.beginPath();
			c.moveTo(x-8,y);
			c.lineTo(x+10,y-29);
			c.lineTo(x+85,y-29);
			c.lineTo(x+103,y);
			c.fill();
		}
	} else if(seed%2) {
		// A wooded lane and its companion estuary study.
		const bend=170+random()*240;
		c.fillStyle='#d1b58a';
		c.beginPath();
		c.moveTo(bend-65,400);
		c.bezierCurveTo(496,326,202,301,384,253);
		c.bezierCurveTo(243,302,542,316,bend+64,400);
		c.fill();
	} else {
		c.fillStyle='#82928e';
		c.fillRect(0,261,640,139);
		for(let i=0;i<420;i++) {
			c.fillStyle=i%3 ? '#52675f73' : '#ede4c492';
			c.fillRect(random()*640,261+random()*139,7+random()*31,1+random()*2);
		}
		for(let i=0;i<3;i++) {
			const x=65+i*125+random()*64,y=285+random()*82;
			const h=(y-250)*0.76;
			c.fillStyle='#3e352d';
			c.fillRect(x-h*0.36,y,h*0.72,h*0.064);
			c.fillRect(x,y-h,2,h);
			c.fillStyle=i===1 ? '#9e5131' : '#e3d2a6';
			c.beginPath();
			c.moveTo(x+2,y-h);
			c.lineTo(x+0.34*h,y-6);
			c.lineTo(x+2,y-6);
			c.fill();
		}
	}
	for(let j=0;j<3+seed%6;j++) {
		const x=seed%2 ? 40+random()*158 : 463+random()*151;
		const y=78+random()*166;
		if(seed%2===0) {
			c.fillStyle='#494932';
			c.beginPath();
			c.ellipse(x,352,103,24,0,0,Math.PI*2);
			c.fill();
		}
		c.fillStyle='#342d24';
		c.fillRect(x-5,y,10,341-y);
		for(let k=0;k<93;k++) {
			c.fillStyle=k%3 ? '#25362f99' : '#596039b0';
			c.beginPath();
			c.arc(x+(random()-0.5)*79,y+random()*64,4+random()*17,0,Math.PI*2);
			c.fill();
		}
	}
	if(botanical) {
		// Pressed specimens on cream paper, with individually branched stems.
		c.fillStyle='#eadcba';
		c.fillRect(0,0,640,400);
		c.strokeStyle='#635636';
		c.lineWidth=3;
		for(let j=0;j<5;j++) {
			const x=98+j*108+random()*47,y=52+random()*111;
			c.beginPath();
			c.moveTo(311,373);
			c.quadraticCurveTo(x,221,x,y);
			c.stroke();
			for(let k=0;k<8;k++) {
				c.fillStyle=k%2 ? '#42563c' : '#80804e';
				c.beginPath();
				c.ellipse(x+(k%2 ? 17 : -17),y+27+k*12,24,6,k%2 ? -0.61 : 0.61,0,2*Math.PI);
				c.fill();
			}
			for(let k=0;k<7;k++) {
				const t=k*2*Math.PI/7;
				c.fillStyle=['#954c42','#665588','#be8135'][seed%3]!;
				c.beginPath();
				c.ellipse(x+14*Math.cos(t),y+14*Math.sin(t),14,8,t,0,2*Math.PI);
				c.fill();
			}
			c.fillStyle='#694321';
			c.beginPath();
			c.arc(x,y,7,0,2*Math.PI);
			c.fill();
		}
	}
	for(let i=0;i<5300;i++) {
		c.fillStyle=i%2 ? '#e0cd9c33' : '#36291d27';
		c.fillRect(random()*640,random()*400,1+random()*8,1);
	}
	const map=new T.CanvasTexture(canvas);
	map.colorSpace=T.SRGBColorSpace;
	map.anisotropy=4;
	return map;
}

// Gather a lined panel into a cord. Use the same section to fit the
// holdback around the actual cloth at the waist, including its folds.
function curtainPoint(u:number,v:number,hand:number,variation:number) {
	const centre=-0.112-0.022*hand-variation*0.061;
	const waist=Math.exp(-18*(v-centre)**2);
	const phase=(8+variation)*Math.PI*(u+0.5)+0.41*Math.sin(5*u+3*v+hand)+0.57*v+variation*0.29;
	const fold=Math.cos(phase);
	const fullness=1-0.52*waist+0.09*(0.5-v);
	const x=u*fullness+hand*waist*0.11+0.046*Math.sin(5*v+variation);
	// The turned hem has weight. Let the edge descend between folds
	// and rise gently toward the holdback without forming pointed tails.
	const hem=Math.exp(-169*(v+0.5)**2);
	const y=v+hem*(0.007*fold+hand*u*0.013)+0.009*(1-fold*fold)*(0.5+v);
	const z=(0.24-0.13*waist)*fold+0.047*Math.sin(2*phase)+0.13*Math.sin(4*v+hand)+0.033*hem;
	return new T.Vector3(x,y,z);
}

export function curtain(hand:number,variation=0) {
	const cloth=new T.PlaneGeometry(1,1,48,16);
	const pos=cloth.getAttribute('position');
	for(let i=0;i<pos.count;i++) {
		const p=curtainPoint(pos.getX(i),pos.getY(i),hand,variation);
		pos.setXYZ(i,p.x,p.y,p.z);
	}
	cloth.computeVertexNormals();
	return cloth;
}

// Each fold has a compressed body, rounded edges and a closed selvedge.
// Slightly stagger the returns while keeping each one supported by the next.
export function foldedTowel() {
	const points:number[]=[], tones:number[]=[], indices:number[]=[];
	const corners=16;
	for(let layer=0;layer<3;layer++) {
		const first=points.length/3;
		const height=-0.5+layer/3;
		for(const [level,inset,light] of [[0,.020,.40],[.064,.004,.57],[.19,0,.87],[.29,.005,.96],[1/3,.025,1]] as const) {
			for(let corner=0;corner<4;corner++) for(let step=0;step<4;step++) {
				const angle=(corner+step/3)*Math.PI/2;
				const x=(corner===0 || corner===3 ? 1 : -1)*(.425-.004*layer)+(.065-inset)*Math.cos(angle);
				const z=(corner<2 ? 1 : -1)*(.422-.008*layer)+(.061-inset)*Math.sin(angle);
				const ripple=.025*Math.sin(6*x+2*z)+.018*Math.cos(9*z-2*x);
				points.push(x+.009*layer,height+level+ripple,z+.012*Math.sin(9*x+layer));
				tones.push(light,light,light);
			}
		}
		for(let ring=0;ring<4;ring++) for(let j=0;j<corners;j++) {
			const low=first+ring*corners+j, next=first+ring*corners+(j+1)%corners;
			indices.push(low,low+corners,next,next,low+corners,next+corners);
		}
		for(let j=1;j<corners-1;j++) {
			indices.push(first,first+j,first+j+1);
			const top=first+4*corners;
			indices.push(top,top+j+1,top+j);
		}
	}
	const cloth=new T.BufferGeometry();
	cloth.setIndex(indices);
	cloth.setAttribute('position',new T.Float32BufferAttribute(points,3));
	cloth.setAttribute('color',new T.Float32BufferAttribute(tones,3));
	cloth.computeVertexNormals();
	return cloth;
}

export function towelling() {
	const cloth=new T.MeshStandardMaterial({roughness:.98,vertexColors:true});
	cloth.userData.finish='fabric';
	cloth.customProgramCacheKey=()=>'folded-shelf-linen';
	cloth.onBeforeCompile=shader=>{
		shader.vertexShader='varying vec3 towelPoint;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ntowelPoint=position;');
		shader.fragmentShader='varying vec3 towelPoint;\n'+shader.fragmentShader.replace('#include <color_fragment>',`
			#include <color_fragment>
			float edge=.5-abs(towelPoint.x);
			float stripe=max(1.-smoothstep(.010,.017,abs(edge-.107)),1.-smoothstep(.002,.006,abs(edge-.132)));
			vec2 yarn=vec2(towelPoint.x,towelPoint.z+.13*towelPoint.y)*vec2(173.,240.);
			vec2 thread=sin(yarn*6.28318)*(1.-smoothstep(vec2(.12),vec2(.50),fwidth(yarn)));
			diffuseColor.rgb*=mix(vec3(1.),vec3(.23,.37,.48),stripe)*(.94+.044*(thread.x+thread.y));
		`).replace('#include <lights_fragment_end>',`
			#include <lights_fragment_end>
			// Estimate the sky opening below the board above the pile. At the
			// rear of the shelf, most of the incident hemisphere is occluded.
			float recess=.21+.395*towelPoint.z;
			float opening=atan(.18,max(.01,recess))/1.5708;
			reflectedLight.indirectDiffuse*=.13+.50*opening;
			reflectedLight.directDiffuse*=.36+.60*opening;
		`);
	};
	return cloth;
}

type CurtainWeave='linen'|'ticking'|'border'|'velvet'|'damask'|'wool';
type CurtainSpec=readonly [colour:number,weave:CurtainWeave];

// Quiet grounds in the carpeted reception rooms. Washable ticking, linen
// and woven hems in the service wing use the colours of its painted joinery.
const roomCloth:Record<string,CurtainSpec>={
	'Drawing room':[0x617665,'velvet'], 'Dining room':[0x753f38,'wool'],
	'Library':[0x3e6056,'border'], Hall:[0x766747,'velvet'],
	Corridor:[0x93856c,'linen'], Landing:[0x7d7664,'border'],
	'Book passage':[0x718079,'linen'], 'Stair gallery':[0x89725b,'wool'],
	Stair:[0x99907c,'linen'], Cloakroom:[0x748277,'ticking'],
	'Guest room':[0x889879,'border'], 'East bedroom':[0x657c89,'velvet'],
	Nursery:[0xb18b65,'ticking'], 'Night nursery':[0x89869b,'wool'],
	'Dressing room':[0xa28272,'damask'], Linen:[0xb1a58a,'linen'],
	'First service bedroom':[0x839397,'ticking'], 'Second service bedroom':[0xa1987b,'border'],
	'Third service bedroom':[0x91977c,'linen'], 'Fourth service bedroom':[0xa38578,'ticking'],
	'End service bedroom':[0x7f8b79,'border'], 'Back landing':[0x93866e,'wool'],
	'Service lobby':[0x9a9c89,'linen'], 'Servants’ passage':[0x9c907c,'border'],
	'East stair landing':[0x9b9081,'ticking'], 'Servants’ hall':[0x7e695a,'damask'],
	Passage:[0xab9f82,'wool'], Kitchen:[0xb3a183,'ticking'], Scullery:[0xb0b7a5,'border'],
	Pantry:[0xb1a893,'linen'], Larders:[0xa9a694,'linen'], Store:[0x978b73,'ticking'],
	Lavatory:[0xaeb1a2,'border'], 'Bath Room':[0x889e9c,'border'],
	'Service bath and WC':[0xa2abb2,'ticking'], WC:[0xc5bda7,'linen'],
};
export function roomCurtain(room:string) {
	const [colour,weave]=roomCloth[room] ?? [0xb6ab91,'linen'];
	return {material:curtainFabric(colour,weave),fullness:weave==='velvet' ? 1.35 : weave==='wool' ? 1.17 : .9};
}

export function curtainFabric(colour:number,weave:CurtainWeave='linen') {
	const velvet=weave==='velvet', wool=weave==='wool';
	const textile=new T.MeshPhysicalMaterial({color:colour,roughness:velvet ? .82 : .95,side:T.DoubleSide,
		sheen:velvet ? .85 : wool ? .32 : .22,sheenRoughness:velvet ? .62 : .86,sheenColor:0xc9ad89});
	textile.name=weave;
	textile.customProgramCacheKey=()=>'curtain-'+weave;
	textile.onBeforeCompile=shader=>{
		shader.vertexShader='varying vec2 clothUV;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nclothUV=uv;');
		shader.fragmentShader='varying vec2 clothUV;\n'+shader.fragmentShader.replace('#include <color_fragment>', `
			#include <color_fragment>
			vec2 weave=clothUV*vec2(${wool?'190.,320.':'410.,930.'});
			vec2 thread=sin(6.28318*weave)*(1.-smoothstep(vec2(.18),vec2(.5),fwidth(weave)));
			float clothTone=.98+${velvet?'.008':'.025'}*(thread.x+thread.y);
			${weave==='ticking'?`
			float stripe=clothUV.x*16.;
			float line=abs(fract(stripe)-.5);
			clothTone-=.29*(1.-smoothstep(.03,.065,line))*(1.-smoothstep(.08,.40,fwidth(stripe)));
			`:weave==='border'?`
			float hem=abs(clothUV.y-.075);
			clothTone-=.28*(1.-smoothstep(.006,.009,hem));
			clothTone-=.19*(1.-smoothstep(.002,.004,abs(hem-.017)));
			`:weave==='damask'?`
			vec2 repeatUV=clothUV*vec2(3.,9.);
			repeatUV.x+=.5*mod(floor(repeatUV.y),2.);
			vec2 motif=fract(repeatUV)-.5;
			float stem=motif.x-.14*sin(6.28318*motif.y);
			vec2 leaf=vec2((abs(stem)-.075)/.073,(abs(motif.y)-.24+.61*abs(stem))/.12);
			clothTone+=.16*max(1.-smoothstep(.010,.031,abs(stem)),1.-smoothstep(.73,1.,length(leaf)));
			`:''}
			diffuseColor.rgb*=clothTone-.10*(1.-smoothstep(.002,.005,abs(clothUV.y-.025)));
		`);
	};
	return textile;
}

export function curtainCord(hand:number,width:number,height:number,depth:number,variation=0) {
	const waist=-0.112-0.022*hand-variation*0.061;
	const bounds=new T.Box3();
	for(let i=0;i<=72;i++) bounds.expandByPoint(curtainPoint(i/72-0.5,waist,hand,variation));
	const mid=bounds.getCenter(new T.Vector3()), half=bounds.getSize(new T.Vector3()).multiplyScalar(0.5);
	const points:T.Vector3[]=[];
	// The cord rises behind the cloth and
	// droops across its face. Two twisted plies follow the whole loop.
	for(let i=0;i<24;i++) {
		const a=2*Math.PI*i/24,front=Math.sin(a);
		points.push(new T.Vector3(mid.x*width+(half.x*width+0.009)*Math.cos(a),
			waist*height-0.042*front+0.023*hand*Math.cos(a),
			mid.z*depth+(half.z*depth+0.015)*front));
	}
	const path=new T.CatmullRomCurve3(points,true);
	const steps=96, frames=path.computeFrenetFrames(steps,true);
	const strands=[0,Math.PI].map(phase=>{
		const line:T.Vector3[]=[];
		for(let i=0;i<steps;i++) {
			const a=i/steps*2*Math.PI*19+phase;
			line.push(path.getPointAt(i/steps).addScaledVector(frames.normals[i]!,0.0021*Math.cos(a))
				.addScaledVector(frames.binormals[i]!,0.0021*Math.sin(a)));
		}
		return new T.TubeGeometry(new T.CatmullRomCurve3(line,true),steps,0.006,6,true);
	});
	const cord=mergeGeometries(strands);
	for(const strand of strands) strand.dispose();
	return cord;
}

// A continuous padded shell, with a gently scrolled crest and staggered
// button depressions. Work in normalized coordinates for both chair widths.
export function buttonedBack(columns:number) {
	const shell=new T.SphereGeometry(0.5,columns*12,40);
	const points=shell.getAttribute('position');
	const rounded=(v:number)=>Math.sign(v)*Math.pow(2*Math.abs(v),0.57)*0.5;
	for(let i=0;i<points.count;i++) {
		const x=rounded(points.getX(i)),y=rounded(points.getY(i)),z=rounded(points.getZ(i));
		let pull=0;
		for(let row=-1;row<=1;row++) {
			const u=z*columns+0.5*Math.abs(row),v=(y-row*0.219)*4.5;
			pull+=Math.exp(-10*((u-Math.round(u))**2+v*v));
		}
		const wing=4*z*z,roll=0.098*Math.exp(-110*(y-0.36)**2);
		points.setXYZ(i,x*(1-0.27*pull+roll)+0.32*wing-0.21*y,
			y+0.044*Math.cos(6.28*z)*(0.5+y),z);
	}
	shell.computeVertexNormals();
	return shell;
}


// A small-scale worsted twill cut along the furniture axes. Measuring the
// repeat in metres keeps the weave aligned across separate upholstery panels.
export function drawingRoomWorsted() {
	const cloth=new T.MeshPhysicalMaterial({roughness:.86,sheen:.45,sheenColor:0xddd6be,sheenRoughness:.75});
	const varyings='varying vec3 clothMetres; varying vec3 clothPanel;\n';
	cloth.onBeforeCompile=shader=>{
		shader.vertexShader=varyings+shader.vertexShader.replace('#include <begin_vertex>',`
			#include <begin_vertex>
			clothPanel=position;
			clothMetres=position*vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
		`);
		shader.fragmentShader=varyings+shader.fragmentShader.replace('#include <color_fragment>',`
			#include <color_fragment>
			vec3 axis=pow(abs(normalize(cross(dFdx(clothMetres),dFdy(clothMetres)))),vec3(4.));
			axis/=max(dot(axis,vec3(1.)),.00001);
			vec3 twill=vec3(clothMetres.z+clothMetres.y*.5,clothMetres.x+clothMetres.z*.5,clothMetres.x+clothMetres.y*.5)*440.;
			vec3 threads=sin(twill*6.283)*(1.-smoothstep(vec3(.12),vec3(.5),fwidth(twill)));
			float welt=1.-smoothstep(.006,.018,abs(abs(clothPanel.y)-.39));
			diffuseColor.rgb*=1.+.13*dot(axis,threads)-.16*welt;
		`);
	};
	return cloth;
}


// An original rose trellis worked on unbleached linen. The repeat follows
// the warp; alternating sprays meet continuously across the three fields.
export function roseHanging() {
	const canvas=document.createElement('canvas');
	canvas.width=960;
	canvas.height=632;
	const c=canvas.getContext('2d');
	if(!c) return null;
	c.fillStyle='#c8bc98';
	c.fillRect(0,0,960,632);
	c.strokeStyle='#48594a';
	for(const inset of [13,21,39]) {
		c.lineWidth=inset===21 ? 6 : 2;
		c.strokeRect(inset,inset,960-2*inset,632-2*inset);
	}
	c.save();
	c.beginPath();
	c.rect(44,44,872,544);
	c.clip();
	for(let row=-1;row<5;row++) for(let col=-1;col<7;col++) {
		c.save();
		c.translate(50+col*161+(row%2)*80.5,31+row*147);
		c.scale((row+col)%2 ? -1 : 1,1);
		c.strokeStyle='#52664f';
		c.lineWidth=4;
		c.beginPath(); c.moveTo(76,147); c.bezierCurveTo(21,111,-20,71,0,3); c.stroke();
		for(let i=0;i<6;i++) {
			const right=i%2===0;
			c.save();
			c.translate(.0055*(i*17)**2-5,26+i*17);
			c.rotate(right ? -.72 : -2.05);
			c.fillStyle=right ? '#52654d' : '#748166';
			c.beginPath(); c.moveTo(0,0); c.quadraticCurveTo(12,-15,39,0); c.quadraticCurveTo(18,11,0,0); c.fill();
			c.restore();
		}
		for(let k=0;k<5;k++) {
			c.rotate(2*Math.PI/5);
			c.fillStyle=k%2 ? '#9e6357' : '#ac7462';
			c.beginPath(); c.ellipse(0,-9,9,12,0,0,Math.PI*2); c.fill();
		}
		c.fillStyle='#bfa256';
		c.beginPath(); c.arc(0,0,5,0,Math.PI*2); c.fill();
		c.restore();
	}
	c.restore();
	c.fillStyle='rgba(62,48,29,.09)';
	for(let x=0;x<960;x+=3) c.fillRect(x,0,1,632);
	for(let y=0;y<632;y+=4) c.fillRect(0,y,960,1);
	const map=new T.CanvasTexture(canvas);
	map.colorSpace=T.SRGBColorSpace;
	map.anisotropy=4;
	return map;
}
