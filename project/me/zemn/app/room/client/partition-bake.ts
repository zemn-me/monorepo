import type { RoomVisibility } from './chamber-visibility.js';
import * as T from 'three';
import { joinBoxFaces } from './coplanar-boxes.js';
import { batchRigidParts } from './rigid-parts.js';

interface Field {
	offset:number;
	length:number;
	itemSize:number;
	normalized:boolean;
	type:'Float32Array'|'Uint16Array'|'Uint32Array';
}
interface Surface {
	attributes:Record<string,Field>;
	index?:Field;
	groups:T.BufferGeometry['groups'];
}
interface Batch {
	material: number;
	geometry: number | Surface;
	instances?:Field;
	shadows: [boolean,boolean];
	layers: number;
	order: number;
}
export interface PartitionBake {
	originalCount: number;
	children: (number | Batch)[];
	trimmed: [number,Surface][];
}
export type FinishPartitions = (group:T.Group, unit:T.BoxGeometry)=>void;

export const joinPartitions:FinishPartitions=(group,unit)=>{
	joinBoxFaces(group.children,unit);
	batchRigidParts(group);
};

// The assembly owns all interaction, material and floor-contact state.
// Replay only the changes that joining its stationary meshes would make.
export function installPartitions(group:T.Group, {geometry:bake,bytes,offset}:HouseBake) {
	const originals=group.children.slice();
	if(originals.length!==bake.originalCount) throw new Error('Partition bake does not match the floor plan');
	const types={Float32Array,Uint16Array,Uint32Array};
	function attribute(field:Field) {
		return new T.BufferAttribute(new types[field.type](bytes,offset+field.offset,field.length),field.itemSize,field.normalized);
	}
	function surface(data:Surface) {
		const shape=new T.BufferGeometry();
		for(const [name,field] of Object.entries(data.attributes)) shape.setAttribute(name,attribute(field));
		if(data.index) shape.setIndex(attribute(data.index));
		shape.groups=data.groups;
		return shape;
	}
	const children=bake.children.map(child=>{
		if(typeof child==='number') return originals[child]!;
		const material=(originals[child.material] as T.Mesh).material;
		const geometry=typeof child.geometry==='number' ? (originals[child.geometry] as T.Mesh).geometry : surface(child.geometry);
		let mesh:T.Mesh;
		if(child.instances) {
			const batch=new T.InstancedMesh(geometry,material,child.instances.length/16);
			batch.instanceMatrix.array.set(attribute(child.instances).array);
			mesh=batch;
		} else mesh=new T.Mesh(geometry,material);
		[mesh.castShadow,mesh.receiveShadow]=child.shadows;
		mesh.layers.mask=child.layers;
		mesh.renderOrder=child.order;
		return mesh;
	});
	for(const [index,data] of bake.trimmed) (originals[index] as T.Mesh).geometry=surface(data);
	group.clear();
	group.add(...children);
}

interface PacketHeader { geometry:PartitionBake; visibility:RoomVisibility; acoustics?:import('./house-acoustics.js').ChamberDecays }
export interface HouseBake extends PacketHeader { bytes:ArrayBuffer; offset:number }
export function readPartitionBake(bytes:ArrayBuffer):HouseBake {
	const length=new DataView(bytes).getUint32(0,true);
	const header:PacketHeader=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,4,length)));
	return {...header,bytes,offset:4+Math.ceil(length/4)*4};
}
