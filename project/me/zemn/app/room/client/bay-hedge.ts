import * as T from 'three';
import { branchWood, shootTip } from './branch-wood.js';

// Evergreen bay keeps the garden enclosure in leaf through the winter.
export function plantBayHedge(garden: T.Group, gateX: number, wallZ: number,
	height: (x:number,z:number)=>number, random: ()=>number) {
	const leaves = new T.MeshLambertMaterial({side:T.DoubleSide,vertexColors:true});
	const bark = new T.MeshLambertMaterial({color:0x695b43});
	for (let cell=-22; cell<22; cell+=5.5) {
		const wood=branchWood(4);
		const positions:number[]=[], tones:number[]=[], indices:number[]=[];
		function leaf(root:T.Vector3, az:number, size:number, tilt:number, light:number) {
			const start=positions.length/3;
			const dx=Math.cos(az), dz=Math.sin(az);
			const twist=(random()-0.5)*0.5, width=size*(0.19+random()*0.08);
			function point(u:number,w:number,ridge:number,tone:number) {
				const rise=size*(u*tilt+0.14*Math.sin(Math.PI*u)-0.10*u*u);
				positions.push(root.x+dx*u*size-dz*w,root.y+rise+ridge+w*twist,root.z+dz*u*size+dx*w);
				tones.push(0.14*tone*light,0.204*tone*light,0.074*tone*light);
			}
			point(0,0,0,0.77);
			for (const [u,breadth] of [[0.23,0.71],[0.53,1],[0.81,0.57]] as const) {
				point(u,-width*breadth,0,0.87);
				if (u===0.53) point(u,0,width*breadth*0.22,1.08);
				point(u,width*breadth,0,0.99);
			}
			point(1,0,0,1);
			// One raised midrib vertex shades both sides of the lance-shaped
			// outline. The narrower shoulders and tip need no internal seam.
			const outline=[0,1,3,6,8,7,5,2];
			for(let i=0;i<outline.length;i++)
				indices.push(start+4,start+outline[(i+1)%outline.length]!,start+outline[i]!);
		}
		for(let x=cell+0.14;x<cell+5.5;x+=0.48+random()*0.31) {
			if(Math.abs(x-gateX)<1.75) continue;
			const z=wallZ-0.58-0.62*random();
			const base=new T.Vector3(x,height(x,z),z);
			const tall=0.85+0.46*(0.5+0.5*Math.sin(x*0.63))+0.35*random();
			const phase=2*Math.PI*random(), arms=5+Math.floor(3*random());
			for(let arm=0;arm<arms;arm++) {
				const angle=phase+2*Math.PI*(arm+0.38*random())/arms;
				const bend=shootTip(base,angle,0.13+0.11*random(),tall*(0.20+0.1*random()));
				const fork=shootTip(bend,angle+0.28*(random()-0.5),0.20+0.13*random(),tall*0.35);
				wood.limb(base,bend,0.025,0.017);
				wood.limb(bend,fork,0.017,0.009);
				for(let n=0;n<4;n++) {
					const joint=bend.clone().lerp(fork,(n+1)/4);
					const az=angle+(n%2?1:-1)*(0.24+0.83*random());
					const tip=shootTip(joint,az,0.19+0.29*random(),tall*(0.15+0.25*random()));
					wood.limb(joint,tip,0.009,0.002);
					const count=9+Math.floor(random()*5);
					const light=(0.45+0.40*n/3)*(0.88+random()*0.25);
					for(let j=0;j<count;j++) {
						const u=(j+0.5)/count;
						const node=joint.clone().lerp(tip,u);
						const bearing=az+(j%2?1:-1)*(0.65+1.0*random());
						leaf(node,bearing,(0.11+0.06*random())*(1.1-0.3*u),
							0.13+0.65*u+0.40*(random()-0.5),light*(0.8+0.33*u+0.25*random()));
					}
				}
			}
		}
		const blades=new T.BufferGeometry();
		blades.setAttribute('position',new T.Float32BufferAttribute(positions,3));
		blades.setAttribute('color',new T.Float32BufferAttribute(tones,3));
		blades.setIndex(indices);
		blades.computeVertexNormals();
		for (const [geo,mat,name] of [[wood.geometry(),bark,'Bay hedge branches'],[blades,leaves,'Bay laurel shoots']] as const) {
			const mesh=new T.Mesh(geo,mat);
			mesh.name=name;
			mesh.castShadow=mesh.receiveShadow=true;
			garden.add(mesh);
		}
	}
}
