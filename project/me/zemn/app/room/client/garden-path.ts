import { batchRigidParts } from './rigid-parts.js';
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// A small, repeating patch of grit breaks up the path at walking distance.
// Mipmaps blend it into the colour of the aggregate further down the garden.
export function gravelSurface(random: () => number) {
	const size = 128,
		data = new Uint8Array(size * size * 4);
	for (let i = 0; i < size * size; i++) {
		const v = 150 + Math.floor(70 * random());
		data.set([v, v, v, 255], i * 4);
	}
	for (let i = 0; i < 1200; i++) {
		const x = Math.floor(random() * (size - 3)),
			y = Math.floor(random() * (size - 3));
		const v = 140 + Math.floor(100 * random());
		for (const [dx, dy, k] of [
			[0, 0, 1],
			[1, 0, 0.93],
			[0, 1, 0.85],
			[1, 1, 0.77],
		] as const)
			data.set(
				[v * k, v * k, v * k, 255],
				4 * ((y + dy) * size + x + dx)
			);
	}
	const tex = new T.DataTexture(data, size, size);
	tex.wrapS = tex.wrapT = T.RepeatWrapping;
	tex.generateMipmaps = true;
	tex.minFilter = T.LinearMipmapLinearFilter;
	tex.magFilter = T.LinearFilter;
	tex.needsUpdate = true;
	return tex;
}

// Patches of turf invade the lightly trodden shoulders. Make individual
// gravel islands persist outside the edge and pockets of grass inside it.
export function gravelMargin() {
	const cols=128, rows=256, data=new Uint8Array(cols*rows*4);
	for (let y=0;y<rows;y++) for (let x=0;x<cols;x++) {
		const u=(x+0.5)/cols, v=(y+0.5)/rows*2*Math.PI;
		const edge=Math.abs(u*2-1);
		const wave=0.12*Math.sin(3*v+u*12)+0.08*Math.cos(7*v-24*u)
			+0.07*Math.sin(16*v+43*u)+0.055*Math.cos(29*v-72*u);
		const grit=0.16*Math.sin(157.3*x+291.1*y)*Math.cos(23.7*x-97.6*y);
		// Diffuse fines stain the soil outside the central bed; individual
		// aggregate islands survive farther out along the shoulders.
		const fines=T.MathUtils.smoothstep(0.86+0.63*wave-edge,0,0.52);
		const islands=T.MathUtils.smoothstep(0.69+wave+grit-edge,0,0.105);
		const coverage=0.34*fines+0.66*islands;
		data.fill(Math.round(255*coverage),4*(y*cols+x),4*(y*cols+x+1));
	}
	const texture=new T.DataTexture(data,cols,rows);
	texture.channel=1;
	texture.wrapT=T.RepeatWrapping;
	texture.generateMipmaps=true;
	texture.minFilter=T.LinearMipmapLinearFilter;
	texture.magFilter=T.LinearFilter;
	texture.needsUpdate=true;
	return texture;
}

// The outer third of each gravel shoulder fades into the surrounding turf.
export function travelledGravel(across:number) {
	return Math.abs(2*across-1)<=2/3;
}

