import { oakLeafMass } from './door-mechanics.js';
import { hingePanel } from './house-door.js';
import { caseDrawer, slideOnRunners } from './case-drawer.js';
import { wood, type Workshop } from './service-rooms.js';

const mahogany=wood(0x602f20), rosewood=wood(0x401e15), satinwood=wood(0xba8950), brass={surface:'gilt',colour:0xd7a653} as const;
type Bench=Pick<Workshop,'part'|'fitting'|'turned'|'oval'|'pad'|'rim'|'plate'>;

// Five fall fronts, 53 × 37 × 84 cm, after the c.1900 mahogany sheet
// cabinet at https://www.sellingantiques.co.uk/1236225/
export function folioStand({part,fitting,turned,oval}:Bench,x:number,z:number) {
	for(const sign of [-1,1]) {
		for(const end of [-1,1]){
			const u=x+sign*0.226,v=z+end*0.146;
			part(rosewood,u,0.181,v,0.032,0.304,0.032);
			part(brass,u,0.033,v,0.036,0.032,0.036,turned);
			part(0xe8d3b4,u,0.016,v,0.031,0.031,0.031,oval);
		}
		part(mahogany,x+sign*0.241,0.577,z,0.024,0.476,0.344);
	}
	for(const y of [0.114,0.339,0.826])part(mahogany,x,y,z,0.53,0.028,0.37);
	part(rosewood,x,0.579,z+0.164,0.46,0.46,0.016);
	for(let i=0;i<5;i++){
		const y=0.361+i*0.09,face=z-0.17;
		const front=fitting('Folio fall',x,y,face,()=>{
			part(mahogany,x,y+0.041,face,0.454,0.082,0.015);
			for(const edge of [-1,1]) {
				part(satinwood,x,y+0.041+edge*0.031,face-0.008,0.436,0.002,0.002);
				part(satinwood,x+edge*0.217,y+0.041,face-0.008,0.002,0.063,0.002);
			}
			part(brass,x,y+0.046,face-0.014,0.08,0.03,0.014,oval);
			part(brass,x,y+0.045,face-0.026,0.033,0.022,0.025,oval);
		});
		const drawer=fitting('Folio drawer',x,y,z,()=>{
			part(satinwood,x,y,z,0.45,0.012,0.296);
			for(const edge of [-1,1]) part(rosewood,x+edge*0.219,y+0.029,z,0.011,0.065,0.308);
			part(rosewood,x,y+0.027,z+0.145,0.439,0.057,0.012);
			for(let j=0;j<=i+1;j++)
				part(j%2 ? 0xb59969 : 0xe4d7b7,x,y+0.01+j*0.006,z,0.375,0.005,0.262,undefined,0.016*Math.sin(j+i));
			part(0x842e20,x,y+0.015+(i+1)*0.006,z,0.018,0.002,0.27);
		});
		const offset=front.position.clone().sub(drawer.position);
		slideOnRunners(drawer,0.45,0.308,-0.227,t=>{
			front.position.copy(drawer.position).add(offset);
			const fold=Math.max(0,2*t-1);
			front.rotation.x=-Math.PI/2*fold*fold*(3-2*fold);
		});
		front.userData.movementOwner=drawer;
		front.userData.operate=drawer.userData.operate;
	}
}

export function drawerChest(bench:Bench,x:number,z:number,width:number,height:number,rows:number,maps=false) {
	const {part}=bench, face=z+0.24;
	part(rosewood,x,height/2,z-0.225,width,height,0.018);
	for(const hand of [-1,1]) part(mahogany,x+hand*(width/2-0.02),height/2,z,0.04,height,0.47);
	part(mahogany,x,0.045,z,width-0.08,0.09,0.46);
	part(mahogany,x,height,z,width+0.08,0.06,0.51);
	const pitch=(height-0.128)/rows;
	for(let i=0;i<rows;i++) {
		const y=0.09+(i+0.5)*pitch;
		caseDrawer(bench,maps ? 'Map drawer' : 'Chest drawer',x,y,face,width-0.088,pitch-0.008,0.434,1,()=>{
			if(maps) part(0xe7d8aa,x,y-pitch/2+0.036,z,width*0.75,0.012,0.342);
			else part(i%2 ? 0x66756e : 0xe7dec8,x,y-pitch/2+0.055,z,0.53,0.05,0.31,bench.pad);
		});
	}
}

export function linenPress({part,fitting,turned,oval,pad,plate}:Bench,x:number,z:number,a:number,h:number,side:number,dining:boolean) {
	const face=z+side*0.249;
	part(rosewood,x,h/2,z-side*0.217,a,h,0.019);
	for(const y of [0.065,h-0.049,h*0.49]) part(mahogany,x,y,z,a-0.04,0.035,0.434);
	for(const edge of [-1,1]) {
		const u=x+edge*a/4,hinge=x+edge*(a/2-0.035);
		part(mahogany,x+edge*(a/2-0.02),h/2,z,0.04,h,0.46);
		for(const fraction of [0.49,0.06]){
			const bottom=h*fraction+0.023;
			for(let j=0;j<4;j++) {
				if(dining) part(0xffffff,u,bottom+j*0.023,z,0.321,0.04,0.321,plate);
				else part(j===3 ? 0x57716b : 0xeee2ca,u,bottom+0.035+0.061*j,z,0.51,0.065,0.32,pad,0.025*Math.sin(j+edge));
			}
		}
		const door=fitting('Fielded cupboard door',hinge,h/2,face,()=>{
			part(mahogany,u,h/2-.012,face,a/2-0.055,h-0.168,0.032);
			for(const scale of [-1,1]) {
				const y=h*(0.5+scale*0.221);
				part(rosewood,u,y,face+side*0.02,a/2-0.142,h*0.392,0.018);
				part(mahogany,u,y,face+side*0.031,a/2-0.18,h*0.36,0.018,pad);
				for(const hand of [-1,1]) {
					part(satinwood,u+hand*(a/4-0.065),y,face+side*0.019,0.004,h*0.407,0.007);
					part(satinwood,u,y+hand*h*0.203,face+side*0.019,a/2-0.129,0.004,0.007);
				}
				part(brass,hinge,h/2+scale*(h/2-.142),face-side*.009,0.021,0.083,0.021,turned);
			}
			part(brass,x+edge*0.061,h*0.5,face+side*0.023,0.042,0.074,0.015,oval);
			part(brass,x+edge*0.061,h*0.5,face+side*0.051,0.039,0.039,0.054,oval);
		});
		hingePanel(door,-edge*side*1.5,{width:a/2-0.055,mass:oakLeafMass(a/2-0.055,h-0.168,0.032),pivotHeight:0,material:'timber'});
	}
	for(const [drop,extra] of [[0.082,0.014],[0.049,0.048],[0.023,0.065]] as const)
		part(rosewood,x,h-drop,z,a+extra,0.024,0.46+extra);
}
