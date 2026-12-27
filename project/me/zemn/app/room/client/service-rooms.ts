import { soapBar, soapDish } from './soap-dish.js';
import { hingePanel } from './house-door.js';
import { caseDrawer } from './case-drawer.js';
import { backStairLight, dressingMirrorInset, mirrorLamps, dresserCentre, dresserLights } from './house-lighting.js';
import { backStair } from './country-house-plan.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Shape, ExtrudeGeometry, CanvasTexture, MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, SphereGeometry, LatheGeometry, TorusGeometry, Vector2, Vector3, type Group, type BufferGeometry } from 'three';

// Shelf stock shares a single small printed-label sheet and draw material.
export function pantryLabels() {
	const names=['DAMSON','CURRANT','MARMALADE','VINEGAR'];
	const paper=new MeshStandardMaterial({color:0xfff3d6,roughness:0.9});
	const faces=names.map((_,index)=>{
		const face=new PlaneGeometry(1,1).rotateY(Math.PI);
		const uv=face.getAttribute('uv');
		for(let i=0;i<uv.count;i++) uv.setX(i,(index+uv.getX(i))/names.length);
		return face;
	});
	function paint() {
		if(paper.map) return;
		const canvas=document.createElement('canvas');
		canvas.width=512; canvas.height=64;
		const ctx=canvas.getContext('2d');
		if(!ctx) return;
		ctx.fillStyle='#ece2c5'; ctx.fillRect(0,0,512,64);
		ctx.textAlign='center'; ctx.fillStyle=ctx.strokeStyle='#593e2e';
		for(const [index,name] of names.entries()) {
			const x=index*128;
			ctx.strokeRect(x+3,3,122,58);
			ctx.font='bold 19px Georgia, serif'; ctx.fillText(name,x+64,33,113);
			ctx.font='12px Georgia, serif'; ctx.fillText(index===3?'MALT':'PRESERVE',x+64,51);
		}
		paper.map=new CanvasTexture(canvas);
		paper.map.colorSpace=SRGBColorSpace;
		paper.needsUpdate=true;
	}
	return {faces,paper,paint};
}

export type Finish=number | {surface:'fabric'|'timber'|'copper'|'bread'|'stone'|'weatheredStone'|'glaze'|'gilt'|'casting';colour:number};
export const wood=(colour:number):Finish=>({surface:'timber',colour});
export interface Workshop {
	footShadow(x:number,z:number,y:number,size:number):void;
	fitting(label:string,x:number,y:number,z:number,build:()=>void):Group;
	plate:BufferGeometry;
	cup:BufferGeometry;
	pad:BufferGeometry;
	fan:BufferGeometry;
	billet:BufferGeometry;
	rim:BufferGeometry;
	against(x:number,z:number,yaw:number,build:()=>void):void;
	part(colour:Finish,x:number,y:number,z:number,width:number,height:number,depth:number,
		shape?:BufferGeometry,yaw?:number,tilt?:number,pitch?:number):void;
	table(x:number,z:number,width:number,depth:number):void;
	press(x:number,z:number,width:number,height:number,side:number):void;
	seat(x:number,z:number,side:number,colour:number):void;
	flowers(x:number,z:number,height?:number):void;
	turned:BufferGeometry;
	oval:BufferGeometry;
	mirror(x:number,y:number,z:number):void;
	towel:BufferGeometry;
	labels:BufferGeometry[];
	coat:BufferGeometry;
	sleeve:BufferGeometry;
	contact:BufferGeometry;
	penumbra:BufferGeometry;
	globe:BufferGeometry;
}

const mahogany=wood(0x572e1d), oak=wood(0x99623c), pine=wood(0xc09661), enamel:Finish={surface:'glaze',colour:0xf4ecd3};
const iron=0x252626, brass:Finish={surface:'copper',colour:0xcca359}, green=0x254839, blue=0x294960, copper:Finish={surface:'copper',colour:0xbb673a};
const quarter=Math.PI/2;

