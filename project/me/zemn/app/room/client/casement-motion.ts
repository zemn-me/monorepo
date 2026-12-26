import { Spring } from './spring.js';
import * as T from 'three';

export type CasementSound = (leaf:object,pivot:T.Vector3,speed:number,opening:boolean,mass:number)=>void;

// Four-millimetre glazing and a light iron perimeter, in kg.
function glazedLeafMass(width:number,height:number) {
	return 2500*.004*width*height + 7800*.016*.018*2*(width+height);
}

// One outward swing for both the study fittings and the other elevations.
export function casementSwing(direction: number, width:number, height:number, worldPivot:()=>T.Vector3, setAngle: (angle: number) => void) {
	const motion=new Spring();
	const mass=glazedLeafMass(width,height);
	let target=0;
	return {
		get ajar() { return motion.value !== 0 || target !== 0; },
		toggle() { target = target === 0 ? direction * Math.PI * 0.485 : 0; },
		advance(dt: number, sound?:CasementSound) {
			if (motion.value === target) return false;
			motion.aim(target);
			const moving=motion.advance(dt,18);
			setAngle(motion.value);
			sound?.(motion,worldPivot(),Math.abs(motion.speed),direction*motion.speed>0,mass);
			return moving;
		},
	};
}

// The house draws the casements in spatial batches. Opening a light updates
// just its glass, iron and catch in those batches, including their pick shapes.
export function elevationCasement(pivot: T.Vector3, direction: number, width: number,height:number) {
	const slots: {batch: T.InstancedMesh; index: number; closed: T.Matrix4}[] = [];
	const rotation = new T.Matrix4(), placed = new T.Matrix4();
	const point=new T.Vector3();
	const swing = casementSwing(direction,width,height,()=>slots[0]!.batch.localToWorld(point.copy(pivot)), angle => {
		rotation.makeRotationY(angle).setPosition(pivot);
		for (const {batch,index,closed} of slots) {
			batch.setMatrixAt(index, placed.multiplyMatrices(rotation, closed));
			batch.instanceMatrix.addUpdateRange(index * 16, 16);
			batch.instanceMatrix.needsUpdate = true;
		}
	});
	return {toggle:swing.toggle, advance:swing.advance, get ajar() { return swing.ajar; }, width, attach(batch: T.InstancedMesh, index: number, part: T.Mesh) {
		part.updateMatrix();
		batch.setMatrixAt(index,part.matrix);
		const closed = part.matrix.clone();
		closed.elements[12]! -= pivot.x;
		closed.elements[13]! -= pivot.y;
		closed.elements[14]! -= pivot.z;
		slots.push({batch,index,closed});
	}};
}
export type ElevationCasement = ReturnType<typeof elevationCasement>;

export function batchElevationCasements(bay: T.Group, fittings: ReadonlyMap<T.Object3D, ElevationCasement>) {
	const bins = new Map<T.Material,T.Mesh<T.BufferGeometry,T.Material>[]>();
	for (const part of bay.children) {
		if (!(part instanceof T.Mesh) || !fittings.has(part)) continue;
		const bin = bins.get(part.material);
		if (bin) bin.push(part);
		else bins.set(part.material,[part]);
	}
	for (const [material,parts] of bins) {
		let geometry = parts[0]!.geometry;
		if (parts[0]!.userData.windowUV) {
			geometry = geometry.clone();
			for (const [name,size] of [['windowUV',4],['windowCentre',3]] as const) {
				const values = Float32Array.from(parts.flatMap(part => part.userData[name]));
				geometry.setAttribute(name,new T.InstancedBufferAttribute(values,size));
			}
		}
		const batch = new T.InstancedMesh(geometry,material,parts.length);
		batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
		const leaves = parts.map(part => fittings.get(part)!);
		batch.castShadow = parts[0]!.castShadow;
		batch.receiveShadow = true;
		parts.forEach((part,i) => leaves[i]!.attach(batch,i,part));
		batch.computeBoundingSphere();
		// Keep culling and ray tests conservative throughout a quarter-turn.
		const reach = 2 * Math.max(...leaves.map(leaf => leaf.width));
		batch.boundingSphere!.radius += reach;
		batch.computeBoundingBox();
		batch.boundingBox!.expandByVector(new T.Vector3(reach,0,reach));
		batch.userData.casementAt = (index: number) => leaves[index];
		bay.remove(...parts);
		bay.add(batch);
	}
}
