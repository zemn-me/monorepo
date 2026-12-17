import * as T from 'three';
import { isRug } from './furniture-notes.js';
import type { SceneWorkshop } from './scene-workshop.js';

type PileRug = T.Mesh<T.PlaneGeometry, T.MeshStandardMaterial>;

// Trace the actual outline where each support enters the cut pile. The knots
// beside that compressed patch stand proud and overlap the bottom of the foot.
export function brushCarpetPile(workshop: SceneWorkshop, rugs: PileRug[]) {
	for (const rug of rugs) {
		const pile = Number(rug.material.userData.pileHeight);
		if (pile <= 0.001) continue; // The flatweave has no cut knots.
		const { width, height: depth } = rug.geometry.parameters;
		const { x, y, z } = rug.position;
		const patch = new T.Box3(new T.Vector3(x-width/2, y, z-depth/2), new T.Vector3(x+width/2, y, z+depth/2));
		const positions: number[] = [], uvs: number[] = [], normals: number[] = [];
		const box = new T.Box3(), instance = new T.Matrix4();
		const points = [new T.Vector3(), new T.Vector3(), new T.Vector3()] as const;
		const edge = new T.Vector3(), normal = new T.Vector3(), start = new T.Vector3(), end = new T.Vector3();

		function vertex(px: number, py: number, pz: number) {
			positions.push(px, py, pz);
			uvs.push(0.5 + (px-x)/width, 0.5 - (pz-z)/depth);
			normals.push(normal.x*0.2, 0.98, normal.z*0.2);
		}

		function knotsAlongEdge() {
			edge.subVectors(end, start);
			const length = edge.length();
			if (!length) return;
			edge.divideScalar(length);
			const winding = Math.sign(edge.x*normal.z-edge.z*normal.x);
			for (let offset=workshop.rand()*0.002; offset<length; offset+=0.0018+workshop.rand()*0.0015) {
				const px = start.x + edge.x*offset, pz = start.z + edge.z*offset;
				if (Math.abs(px-x) > width/2-0.005 || Math.abs(pz-z) > depth/2-0.005) continue;
				const reach = pile * (0.2 + 0.55*workshop.rand());
				const half = winding * (0.0006 + 0.0008*workshop.rand());
				const bx = px + normal.x*reach, bz = pz + normal.z*reach;
				vertex(bx-edge.x*half, y-0.0004, bz-edge.z*half);
				vertex(bx+edge.x*half, y-0.0004, bz+edge.z*half);
				vertex(px+edge.x*half, y+pile*(0.35+0.7*workshop.rand()), pz+edge.z*half);
			}
		}

		function traceSupport(geometry: T.BufferGeometry, transform: T.Matrix4) {
			if (!geometry.boundingBox) geometry.computeBoundingBox();
			if (!box.copy(geometry.boundingBox!).applyMatrix4(transform).intersectsBox(patch)) return;
			const position = geometry.getAttribute('position'), index = geometry.index;
			for (let i=0; i<(index?.count ?? position.count); i+=3) {
				for (let j=0; j<3; j++) {
					points[j]!.fromBufferAttribute(position, index?.getX(i+j) ?? i+j).applyMatrix4(transform);
				}
				let crossings = 0;
				for (let j=0; j<3; j++) {
					const a = points[j]!, b = points[(j+1)%3]!;
					if ((a.y < y) === (b.y < y)) continue;
					(crossings++ === 0 ? start : end).lerpVectors(a, b, (y-a.y)/(b.y-a.y));
				}
				if (crossings !== 2) continue;
				normal.subVectors(points[1], points[0]).cross(edge.subVectors(points[2], points[0]));
				normal.y = 0;
				normal.normalize();
				knotsAlongEdge();
			}
		}

		for (const subject of workshop.furniture.subjects) {
			if (!subject.bounds.intersectsBox(patch) || isRug(subject.kind)) continue;
			for (const mesh of subject.model.children) {
				if (!(mesh instanceof T.Mesh)) continue;
				if (mesh instanceof T.InstancedMesh) {
					for (let i=0; i<mesh.count; i++) {
						mesh.getMatrixAt(i, instance);
						traceSupport(mesh.geometry, instance.premultiply(mesh.matrixWorld));
					}
				} else traceSupport(mesh.geometry, mesh.matrixWorld);
			}
		}
		if (!positions.length) continue;
		const geometry = new T.BufferGeometry();
		geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
		geometry.setAttribute('uv', new T.Float32BufferAttribute(uvs, 2));
		geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3));
		const tufts = new T.Mesh(geometry, rug.material);
		tufts.receiveShadow = true;
		workshop.scene.add(tufts);
	}
}
