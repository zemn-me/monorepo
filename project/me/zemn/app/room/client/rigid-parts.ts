import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Share triangle corners only when every stored attribute matches bit for bit.
// The CAD joinery has flat creases and separate UV charts at the same position.
export function indexSurface(geometry: T.BufferGeometry) {
	if (geometry.index) return;
	const attributes = Object.entries(geometry.attributes);
	const fields = attributes.map(([, attribute]) => {
		if (!(attribute instanceof T.BufferAttribute) || !(attribute.array instanceof Float32Array))
			throw new Error('Expected float vertex attributes for an unindexed surface');
		return { attribute, words: new Uint16Array(attribute.array.buffer, attribute.array.byteOffset, attribute.array.length * 2) };
	});
	const count = geometry.getAttribute('position').count;
	const vertices = new Map<string, number>(), firstCorner: number[] = [], indices: number[] = [];
	const words = new Uint16Array(fields.reduce((size, field) => size + field.attribute.itemSize * 2, 0));
	for (let corner = 0; corner < count; corner++) {
		let offset = 0;
		for (const field of fields) {
			const size = field.attribute.itemSize * 2, start = corner * size;
			for (let j = 0; j < size; j++) words[offset++] = field.words[start + j]!;
		}
		const key = String.fromCharCode(...words);
		let index = vertices.get(key);
		if (index === undefined) {
			index = firstCorner.length;
			vertices.set(key, index);
			firstCorner.push(corner);
		}
		indices.push(index);
	}
	for (const [name, attribute] of attributes) {
		const size = attribute.itemSize, data = new Float32Array(firstCorner.length * size);
		for (let i = 0; i < firstCorner.length; i++)
			for (let j = 0; j < size; j++) data[i * size + j] = attribute.array[firstCorner[i]! * size + j]!;
		geometry.setAttribute(name, new T.BufferAttribute(data, size, attribute.normalized));
	}
	geometry.setIndex(indices);
}

export interface PlacedGeometry {
	geometry: T.BufferGeometry;
	matrix: T.Matrix4;
}

export function joinPlacedGeometry(parts: readonly PlacedGeometry[]) {
	const cuts = parts.map(part => part.geometry.clone().applyMatrix4(part.matrix));
	const joined = mergeGeometries(cuts);
	for (const cut of cuts) cut.dispose();
	return joined;
}

// Called by the maker of a rigid assembly, before it is attached to a
// moving parent. Named parts, pick targets and separately animated child
// groups keep their individual identities.
export function batchRigidParts(parent: T.Object3D, mergeUnique = true) {
	const bins = new Map<T.Material, Map<string, T.Mesh[]>>();
	for (const part of parent.children) {
		if (!(part instanceof T.Mesh) || part.parent !== parent || part instanceof T.InstancedMesh ||
			part.children.length || !part.visible || part.name || Object.keys(part.userData).length ||
			Array.isArray(part.material) || part.material.transparent || !part.material.visible ||
			Object.keys(part.geometry.morphAttributes).length || part.geometry.drawRange.start !== 0 || part.geometry.drawRange.count !== Infinity) continue;
		if (part.matrixAutoUpdate) part.updateMatrix();
		if (part.matrix.determinant() <= 0) continue;
		const g = part.geometry;
		const key = [part.layers.mask,part.castShadow,part.receiveShadow,part.renderOrder,
			g.index !== null,Object.keys(g.attributes).sort().join(',')].join('/');
		let layouts = bins.get(part.material);
		if (!layouts) bins.set(part.material,layouts = new Map());
		let pieces = layouts.get(key);
		if (!pieces) layouts.set(key,pieces = []);
		pieces.push(part);
	}
	for (const [material, layouts] of bins) for (const pieces of layouts.values()) {
		if (pieces.length < 2) continue;
		const shapes = new Map<T.BufferGeometry,T.Mesh[]>();
		for (const part of pieces) {
			let copies = shapes.get(part.geometry);
			if (!copies) shapes.set(part.geometry,copies = []);
			copies.push(part);
		}
		function replace(originals: T.Mesh[], mesh: T.Mesh) {
			const first = originals[0]!;
			mesh.layers.mask = first.layers.mask;
			mesh.renderOrder = first.renderOrder;
			mesh.castShadow = first.castShadow;
			mesh.receiveShadow = first.receiveShadow;
			mesh.updateMatrix();
			mesh.matrixAutoUpdate=false;
			parent.remove(...originals);
			parent.add(mesh);
		}
		const unique: T.Mesh[] = [];
		for (const [geometry,copies] of shapes) {
			if (copies.length === 1) { unique.push(copies[0]!); continue; }
			const batch = new T.InstancedMesh(geometry, material, copies.length);
			copies.forEach((part,i) => batch.setMatrixAt(i,part.matrix));
			replace(copies,batch);
		}
		if (!mergeUnique || unique.length < 2) continue;
		const joined = joinPlacedGeometry(unique);
		if (joined) replace(unique,new T.Mesh(joined,material));
	}
}

