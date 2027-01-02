import {bakeChamberDecays} from '../client/house-acoustics.js';
import * as T from 'three';
import {buildHousePartitions} from '../client/country-house-interior.js';
import {joinPartitions} from '../client/partition-bake.js';

// Keep all typed arrays four-byte aligned for zero-copy reads on the client.
const arrays=[];
let byteLength=0;
function field(attribute) {
	const {array,itemSize,normalized}=attribute;
	const offset=byteLength;
	const data=Buffer.from(array.buffer,array.byteOffset,array.byteLength);
	const padding=Buffer.alloc((4-data.length%4)%4);
	arrays.push(data,padding);
	byteLength+=data.length+padding.length;
	return {type:array.constructor.name,length:array.length,offset,itemSize,normalized};
}
function surface(geometry) {
	return {
		attributes:Object.fromEntries(Object.entries(geometry.attributes).map(([key,value])=>[key,field(value)])),
		index:geometry.index && field(geometry.index),groups:geometry.groups,
	};
}

function capture(group,unit) {
	const originals=new Map(group.children.map((object,i)=>[object,i]));
	const materials=new Map(), geometries=new Map();
	for(const [mesh,i] of originals) if(mesh.isMesh) {
		materials.set(mesh.material,i);
		geometries.set(mesh.geometry,i);
	}
	joinPartitions(group,unit);
	const trimmed=[];
	const children=group.children.map(mesh=>{
		if(originals.has(mesh)) {
			const index=originals.get(mesh);
			if(mesh.isMesh && !geometries.has(mesh.geometry)) trimmed.push([index,surface(mesh.geometry)]);
			return index;
		}
		if(!materials.has(mesh.material)) throw new Error('Unexpected new partition material');
		return {
			material:materials.get(mesh.material),
			geometry:geometries.get(mesh.geometry) ?? surface(mesh.geometry),
			instances:mesh.isInstancedMesh ? field(mesh.instanceMatrix) : undefined,
			shadows:[mesh.castShadow,mesh.receiveShadow],layers:mesh.layers.mask,order:mesh.renderOrder,
		};
	});
	return {originalCount:originals.size,children,trimmed};
}

let geometry;
const house=buildHousePartitions(new T.Group(),new T.MeshStandardMaterial(),new T.MeshStandardMaterial(),
	undefined,undefined,(group,unit)=>{geometry=capture(group,unit);});
const visibility=house.userData.chamberPartitions.bakeVisibility();
const header=Buffer.from(JSON.stringify({geometry,visibility,acoustics:bakeChamberDecays(house)}));
const prefix=Buffer.alloc(4);
prefix.writeUInt32LE(header.length);
process.stdout.write(Buffer.concat([prefix,header,Buffer.alloc((4-header.length%4)%4),...arrays]));
