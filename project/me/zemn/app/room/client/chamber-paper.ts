import type { SceneWorkshop } from './scene-workshop.js';
import { firstFloor, houseOrigin, storey, surveyGLSL } from './country-house-plan.js';
import type * as T from 'three';

// Original block-print repeats. Standen's North Bedroom and dressing room
// informed the scale of the sprigs. The rose ink and green ground come from
// the paper fragments preserved at Glasgow's Tenement House.
const papers = [
	{ ground:'#b9b7a0', stem:'#717e67', leaf:'#89937b', light:'#d6cdb1', flower:'#aa8074' },
	{ ground:'#a7b8b5', stem:'#667e80', leaf:'#829895', light:'#d7d3bf', flower:'#b9a885' },
	{ ground:'#e2d1af', stem:'#a69b71', leaf:'#b6b38c', light:'#f1dfbe', flower:'#bf9478' },
	{ ground:'#78867c', stem:'#52675c', leaf:'#677b69', light:'#a8aa87', flower:'#ae827f' },
] as const;

export function chamberPaper(surface:SceneWorkshop['surface']) {
	const size=256, gutter=8, cell=size+2*gutter;
	return surface(2*cell,2*cell,ctx=>{
		papers.forEach((ink,index)=>{
			ctx.save();
			ctx.translate(index%2*cell,Math.floor(index/2)*cell);
			ctx.fillStyle=ink.ground;
			ctx.fillRect(0,0,cell,cell);
			ctx.beginPath();ctx.rect(0,0,cell,cell);ctx.clip();
			ctx.translate(gutter,gutter);
			function leaf(x:number,y:number,angle:number,length:number,width:number) {
				ctx.save();ctx.translate(x,y);ctx.rotate(angle);
				ctx.fillStyle=ink.leaf;ctx.strokeStyle=ink.stem;ctx.lineWidth=1.15;
				ctx.beginPath();ctx.moveTo(0,0);
				ctx.bezierCurveTo(-width,-length*.34,-width*.65,-length*.77,1,-length);
				ctx.bezierCurveTo(width*.36,-length*.75,width,-length*.22,0,0);
				ctx.fill();ctx.stroke();
				ctx.beginPath();ctx.moveTo(0,0);ctx.quadraticCurveTo(-2,-length*.44,1,-length*.85);ctx.stroke();
				ctx.restore();
			}
			function bloom(x:number,y:number,r:number) {
				ctx.save();ctx.translate(x,y);
				for(let i=0;i<5;i++) {
					ctx.rotate(Math.PI*2/5);
					ctx.beginPath();ctx.moveTo(0,0);
					ctx.bezierCurveTo(-r,-r*.6,-r*.62,-r*1.8,0,-r*1.45);
					ctx.bezierCurveTo(r*.85,-r*1.6,r*.65,-r*.42,0,0);
					ctx.fillStyle=i%2 ? ink.light : ink.flower;ctx.fill();
					ctx.lineWidth=.9;ctx.strokeStyle=ink.stem;ctx.stroke();
				}
				ctx.beginPath();ctx.arc(0,0,r*.31,0,2*Math.PI);ctx.fillStyle=ink.stem;ctx.fill();ctx.restore();
			}
			// Willow stems meet across the top and bottom of the block. The
			// leaves turn with the stem; the smaller shoots fill its hollows.
			if(index===1) for(let stem=-2;stem<=3;stem++) {
				const stemX=(y:number)=>stem*128+40*Math.sin(y*Math.PI/128+stem*Math.PI);
				ctx.strokeStyle=ink.stem;ctx.lineWidth=2.7;ctx.beginPath();
				for(let y=-32;y<=288;y+=2) {
					if(y===-32) ctx.moveTo(stemX(y),y); else ctx.lineTo(stemX(y),y);
				}
				ctx.stroke();
				for(let y=-24;y<=280;y+=16) {
					const side=((y+24)/16)%2 ? -1 : 1;
					leaf(stemX(y),y,side*(.65+.36*Math.cos(y*Math.PI/128)),32+8*Math.sin(y*Math.PI/128),7);
				}
			}
			// A low nursery border follows a hare through a hedgerow. The
			// child's eye meets it just above the chair rail.
			else if(index===2) {
				ctx.fillStyle=ink.leaf;
				ctx.beginPath();ctx.moveTo(-8,192);
				for(let x=-8;x<=264;x+=2) ctx.lineTo(x,173+17*Math.cos(x*Math.PI/128));
				ctx.lineTo(264,264);ctx.lineTo(-8,264);ctx.fill();
				for(const [x,y] of [[22,185],[38,180],[199,173],[214,182]] as const) {
					leaf(x,y,-.42,36,6);leaf(x+2,y,.42,23,5);
					bloom(x-9,y-32,3);
				}
				ctx.fillStyle=ink.stem;
				ctx.beginPath();ctx.moveTo(89,165);
				ctx.bezierCurveTo(75,138,105,115,130,131);
				ctx.quadraticCurveTo(144,133,152,114);
				ctx.quadraticCurveTo(143,103,143,81);
				ctx.quadraticCurveTo(152,84,157,105);
				ctx.quadraticCurveTo(157,83,166,78);
				ctx.quadraticCurveTo(168,97,163,107);
				ctx.quadraticCurveTo(185,119,166,122);
				ctx.quadraticCurveTo(153,124,147,146);
				ctx.quadraticCurveTo(146,153,166,158);
				ctx.lineTo(171,163);ctx.quadraticCurveTo(151,163,135,154);
				ctx.quadraticCurveTo(113,167,98,159);
				ctx.quadraticCurveTo(85,175,64,177);ctx.lineTo(61,174);ctx.closePath();ctx.fill();
				ctx.fillStyle=ink.light;ctx.beginPath();ctx.arc(166,114,1.6,0,Math.PI*2);ctx.fill();
				for(const y of [14,21,224,237]) {ctx.fillStyle=ink.stem;ctx.fillRect(-8,y,272,y===237?4:2);}
			}
			// Paired rose standards, with fine vertical rules like those on a
			// printed roll. The staggered wreaths bridge adjacent stripes.
			else if(index===3) {
				for(let i=-1;i<=2;i++) {
					const x=i*128;
					for(const dx of [-6,6]) {ctx.fillStyle=ink.leaf;ctx.fillRect(x+dx,-8,1.4,272);}
					for(let j=-1;j<=2;j++) {
						const y=j*256+(i%2)*128;
						ctx.strokeStyle=ink.stem;ctx.lineWidth=2;
						ctx.beginPath();ctx.ellipse(x,y,31,54,.18,0,Math.PI*2);ctx.stroke();
						for(const side of [-1,1]) {
							leaf(x+side*27,y+20,side*.75,23,8);
							leaf(x+side*23,y-29,-side*.65,26,7);
						}
						ctx.save();ctx.translate(x,y-47);
						for(let layer=3;layer>0;layer--) {
							ctx.rotate(.78);ctx.fillStyle=layer%2 ? ink.flower : ink.light;
							ctx.beginPath();
							for(let petal=0;petal<=5;petal++) {
								const t=petal*Math.PI*2/5,r=layer*5;
								ctx.lineTo(r*Math.cos(t),r*Math.sin(t));
							}
							ctx.closePath();ctx.fill();ctx.stroke();
						}
						ctx.restore();
					}
				}
			}
			else for(let row=-2;row<=3;row++) for(let col=-1;col<=2;col++) {
				ctx.save();ctx.translate(col*size+(row%2)*128,row*128);
				ctx.scale(row%2 ? -1 : 1,1);
				ctx.strokeStyle=ink.stem;ctx.lineWidth=2.4;ctx.beginPath();
				ctx.moveTo(-42,72);ctx.bezierCurveTo(-61,32,24,2,9,-48);ctx.stroke();
				for(const [x,y,a,l,w] of [[-43,61,-1,39,12],[-39,46,.95,44,14],[-23,28,-.68,43,11],
					[-5,9,1.1,36,10],[9,-11,-.68,30,10],[12,-31,.81,23,8]] as const)
					leaf(x,y,a,l,w);
				bloom(9,-49,11);
				ctx.restore();
			}
			ctx.restore();
		});
	},2).texture;
}

