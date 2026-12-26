import { electricFittings } from './period-bulbs.js';
import * as T from 'three';

import { houseOrigin, axis, mainStair, gardenFront, libraryPoint, porch, terraceWindow } from './country-house-plan.js';
import { fromEstate } from './estate-site.js';
import { batchRigidParts } from './rigid-parts.js';

// Signed projection from the mounting wall to the centre of the glass.
function bracket(east:number,north:number,projection:number,y=2.13) {
	const point=libraryPoint(east,north+projection);
	return {...point,y,projection};
}

function standard(east:number,north:number,y:number) {
	return {...libraryPoint(east,north),y,projection:0};
}

export const estateLamps=[
	bracket(axis-1.63,porch.north,0.39),
	bracket(axis+1.63,porch.north,0.39),
	bracket(mainStair.gardenDoor,gardenFront,-0.54,3.17),
	bracket(terraceWindow+1.16,gardenFront,-0.38),
	bracket(46.24,20,0.36),
	bracket(46.14,28,-0.36),
	bracket(37.1,19,0.31,0.37),
	...[-1,1].map(side=>standard(axis+side*1.54,porch.north+6.4,1.17)),
	standard(55.42,28.41,1.58),
	{...fromEstate(-2.01,-7.79),y:1.63,projection:0},
	{...fromEstate(1.73,-13),y:1.42,projection:0},
];

export function buildEstateLanterns(building:T.Group) {
	const bronze=new T.MeshLambertMaterial({color:0x403628});
	const glass=new T.MeshLambertMaterial({color:0xbdb39a,emissive:0xffbe73,emissiveIntensity:2.3});
	glass.userData.lampHousing=true;
	for(const {x,y,z,projection} of estateLamps) {
		const fixture=new T.Group();
		fixture.name='Estate lantern';
		fixture.position.set(x,y,z);
		function fitting(shape:T.BufferGeometry,offset:number,finish=bronze) {
			const mesh=new T.Mesh(shape,finish);
			mesh.castShadow=finish===bronze;
			mesh.receiveShadow=true;
			mesh.position.y=offset;
			fixture.add(mesh);
			return mesh;
		}
		if(projection) {
			fitting(new T.BoxGeometry(0.06,0.34,0.14),-0.21).position.x=-projection;
			fitting(new T.BoxGeometry(Math.abs(projection),0.042,0.049),-0.28).position.x=-projection/2;
		} else {
			fitting(new T.CylinderGeometry(0.043,0.065,3.42,8),-1.97);
			fitting(new T.CylinderGeometry(0.089,0.139,0.71,8),-2.23);
		}
		fitting(new T.CylinderGeometry(0.084,0.04,0.12,8),-0.228);
		fitting(new T.CylinderGeometry(0.127,0.086,0.32,6),0,glass);
		for(let i=0;i<6;i++) {
			const a=i*Math.PI/3;
			const bar=fitting(new T.BoxGeometry(0.013,0.33,0.013),0);
			bar.position.set(0.107*Math.sin(a),0,0.107*Math.cos(a));
			bar.rotation.set(0.128,a,0,'YXZ');
		}
		fitting(new T.CylinderGeometry(0.104,0.085,0.041,6),-0.16);
		fitting(new T.CylinderGeometry(0.034,0.174,0.127,6),0.218);
		fitting(new T.SphereGeometry(0.031,8,6),0.3);
		batchRigidParts(fixture);
		building.add(fixture);
	}
	const power={value:1};
	return {power,setPower(on:boolean) {
		power.value=on ? 1 : 0;
		glass.emissiveIntensity=on ? 2.3 : 0;
	}};
}

// Exterior materials use a separate sky model. Evaluate the short-range
// diffuse contribution there, without shadow cameras or global Three lights.
// A wall bracket only illuminates the side of the wall it is mounted on.
// Terrain materials reserve their fragment texture units for surveyed imagery,
// normal maps and sun shadows. Sample lamp visibility on terrain vertices.
export const terrainVisibility='varying vec4 groundLampMask[3];\n';
export function shadeTerrain(mesh:T.Mesh, masks:Int32Array|undefined,
	grid:{west:number;bottom:number;south:number;scale:number;columns:number;levels:number;rows:number}) {
	const vertices=mesh.geometry.getAttribute('position');
	const attributes=Array.from({length:3},()=>new Uint8Array(vertices.count*4).fill(255));
	const point=new T.Vector3();
	mesh.updateWorldMatrix(true,false);
	for(let i=0;masks && i<vertices.count;i++) {
		point.fromBufferAttribute(vertices,i).applyMatrix4(mesh.matrixWorld);
		const site=fromEstate(point.x,point.z);
		const x=Math.floor((site.z-houseOrigin.z-grid.west)*grid.scale);
		const y=Math.floor((point.y+0.08-grid.bottom)*grid.scale);
		const z=Math.floor((site.x-houseOrigin.x-grid.south)*grid.scale);
		if(x<0 || y<0 || z<0 || x>=grid.columns*4 || y>=grid.levels*4 || z>=grid.rows*4) continue;
		let index=(x>>2)+grid.columns*((y>>2)+grid.levels*(z>>2));
		const head=masks[index]!;
		if(head<0) index=-head+(x&3)+4*(y&3)+16*(z&3);
		const bits=masks[index]!;
		for(let lamp=0;lamp<estateLamps.length;lamp++)
			if(bits & (1<<lamp)) attributes[lamp>>2]![4*i+(lamp&3)]=0;
	}
	for(const [index,mask] of attributes.entries())
		mesh.geometry.setAttribute('lampMask'+index,new T.Uint8BufferAttribute(mask,4,true));
}

export const lanternLight=(terrain:boolean)=>`
uniform float estatePower;
float lanternFalloff(vec3 p,vec3 n,vec3 source,float visible) {
	vec3 delta=source-p;
	float d2=dot(delta,delta);
	if(d2>49.) return 0.;
	// Shadow rays and their receivers share east, height, north coordinates.

	float cosine=max(0.,dot(delta,n)*inversesqrt(max(0.001,d2)));
	float shade=smoothstep(-1.15,0.35,delta.y);
	return visible*(0.04+cosine)*shade*(1.-smoothstep(20.,49.,d2))/(0.49+d2);
}
vec3 estateLight(vec3 p,vec3 n) {
	if(estatePower==0.) return vec3(0.);
	float flux=0.;
	${terrain ? '' : `FixtureShadow mask=blockedFixtures(vec3(p.z-(${houseOrigin.z}),p.y,p.x-(${houseOrigin.x}))+0.08*n.zyx,n.zyx);`}
	${estateLamps.map(({x,y,z},i)=>
		`flux+=lanternFalloff(p,n,vec3(${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}),${terrain ? `groundLampMask[${Math.floor(i/4)}][${i%4}]` : `fixtureVisibility(mask,${i})`});`
	).join('\n')}
	return vec3(1.,0.54,0.23)*${electricFittings.lantern.intensity.toFixed(4)}*flux;
}
`;
