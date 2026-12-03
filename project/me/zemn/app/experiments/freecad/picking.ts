import {
	type OrbitCamera,
	orbitPose,
	type Vec3,
} from '#root/ts/3d/low_poly.js';
import { orientationFromYawPitch } from '#root/ts/math/camera_pose.js';
import { point, x, y, z } from '#root/ts/math/cartesian.js';
import { rotateVector } from '#root/ts/math/quaternion.js';
import type { Perspective } from '#root/ts/math/wireframe_render.js';
import { unwrap } from '#root/ts/result/result.js';
import type { AssemblyMesh } from './scene.js';

export interface Part {
	id: string;
	name: string;
	group: string | null;
	material: string | null;
	mm: Vec3;
	firstFace: number;
}

const subtract = (a: Vec3, b: Vec3): Vec3 => [
	a[0] - b[0],
	a[1] - b[1],
	a[2] - b[2],
];
const cross = (a: Vec3, b: Vec3): Vec3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function intersectsBox(
	origin: Vec3,
	ray: Vec3,
	min: Vec3,
	max: Vec3,
	near: number,
	far: number
) {
	for (const axis of [0, 1, 2] as const) {
		const direction = ray[axis];
		if (direction === 0) {
			if (origin[axis] < min[axis] || origin[axis] > max[axis])
				return false;
			continue;
		}
		const a = (min[axis] - origin[axis]) / direction;
		const b = (max[axis] - origin[axis]) / direction;
		near = Math.max(near, Math.min(a, b));
		far = Math.min(far, Math.max(a, b));
		if (near > far) return false;
	}
	return true;
}

// Two-sided ray/triangle intersection. The ray has unit camera-space Z, so
// its parameter is also the depth used by the renderer's clipping planes.
function hitDepth(origin: Vec3, ray: Vec3, a: Vec3, b: Vec3, c: Vec3) {
	const ab = subtract(b, a),
		ac = subtract(c, a);
	const p = cross(ray, ac),
		det = dot(ab, p);
	if (Math.abs(det) < 1e-12) return Infinity;
	const offset = subtract(origin, a),
		u = dot(offset, p) / det;
	if (u < 0 || u > 1) return Infinity;
	const q = cross(offset, ab),
		v = dot(ray, q) / det;
	if (v < 0 || u + v > 1) return Infinity;
	return dot(ac, q) / det;
}

export function partPicker(model: AssemblyMesh, pose: string) {
	const points = model.poses[pose]!;
	const boxes = model.parts.map((part, i) => {
		const end = model.parts[i + 1]?.firstFace ?? model.faces.length;
		const min: [number, number, number] = [Infinity, Infinity, Infinity];
		const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
		for (let i = part.firstFace; i < end; i++) {
			const [, a, b, c] = model.faces[i]!;
			for (const vertex of [points[a]!, points[b]!, points[c]!]) {
				for (const axis of [0, 1, 2] as const) {
					min[axis] = Math.min(min[axis], vertex[axis]);
					max[axis] = Math.max(max[axis], vertex[axis]);
				}
			}
		}
		return { part, end, min, max };
	});
	return (camera: OrbitCamera, view: Perspective, px: number, py: number) => {
		const pose = orbitPose(camera);
		const focal = Math.min(view.width, view.height) * view.focalScale;
		const direction = unwrap(
			rotateVector(
				unwrap(orientationFromYawPitch(pose.yaw, pose.pitch)),
				point<3>(
					(px - view.width / 2) / focal,
					(view.height / 2 - py) / focal,
					1
				)
			)
		);
		const ray: Vec3 = [x(direction), y(direction), z(direction)];
		const origin: Vec3 = [
			x(pose.position),
			y(pose.position),
			z(pose.position),
		];
		let nearest = view.farPlane;
		let hit: Part | undefined;
		for (const { part, end, min, max } of boxes) {
			if (!intersectsBox(origin, ray, min, max, view.nearPlane, nearest))
				continue;
			for (let i = part.firstFace; i < end; i++) {
				const [, a, b, c] = model.faces[i]!;
				const depth = hitDepth(
					origin,
					ray,
					points[a]!,
					points[b]!,
					points[c]!
				);
				if (depth >= view.nearPlane && depth < nearest) {
					nearest = depth;
					hit = part;
				}
			}
		}
		return hit;
	};
}
