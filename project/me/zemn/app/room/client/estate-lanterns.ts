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
	glass.userData.optics='lantern';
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
export const terrainVisibility=`varying vec4 groundLampMask[${Math.ceil(estateLamps.length/4)}];\n`;
const lanternPositions=`const vec3 lanterns[${estateLamps.length}]=vec3[](
	${estateLamps.map(({x,y,z})=>`vec3(${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)})`).join(',')});`;
export const terrainShadowVertex=`
	${lanternPositions}
	for(int i=0;i<${estateLamps.length};i++){
		vec3 ray=site.zyx-lanterns[i].zyx;
		float direct=receiverRadiance(i,site.zyx-vec3(${houseOrigin.z.toFixed(6)},0.,${houseOrigin.x.toFixed(6)}),vec3(0.,1.,0.));
		float cosine=max(0.,-ray.y*inversesqrt(max(.001,dot(ray,ray))));
		float projected=
			(dot(ray,ray)<7.2*7.2 ? fixtureVisibility(i,ray,vec3(0.,1.,0.)) : 1.)*(.04+cosine)/(.49+dot(ray,ray));
		groundLampMask[i/4][i%4]=direct>=0. ? mix(projected,3.14159265*direct,receiverWeight(ray)) : projected;
	}`;
export const lanternLight=(terrain:boolean)=>`
uniform float estatePower;
vec3 estateLight(vec3 p,vec3 n) {
	if(estatePower==0.) return vec3(0.);
	${lanternPositions}
	float flux=0.;
	for(int i=0;i<${estateLamps.length};i++){
		vec3 delta=lanterns[i]-p;
		float d2=dot(delta,delta);
		if(d2>49.) continue;
		float visible=${terrain ? 'groundLampMask[i/4][i%4]' : 'fixtureVisibility(i,-delta.zyx,n.zyx)'};
		float cosine=max(0.,dot(delta,n)*inversesqrt(max(0.001,d2)));
		float shade=smoothstep(-1.15,0.35,delta.y);
		${terrain ? 'float intensity=visible;' : `float direct=receiverRadiance(i,p.zyx-vec3(${houseOrigin.z.toFixed(6)},0.,${houseOrigin.x.toFixed(6)}),n.zyx);
		float projected=visible*(.04+cosine)/(.49+d2);
		float intensity=direct>=0. ? mix(projected,direct*3.14159265,receiverWeight(delta)) : projected;`}
		flux+=intensity*shade*(1.-smoothstep(20.,49.,d2));
	}
	return vec3(1.,0.54,0.23)*${electricFittings.lantern.intensity.toFixed(4)}*flux;
}
`;