// Index rendered faces in two-metre cells for repeated ground contacts.
// The walks' second UV set also gives lateral position across each shoulder.
export function groundMeshSurface(geometry: T.BufferGeometry) {
	const positions=geometry.getAttribute('position'), uv=geometry.getAttribute('uv1');
	const indices=geometry.index!;
	geometry.computeBoundingBox();
	const cells=new Map<string,number[]>();
	const cell=(v:number)=>Math.floor(v/2);
	const face=new T.Triangle();
	function readFace(i:number) {
		face.a.fromBufferAttribute(positions,indices.getX(i));
		face.b.fromBufferAttribute(positions,indices.getX(i+1));
		face.c.fromBufferAttribute(positions,indices.getX(i+2));
	}
	const bounds=new T.Box3();
	for(let i=0;i<indices.count;i+=3) {
		readFace(i);
		bounds.makeEmpty().expandByPoint(face.a).expandByPoint(face.b).expandByPoint(face.c);
		for(let x=cell(bounds.min.x);x<=cell(bounds.max.x);x++)
			for(let z=cell(bounds.min.z);z<=cell(bounds.max.z);z++) {
				const key=x+','+z, bin=cells.get(key);
				if(bin) bin.push(i);
				else cells.set(key,[i]);
			}
	}
	const ray=new T.Ray(new T.Vector3(),new T.Vector3(0,-1,0));
	const hit=new T.Vector3(), weights=new T.Vector3(), across=new T.Vector3();
	return (x:number,z:number) => {
		let y=-Infinity, walkable=-Infinity;
		ray.origin.set(x,geometry.boundingBox!.max.y+1,z);
		for(const i of cells.get(cell(x)+','+cell(z))??[]) {
			readFace(i);
			if(!ray.intersectTriangle(face.a,face.b,face.c,true,hit)) continue;
			y=Math.max(y,hit.y);
			if(uv) {
				face.getBarycoord(hit,weights);
				across.set(uv.getX(indices.getX(i)),uv.getX(indices.getX(i+1)),uv.getX(indices.getX(i+2)));
				if(!travelledGravel(weights.dot(across))) continue;
			}
			walkable=Math.max(walkable,hit.y);
		}
		return {y,walkable};
	};
}

export function gardenGate(garden: T.Group, x: number, z: number, sandstone: T.Texture) {
	const stone = new T.MeshLambertMaterial({ map: sandstone });
	const mortar = new T.MeshLambertMaterial({color:0x807566});
	const iron = new T.MeshLambertMaterial({ color: 0x38423a });
	function block(
		parent: T.Object3D,
		mat: T.Material,
		px: number,
		py: number,
		pz: number,
		w: number,
		h: number,
		d: number
	) {
		const geometry = mat === stone ? new RoundedBoxGeometry(w,h,d,1,0.008) : new T.BoxGeometry(w,h,d);
		if (mat === stone) {
			const points = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
			// BoxGeometry groups are paired X, Y and Z faces. Every triangle
			// on a face keeps its projection as the normals turn round the bevel.
			for (const { start, count, materialIndex } of geometry.groups) {
				const endFace = materialIndex! < 2;
				const horizontal = materialIndex === 2 || materialIndex === 3;
				for (let i = start; i < start + count; i++) {
					const across = endFace ? pz + points.getZ(i) : px + points.getX(i);
					const rise = horizontal ? pz + points.getZ(i) : py + points.getY(i);
					uv.setXY(i, across / 3, rise / 3);
				}
			}
		}
		const part = new T.Mesh(geometry, mat);
		part.position.set(px, py, pz);
		part.castShadow = part.receiveShadow = true;
		parent.add(part);
		return part;
	}
	for (const side of [-1, 1]) {
		const px = x + 1.22 * side;
		block(garden, mortar, px, -0.33, z, 0.435, 1.2, 0.435);
		for (let course = 0; course < 6; course++) {
			const size = 0.45 + 0.004 * Math.cos(course * 3 + side);
			block(garden, stone, px, -0.83 + 0.20 * course, z, size, 0.192, size);
		}
		block(garden, stone, px, 0.28, z, 0.53, 0.1, 0.53);
		block(garden, stone, px, 0.355, z, 0.42, 0.06, 0.42);
		const gate = new T.Group();
		gate.position.set(px - 0.225 * side, -0.64, z);
		gate.rotation.y = side * 1.1;
		garden.add(gate);
		for (const y of [0.1, 0.66])
			block(gate, iron, -side * 0.49, y, 0, 0.98, 0.036, 0.025);
		for (let j = 0; j <= 8; j++) {
			const h = 0.88 - 0.11 * Math.sin((j * Math.PI) / 8),
				offset = -side * (0.018 + j * 0.118);
			block(gate, iron, offset, h / 2, 0, 0.015, h, 0.018);
			const finial = new T.Mesh(new T.OctahedronGeometry(0.029), iron);
			finial.scale.y = 1.9;
			finial.position.set(offset, h + 0.032, 0);
			gate.add(finial);
		}
		batchRigidParts(gate);
	}
}