// Three recomposes rigid fittings at every draw, including every reflection
// face. Track local poses and the installed parent transform independently:
// a world-position query may already have updated a moving ancestor.
export function retainRoomTransforms(root: T.Object3D) {
	root.traverse(part => {
		// Invisible groups still incur a recursive world-matrix traversal in
		// Three. Keep explicit world-space queries live and propagate any
		// missed parent changes before the first visible frame.
		if (part instanceof T.Group && part.children.length && part.updateMatrixWorld === T.Object3D.prototype.updateMatrixWorld) {
			let initialized=false, deferred=false;
			part.updateMatrixWorld=function(force) {
				if(initialized && !this.visible) {
					this.matrixWorldNeedsUpdate=true;
					deferred=true;
					return;
				}
				T.Object3D.prototype.updateMatrixWorld.call(this,force || deferred);
				initialized=true;
				deferred=false;
			};
		}
		if (!part.matrixAutoUpdate || part.updateMatrix !== T.Object3D.prototype.updateMatrix) return;
		const position = part.position.clone(), rotation = part.quaternion.clone(), scale = part.scale.clone();
		// World-space queries may consume a pending local change before the
		// scene traverses its children. Carry that change to the next traversal.
		const updateWorld=part.updateWorldMatrix as (parents:boolean,children:boolean,force?:boolean)=>boolean;
		part.updateWorldMatrix=function(parents,children,force) {
			const changed=updateWorld.call(this,parents,children,force);
			if(changed && !children && this.children.length) this.matrixWorldNeedsUpdate=true;
			return changed;
		};
		let parent: T.Object3D | null = null;
		let hadPivot=!!part.pivot;
		part.updateMatrix();
		const local = part.matrix.clone();
		part.updateMatrix = function () {
			if (this.pivot || hadPivot || !position.equals(this.position) || !rotation.equals(this.quaternion) ||
				!scale.equals(this.scale) || !local.equals(this.matrix)) {
				T.Object3D.prototype.updateMatrix.call(this);
				position.copy(this.position);
				rotation.copy(this.quaternion);
				scale.copy(this.scale);
				local.copy(this.matrix);
				hadPivot=!!this.pivot;
			}
			if (parent !== this.parent) {
				parent = this.parent;
				this.matrixWorldNeedsUpdate = true;
			}
		};
	});
}

// Exterior bays share axes with the shell. Keep the original geometry and
// instance transforms while submitting repeated masonry and joinery together.
export function joinRigidBays(parent:T.Group, bays:Iterable<T.Group>) {
	const groups=new Map<string,T.InstancedMesh[]>();
	for(const bay of bays) for(const mesh of bay.children) {
		if(!(mesh instanceof T.InstancedMesh) || mesh.instanceColor || mesh.morphTexture ||
			mesh.name || mesh.children.length || !mesh.visible || Object.keys(mesh.userData).length ||
			Array.isArray(mesh.material) || mesh.material.transparent) continue;
		mesh.computeBoundingSphere();
		const centre=mesh.boundingSphere!.center;
		const key=[mesh.geometry.id,mesh.material.id,mesh.castShadow,mesh.receiveShadow,mesh.layers.mask,
			mesh.renderOrder,Math.floor(centre.x/22),Math.floor(centre.z/22),Math.floor(centre.y/5)].join('/');
		const bin=groups.get(key);
		if(bin) bin.push(mesh);
		else groups.set(key,[mesh]);
	}
	const matrix=new T.Matrix4();
	for(const meshes of groups.values()) {
		if(meshes.length<2) continue;
		const first=meshes[0]!;
		const joined=new T.InstancedMesh(first.geometry,first.material,meshes.reduce((n,m)=>n+m.count,0));
		joined.castShadow=first.castShadow;
		joined.receiveShadow=first.receiveShadow;
		joined.layers.mask=first.layers.mask;
		joined.renderOrder=first.renderOrder;
		let next=0;
		for(const mesh of meshes) {
			mesh.updateMatrix();
			for(let i=0;i<mesh.count;i++) {
				mesh.getMatrixAt(i,matrix);
				joined.setMatrixAt(next++,matrix.premultiply(mesh.matrix));
			}
			mesh.removeFromParent();
		}
		parent.add(joined);
	}
}