export function fitServiceRoom(name:string,width:number,depth:number,
	{footShadow,fitting,plate,cup,part,table,press,seat,flowers,turned,oval,against,mirror,towel,globe,labels,coat,sleeve,contact,penumbra,fan,pad,billet,rim}:Workshop) {
	function bench(x:number,z:number,length:number) {
		for(const edge of [-1,1]) {
			part(mahogany,x+edge*(length/2-0.08),0.21,z,0.077,0.42,0.38);
			part(oak,x,0.44,z+edge*0.108,length,0.06,0.21);
		}
		part(oak,x,0.16,z,length-0.12,0.076,0.06);
	}
	function pegs(x:number,z:number,count:number) {
		part(mahogany,x,1.68,z,count*0.26,0.13,0.05);
		for(let j=0;j<count;j++) {
			const u=x+(j-(count-1)/2)*0.26;
			part(brass,u,1.69,z-0.08,0.024,0.024,0.15,turned,0,0,1.84);
			part(brass,u,1.72,z-0.15,0.044,0.044,0.044,oval);
			if(j===2 || j===10) {
				const wool=j===2 ? 0x493d2e : green;
				const drop=j===2 ? 0.97 : 1.11;
				const lean=j===2 ? -0.085 : 0.052;
				// A stitched collar loop passes over the brass hook.
				part(0x644731,u,1.689,z-0.146,0.070,0.071,0.105,rim,0,0,quarter);
				part(wool,u-lean*drop/2,1.65-drop/2,z-0.118,0.346,drop,0.127,coat,0,lean);
				for(const side of [-1,1]) {
					const length=0.45+0.064*side;
					part(wool,u+side*0.080,1.47-length/2,z-0.108,0.084,length,0.064,sleeve,
						0.1*side,-side*0.17+lean,0.042);
				}
			} else if(j===6 || (count<6 && j===0)) {
				// A felt hat hangs by its inner sweatband, brim toward the wall.
				const angle=1.14;
				part(0x614b36,u,1.625,z-0.14,0.325,0.018,0.298,turned,0.16,0.12,angle);
				part(0x604932,u,1.606,z-0.194,0.196,0.106,0.173,oval,0.16,0.12,angle);
				part(0x392e27,u,1.617,z-0.169,0.196,0.023,0.172,turned,0.16,0.12,angle);
			}
		}
	}
	function stand(x:number,z:number) {
		part(iron,x,0.05,z,0.4,0.1,0.4,turned);
		for(const y of [0.13,0.44]) part(brass,x,y,z,0.344,0.043,0.344,turned);
		part(green,x,0.275,z,0.333,0.36,0.333,turned);
		for(const side of [-1,1]) {
			const u=x+0.1*side;
			part(oak,u,0.77,z,0.031,0.71,0.031,turned,0,0.088*side);
			part(brass,u+0.033*side,1.127,z,0.058,0.06,0.058,oval);
			part(side===1 ? blue : iron,u,0.66,z,0.093,0.49,0.099,oval,0,0.088*side);
		}
	}
	// Scrubbed deal top and square braced legs. Heights match the
	// fireclay sink and the removable dish rack sitting on the benches.
	function workBench(x:number,z:number,width:number,depth:number) {
		const paint=0x83948a;
		const boards=Math.max(3,Math.round(depth/0.143));
		for(let i=0;i<boards;i++)
			part(wood(i%2 ? 0xba9e78 : 0xc1a582),x,0.732,z+depth*((i+0.5)/boards-0.5),width,0.055,depth/boards-0.001);
		for(const side of [-1,1]) {
			const v=z+side*(depth/2-0.073),u=x+side*(width/2-0.085);
			part(paint,x,0.641,v,width-0.12,0.128,0.056);
			part(paint,u,0.641,z,0.061,0.128,depth-0.11);
			part(paint,u,0.192,z,0.06,0.095,depth-0.102);
			for(const end of [-1,1]) {
				const foot=x+end*(width/2-0.085);
				footShadow(foot,v,0.009,0.217);
				part(paint,foot,0.3525,v,0.092,0.705,0.092);
				part(wood(0x7a6247),foot,0.028,v,0.093,0.056,0.093);
				part(iron,foot,0.646,v+0.047*side,0.011,0.011,0.004,oval);
			}
		}
		part(paint,x,0.19,z,width-0.17,0.086,0.066);
	}
	function placeSoap(x:number,y:number,z:number) {
		part(enamel,x,y,z,1,1,1,soapDish);
		part(0xe2bf83,x,y,z,1,1,1,soapBar,.12);
	}
	function basin(x:number,z:number) {
		if(name==='Scullery') workBench(x,z,1.03,0.64);
		else table(x,z,1.03,0.64);
		const lip=new RoundedBoxGeometry(0.92,0.156,0.066,2,0.016);
		const cheek=new RoundedBoxGeometry(0.068,0.156,0.482,2,0.016);
		part(enamel,x,0.785,z,0.914,0.05,0.554);
		part(brass,x,0.813,z+0.106,0.079,0.007,0.079,turned);
		part(iron,x,0.817,z+0.106,0.053,0.003,0.053,turned);
		for(let i=-1;i<=1;i++) part(brass,x+0.014*i,0.819,z+0.106,0.004,0.002,0.043);
		for(const side of [-1,1]) {
			part(enamel,x+0.425*side,0.87,z,1,1,1,cheek);
			part(enamel,x,0.87,z+0.247*side,1,1,1,lip);
			const u=x+0.23*side;
			const tap=fitting('Basin tap',u,1.15,z+0.269,()=>{
				part(brass,u,0.57,z+0.269,0.03,1.14,0.03,turned);
				part(brass,u,1.118,z+0.19,0.03,0.17,0.03,turned,0,0,quarter);
				part(brass,u,1.088,z+0.11,0.035,0.087,0.035,turned);
				for(const h of [0.94,1.036,1.119]) part(brass,u,h,z+0.269,0.061,0.035,0.061,oval);
				part(brass,u,1.047,z+0.11,0.045,0.021,0.045,turned);
			});
			const valve=fitting('Porcelain lever',u,1.15,z+0.269,()=>{
				part(enamel,u,1.15,z+0.269,0.112,0.022,0.024,oval);
			});
			const stream=fitting('Running water',u,0.81,z+0.11,()=>{
				part(0xafcfdb,u,0.927,z+0.11,0.012,0.234,0.012,turned);
				part(0xc6e0e1,u,0.815,z+0.11,0.072,0.01,0.071,oval);
			});
			stream.visible=false;
			tap.userData.outlet=valve.userData.outlet={valve,stream,span:Math.sqrt(.914*.554),fall:.234};

		}
		part(iron,x,0.37,z,0.06,0.74,0.06,turned);
	}
	function lookingGlass(x:number,z:number) {
		part(mahogany,x,1.56,z,0.74,0.87,0.065);
		part(brass,x,1.56,z-0.04,0.68,0.81,0.025);
		mirror(x,1.56,z-0.059);
		for(const lamp of mirrorLamps) {
			part(brass,x+lamp.x,lamp.y,z-0.12,0.032,0.16,0.032,turned,0,0,quarter);
			part(0xf4ecd3,x+lamp.x,lamp.y,z+lamp.z,0.105,0.15,0.105,globe);
		}
	}
	function rack(x:number,z:number,length:number,contents:'china'|'preserves'|'linen'|'boxes') {
		const jug=contents==='china' ? new LatheGeometry([
			[0,0],[0.058,0],[0.061,0.008],[0.057,0.014],[0.079,0.031],[0.099,0.073],[0.108,0.131],
			[0.104,0.17],[0.093,0.199],[0.069,0.228],[0.060,0.247],[0.062,0.27],[0.068,0.278],
			[0.068,0.283],[0.061,0.284],[0.055,0.272],[0.052,0.247],[0.060,0.231],[0,0.211],
		].map(([r,h])=>new Vector2(r,h)),40) : undefined;
		part(0xffffff,x,0.008,z,length*1.04,0.65,1,penumbra,0,0,-quarter);
		for(const edge of [-1,1]) {
			const foot=x+edge*length/2;
			part(mahogany,foot,1,z,0.058,2,0.45);
			part(0xffffff,foot,0.009,z,0.211,0.64,1,contact,0,0,-quarter);
		}
		for(let row=0;row<5;row++) {
			const y=0.23+0.41*row;
			part(oak,x,y-0.026,z,length,0.052,0.46);
			if(contents==='china') {
				part(mahogany,x,y-0.057,z+0.201,length,0.029,0.048);
				part(0xffffff,x,y-0.093,z-0.205,length*1.02,0.294,1,contact);
				for(const side of [-1,1])
					// Corner braces tie the shelf underside to the rear of each upright.
					part(oak,x+side*(length/2-0.099),y-0.149,z-0.195,0.051,0.287,0.051,undefined,0,-side*0.73);
			}
			const count=Math.floor(length/(contents==='preserves' ? 0.23 : 0.51));
			for(let i=0;i<count;i++) {
				const u=x+length*((i+0.5)/count-0.5)+0.013*Math.sin(7*i+row);
				if(contents!=='china' && (row*7+i*3+Math.round(length*10))%11<2) continue;
				if(contents==='preserves' && ((row===0 || row===4 && i>3) && i%3===1 || row===1 && i%4===2)) continue;
				const spread=contents==='preserves' ? 0.281 : 0.557;
				part(0xffffff,u,y+0.002,z,spread,0.416,1,contact,0,0,-quarter);
				if(contents==='boxes' && (row+i)%4===0) {
					for(const side of [-1,1]) {
						part(green,u+side*0.1,y+0.14,z,0.145,0.28,0.145,turned);
						part(pine,u+side*0.1,y+0.287,z,0.135,0.02,0.135,turned);
					}
					continue;
				}
				if(contents==='china' && row===2 && i>=Math.floor(count/2)) {
					for(const side of [-1,1]) {
						const dx=u+side*0.094;
						part(0xffffff,dx,y+0.004,z,0.128,0.106,0.128,cup);
						part(enamel,dx,y+0.059,z+0.066,0.064,0.164,0.079,rim,quarter,0,quarter);
					}
				} else if(contents==='china' && row===0 && i%3===0) {
					part(0xffffff,u,y+0.003,z,0.367,0.091,0.284,plate);
					part(enamel,u,y+0.085,z,0.315,0.122,0.24,oval);
					part(brass,u,y+0.149,z,0.051,0.045,0.048,oval);
				} else if(jug && row===3 && i<Math.min(3,count)) {
					const scale=1-i*0.09,turn=0.19+i*0.34;
					const slip:Finish={surface:'glaze',colour:[0x365776,0x416582,0x54738a][i]!};
					part(slip,u,y,z,scale,scale,scale,jug);
					part(slip,u+Math.cos(turn)*0.106*scale,y+0.164*scale,z+Math.sin(turn)*0.106*scale,
						0.117*scale,0.145*scale,0.136*scale,rim,turn,0,quarter);
					part(enamel,u,y+0.255*scale,z,0.124*scale,0.011,0.124*scale,turned);
				} else if(contents==='china') {
					const size=0.236+0.027*((row*3+i)%4);
					for(let j=0;j<2+(row+i%3)%5;j++) {
						part(0xffffff,u+0.005*Math.sin(j*5),y+0.018*j,z+0.004*Math.cos(j*3),size,0.036,size,plate);
					}
				} else if(contents==='preserves') {
					if(row===0 || row===4 && i>3) {
						const h=row===0 ? 0.255 : 0.14;
						part({surface:'glaze',colour:0xb2946f},u,y+h/2,z,0.178,h,0.178,turned);
						part(enamel,u,y+h,z,0.181,0.029,0.181,turned);
						part(0xb7a285,u,y+h+0.029,z,0.051,0.043,0.051,oval);
					} else if(row===1) {
						part(green,u,y+0.104,z,0.104,0.208,0.104,turned);
						part(green,u,y+0.201,z,0.105,0.069,0.105,oval);
						part(green,u,y+0.249,z,0.045,0.07,0.045,turned);
						part(pine,u,y+0.292,z,0.036,0.024,0.036,turned);
						part(0xffffff,u,y+0.098,z-0.053,0.072,0.039,1,labels[3]);
					} else {
						const fruit=row===3 ? 2 : i<count/2 ? 0 : 1;
						const h=0.125+0.028*((i+row)%3),d=0.14+0.01*(i%2);
						part({surface:'glaze',colour:[0x502f39,0x792e30,0xad6626][fruit]!},u,y+h/2,z,d,h,d,turned);
						part(0xbba67f,u,y+h,z,d+0.021,0.031,d+0.021,oval);
						part(0x755c3a,u,y+h-0.013,z,d+0.008,0.008,d+0.008,turned);
						part(0xffffff,u,y+h*0.49,z-d/2-0.001,0.083,0.043,1,labels[fruit]);
					}
				} else if(contents==='linen') {
					const pile=3+(i+row)%3,thickness=0.044+0.006*(row%3);
					for(let j=0;j<pile;j++) {
						const turn=i*3.9+row*2.3+j*4.7;
						part(j%3===1 ? 0xc4bba8 : 0xd0c8b7,u+0.018*Math.sin(turn),
							y+thickness*(j+.53),z+.014*Math.cos(turn),
							.434+.018*Math.cos(row+i),thickness,.397+.025*Math.cos(turn),towel,.058*Math.sin(turn));
					}
				} else {
					part(row%2 ? pine : wood(0x93683f),u,y+0.135,z,0.46,0.27,0.39);
					for(const edge of [-1,1]) part(oak,u+edge*0.18,y+0.135,z-0.2,0.045,0.27,0.022);
					part(iron,u,y+0.2,z-0.2,0.118,0.033,0.015);
				}
			}
		}
	}
	function range(x:number,z:number) {
		const cast:Finish={surface:'casting',colour:0x343331};
		part(0xffffff,x,0.014,z,2.88,1.58,1,contact,0,0,-quarter);
		part(cast,x,0.47,z+0.352,2.04,0.94,0.126);
		// The top, bottom and oven dividers butt against the back casting.
		for(const y of [0.089,0.838]) part(cast,x,y,z-0.063,2.04,0.176,0.704);
		for(const side of [-0.975,-0.325,0.325,0.975]) part(cast,x+side,0.4635,z-0.063,0.09,0.573,0.704);
		part({surface:'casting',colour:0x514a43},x,0.918,z-0.025,2.091,0.046,0.891);
		part(brass,x,0.814,z-0.566,0.031,2.15,0.031,turned,0,quarter);
		for(const side of [-1,1]) part(brass,x+0.913*side,0.81,z-0.513,0.034,0.034,0.154);
		part(green,x,1.19,z+0.35,2.05,0.5,0.12);
		part(brass,x,1.45,z+0.35,2.1,0.055,0.15);
		part(cast,x,1.91,z+0.3,0.24,1.94,0.24,turned);
		part(cast,x,2.84,z+0.49,0.24,0.42,0.24,turned,0,0,quarter);
		const casting=new RoundedBoxGeometry(0.545,0.57,0.05,2,0.023);
		const stove:Finish={surface:'glaze',colour:0x29463a};
		for(const offset of [-0.65,0,0.65]) {
			const u=x+offset;
			// Removable concentric fire rings seat in the hotplate.
			for(const r of [0.128,0.178]) {
				const seam=new TorusGeometry(r,0.0024,5,48);
				part(0x272421,u,0.967,z-0.08,1,1,1,seam,0,0,quarter);
			}
			for(const side of [-1,1])
				part(cast,u+side*0.226,0.918,z-0.432,0.026,0.026,0.016,oval);
			for(const sign of [-1,1]) {
				part(brass,u+sign*0.272,0.48,z-0.42,0.036,0.61,0.042);
				part(brass,u,0.48+sign*0.289,z-0.42,0.514,0.032,0.042);
			}
			for(let i=-6;i<=6;i++) part(cast,u+0.042*i,0.39,z-0.05,0.014,0.014,0.65);
			for(const end of [-0.38,0.27]) part(cast,u,0.39,z+end,0.56,0.022,0.022);
			const door=fitting('Range door',u-0.264,0.48,z-0.482,()=>{
				part(offset===0 ? cast : stove,u,0.48,z-0.456,1,1,1,casting);
				part(cast,u,0.451,z-0.485,0.444,0.31,0.019);
				part(offset===0 ? cast : stove,u,0.451,z-0.492,0.411,0.271,0.028);
				for(const side of [-1,1]) {
					part(brass,u-0.264,0.477+side*0.185,z-0.482,0.039,0.109,0.039,turned);
					part(brass,u+side*0.119,0.658,z-0.511,0.032,0.031,0.072);
				}
				part(enamel,u,0.658,z-0.545,0.031,0.251,0.031,turned,0,quarter);
				part(brass,u,0.463,z-0.509,0.158,0.09,0.022,oval);
				for(let vent=-3;vent<=3;vent++) part(cast,u+vent*0.041,0.362,z-0.508,0.019,0.044,0.01,oval);
			});
			hingePanel(door,-1.52,{width:.545,mass:7200*.545*.57*.006,pivotHeight:0,material:'iron'});
			part(cast,u,0.101,z-0.433,0.578,0.112,0.062);
			part(brass,u,0.105,z-0.472,0.143,0.019,0.039);
			part({surface:'casting',colour:0x474440},x+offset,0.953,z-0.08,0.44,0.026,0.44,turned);
		}
		for(const side of [-1,1]) part(brass,x-0.65+side*0.19,1.14,z-0.08,0.095,0.03,0.053);
		part(0xe59159,x-0.65,1.18,z-0.08,0.36,0.36,0.36,rim);
		part(copper,x-0.65,1.08,z-0.08,0.34,0.23,0.34,turned);
		part(cast,x-0.65,1.21,z-0.08,0.36,0.03,0.36,turned);
		part(brass,x-0.65,1.25,z-0.08,0.05,0.05,0.05,oval);
	}
	switch(name) {
		case 'Porch': {
			// A continuous barrel vault has one soffit between its stone ribs.
			const vault=new Shape(), sweep=0.575;
			for(const [radius,reverse] of [[4.224,false],[4.316,true]] as const) {
				for(let i=0;i<=32;i++) {
					const a=sweep*(2*(reverse ? 32-i : i)/32-1);
					const x=radius*Math.sin(a), y=radius*Math.cos(a);
					if(i===0 && !reverse) vault.moveTo(x,y); else vault.lineTo(x,y);
				}
			}
			vault.closePath();
			const plaster=new ExtrudeGeometry(vault,{depth:depth-0.19,bevelEnabled:false});
			part(enamel,width/2,-1.27,0.095,1,1,1,plaster);
			for(const side of [-1,1]) {
				for(let row=0;row<9;row++) {
					for(let j=0;j<4;j++) {
						const stone=[0xb79977,0xc8b392,0xbba988,0xd3b795][(row*7+j*3+j*row)%4]!;
						part(stone,width/2+side*(2.25+0.003*Math.sin(row*3+j)),0.13+0.26*row,
							0.135+(depth-0.27)*(j+0.5)/4,0.217,0.257,(depth-0.27)/4-0.004);
					}
				}
				part(enamel,width/2+side*2.25,2.33,depth/2,0.31,0.12,depth-0.19);
			}
			// Limestone flags surrounding a circular compass inset.
			for(let i=0;i<8;i++) for(let j=0;j<5;j++) {
				const tone=[0xa09076,0xb7a489,0x9d8b77,0xb09e86][(i*3+j*j)%4]!;
				part(tone,width/2+(i-3.5)*0.581,0.007,0.36+j*0.559,0.575,0.017,0.553);
			}
			part(0x655346,width/2,0.016,1.037,1.87,0.006,1.87,turned);
			part(0xc6b497,width/2,0.02,1.037,1.74,0.005,1.74,turned);
			for(let i=0;i<32;i++) {
				part(i%2 ? 0x574739 : 0xe2cca4,width/2,0.024,1.037,0.779,1,0.779,fan,i*Math.PI/16);
			}
			part(0x776451,width/2,0.024,1.037,0.287,0.006,0.287,turned);
			for(const z of [0.31,1.83]) for(let i=-12;i<=12;i++) {
				const a=i*0.046;
				part(i===0 ? 0xe1c89f : i%2 ? 0xb69a77 : 0xc4aa89,
					width/2+4.17*Math.sin(a),-1.27+4.17*Math.cos(a),z,
					0.189,i===0 ? 0.21 : 0.14,0.24,undefined,0,a);
			}
			// Both ledged oak leaves are folded back against the stone reveals.
			for(const side of [-1,1]) {
				const x=width/2+side*0.835;
				for(let i=0;i<5;i++) part(i%2 ? mahogany : wood(0x673921),x,1.209,depth-0.835-i*0.157,0.055,2.38,0.154);
				for(const y of [0.24,1.06,1.95,2.33]) part(oak,x+side*0.048,y,depth-1.15,0.049,0.093,0.79);
				for(const y of [0.38,1.65]) part(iron,x-side*0.04,y,depth-1.078,0.024,0.048,0.64);
				part(brass,x-side*0.082,1.07,depth-1.431,0.102,0.102,0.102,oval);
			}
			bench(0.87,depth-0.68,0.94);
			stand(width-0.65,depth-0.72);
			break;
		}
		case 'Cloakroom':
			stand(width-0.55,1.54);
			pegs(width/2,depth-0.38,5);
			bench(width/2,depth-0.62,1.45);
			break;
		case 'Boots': {
			against(width/2,depth-0.38,0,()=>{
				pegs(0,0,17);
				bench(0,-0.28,width-1.17);
				for(const offset of [-0.165,0.165]) for(const side of [-1,1]) {
					const x=offset+side*1.52;
					part(mahogany,x,0.071,-0.66,0.138,0.135,0.29,oval);
					part(mahogany,x,0.179,-0.55,0.134,0.34,0.14,turned);
					part(iron,x,0.35,-0.55,0.138,0.021,0.145,turned);
				}
			});
			break;
		}
		case 'Passage':
			// Servants' call bells sit high on the kitchen partition.
			part(mahogany,7,1.86,depth-0.11,2.24,0.62,0.07);
			for(let i=0;i<6;i++) {
				const x=6.12+i*0.35;
				part(brass,x,1.94,depth-0.21,0.16,0.16,0.16,oval);
				part(brass,x,1.88,depth-0.21,0.19,0.031,0.19,turned);
				part(enamel,x,1.68,depth-0.15,0.23,0.085,0.016);
				part(iron,x,2.48,depth-0.17,0.013,0.93,0.013);
			}
			break;
		case 'Kitchen':
			// Face east, with the flue returning into the kitchen stack.
			against(2,1.6,quarter,()=>range(0,0));
			// Iron rail by the range with a graduated ladle, slice and skimmer.
			// Washable tiled backing between the range and passage jamb.
			part(0x8e8274,3.454,1.268,0.102,1.82,1.21,0.027);
			for(let i=0;i<12;i++) for(let j=0;j<8;j++)
				part(j===7 || j===0 ? green : (i+j)%3 ? enamel : 0xded6ba,2.629+i*0.15,0.743+j*0.15,0.124,0.146,0.146,0.027);
			const hanger=new TorusGeometry(0.027,0.006,6,20);
			part(iron,3.571,1.74,0.237,0.026,1.38,0.026,turned,0,quarter);
			for(const x of [2.955,4.185]) part(iron,x,1.74,0.182,0.027,0.027,0.139);
			for(let i=0;i<5;i++) {
				const u=3.066+i*0.251,len=0.294+0.046*(i%3);
				part(0xffffff,u+0.027,1.63-len,0.14,0.256,0.263,1,contact);
				part(0xffffff,u+0.027,1.48,0.141,0.105,0.576,1,contact);
				part(brass,u,1.732,0.237,1,1.3,1,hanger,quarter);
				part(iron,u,1.7-len/2,0.243,0.022,len,0.023,turned);
				part(i%2 ? iron : copper,u,1.67-len,0.244,0.126,0.146,0.052,i%2 ? pad : oval);
				part(oak,u,1.61,0.243,0.036,0.143,0.036,turned);
				for(const y of [1.542,1.68]) part(brass,u,y,0.243,0.04,0.021,0.04,turned);
				if(!(i%2)) {
					part(brass,u,1.67-len,0.257,0.119,0.027,0.137,rim,0,0,quarter);
					part(0x713721,u,1.67-len,0.267,0.099,0.113,0.008,oval);
					part(copper,u,1.69-len,0.272,0.073,0.065,0.005,oval);
				}
				if(i%2) for(let k=-1;k<=1;k++) part(0x141211,u+k*0.025,1.67-len,0.27,0.009,0.074,0.004,oval);
			}
			// A rail of graduated copper pans clear of the scullery door.
			part(oak,0.128,1.89,4.59,0.1,0.143,2.18);
			const pans=[
				{z:3.77,r:0.181,depth:0.078,handle:0.27,finish:0xb27344},
				{z:4.21,r:0.148,depth:0.147,handle:0.205,finish:0x99603c},
				{z:4.81,r:0.168,depth:0.035,handle:0.116,finish:0x867465},
				{z:5.37,r:0.117,depth:0.104,handle:0.192,finish:0xaa754c},
			];
			for(const [i,pan] of pans.entries()) {
				const {z,r,depth:d,handle,finish}=pan;
				const top=1.89-handle,centre=top-r;
				part(0xffffff,0.099,centre-0.012,z+0.026,r*2.9,r*2.95,1,contact,-quarter);
				part(brass,0.213,1.89,z,0.11,0.024,0.025);
				part(iron,0.238,1.89-handle/2,z,0.026,handle,0.038);
				part(oak,0.238,1.87-handle/2,z,0.038,handle*0.6,0.041,turned);
				const form=new LatheGeometry([[0,0],[r*0.73,0],[r*0.85,0.006],[r*0.94,d*0.43],
					[r,d],[r*0.982,d+0.006],[r*0.952,d],[r*0.91,d*0.4],[r*0.75,0.009],[0,0.009]].map(([u,h])=>new Vector2(u,h)),40);
				part({surface:'copper',colour:finish},0.242+d,centre,z,1,1,1,form,0,-quarter);
				// Burnished centres and heat-darkened rims on the exposed bases.
				part({surface:'copper',colour:i===2 ? 0xa99a84 : 0x8f5536},0.244+d,centre,z,r*1.39,0.004,r*1.39,turned,0,quarter);
				if(i===2) part(iron,0.278+d,centre,z,0.058,0.082,0.088,oval);
				for(const side of [-1,1]) part(brass,0.25+d,top-0.012,z+side*0.021,0.011,0.013,0.012,oval);
			}
			workBench(2,depth-0.93,2.28,0.59);
			flowers(2,depth-0.93);
			// Stoneware utensil jar and wooden spoons beside the pastry bench.
			const prep=depth-0.93;
			part(enamel,1.124,0.878,prep,0.179,0.235,0.179,turned);
			part(blue,1.124,0.986,prep,0.187,0.016,0.187,turned);
			part(iron,1.124,0.996,prep,0.154,0.006,0.154,turned);
			for(let i=-1;i<=1;i++) {
				part(oak,1.124+i*0.046,1.068,prep,0.017,0.245,0.017,turned,0,i*0.241);
				part(pine,1.124+i*0.081,1.218,prep,0.063,0.104,0.019,oval,i*0.52,i*0.241);
			}
			part(pine,2.755,0.779,prep,0.75,0.038,0.419);
			part(iron,2.771,0.801,prep-0.142,0.253,0.005,0.045);
			part(mahogany,2.973,0.806,prep-0.142,0.156,0.017,0.034);
			for(let i=0;i<4;i++) {
				const at=2.515+i*0.136;
				part(i%2 ? green : 0x973720,at,0.861,prep+0.065,0.121,0.127,0.122,oval);
				part(oak,at,0.93,prep+0.065,0.008,0.039,0.008,turned,0,0.24);
			}
			// End-grain chopping block over a slatted pot shelf and drawer bank.
			for(let i=0;i<12;i++) part(wood(i%3 ? 0xae7541 : 0xb6804c),3.4325+i*0.285,0.689,3.15,0.284,0.142,1.07);
			for(const sign of [-1,1]) {
				for(const side of [-1,1]) {
					const u=5+sign*1.56,v=3.15+side*0.391;
					footShadow(u,v,0.009,0.335);
					part(oak,u,0.309,v,0.131,0.618,0.131);
					part(mahogany,u,0.035,v,0.154,0.07,0.154);
				}
				for(const dx of [-1,0,1])
					caseDrawer({part,fitting,oval},'Kitchen drawer',5+dx,0.515,3.15+sign*0.438,0.908,0.167,0.389,sign);
				for(const dx of [-1.5,-0.5,0.5,1.5])
					part(mahogany,5+dx,0.515,3.15+sign*0.379,0.035,0.204,0.097);
			}
			for(let j=0;j<7;j++) part(oak,5,0.139,2.796+j*0.118,3.1,0.051,0.108);
			part(iron,6.02,0.77,3.15,0.048,0.014,0.36);
			part(oak,6.02,0.78,2.92,0.05,0.036,0.155);
			part(0xffffff,3.83,0.762,3.14,0.736,0.736,1,contact,0,0,-quarter);
			// Spun copper with a rolled lip, a tinned well and a riveted tang.
			const pan=new LatheGeometry([[0,0],[0.123,0],[0.151,0.009],[0.166,0.032],
				[0.181,0.177],[0.188,0.184],[0.188,0.193],[0.18,0.198],[0.173,0.193],
				[0.171,0.178],[0.156,0.036],[0.147,0.017],[0,0.017]].map(([r,y])=>new Vector2(r,y)),48);
			for(const dx of [-1,0,0.96]) {
				const size=1.075+0.18*dx, height=0.78-0.21*dx;
				part(copper,5+dx,0.165,3.15,size,height,size,pan);
				for(const side of [-1,1]) {
					const at=5+dx+side*size*0.207;
					part(brass,at,0.165+0.136*height,3.15,0.109,0.63,0.16,rim);
					part(iron,at-side*0.032,0.165+0.136*height,3.15,0.035,0.058,0.073,oval);
				}
			}
			part(copper,3.83,0.76,3.14,1,1,1,pan);
			part(0x75716a,3.83,0.78,3.14,0.29,0.006,0.29,turned);
			part(iron,4.01,0.902,3.14,0.052,0.082,0.115,oval);
			for(const side of [-1,1]) part(brass,4.032,0.901,3.14+side*0.032,0.013,0.015,0.015,oval);
			// Flour crock, rolling pin and handles alongside the dough board.
			part(0xffffff,6.31,0.764,3.25,0.495,0.495,1,contact,0,0,-quarter);
			part(enamel,6.31,0.902,3.25,0.241,0.284,0.241,turned);
			part(oak,6.31,1.052,3.25,0.249,0.03,0.249,turned);
			part(0xffffff,5,0.762,3.563,0.791,0.161,1,contact,0,0,-quarter);
			part(pine,5.001,0.813,3.563,0.093,0.532,0.093,turned,0,quarter);
			part(mahogany,5.001,0.813,3.563,0.039,0.78,0.039,turned,0,quarter);
			part(0xffffff,5,0.762,3.15,1.832,0.911,1,contact,0,0,-quarter);
			for(const dx of [-0.48,0,0.48])
				part(0xffffff,5+dx,0.763,3.15,0.711,1.13,1,contact,0,0,-quarter);
			const kneadingBoard=new RoundedBoxGeometry(1.25,0.048,0.62,3,0.012);
			part(pine,5,0.784,3.15,1,1,1,kneadingBoard);
			for(let i=0;i<29;i++) {
				const u=4.463+1.054*(i*0.618%1);
				part(0xbc894d,u,0.81,2.899+0.062*Math.sin(i*3.77),0.015,0.009,0.011,oval);
				part(0x98653e,u,0.8084,2.95+0.165*Math.sin(i*7.24),0.002,0.0007,0.129,undefined,0.48*Math.sin(i));
			}
			// A folded cloth laid over the near edge, with woven blue selvedges.
			part(enamel,5.786,0.771,3.525,0.231,0.023,0.307,pad);
			part(enamel,5.786,0.703,3.692,0.235,0.161,0.031,pad);
			for(const side of [-1,1]) {
				part(blue,5.786+side*0.083,0.781,3.525,0.011,0.004,0.279);
				part(blue,5.786+side*0.083,0.703,3.705,0.011,0.144,0.007);
			}
			// A loaf spreads on the hot stone. Score the top in the mesh
			// so the cut lip catches the light from either side.
			for(let i=0;i<3;i++) {
				const loaf=new SphereGeometry(0.5,52,40);
				const crust=loaf.getAttribute('position');
				for(let j=0;j<crust.count;j++) {
					const x=crust.getX(j),y=crust.getY(j),z=crust.getZ(j);
					const slash=z+0.27*x+0.19*x*x;
					const cut=slash-0.204*Math.round(slash/0.204);
					const lip=y>0 && Math.abs(slash)<0.30 ?
						0.08*Math.exp(-1300*(cut-0.036)**2)-0.14*Math.exp(-880*cut*cut) : 0;
					const uneven=1+0.041*Math.sin(12*z+3*x+i)*Math.cos(11*y+i)+0.023*Math.sin(25*x+14*y+i);
					crust.setXYZ(j,x*uneven+0.027*Math.sin(7*z+i),Math.max(-0.5,1.27*y*uneven-0.135+lip),z*uneven);
				}
				loaf.computeVertexNormals();
				const x=4.64+0.36*i,z=3.15+0.037*Math.sin(2*i);
				const length=[0.328,0.474,0.39][i]!,height=[0.174,0.219,0.187][i]!;
				const turn=(i-1)*0.237;
				part(0xffffff,x,0.809,z,0.40,length*1.47,1,contact,0,0,-quarter);
				part(0xffffff,x,0.810,z,0.22,length*0.9,1,contact,0,0,-quarter);
				part({surface:'bread',colour:i===1 ? 0xaa652b : 0xbc7839},x,0.808+height/2,z,0.26,height,length,loaf,turn);
			}
			part(iron,4.139,0.924,3.14,0.265,0.028,0.043,undefined,0,-0.16);
			against(width-0.42,dresserCentre,-quarter,()=>{
				for(const x of [-1.16,0,1.16]) press(x,0,1.078,0.83,-1);
				part(enamel,0,0.884,0,3.57,0.042,0.62);
				// Painted wall cupboards, tiled splashback and two hooded
				// work lights below the bottom rail.
				for(const x of [-1.16,0,1.16]) {
					part(oak,x,2.167,0.148,1.154,0.932,0.351);
					for(const side of [-1,1]) {
						part(green,x+0.285*side,2.168,-0.041,0.554,0.874,0.041);
						part(0x395b48,x+0.285*side,2.168,-0.077,0.441,0.731,0.044);
						part(brass,x+0.061*side,1.91,-0.082,0.048,0.048,0.049,oval);
					}
				}
				part(mahogany,0,2.66,0.116,3.561,0.07,0.46);
				for(let i=-11;i<=11;i++) for(let j=0;j<5;j++) {
					part(j===3 && i%2===0 ? blue : enamel,i*0.15,0.986+j*0.15,0.321,0.147,0.147,0.058);
				}
				for(const x of dresserLights) {
					part(brass,x,1.682,0,0.157,0.057,0.157,turned);
					part(0xf4ecd3,x,1.634,0,0.128,0.071,0.128,globe);
					part(0xffffff,x,0.908,0.212,0.91,0.13,1,contact,0,0,-quarter);
				}
				// A jug of wooden spoons and a mixing bowl on the marble slab.
				part(green,-1.32,1.037,0,0.219,0.264,0.219,turned);
				for(let j=-2;j<=2;j++) {
					part(oak,-1.32+j*0.04,1.195,0.023*Math.sin(j),0.018,0.368,0.018,turned,0,0.13*j);
					part(pine,-1.32+j*0.065,1.394,0.023*Math.sin(j),0.059,0.106,0.024,oval,0,0.13*j);
				}
				for(let j=0;j<9;j++) {
					const d=0.21+0.027*j;
					part(j===7 ? blue : enamel,-0.74,0.917+j*0.021,0,d,0.024,d,turned);
				}
				part(0xd8c99e,-0.74,1.098,0,0.407,0.039,0.407,oval);
				for(let i=0;i<5;i++) {
					const x=1.41-i*0.235,h=0.28-0.026*i;
					if(i===3) continue;
					part(0xffffff,x,0.907,0,0.298,0.298,1,contact,0,0,-quarter);
					part(i%2 ? green : enamel,x,0.905+h/2,0,0.18,h,0.18,turned);
					part(oak,x,0.92+h,0,0.184,0.03,0.184,turned);
				}
			});
			rack(7.84,0.37,2.32,'china');
			break;
		case 'Scullery': {
			basin(2.5,depth-0.93);
			part(0xffffff,2.5,0.011,depth-0.93,1.79,1.46,1,contact,0,0,-quarter);
			part(0xffffff,1.754,0.012,depth-0.86,0.93,0.84,1,contact,0,0,-quarter);
			for(const side of [-1,1]) {
				part(oak,2.5,0.681,depth-0.93+side*0.29,1.008,0.071,0.049,pad);
				part(pine,2.5,0.711,depth-0.93+side*0.319,1.008,0.017,0.019,pad);
			}
			// A tiled upstand below the sash, with the towel clear of the bowl.
			part(0xaaa698,2.49,0.467,depth-0.358,3.9,0.898,0.046);
			for(let i=0;i<26;i++) for(let j=0;j<6;j++)
				part(j===5 ? green : (i+j)%3 ? enamel : 0xddd9c6,0.615+i*0.15,0.092+j*0.15,depth-0.389,0.147,0.147,0.026);
			for(const x of [0.81,1.34]) part(brass,x,1.29,depth-0.457,0.037,0.04,0.235);
			part(brass,1.075,1.29,depth-0.571,0.024,0.59,0.024,turned,0,quarter);
			for(let i=0;i<20;i++) {
				const x=0.84+i*0.024,z=depth-0.605+0.014*Math.sin(1.4*i);
				part(i===2||i===17 ? blue : enamel,x,1.014,z,0.035,0.584,0.047,oval);
			}
			part(green,1.754,0.414,depth-0.86,0.396,0.828,0.396,turned);
			part(green,1.754,0.846,depth-0.86,0.435,0.036,0.435,turned);
			part(enamel,1.754,0.94,depth-0.86,0.106,0.153,0.106,turned);
			part(blue,1.754,1.038,depth-0.86,0.073,0.043,0.073,turned);
			part(enamel,3.676,1.069,depth-0.93,0.294,0.059,0.278,pad);
			part(enamel,3.751,0.938,depth-0.93,0.055,0.303,0.276,pad);
			for(const edge of [-1,1]) part(green,3.778,0.938,depth-0.93+edge*0.079,0.006,0.274,0.011);
			// Floor-fed taps clear the sash. Keep the drain ledge below the rim.
			part(enamel,2.5,0.786,depth-0.579,1.03,0.043,0.127);
			workBench(2.21,2.63,1.65,0.88);
			rack(1.31,0.39,1.94,'china');
			part(0xffffff,2.843,0.763,2.41,0.392,0.254,1,contact,0,0,-quarter);
			part(0xffffff,2.04,0.762,2.6,1.38,0.64,1,contact,0,0,-quarter);
			for(const z of [2.49,2.71]) {
				part(0xffffff,2.04,0.764,z,1.31,0.151,1,contact,0,0,-quarter);
				part(oak,2.04,0.79,z,0.9,0.06,0.044);
				for(let i=0;i<=6;i++) part(oak,1.645+i*0.13,0.861,z,0.018,0.173,0.018,turned);
			}
			for(let i=0;i<6;i++) part(0xffffff,1.71+i*0.13,0.951,2.6,0.35,0.036,0.35,plate,0,1.46);
			// Sloping, grooved draining board and long-handled bristle brush.
			// The western lip discharges inside the bowl. The scene's local
			// X axis runs west, so the board rises east at a negative angle.
			const slope=0.055;
			const surface=(x:number)=>0.99+(x-2.855)*Math.tan(slope);
			const mid=3.275;
			part(pine,mid,surface(mid)-0.019,depth-0.93,0.84,0.038,0.401,undefined,0,-slope);
			for(let j=0;j<8;j++)
				part(oak,mid,surface(mid)+0.003,depth-1.112+j*0.052,0.836,0.006,0.011,undefined,0,-slope);
			for(const x of [3.073,3.61]) for(const z of [depth-1.086,depth-0.774]) {
				footShadow(x,z,0.015,0.304);
				const height=surface(x)-0.038;
				part(oak,x,height/2,z,0.048,height,0.048);
			}
			const brush=depth-0.827;
			part(oak,3.33,surface(3.33)+0.044,brush,0.31,0.029,0.036,undefined,0,-slope);
			part(pine,3.175,surface(3.175)+0.047,brush,0.108,0.035,0.086,oval);
			for(let j=0;j<5;j++) {
				const x=3.135+j*0.019;
				part(0xcfa763,x,surface(x)+0.02,brush,0.014,0.034,0.066);
			}
			part(enamel,2.843,0.786,2.41,0.213,0.052,0.137,oval);
			part(0xc9aa82,2.843,0.823,2.41,0.13,0.056,0.089,pad);
			break;
		}
		case 'Dressing room':
			table(width/2,depth-0.74,1.47,0.7);
			lookingGlass(width/2,depth-dressingMirrorInset);
			flowers(width/2+0.49,depth-0.74);
			const cx=width/2-0.37,cz=depth-0.74;
			part(mahogany,cx,0.771,cz,0.32,0.022,0.219);
			for(const side of [-1,1]) {
				part(mahogany,cx+side*0.151,0.816,cz,0.018,0.095,0.216);
				part(mahogany,cx,0.816,cz+side*0.099,0.29,0.095,0.02);
			}
			part(blue,cx,0.801,cz,0.279,0.04,0.175,pad);
			for(let j=0;j<17;j++)part(enamel,cx+0.092*Math.cos(j*0.37),0.824,cz+0.056*Math.sin(j*0.37),0.018,0.018,0.018,oval);
			const lid=fitting('Pearl casket',cx,0.865,cz+0.106,()=>{
				part(mahogany,cx,0.877,cz,0.326,0.026,0.222);
				part(brass,cx,0.891,cz,0.087,0.003,0.049,oval);
			});
			let lifted=false;
			lid.userData.operate=()=>{
				lifted=!lifted;
				return (dt:number)=>{
					const angle=lifted ? 1.65 : 0;
					lid.rotation.x+=(angle-lid.rotation.x)*(1-Math.exp(-10*dt));
					return Math.abs(lid.rotation.x-angle)>0.001;
				};
			};
			part(brass,width/2-0.37,0.849,depth-0.855,0.051,0.039,0.012);
			for(const i of [0,1,2]) {
				const x=width/2-0.1+i*0.109,h=0.115+0.031*i;
				part(i===1 ? blue : enamel,x,0.76+h/2,depth-0.698,0.086,h,0.086,oval);
				part(brass,x,0.76+h,depth-0.698,0.042,0.041,0.042,turned);
			}
			against(width/2+0.26,depth-1.43,-quarter,()=>seat(0,0,1,green));
			break;
		case 'Lavatory': {
			against(width-0.48,depth/2,-quarter,()=>{
				basin(0,0);
				// Bridge the rear lip so drips run back into the bowl.
				part(oak,0,.953,.248,.178,.01,.10);
				placeSoap(0,.958,.248);
				lookingGlass(0,0.35);
			});
			for(const z of [1.14,1.7]) part(brass,.35,.59,z,.12,.024,.024);
			part(brass,0.41,.59,1.42,0.06,0.04,0.62);
			part(0xede3cf,0.41,.35,1.42,0.042,0.48,0.38);
			break;
		}
		case 'Airing cupboard':
			rack(width/2,depth-.55,1.32,'linen');
			break;
		case 'Attic en suite':
		case 'Service bath and WC':
		case 'Yard WC':
		case 'Bedroom washroom':
		case 'WC': {
			if(name==='Service bath and WC' || name==='Attic en suite') {
				const profile=[[0,.12],[.30,.12],[.40,.50],[.445,.565],[.45,.595],[.422,.612],[.394,.588],[.35,.32],[.28,.20],[0,.20]];
				const shell=new LatheGeometry(profile.map(([radius,y])=>new Vector2(radius,y)),40);
				const compact=name==='Service bath and WC';
				const rear=depth-(compact ? .18 : 0);
				const centre=rear-(compact ? .55 : .66);
				const scale=compact ? .84 : 1;
				part(enamel,1.18,0,centre,2.10,1,scale,shell);
				for(const x of [.67,1.69]) for(const z of [centre-.22*scale,centre+.22*scale])
					part(brass,x,.09,z,.10,.16,.09,turned);
				for(const x of [1.04,1.25]) {
					part(brass,x,.35,rear-.17,.032,.70,.032,turned);
					part(brass,x,.69,rear-.27,.037,.038,.235);
					part(enamel,x,.738,rear-.17,.09,.025,.029);
				}
				part(oak,.86,.615,centre,.21,.018,.83*scale);
				placeSoap(.86,.625,centre);
			}
			// The service bath has an exterior masonry return and only two
			// metres of depth. Keep the wash shelf inside the partition.
			const service=name==='Service bath and WC';
			const wall=width-(service ? .32 : .081);
			const centre=service ? 1.16 : depth-1.32;
			against(wall,centre,Math.PI,()=>{
				// A small wash shelf on the cistern wall beside the pan.
				part(oak,.14,.878,.78,.29,.026,.46);
				for(const z of [.62,.94]) part(brass,.075,.813,z,.18,.022,.024,undefined,0,-.55);
				part(enamel,.15,.891,.86,.23,.105,.23,plate);
				placeSoap(.15,.891,.65);
				for(const sign of [-1,1]) {
					const z=sign*0.224;
					part(iron,0.133,1.702,z,0.272,0.038,0.038);
					part(iron,0.108,1.598,z,0.302,0.026,0.028,undefined,0,-0.76);
					part(brass,0.414,0.459,sign*0.123,0.088,0.026,0.038);
					part(brass,0.434,0.486,sign*0.123,0.033,0.093,0.033,turned,0,0,quarter);
				}
				part(green,0.14,1.884,0,0.257,0.339,0.63);
				for(const h of [1.731,2.05,2.08])
					part(iron,0.146,h,0,0.289,0.028,0.669);
				part(brass,0.271,1.889,0,0.018,0.124,0.242,oval);
				part(enamel,0.282,1.889,0,0.009,0.093,0.211,oval);
				part(brass,0.19,1.012,0,0.044,1.416,0.044,turned);
				part(brass,0.298,0.324,0,0.047,0.248,0.047,turned,0,quarter);
				for(const h of [0.325,0.62,1.67]) part(brass,0.19,h,0,0.066,0.054,0.066,turned);
				part(brass,0.193,2.111,0.315,0.021,0.293,0.021,turned,0,0,quarter);
				const pull=fitting('Cistern pull',.193,2.111,.451,()=>{
					part(brass,0.193,1.666,0.451,0.007,0.897,0.007,turned);
					for(let j=0;j<27;j++) part(brass,0.193,2.1-j*0.033,0.451,0.012,0.016,0.012,oval);
					part(enamel,0.193,1.165,0.451,0.044,0.143,0.044,oval);
				});
				// Bowl centre in the pull's local frame before the chain moves.
				pull.userData.flushBowl=new Vector3(.193-.616,.29-2.111,-.451);
				// A flared foot, rolled china lip and open mahogany seat.
				const bowl=new LatheGeometry([[0,0],[0.17,0],[0.17,0.036],[0.132,0.053],
					[0.096,0.184],[0.166,0.25],[0.218,0.394],[0.229,0.403],
					[0.229,0.427],[0.185,0.427],[0.157,0.373],[0.072,0.233],[0,0.23]]
					.map(([r,h])=>new Vector2(r,h)),32);
				part(enamel,0.616,0,0,1.174,1,0.911,bowl);
				part(0x537272,0.616,0.29,0,0.256,0.008,0.19,turned);
				part(mahogany,0.617,0.459,0,0.545,1,0.409,rim);
				part(mahogany,0.617,0.459,0,0.505,1,0.378,rim);
				part(mahogany,0.617,0.459,0,0.464,1,0.347,rim);
				part(0xffffff,0.616,0.012,0,0.77,0.631,1,contact,0,0,-quarter);
			});
			break;
		}
		case 'Linen':
			against(width-0.37,depth-2.44,-quarter,()=>rack(0,0,3.33,'linen'));
			press(width/2,depth-0.75,1.26,0.72,-1);
			break;
		case 'Pantry':
			against(0.34,depth/2,quarter,()=>rack(0,0,4.32,'china'));
			table(width/2,depth/2,2.36,0.98);
			part(0xffffff,width/2,0.763,depth/2,1.39,0.89,1,contact,0,0,-quarter);
			// Leave the tray half packed for service.
			part(oak,width/2,0.786,depth/2,0.84,0.052,0.52);
			for(const side of [-1,1]) part(brass,width/2+side*0.408,0.832,depth/2,0.025,0.087,0.25);
			for(const side of [-1,1]) {
				const x=width/2+side*0.194;
				part(enamel,x,0.826,depth/2,0.259,0.029,0.259,turned);
				part(blue,x,0.887,depth/2,0.145,0.109,0.145,turned);
				part(brass,x+0.073,0.89,depth/2,0.081,0.081,0.081,rim,0,0,quarter);
			}
			for(let j=0;j<4;j++) part(enamel,width/2-0.85,0.788+j*0.053,depth/2,0.41,0.05,0.33,pad);
			break;
		case 'Store':
			against(0.37,depth/2,quarter,()=>rack(0,0,2.8,'boxes'));
			against(width-0.37,depth/2,-quarter,()=>rack(0,0,2.8,'preserves'));
			break;
		case 'Larders':
			rack(width/2,depth-0.65,2.78,'preserves');
			against(width-0.52,depth/2,-quarter,()=>bench(0,0,1.62));
			break;
		case 'Cartway':
			// Wheel guards keep a laden cart off the corner of the larders.
			for(const x of [0.31,3.68]) {
				part(iron,x,0.293,0.24,0.18,0.584,0.18,turned);
				part(iron,x,0.58,0.24,0.194,0.106,0.194,oval);
			}
			break;
		case 'Paved court': {
			// A cast-iron pump beside a hollow stone trough, well off the cartway.
			part(green,1.22,0.71,2.39,0.23,1.42,0.23,turned);
			for(const y of [0.08,1.29]) part(iron,1.22,y,2.39,0.33,0.12,0.33,turned);
			part(brass,1.48,1.07,2.39,0.072,0.54,0.072,turned,0,quarter);
			part(brass,1.73,1,2.39,0.079,0.18,0.079,turned);
			part(iron,0.9,1.33,2.39,0.88,0.054,0.054,undefined,0,-0.4);
			// A drained washing trough. Its slab pitches to the iron outlet.
			const stone:Finish={surface:'weatheredStone',colour:0xa29a85};
			const lip=new RoundedBoxGeometry(1.65,0.54,0.109,2,0.025);
			const end=new RoundedBoxGeometry(0.12,0.54,0.90,2,0.024);
			part({surface:'weatheredStone',colour:0x787361},2.34,0.15,2.39,1.56,0.20,0.72,undefined,0,-0.035);
			const outletY=0.25-(2.34-1.84)*Math.tan(0.035);
			part(iron,1.84,outletY+0.005,2.39,0.105,0.013,0.105,turned,0,-0.035);
			for(const dz of [-0.024,0,0.024]) {
				part({surface:'casting',colour:0x867e66},1.84,outletY+0.013,2.39+dz,0.082,0.006,0.009,undefined,0,-0.035);
			}
			for(const edge of [-1,1]) {
				part(stone,2.34+edge*0.85,0.31,2.39,1,1,1,end);
				part(stone,2.34,0.31,2.39+edge*0.40,1,1,1,lip);
			}
			// Two coopered yard casks with iron hoops and inset plank heads.
			const boards=18, arc=2*Math.PI/boards;
			const section=[[0.26,0],[0.29,0.12],[0.326,0.39],[0.326,0.51],[0.29,0.79],[0.26,0.9],[0.245,0.9],[0.245,0.865]];
			const stave=new LatheGeometry(section.map(([r,y])=>new Vector2(r,y)),2,0,arc-0.003);
			const hoop=new LatheGeometry([new Vector2(1,-0.5),new Vector2(1,0.5)],36);
			for(const [x,size,angle] of [[0.91,1.03,0.14],[1.72,0.84,0.48]] as const) {
				for(let i=0;i<boards;i++) {
					const colours=[0x876746,0x74583f,0x836449,0x92765b,0x7b6049];
					part(wood(colours[i%colours.length]!),x,0,5.39,size,size,size,stave,angle+i*arc);
				}
				for(const [y,r] of [[0.078,0.286],[0.26,0.316],[0.64,0.316],[0.822,0.286]] as const) {
					part({surface:'casting',colour:0x4a4640},x,y*size,5.39,r*size,0.033*size,r*size,hoop);
				}
				part(wood(0x84715b),x,0.858*size,5.39,0.506*size,0.02*size,0.506*size,turned);
				for(const offset of [-0.151,-0.049,0.054,0.156]) {
					const chord=2*Math.sqrt(0.246**2-offset**2);
					part(0x504538,x+offset*size,0.869*size,5.39,0.003*size,0.001, chord*size);
				}
				part(wood(0x5e4837),x+0.075*size,0.872*size,5.34,0.046*size,0.012*size,0.046*size,turned);
			}
			break;
		}
		case 'Fuel':
			for(const x of [1.39,4.61]) {
				for(const edge of [-1,1]) part(mahogany,x+edge*0.94,0.75,depth-0.79,0.093,1.5,0.71);
				for(let j=0;j<(x<3 ? 7 : 4);j++) for(let i=0;i<9-j%2-(j>3 ? j-3 : 0);i++) {
					const u=x+(i-4+0.5*(j%2))*0.196;
					const phase=i*7+j*17+x, y=0.1+0.173*j;
					const z=depth-0.82+0.054*Math.sin(phase),r=0.195+0.012*Math.cos(phase);
					part(i%3 ? 0x513b2c : 0x644728,u,y,z,r,0.66,0.196,billet,0,0,quarter);
					part(j%2 ? pine : wood(0xc9965d),u,y,z-0.331,r*0.83,0.008,0.159,billet,0,0,quarter);
					part(0x996636,u+0.009*Math.sin(i),y,z-0.336,r*0.49,0.048,0.084,rim,0,0,quarter);
					part(0x724629,u,y,z-0.338,0.127,0.004,0.003,undefined,0,phase);
				}
			}
			break;
		case 'Coal':
			part(iron,0.77,0.19,1.63,0.32,0.36,0.09);
			part(oak,0.77,0.86,1.73,0.041,1.23,0.041,turned,0,0,0.16);
			part(oak,0.77,1.46,1.83,0.05,0.26,0.05,turned,0,quarter);
			for(const x of [.94,3.98]) {
				for(const side of [-1,1]) part(oak,x+side*0.61,0.56,1.95,0.07,1.12,1.28);
				for(let j=0;j<5;j++) part(mahogany,x,0.084+j*0.17,1.35,1.23,0.16,0.069);
				part(iron,x,0.41,1.97,1.16,0.82,1.15);
				for(let i=0;i<30;i++) part(i%2 ? iron : 0x373636,x+0.19*(i%6-2.5),0.87+0.076*Math.sin(i),1.49+Math.floor(i/6)*0.22,0.22,0.19,0.24,undefined,i,0.27);
			}
			break;
		case 'Back stair': {
			const [x,y,z]=backStairLight;
			part(iron,width-0.092,y-0.16,z,0.044,0.25,0.143,oval);
			part(brass,(width-0.092+x)/2,y-0.16,z,width-0.092-x,0.033,0.033);
			part(brass,x,y-0.119,z,0.124,0.1,0.124,turned);
			part(0xf4ecd3,x,y,z,0.193,0.203,0.193,globe);
			const h=backStair.loft;
			part(mahogany,0.72,h+0.479,0.86,1.008,0.052,0.748);
			for(const y of [0.077,0.409]) part(mahogany,0.72,h+y,1.229,0.991,0.05,0.032);
			part(brass,0.72,h+0.422,1.256,0.098,0.141,0.03);
			part(iron,0.72,h+0.409,1.275,0.018,0.041,0.012);
			for(const side of [-1,1]) {
				part(brass,0.72+side*0.293,h+0.506,0.86,0.062,0.013,0.74);
				part(iron,0.72+side*0.293,h+0.254,1.256,0.058,0.497,0.022);
			}
			part(oak,0.72,backStair.loft+0.235,0.86,0.98,0.47,0.72);
			for(const x of [0.43,1.01]) part(iron,x,backStair.loft+0.24,0.86,0.063,0.49,0.73);
			break;
		}
		default:
			throw new Error('Unfurnished room '+name);
	}
}
