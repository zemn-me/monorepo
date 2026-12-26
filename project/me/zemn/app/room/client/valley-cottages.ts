import * as T from 'three';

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
			}
		};
	}
	const shell=surface(new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}));
	// The exterior shader fades window emission against actual daylight.
	const lamps=surface(new T.MeshLambertMaterial({vertexColors:true,emissive:0xffb560,emissiveIntensity:.95}));
	// Field edges with clear sightlines past the foreground trees and railway.
	const sites=[
		{x:60,z:-31,length:14.5,hip:2.7,yaw:.14},
		{x:69,z:23,length:10,hip:.45,yaw:-.33},
		{x:60,z:-67,length:12,hip:2.2,yaw:.22},
	];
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
		const door=-half*.22;
		block(door,0,depth,.94,1.95,.15,0x4a5145);
		for (const [i,u] of [-half*.70,half*.18,half*.74].entries()) {
			for(const y of [.8,2.65]) {
				const face=y<1 && i===index || y>2 && i===(index+1)%3 ? lamps : shell;
				for(const offset of [-.28,.28]){
					const low=u+offset-.24, high=u+offset+.24;
					face.quad([point(low,y,depth+.025),point(high,y,depth+.025),
						point(high,y+.85,depth+.025),point(low,y+.85,depth+.025)],0x384849);
				}
			}
		}
	}
	shell.finish();
	lamps.finish();
}
