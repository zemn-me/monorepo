import {
	cameraSpaceTransformFromPose,
	type YawPitchPose,
} from '#root/ts/math/camera_pose.js';
import { point, type Point3D, x, y, z } from '#root/ts/math/cartesian.js';
import { cameraProjector } from '#root/ts/math/wireframe_render.js';
import { unwrap } from '#root/ts/result/result.js';
import type { Material } from './materials.js';

export interface Surface {
	vertices: Point3D[];
	uv: (readonly [number, number])[];
	material: Material;
	shade: Uint8Array;
}
interface Vertex {
	x: number;
	y: number;
	z: number;
	u: number;
	v: number;
}
interface Gradient {
	origin: number;
	dx: number;
	dy: number;
}
export interface Patch {
	material: Material;
	shade: Uint8Array;
	left: number;
	top: number;
	width: number;
	height: number;
	outline: (readonly [number, number])[];
	u: Gradient;
	v: Gradient;
	reciprocalDepth: Gradient;
}

function clip(vertices: Vertex[], distance: (p: Vertex) => number) {
	const out: Vertex[] = [];
	for (let i = 0; i < vertices.length; i++) {
		const a = vertices[i]!,
			b = vertices[(i + 1) % vertices.length]!,
			da = distance(a),
			db = distance(b);
		if (da >= 0) out.push(a);
		if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
			const t = da / (da - db);
			out.push({
				x: a.x + (b.x - a.x) * t,
				y: a.y + (b.y - a.y) * t,
				z: a.z + (b.z - a.z) * t,
				u: a.u + (b.u - a.u) * t,
				v: a.v + (b.v - a.v) * t,
			});
		}
	}
	return out;
}

export function textureProjector(
	pose: YawPitchPose,
	width: number,
	height: number
) {
	const transform = unwrap(cameraSpaceTransformFromPose(pose));
	const project = cameraProjector(
		width,
		height,
		width / (2 * Math.min(width, height)),
		0.5
	);
	const planes = [
		(p: Vertex) => p.z - 0.5,
		(p: Vertex) => p.z + p.x,
		(p: Vertex) => p.z - p.x,
		(p: Vertex) => (p.z * height) / width + p.y,
		(p: Vertex) => (p.z * height) / width - p.y,
	];
	return (face: Surface): Patch | undefined => {
		let vertices = face.vertices.map((p, i) => {
			const q = transform(p),
				[u, v] = face.uv[i]!;
			return { x: x(q), y: y(q), z: z(q), u, v };
		});
		for (const plane of planes) {
			if (vertices.some(p => plane(p) < 0))
				vertices = clip(vertices, plane);
			if (vertices.length < 3) return;
		}
		const outline = vertices.map(p => {
			const q = project(point<3>(p.x, p.y, p.z));
			return [x(q), y(q)] as const;
		});
		const xs = outline.map(p => p[0]),
			ys = outline.map(p => p[1]);
		const left = Math.max(0, Math.floor(Math.min(...xs))),
			top = Math.max(0, Math.floor(Math.min(...ys)));
		const right = Math.min(width, Math.ceil(Math.max(...xs))),
			bottom = Math.min(height, Math.ceil(Math.max(...ys)));
		if (right <= left || bottom <= top) return;

		// u/z, v/z and 1/z vary linearly across a projected plane. Fit their
		// gradients to a non-degenerate triangle of the clipped polygon.
		const [ax, ay] = outline[0]!;
		let best = 0,
			det = 0;
		for (let i = 1; i + 1 < outline.length; i++) {
			const [bx, by] = outline[i]!,
				[cx, cy] = outline[i + 1]!;
			const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
			if (Math.abs(area) > Math.abs(det)) {
				best = i;
				det = area;
			}
		}
		if (Math.abs(det) < 0.0001) return;
		const [bx, by] = outline[best]!,
			[cx, cy] = outline[best + 1]!;
		const a = vertices[0]!,
			b = vertices[best]!,
			c = vertices[best + 1]!;
		function gradient(va: number, vb: number, vc: number): Gradient {
			const dx = ((vb - va) * (cy - ay) - (vc - va) * (by - ay)) / det;
			const dy = ((bx - ax) * (vc - va) - (cx - ax) * (vb - va)) / det;
			return {
				dx,
				dy,
				origin: va + (left + 0.5 - ax) * dx + (top + 0.5 - ay) * dy,
			};
		}
		return {
			material: face.material,
			shade: face.shade,
			left,
			top,
			width: right - left,
			height: bottom - top,
			outline,
			u: gradient(a.u / a.z, b.u / b.z, c.u / c.z),
			v: gradient(a.v / a.z, b.v / b.z, c.v / c.z),
			reciprocalDepth: gradient(1 / a.z, 1 / b.z, 1 / c.z),
		};
	};
}
