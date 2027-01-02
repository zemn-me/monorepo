import * as T from 'three';

// Large stationary surfaces reject hidden fragments before their materials
// evaluate window irradiance, shadow maps and local reflections. Use the
// installed triangles so reveals and irregular outlines keep their shape.
export function houseDepthMesh(parts:Iterable<T.Object3D>,root:T.Object3D,partitions:readonly {corners:T.Vector3[];closed?:()=>boolean}[]) {
	const positions:number[]=[], panels:{corners:T.Vector3[]}[]=[];
	const panelsSeen=new Set<string>();
	const a=new T.Vector3(), b=new T.Vector3(), c=new T.Vector3();
	const edge=new T.Vector3(), normal=new T.Vector3();
	const local=new T.Matrix4(), instance=new T.Matrix4(), transform=new T.Matrix4();
	root.updateWorldMatrix(true,false);
	const inverse=root.matrixWorld.clone().invert();
	for(const face of partitions) {
		if(face.closed) continue;
		for(const i of [0,1,2,2,3,0,2,1,0,0,3,2]) {
			const v=face.corners[i]!;
			positions.push(v.x,v.y,v.z);
		}
	}
	for(const mesh of parts) {
		if(!(mesh instanceof T.Mesh) || mesh instanceof T.SkinnedMesh || mesh instanceof T.BatchedMesh ||
			mesh.morphTargetInfluences || mesh.layers.mask!==1 || !mesh.visible || mesh.name || Array.isArray(mesh.material)) continue;
		const material=mesh.material;
		if(!material.visible || material.transparent || material.alphaTest || material.alphaMap || material.transmission ||
			material.userData.wind || material.wireframe || material.displacementMap || !material.depthWrite || material.side!==T.FrontSide) continue;
		const geometry=mesh.geometry, points=geometry.getAttribute('position');
		if(!points || points.count>10000 || geometry.drawRange.start!==0 || geometry.drawRange.count!==Infinity) continue;
		const indices=geometry.index;
		mesh.updateWorldMatrix(true,false);
		local.multiplyMatrices(inverse,mesh.matrixWorld);
		const instances=mesh instanceof T.InstancedMesh ? mesh : undefined;
		for(let j=0;j<(instances?.count ?? 1);j++) {
			if(instances) {
				instances.getMatrixAt(j,instance);
				transform.multiplyMatrices(local,instance);
			} else transform.copy(local);
			if(transform.determinant()<=0) continue;
			for(let i=0;i+2<(indices?.count ?? points.count);i+=3) {
				a.fromBufferAttribute(points,indices?.getX(i) ?? i).applyMatrix4(transform);
				b.fromBufferAttribute(points,indices?.getX(i+1) ?? i+1).applyMatrix4(transform);
				c.fromBufferAttribute(points,indices?.getX(i+2) ?? i+2).applyMatrix4(transform);
				if(normal.subVectors(b,a).cross(edge.subVectors(c,a)).lengthSq()<.09) continue;
				positions.push(a.x,a.y,a.z,b.x,b.y,b.z,c.x,c.y,c.z);
				// Recover rectangular faces from the two installed triangles.
				if(i%6!==0 || i+5>=(indices?.count ?? points.count)) continue;
				const points6=[a.clone(),b.clone(),c.clone()];
				for(let k=3;k<6;k++)points6.push(new T.Vector3().fromBufferAttribute(points,indices?.getX(i+k) ?? i+k).applyMatrix4(transform));
				const axis=Math.abs(normal.x)>.999999*normal.length() ? 'x' : Math.abs(normal.z)>.999999*normal.length() ? 'z' : Math.abs(normal.y)>.999999*normal.length() ? 'y' : undefined;
				if(!axis || points6.some(p=>Math.abs(p[axis]-a[axis])>1e-6))continue;
				const bounds=new T.Box3().setFromPoints(points6);
				const u=axis==='x'?'y':'x',v=axis==='z'?'y':'z';
				const w=bounds.max[u]-bounds.min[u],h=bounds.max[v]-bounds.min[v];
				if(w*h<.3 || Math.min(w,h)<.13)continue;
				const ids=points6.map(p=>{
					if(Math.min(Math.abs(p[u]-bounds.min[u]),Math.abs(p[u]-bounds.max[u]))>1e-6 ||
						Math.min(Math.abs(p[v]-bounds.min[v]),Math.abs(p[v]-bounds.max[v]))>1e-6)return -1;
					return Number(p[u]>bounds.min[u]+w/2)+2*Number(p[v]>bounds.min[v]+h/2);
				});
				if(ids.includes(-1) || new Set(ids).size!==4)continue;
				const shared=ids.slice(0,3).filter(id=>ids.slice(3).includes(id));
				if(shared.length!==2 || (shared[0]!^shared[1]!)!==3)continue;
				const key=points6[0]![axis].toFixed(5)+'/'+axis+'/'+[bounds.min[u],bounds.min[v],bounds.max[u],bounds.max[v]].map(n=>n.toFixed(5)).join('/');
				if(!panelsSeen.has(key)){panelsSeen.add(key);panels.push({corners:[0,1,3,2].map(id=>points6[ids.indexOf(id)]!)});}
			}
		}
	}
	const geometry=new T.BufferGeometry();
	geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
	const mesh=new T.Mesh(geometry,new T.MeshBasicMaterial({
		colorWrite:false,polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1,
	}));
	mesh.userData.panels=panels;
	mesh.name='Opaque architectural depth';
	mesh.renderOrder=-1e6;
	mesh.raycast=()=>{};
	return mesh;
}
