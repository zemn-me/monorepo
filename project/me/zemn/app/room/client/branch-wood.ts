import * as T from 'three';

export function shootTip(root: T.Vector3, bearing: number, reach: number, rise: number) {
	return root.clone().add(new T.Vector3(Math.cos(bearing)*reach,rise,Math.sin(bearing)*reach));
}

// Sweep tapered limbs between measured junctions. Each ring has its own
// texture coordinates so bark runs along the wood even when a fork bends.
export function branchWood(sides: number) {
	const reference = new T.Vector3(-1,0,0);
	const positions: number[] = [], normals: number[] = [], uv: number[] = [], indices: number[] = [];
	function limb(a: T.Vector3, b: T.Vector3, foot: number, tip: number) {
		const along = b.clone().sub(a).normalize();
		const across = along.clone().cross(reference);
		if (across.lengthSq() < 0.001) across.set(0,0,1).cross(along);
		across.normalize();
		const other = along.clone().cross(across);
		const start = positions.length / 3, length = a.distanceTo(b);
		for (let j = 0; j <= sides; j++) {
			const angle = 2 * Math.PI * j / sides;
			const n = across.clone().multiplyScalar(Math.cos(angle)).addScaledVector(other,Math.sin(angle));
			for (const [point,radius,distance] of [[a,foot,0],[b,tip,length]] as const) {
				positions.push(point.x+radius*n.x,point.y+radius*n.y,point.z+radius*n.z);
				normals.push(n.x,n.y,n.z);
				uv.push(j/sides,distance);
			}
			if (j < sides) {
				const i = start + 2*j;
				indices.push(i,i+2,i+1,i+1,i+2,i+3);
			}
		}
	}
	function geometry() {
		const g = new T.BufferGeometry();
		g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
		g.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
		g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
		g.setIndex(indices);
		return g;
	}
	return {limb,geometry};
}
