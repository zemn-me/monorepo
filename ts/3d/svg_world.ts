import { orbitPose, type OrbitCamera } from './low_poly.js';
import { type FaceBSP } from '#root/ts/math/face_bsp.js';
import { cameraSpaceTransformFromPose } from '#root/ts/math/camera_pose.js';
import { point, type Point3D, x, y, z } from '#root/ts/math/cartesian.js';
import {
	type Perspective,
	type StyledFace3D,
	clipPolygonToDepth,
} from '#root/ts/math/wireframe_render.js';
import { unwrap } from '#root/ts/result/result.js';

type Vertex = {
	world: Point3D;
	camera: Point3D;
	x: number;
	y: number;
	xy: string;
};
interface Polygon {
	paint: number;
	vertices: Vertex[];
	fill: string;
	doubleSided: boolean;
}
interface Branch {
	plane: readonly [number, number, number, number];
	faces: Polygon[];
	front: Branch | null;
	back: Branch | null;
}

/** Compile immutable BSP fragments once. Equal coordinates from CAD seams and
 * BSP intersections share a single camera transform and SVG coordinate string. */
export function prepareSVGWorld(trees: readonly (FaceBSP | null)[]) {
	const vertices = new Map<string, Vertex>();
	function vertex(p: Point3D): Vertex {
		const key = [x(p), y(p), z(p)].join(',');
		let v = vertices.get(key);
		if (!v) {
			v = { world: p, camera: point<3>(0, 0, 0), x: 0, y: 0, xy: '' };
			vertices.set(key, v);
		}
		return v;
	}
	const palette = new Map<string, number>();
	function paintId(fill: string) {
		if (!palette.has(fill)) palette.set(fill, palette.size);
		return palette.get(fill)!;
	}
	function compile(tree: FaceBSP | null): Branch | null {
		if (!tree) return null;
		return tree((plane, faces, front, back) => ({
			plane,
			faces: faces.map((face: StyledFace3D) =>
				face((points, fill, _layer, doubleSided) => ({
					paint: paintId(fill),
					vertices: points.map(vertex),
					fill,
					doubleSided,
				}))
			),
			front: compile(front),
			back: compile(back),
		}));
	}
	const roots = trees.map(compile);
	return (camera: OrbitCamera, projection: Perspective) => {
		const pose = orbitPose(camera);
		const transform = unwrap(cameraSpaceTransformFromPose(pose));
		const { width, height, nearPlane, farPlane } = projection;
		const focal = Math.min(width, height) * projection.focalScale;
		function project(v: Vertex) {
			const scale = focal / z(v.camera);
			v.x = width / 2 + x(v.camera) * scale;
			v.y = height / 2 - y(v.camera) * scale;
			v.xy = '';
		}
		let clipping = false;
		for (const v of vertices.values()) {
			transform(v.world, v.camera);
			if (z(v.camera) < nearPlane || z(v.camera) > farPlane)
				clipping = true;
			project(v);
		}

		// A paint may move earlier only across paths with disjoint screen bounds.
		// Track the last paint on each tile; include the stroke and antialiased edge.
		const tile = 2;
		const cols = Math.ceil(width / tile),
			rows = Math.ceil(height / tile);
		const previous = new Int32Array(cols * rows);
		const covered = new Uint8Array(cols * rows);
		const runs: ([string, string] | undefined)[] = [];
		function draw(face: Polygon) {
			let points = face.vertices;
			if (
				clipping &&
				points.some(
					v => z(v.camera) < nearPlane || z(v.camera) > farPlane
				)
			) {
				let clipped = clipPolygonToDepth(
					points.map(v => v.camera),
					nearPlane,
					true
				);
				clipped = clipPolygonToDepth(clipped, farPlane, false);
				if (clipped.length < 3) return;
				points = clipped.map(p => {
					const v = { world: p, camera: p, x: 0, y: 0, xy: '' };
					project(v);
					return v;
				});
			}
			let area = 0,
				left = Infinity,
				right = -Infinity,
				top = Infinity,
				bottom = -Infinity;
			let prev = points[points.length - 1]!;
			for (const v of points) {
				area += prev.x * v.y - prev.y * v.x;
				left = Math.min(left, v.x);
				right = Math.max(right, v.x);
				top = Math.min(top, v.y);
				bottom = Math.max(bottom, v.y);
				prev = v;
			}
			if (
				(!face.doubleSided && area <= 0) ||
				right < 0 ||
				left > width ||
				bottom < 0 ||
				top > height
			)
				return;
			const x0 = Math.max(0, Math.floor((left - 1) / tile)),
				x1 = Math.min(cols - 1, Math.floor((right + 1) / tile));
			const y0 = Math.max(0, Math.floor((top - 1) / tile)),
				y1 = Math.min(rows - 1, Math.floor((bottom + 1) / tile));
			let visible = false;
			for (let row = y0; row <= y1 && !visible; row++)
				for (let i = row * cols + x0; i <= row * cols + x1; i++)
					if (!covered[i]) {
						visible = true;
						break;
					}
			if (!visible) return;
			let lower = 0;
			for (let row = y0; row <= y1; row++)
				for (let i = row * cols + x0; i <= row * cols + x1; i++)
					lower = Math.max(lower, previous[i]!);
			// A rank fixes a paint in a repeating palette. Only overlapping tiles constrain the next rank.
			const rank =
				lower +
				((face.paint - (lower % palette.size) + palette.size) %
					palette.size);
			for (let row = y0; row <= y1; row++)
				previous.fill(rank, row * cols + x0, row * cols + x1 + 1);
			if (area !== 0 && right - left >= tile && bottom - top >= tile) {
				// Cover a tile only when all four corners lie inside this convex
				// BSP polygon, with a one-pixel inset for antialiasing.
				const sign = area < 0 ? -1 : 1;
				for (let y = y0; y <= y1; y++) {
					let lo = x0,
						hi = x1;
					for (let j = 0; j < points.length && lo <= hi; j++) {
						const a = points[j]!,
							b = points[(j + 1) % points.length]!;
						const dx = (b.x - a.x) * sign,
							dy = (b.y - a.y) * sign;
						const rowY = (dx >= 0 ? y : y + 1) * tile;
						const boundary =
							dx * (rowY - a.y) +
							dy * a.x -
							(Math.abs(dx) + Math.abs(dy));
						if (dy > 0)
							hi = Math.min(
								hi,
								Math.floor(boundary / (dy * tile)) - 1
							);
						else if (dy < 0)
							lo = Math.max(
								lo,
								Math.ceil(boundary / (dy * tile))
							);
						else if (boundary < 0) {
							lo = hi + 1;
							break;
						}
					}
					if (lo <= hi)
						covered.fill(1, y * cols + lo, y * cols + hi + 1);
				}
			}
			let path = 'M';
			for (const v of area < 0 ? [...points].reverse() : points) {
				if (!v.xy)
					v.xy =
						Math.round(v.x * 100) +
						',' +
						Math.round(v.y * 100) +
						' ';
				path += v.xy;
			}
			const run = runs[rank];
			if (run) run[1] += path + 'Z';
			else runs[rank] = [face.fill, path + 'Z'];
		}
		const eye = pose.position;
		function visit(node: Branch | null) {
			if (!node) return;
			const [a, b, c, d] = node.plane;
			const front = x(eye) * a + y(eye) * b + z(eye) * c >= d;
			visit(front ? node.front : node.back);
			for (let i = node.faces.length - 1; i >= 0; i--)
				draw(node.faces[i]!);
			visit(front ? node.back : node.front);
		}
		for (let i = roots.length - 1; i >= 0; i--) visit(roots[i]!);
		return runs.reverse();
	};
}