// Select the finish on the occupied side of the wall. In particular a shared
// partition must present different decorations to the bedroom and the landing.
const designs:Record<string,readonly [number,number]>={
	'Guest room':[0,.48], 'Dressing room':[0,.31], 'East bedroom':[1,.46],
	Nursery:[2,.36], Landing:[3,.44], 'Stair gallery':[3,.44], 'Book passage':[3,.44],
};

const regions=firstFloor.rooms.flatMap(([name,w,s,e,n])=>{
	const design=designs[name];
	return design ? [`if(all(greaterThan(p,vec2(${w.toFixed(4)},${s.toFixed(4)}))) &&
			all(lessThan(p,vec2(${e.toFixed(4)},${n.toFixed(4)})))) return vec3(${design[0]%2}.0,${1-Math.floor(design[0]/2)}.0,${design[1]});`] : [];
}).join('\n');

export function hangChamberPaper(material:T.MeshStandardMaterial, paper:T.Texture, room?:string) {
	if(room && !designs[room]) return;
	material.userData.swatch='paper';
	material.userData.finish='plaster';
	const previous=material.onBeforeCompile.bind(material), key=material.customProgramCacheKey();
	material.customProgramCacheKey=()=>key+'-chamber-paper';
	material.onBeforeCompile=(shader,renderer)=>{
		previous(shader,renderer);
		shader.uniforms.chamberPrint={value:paper};
		shader.fragmentShader=`uniform sampler2D chamberPrint;
			vec3 chamberDesign(vec2 p){${regions} return vec3(0.);}\n`+shader.fragmentShader.replace('#include <color_fragment>',`
			#include <color_fragment>
			{
			vec3 wp=cameraPosition-vViewPosition*mat3(viewMatrix);
			vec3 site=${surveyGLSL('wp')};
			vec3 face=normalize(cross(dFdx(wp),dFdy(wp)));
			float h=site.y-${storey};
			if(abs(face.y)<.08 && h>.01 && h<3.00) {
				vec2 plan=vec2(site.z-(${houseOrigin.z}),site.x-(${houseOrigin.x}));
				vec3 design=chamberDesign(plan+vec2(-face.x,face.z)*.015);
				if(design.z>0.) {
					vec2 uv=vec2(wp.x+wp.z,h)/design.z;
					bool nursery=design.x==0. && design.y==0.;
					if(nursery) uv=vec2((wp.x+wp.z)/.42,(h-.96)/.19);
					vec2 tile=(design.xy+(vec2(8.)+fract(uv)*256.)/272.)*.5;
					vec3 printed=textureGrad(chamberPrint,tile,dFdx(uv)*128./272.,dFdy(uv)*128./272.).rgb;
					float dado=design.y==0. && design.x==1. ? .90 : .0;
					vec3 paint= h<dado ? vec3(.105,.15,.12) : printed;
					if(nursery && (h<.96 || h>1.15)) {
						float stripe=cos(6.283185*(wp.x+wp.z)/.065);
						paint=vec3(.72,.62,.43)*(.97+.03*stripe);
					}
					if(h>2.47) paint=vec3(.64,.59,.48);
					diffuseColor.rgb=paint*(.95+.10*gritNoise(wp*36.));
				}
			}
			}`);
	};
}
