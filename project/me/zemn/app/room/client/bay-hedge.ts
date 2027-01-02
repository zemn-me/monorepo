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
		for(let x=cell+0.14;x<cell+5.5;x+=0.39+random()*0.62) {
			if(Math.abs(x-gateX)<1.75 || (x>5.7 && x<7.8) || (x< -9.3 && x> -11.8)) continue;
			const z=wallZ-0.54-0.63*random()-0.15*(1+Math.cos(x*1.73));
			const base=new T.Vector3(x,height(x,z),z);
			const tall=0.31+1.15*(0.5+0.5*Math.sin(x*1.23+Math.cos(0.74*x)))+0.62*random();
			// Layer broad basal leaves around the stems so the hedge
			// meets the ground even on the downhill side of the wall.
			for(let j=0;j<26;j++) {
				const az=j*2.4;
				const foot=new T.Vector3(x+0.16*Math.cos(az),base.y+0.04+random()*0.24,z+0.15*Math.sin(az));
				leaf(foot,az,0.21+random()*0.23,0.48+random()*0.64,0.38+random()*0.47);
			}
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

// Low, spreading plants on a narrow raised bed. The skirts turn into
// the pasture, so the border follows the slope without a floating edge.
export function plantedBorder(parent:T.Group, length:number, ground:(along:number,across:number)=>T.Vector3, random:()=>number, vigour=1) {
	const points:number[]=[], colours:number[]=[];
	const leaf=new T.Color();
	const veins:number[]=[], triangles:number[]=[];
	function vertex(at:T.Vector3,colour:T.Color,tone:number) {
		points.push(at.x,at.y,at.z);
		colours.push(colour.r*tone,colour.g*tone,colour.b*tone);
	}
	const count=Math.ceil(length/0.17);
	const phase=random()*Math.PI*2;
	for(let i=0;i<=count;i++) {
		const along=length*i/count;
		const spread=Math.min(1,along,length-along)*(0.41+0.14*Math.sin(along*2.1)+0.081*Math.cos(along*4.71));
		// Root each fan directly in the shaded turf rather than laying a
		// second mesh over the triangulated slope.
		if(spread<0.12) continue;
		for(let k=0;k<3;k++) {
			const root=ground(along,spread*(random()-0.5)*1.89);
			const cluster=0.5+0.5*Math.sin(phase+along*1.67+Math.cos(along*4.91));
			const broad=Math.cos(along*3.47+phase+k*0.7)>-0.29;
			leaf.setHex(vigour>1 ? 0x3c5527 : broad ? k===0 ? 0x536636 : 0x445e3b : 0x81874a);
			const drift=length>12 ? 1.16+0.46*Math.sin(phase+0.98*along)+0.24*Math.cos(2.7*along) : 1;
			const size=drift*vigour*(0.06+0.18*random()+0.48*cluster*cluster)*(broad ? 0.75 : 1.15);
			const reach=Math.sqrt(drift*vigour)*(0.09+0.23*random())*(0.94+0.67*cluster);
			for(let j=0;j<9;j++) {
				const angle=j*2.4+random()*0.6, tone=0.49+0.62*random();
				const tip=root.clone().add(new T.Vector3(Math.cos(angle)*reach,0.11+size*random(),Math.sin(angle)*reach));
				const bend=0.04+size*(0.15+0.12*Math.cos(angle));
				const width=(broad ? 0.032+0.021*cluster : 0.008+0.004*cluster)*(1+0.2*Math.sin(8*angle));
				const across=new T.Vector3(-Math.sin(angle),0,Math.cos(angle));
				// Open from a folded base, then curl and taper to a fine tip.
				const rings=[root];
				for(const t of [0.24,0.5,0.76]) {
					const mid=root.clone().lerp(tip,t*t);
					mid.y=root.y+(tip.y-root.y)*t+bend*Math.sin(t*Math.PI);
					const half=width*Math.pow(Math.sin(Math.PI*t),broad ? 0.77 : 1.3);
					const a=mid.clone().addScaledVector(across,half), b=mid.clone().addScaledVector(across,-half);
					a.y+=half*Math.cos(angle);
					b.y-=half*Math.cos(angle);
					rings.push(a,b);
				}
				tip.y-=bend*0.41;
				rings.push(tip);
				// Shared vertices keep the curve smooth from root to tip.
				const start=points.length/3;
				for(const index of [0,1,2,1,3,2,2,3,4,3,5,4,4,5,6,5,7,6]) triangles.push(start+index);
				for(let index=0;index<rings.length;index++) {
					const t=Math.ceil(index/2)/4;
					veins.push(index===0 || index===7 ? 0 : index%2 ? 1 : -1,t);
					vertex(rings[index]!,leaf,index===0 ? 0.12 : tone*(0.26+0.89*t+0.12*(index%2)));
				}
			}
		}
	}
	const geometry=new T.BufferGeometry();
	geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
	geometry.setAttribute('color',new T.Float32BufferAttribute(colours,3));
	geometry.setIndex(triangles);
	geometry.computeVertexNormals();
	geometry.setAttribute('uv',new T.Float32BufferAttribute(veins,2));
	const foliage=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
	foliage.customProgramCacheKey=()=> 'border-leaf';
	foliage.onBeforeCompile=shader=>{
		const data='varying vec2 blade;\n';
		shader.vertexShader=data+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n blade=uv;');
		shader.fragmentShader=data+shader.fragmentShader.replace('#include <color_fragment>',`
			#include <color_fragment>
			float edge=abs(blade.x);
			float rib=1.-smoothstep(0.,0.067+fwidth(edge),edge);
			float vein=blade.y*11.-edge*1.6;
			float detail=1.-smoothstep(0.16,0.6,fwidth(vein));
			diffuseColor.rgb*=0.79+0.24*edge+0.43*rib+detail*0.14*cos(6.28*vein);
		`);
	};
	const bed=new T.Mesh(geometry,foliage);
	bed.name='Herbaceous border';
	bed.castShadow=bed.receiveShadow=true;
	parent.add(bed);
}

// An open crescent of planting leaves the near side accessible for cleaning.
export function birdBath(parent:T.Group,at:T.Vector3,stone:T.Texture) {
	const section=[
		[0,-0.19],[0.36,-0.19],[0.36,0.09],[0.3,0.12],[0.29,0.18],
		[0.19,0.22],[0.14,0.3],[0.116,0.59],[0.16,0.65],[0.16,0.69],
		[0.14,0.7],[0.24,0.74],[0.4,0.82],[0.47,0.9],[0.48,0.97],
		[0.46,0.99],[0.41,0.99],[0.38,0.94],[0.33,0.91],[0,0.88],
	] as const;
	const basin=new T.Mesh(new T.LatheGeometry(section.map(([x,y])=>new T.Vector2(x,y)),32),
		new T.MeshLambertMaterial({color:0xd6c9a9,map:stone}));
	basin.name='West lawn birdbath';
	basin.position.copy(at);
	basin.castShadow=basin.receiveShadow=true;
	const water=new T.Mesh(new T.CircleGeometry(0.385,32),new T.MeshLambertMaterial({color:0x8caeb6}));
	water.rotation.x=-Math.PI/2;
	water.position.y=0.952;
	water.material.userData.optics='water';
	basin.add(water);
	parent.add(basin);
}

export function flowerDrift(parent:T.Group,length:number,ground:(along:number,across:number)=>T.Vector3,random:()=>number) {
	plantedBorder(parent,length,ground,random,1.35);
	const count=Math.ceil(length*24);
	const stems=new T.InstancedMesh(new T.CylinderGeometry(0.005,0.008,1,3,1,true),new T.MeshLambertMaterial({color:0x597136}),count);
	const blooms=new T.InstancedMesh(new T.IcosahedronGeometry(1),new T.MeshLambertMaterial(),count);
	const pose=new T.Object3D();
	for(let i=0;i<count;i++) {
		const t=0.24+random()*(length-0.48);
		const colour=Math.sin(3.4*t+Math.sin(4.3*t));
		const size=0.044+0.044*random();
		pose.position.copy(ground(t,0.57*(random()-0.5)));
		const rise=0.24+0.18*random()+0.05*colour;
		pose.position.y+=rise/2;
		stems.setMatrixAt(i,new T.Matrix4().makeScale(1,rise,1).setPosition(pose.position));
		pose.position.y+=rise/2;
		pose.scale.set(size,size*0.92,size);
		pose.rotation.set(random(),random(),random());
		pose.updateMatrix();
		blooms.setMatrixAt(i,pose.matrix);
		blooms.setColorAt(i,new T.Color(colour>0.45 ? 0xe8a7a5 : colour< -0.37 ? 0x826db6 : 0xffedcb));
	}
	blooms.name='Summer border';
	blooms.receiveShadow=true;
	blooms.add(stems);
	parent.add(blooms);
	return blooms;
}
