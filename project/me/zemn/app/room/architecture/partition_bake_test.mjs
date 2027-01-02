import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {buildHousePartitions} from '../client/country-house-interior.js';
import {installPartitions,joinPartitions,readPartitionBake} from '../client/partition-bake.js';

const raw=readFileSync(new URL('./partitions.bin',import.meta.url));
const bake=readPartitionBake(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength));
function assemble(finish) {
	let parts;
	buildHousePartitions(new T.Group(),new T.MeshStandardMaterial(),new T.MeshStandardMaterial(),new T.Texture(),undefined,(group,unit)=>{
		const originals=group.children.slice();
		const materials=new Map(originals.filter(mesh=>mesh.isMesh).map((mesh,i)=>[mesh.material,i]));
		finish(group,unit);
		group.updateMatrixWorld(true);
		parts=group.children.map(mesh=>({
			original:originals.indexOf(mesh), material:materials.get(mesh.material),
			matrix:mesh.matrix.toArray(),name:mesh.name,
			draw:mesh.isMesh && {
				shadows:[mesh.castShadow,mesh.receiveShadow],order:mesh.renderOrder,layers:mesh.layers.mask,
				instances:mesh.instanceMatrix?.array,index:mesh.geometry.index?.array,
				groups:mesh.geometry.groups,
				attributes:Object.fromEntries(Object.entries(mesh.geometry.attributes).map(([key,a])=>
					[key,[a.itemSize,a.normalized,a.array]])),
			},
		}));
	});
	return parts;
}
assert.deepEqual(assemble(group=>installPartitions(group,bake)),assemble(joinPartitions));

const hall=bake.acoustics['0/Hall'],study=bake.acoustics['1/Study'];
assert.ok(hall.rt60>study.rt60 && hall.onset>study.onset);
