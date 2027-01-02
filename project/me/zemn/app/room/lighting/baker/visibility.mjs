import * as T from 'three';

// Only transport parameters shared by many faces belong in a shader slot.
// Linear RGB, including the per-instance dye, stays in the triangle stream.
export function finishProfile(part,m) {
	const d=m.userData;
	if(part.isReflector) return {kind:'mirror',metalness:1,roughness:.012};
	if(d.optics || d.leadedPane || d.reflectingPane || m.transmission>0 ||
		d.emitsLight || part.userData.emitsLight || d.lampHousing || part.userData.lampHousing) return;
	const known=m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshBasicMaterial || m.isMeshPhongMaterial;
	const contact=d.contactMaterial==='drapery' ? 'fabric' : d.contactMaterial;
	const kind=d.finish ?? (d.orchardLeaf || part.userData.orchardPart==='leaves' ? 'foliage' :
		m.metalness>0 ? 'metal' : m.sheen>0 ? 'fabric' :
		m.map?.userData.finish ?? contact ?? (known?'diffuse':undefined));
	if(!['mirror','wood','metal','fabric','ceramic','plaster','stone','foliage','leather','paper','diffuse','solid','atmosphere','glass'].includes(kind))
		throw Error('Missing Cycles finish: '+[part.name,m.name,m.type,kind].join(' '));
	const roughness=m.roughness ?? (kind==='wood'?.48:.85);
	return {kind,roughness,metalness:m.metalness || (kind==='metal'?.74:0),
		coat:m.clearcoat || (kind==='wood'?.34:kind==='ceramic'?.65:0),
		coatRoughness:m.clearcoat ? m.clearcoatRoughness : roughness*.7,
		sheen:m.sheen || (kind==='fabric'?.32:0),sheenRoughness:m.sheen ? m.sheenRoughness : .8};
}

export function linearMean(data,cutoff=0,srgb=true) {
	const linear=Array.from({length:256},(_,i)=>srgb ? new T.Color(i/255,0,0).convertSRGBToLinear().r : i/255);
	const sum=[0,0,0];
	let weight=0;
	for(let i=0;i<data.length;i+=4) {
		const a=data[i+3]/255;
		if(a<cutoff) continue;
		for(let j=0;j<3;j++) sum[j]+=linear[data[i+j]]*a;
		weight+=a;
	}
	if(!weight) throw Error('Empty transport texture');
	return sum.map(x=>x/weight);
}

// Sources, optional six-coordinate bounds, and the grid use the same axes.
// Iterate draw calls independently of the renderer's shadow map flags. Keep
// the Cycles export streaming: it does not need a second in-memory BVH.
export function* visibleTriangles({scene, toGrid=p=>p, exclude=()=>false, excludeMaterial=()=>false, reflectance}) {
	scene.updateMatrixWorld(true);
	const matrix = new T.Matrix4();
	function* collect(part, selected=false) {
		if ((!selected && !part.visible) || exclude(part)) return;
		if (part.isMesh) {
			const g = part.geometry, pos = g.attributes.position;
			const groups=Array.isArray(part.material) ? g.groups.map(group=>({...group,material:part.material[group.materialIndex]})) :
				[{start:0,count:g.index?.count ?? pos.count,material:part.material}];
			for(const {start,count,material} of groups) {
				if(!material?.visible || !material.colorWrite || (material.transparent && material.opacity<=0) || excludeMaterial(material)) continue;
				const base=reflectance?.(part,material) ?? material.color ?? new T.Color(.45,.45,.45);
				const colours=material.vertexColors && g.attributes.color;
				for (let i = 0; i < (part.isInstancedMesh ? part.count : 1); i++) {
					matrix.identity();
					if (part.isInstancedMesh) part.getMatrixAt(i, matrix);
					matrix.premultiply(part.matrixWorld);
					const colour=base.clone();
					if(part.isInstancedMesh && part.instanceColor) {
						const tint=new T.Color();
						part.getColorAt(i,tint);
						colour.multiply(tint);
					}
					const reflected=matrix.determinant()<0;
					const albedo=Math.min(1,.2126*colour.r+.7152*colour.g+.0722*colour.b);
					const verts = Array.from({length:pos.count}, (_, k) => {
						const p = part.getVertexPosition(k,new T.Vector3()).applyMatrix4(matrix);
						return toGrid(p);
					});
					for (let k=Math.max(start,g.drawRange.start); k+2<Math.min(start+count,g.drawRange.start+g.drawRange.count,g.index?.count ?? pos.count); k+=3) {
						const ids=[0,1,2].map(j=>g.index ? g.index.getX(k+j) : k+j);
						const points=ids.map(id=>verts[id]);
						const tri = new T.Triangle(...points);
						if (tri.getArea() === 0) continue;
						tri.albedo = albedo;
						tri.colour = colour;
						if(colours) {
							const average=new T.Color(0,0,0),v=new T.Color();
							for(const id of ids) average.add(v.fromBufferAttribute(colours,id));
							tri.colour=average.multiplyScalar(1/3).multiply(colour);
							tri.albedo=Math.min(1,.2126*tri.colour.r+.7152*tri.colour.g+.0722*tri.colour.b);
						}
						yield {tri,part,material,instance:i,reflected,ids};
					}
				}
			}
		}
		// A camera has not visited this scene. Its initial visibility often
		// selects the distant proxy. Bake just the finest representation.
		for (const child of part.children) {
			const level=part.isLOD ? part.levels.findIndex(l=>l.object===child) : -1;
			if(level<=0) yield* collect(child,level===0);
		}
	}
	yield* collect(scene);
}

