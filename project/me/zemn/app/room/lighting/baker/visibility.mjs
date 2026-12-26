import * as T from 'three';

// Sources, optional six-coordinate bounds, and the grid use the same axes.
export function fixtureTracer({scene, toGrid=p=>p, exclude=()=>false, excludeMaterial=()=>false}) {
	scene.updateMatrixWorld(true);
	const triangles = [];
	const matrix = new T.Matrix4();
	function collect(part) {
		if (!part.visible || exclude(part)) return;
		if (part.isMesh) {
			const g = part.geometry, pos = g.attributes.position;
			const groups=Array.isArray(part.material) ? g.groups.map(group=>({...group,material:part.material[group.materialIndex]})) :
				[{start:0,count:g.index?.count ?? pos.count,material:part.material}];
			for(const {start,count,material} of groups) {
				if(!material?.visible || !material.colorWrite || material.transparent || excludeMaterial(material)) continue;
				for (let i = 0; i < (part.isInstancedMesh ? part.count : 1); i++) {
					matrix.identity();
					if (part.isInstancedMesh) part.getMatrixAt(i, matrix);
					matrix.premultiply(part.matrixWorld);
					const colour=(material.color ?? new T.Color(.45,.45,.45)).clone();
					if(part.isInstancedMesh && part.instanceColor) {
						const tint=new T.Color();
						part.getColorAt(i,tint);
						colour.multiply(tint);
					}
					const albedo=Math.min(1,.2126*colour.r+.7152*colour.g+.0722*colour.b);
					const verts = Array.from({length:pos.count}, (_, k) => {
						const p = new T.Vector3().fromBufferAttribute(pos,k).applyMatrix4(matrix);
						return toGrid(p);
					});
					for (let k=Math.max(start,g.drawRange.start); k+2<Math.min(start+count,g.drawRange.start+g.drawRange.count,g.index?.count ?? pos.count); k+=3) {
						const points = [0,1,2].map(j => verts[g.index ? g.index.getX(k+j) : k+j]);
						const tri = new T.Triangle(...points);
						if (tri.getArea() === 0) continue;
						tri.albedo = albedo;
						tri.colour = colour;
						tri.bounds = new T.Box3().setFromPoints(points);
						tri.centre = tri.bounds.getCenter(new T.Vector3());
						triangles.push(tri);
					}
				}
			}
		}
		for (const child of part.children) collect(child);
	}
	collect(scene);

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

export function bakeFixtureVisibility(options) {
	const {grid:g,sources,bits=sources.map((_,i)=>i),spans=[]}=options;
	const {ray,blocked}=options.tracer ?? fixtureTracer(options);
	const headers=g.columns*g.levels*g.rows, bricks=new Map();
	if(Math.max(...bits)>=23) throw new Error('A chamber exceeds the 23 bits available per receiver');
	const cellOrigin=[g.west,g.bottom,g.south], dimensions=[4*g.columns,4*g.levels,4*g.rows];
	for(const [i,source] of sources.entries()) {
		ray.origin.fromArray(source);
		const limit=spans[i] ?? [...source.map(x=>x-7.2),...source.map(x=>x+7.2)];
		const lo=cellOrigin.map((v,k)=>Math.max(0,Math.ceil((limit[k]-v)*g.scale-0.5)));
		const hi=cellOrigin.map((v,k)=>Math.min(dimensions[k],Math.ceil((limit[k+3]-v)*g.scale-0.5)));
		const bit=1<<bits[i];
		for(let z=lo[2];z<hi[2];z++) for(let y=lo[1];y<hi[1];y++) for(let x=lo[0];x<hi[0];x++){
			ray.direction.set(g.west+(x+0.5)/g.scale-source[0],g.bottom+(y+0.5)/g.scale-source[1],g.south+(z+0.5)/g.scale-source[2]);
			const d=ray.direction.lengthSq();
			if(d<0.0001 || (!spans[i] && d>7.2**2)) continue;
			ray.direction.divideScalar(Math.sqrt(d));
			if(!blocked(d)) continue;
			const index=(x>>2)+g.columns*((y>>2)+g.levels*(z>>2));
			let brick=bricks.get(index);
			if(!brick) bricks.set(index,brick=new Uint32Array(64));
			brick[(x&3)+4*(y&3)+16*(z&3)]|=bit;
		}
	}
	// Uniform bricks need one texel. Deduplicate mixed bricks around repeated
	// walls and pad the last row so the result uploads directly as a texture.
	const table=new Int32Array(headers),details=[],patterns=new Map();
	for(const [index,brick] of bricks) {
		if(brick.every(v=>v===brick[0])) {table[index]=brick[0]; continue;}
		const key=Buffer.from(brick.buffer).toString('base64');
		let addr=patterns.get(key);
		if(addr===undefined){addr=headers+64*details.length;patterns.set(key,addr);details.push(brick);}
		table[index]=-addr;
	}
	return Buffer.concat([Buffer.from(table.buffer),...details.map(tile=>Buffer.from(tile.buffer))]);
}
