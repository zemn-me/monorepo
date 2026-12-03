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

/** Compile immutable BSP fragments once. Equal coordinates from mesh seams and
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
	function compile(tree: FaceBSP | null): Branch | null {
		if (!tree) return null;
		return tree((plane, faces, front, back) => ({
			plane,
			faces: faces.map((face: StyledFace3D) =>
				face((points, fill, _layer, doubleSided) => ({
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

		const runs: {
			fill: string;
			path: string;
			left: number;
			right: number;
			top: number;
			bottom: number;
		}[] = [];
		const lastPaint = new Map<string, number>();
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
			const origin = points[0]!;
			let prev = points[points.length - 1]!;
			for (const v of points) {
				area +=
					(prev.x - origin.x) * (v.y - origin.y) -
					(prev.y - origin.y) * (v.x - origin.x);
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
			// Normalize winding so overlapping subpaths of the same opaque paint cannot cancel.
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
			// Pull a face into the previous run of its paint only if it crosses
			// no intervening painted bounds. Include stroke and antialiasing.
			// Bound the search even on meshes with thousands of different colors.
			const last = lastPaint.get(face.fill);
			if (last !== undefined && runs.length - last <= 16) {
				let i = runs.length - 1;
				for (; i > last; i--) {
					const intervening = runs[i]!;
					if (
						left <= intervening.right + 2 &&
						right >= intervening.left - 2 &&
						top <= intervening.bottom + 2 &&
						bottom >= intervening.top - 2
					)
						break;
				}
				if (i === last) {
					const run = runs[last]!;
					run.path += path + 'Z';
					run.left = Math.min(run.left, left);
					run.right = Math.max(run.right, right);
					run.top = Math.min(run.top, top);
					run.bottom = Math.max(run.bottom, bottom);
					return;
				}
			}
			lastPaint.set(face.fill, runs.length);
			runs.push({
				fill: face.fill,
				path: path + 'Z',
				left,
				right,
				top,
				bottom,
			});
		}
		const eye = pose.position;
		function visit(node: Branch | null) {
			if (!node) return;
			const [a, b, c, d] = node.plane;
			const front = x(eye) * a + y(eye) * b + z(eye) * c >= d;
			visit(front ? node.back : node.front);
			for (const face of node.faces) draw(face);
			visit(front ? node.front : node.back);
		}
		for (const root of roots) visit(root);
		return runs;
	};
}