// Keep the occlusion BVH binary. Cycles receives the actual optical model
// independently, including the glazing that is invisible to this BVH.
export function transportMaterial(material) {
	const data=material.userData;
	const kind=data.optics ?? (data.leadedPane || data.reflectingPane || material.transmission>0 ? 'glass' : undefined);
	if(!kind || kind==='emitter') return;
	if(kind==="water") return {kind,ior:1.333,roughness:material.roughness ?? .04};
	return {kind,ior:material.ior ?? 1.52, ...data.reed};
}

export function transportOpacity(part, material) {
	if(material.userData.finish==='atmosphere' || part.userData.emitsLight || part.userData.lampHousing || material.userData.lampHousing ||
		material.userData.leadedPane || material.userData.reflectingPane || material.userData.optics || material.userData.emitsLight) return 0;
	if(material.transmission>0) return 1-material.transmission;
	if(material.transparent) return material.opacity<1 ? material.opacity : material.depthWrite ? 1 : 0;
	return 1;
}

export function fixtureTracer(options) {
	const triangles = [];
	for(const {tri,part,material} of visibleTriangles(options)) {
		if(transportOpacity(part,material)<1) continue;
		tri.bounds = new T.Box3().setFromPoints([tri.a,tri.b,tri.c]);
		tri.centre = tri.bounds.getCenter(new T.Vector3());
		triangles.push(tri);
	}

	// A median-split BVH prunes rays outside the bounds of each triangle group.
	function tree(items) {
		const bounds = new T.Box3();
		for (const tri of items) bounds.union(tri.bounds);
		if (items.length <= 12) return {bounds,items};
		const size = bounds.getSize(new T.Vector3());
		const axis = size.x > size.y && size.x > size.z ? 'x' : size.y > size.z ? 'y' : 'z';
		items.sort((a,b) => a.centre[axis]-b.centre[axis]);
		const mid = Math.floor(items.length/2);
		return {bounds,left:tree(items.slice(0,mid)),right:tree(items.slice(mid))};
	}
	const root = tree(triangles);
	const ray = new T.Ray(), hit = new T.Vector3();
	let blocker;
	const lastBlocker=new Map();
	function obscures(triangle,rangeSquared) {
		if(!ray.intersectTriangle(triangle.a,triangle.b,triangle.c,false,hit)) return false;
		const d=hit.distanceToSquared(ray.origin);
		return d>0.000001 && d<rangeSquared;
	}
	function blocked(node, rangeSquared) {
		if (!node.bounds.containsPoint(ray.origin) &&
			(!ray.intersectBox(node.bounds,hit) || hit.distanceToSquared(ray.origin)>=rangeSquared)) return false;
		if (!node.items) return blocked(node.left,rangeSquared) || blocked(node.right,rangeSquared);
		for (const tri of node.items) {
			if(obscures(tri,rangeSquared)) {blocker=tri;return true;}
		}
		return false;
	}
	// Find the nearest fixed surface for diffuse transport. Keep segment
	// visibility separate so direct shadow rays can still stop at the first hit.
	function surface(origin,direction,range) {
		ray.set(origin,direction);
		let nearest=range*range, surface;
		function search(node) {
			if (!node.bounds.containsPoint(origin) && (!ray.intersectBox(node.bounds,hit) ||
				hit.distanceToSquared(origin)>=nearest)) return;
			if (!node.items) { search(node.left); search(node.right); return; }
			for (const triangle of node.items) {
				if (!ray.intersectTriangle(triangle.a,triangle.b,triangle.c,false,hit)) continue;
				const distance=hit.distanceToSquared(origin);
				if (distance<0.000001 || distance>=nearest) continue;
				surface=triangle;
				nearest=distance;
			}
		}
		search(root);
		if (!surface) return;
		const normal=surface.getNormal(new T.Vector3());
		if (normal.dot(direction)>0) normal.negate();
		return {point:origin.clone().addScaledVector(direction,Math.sqrt(nearest)),normal,albedo:surface.albedo};
	}
	return {ray, surface, *surfaces() {
		for(const triangle of triangles) yield triangle;
	}, blocked(distance,source) {
		// Adjacent shadow rays often meet the same wall. Re-test the actual
		// triangle on the current segment before walking the BVH again.
		const cached=lastBlocker.get(source);
		if(cached && obscures(cached,distance)) return true;
		if(!blocked(root,distance)) return false;
		lastBlocker.set(source,blocker);
		return true;
	}};
}
