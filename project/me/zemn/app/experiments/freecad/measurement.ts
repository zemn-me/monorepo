import {
	orbitPose,
	type OrbitCamera,
	type Vec3,
} from '#root/ts/3d/low_poly.js';
import { cameraSpaceTransformFromPose } from '#root/ts/math/camera_pose.js';
import { point, x, y, z } from '#root/ts/math/cartesian.js';
import {
	projectCameraPoint,
	type Perspective,
} from '#root/ts/math/wireframe_render.js';
import { unwrap } from '#root/ts/result/result.js';

export interface Measurements {
	corners: Vec3[];
	mm: Vec3;
}
export const dimensionNames = ['Width', 'Height', 'Depth'] as const;
const millimetres = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
export const lengthLabel = (length: number) =>
	millimetres.format(length) + ' mm';

export function dimensionGuides(
	bounds: Measurements | undefined,
	camera: OrbitCamera,
	view: Perspective,
	whole: Measurements | undefined = bounds
) {
	const transform = unwrap(cameraSpaceTransformFromPose(orbitPose(camera)));
	const project = (corners: Vec3[]) =>
		corners.map(corner => {
			const p = transform(point<3>(...corner));
			return z(p) >= view.nearPlane && z(p) <= view.farPlane
				? projectCameraPoint(p, view)
				: null;
		});
	const corners = project(bounds?.corners ?? []);
	const outer = whole === bounds ? corners : project(whole?.corners ?? []);
	const points = outer.flatMap(p => (p ? [p] : []));
	const model = {
		left: Math.min(...points.map(p => x(p))),
		right: Math.max(...points.map(p => x(p))),
		top: Math.min(...points.map(p => y(p))),
		bottom: Math.max(...points.map(p => y(p))),
	};
	const guides: {
		label: string;
		path: string;
		x: number;
		y: number;
		ax: number;
		ay: number;
	}[] = [];
	if (bounds)
		for (const axis of [0, 1, 2] as const) {
			const mask = 1 << axis;
			let best = -Infinity;
			let edge;
			for (let i = 0; i < 8; i++) {
				if (i & mask) continue;
				const a = corners[i],
					b = corners[i | mask];
				if (!a || !b) continue;
				const mx = (x(a) + x(b)) / 2,
					my = (y(a) + y(b)) / 2;
				// Width below, height on the left, depth above.
				const score = axis === 0 ? my : axis === 1 ? -mx : -my;
				if (score > best) {
					best = score;
					edge = { a, b, mx, my };
				}
			}
			if (!edge) continue;
			const { a, b, mx, my } = edge;
			const dx = x(b) - x(a),
				dy = y(b) - y(a),
				length = Math.hypot(dx, dy);
			const sign = (axis === 1 ? dy : dx) >= 0 ? 1 : -1;
			const direction = axis === 2 ? -sign : sign;
			const nx = length > 0.01 ? (-dy / length) * direction : 0,
				ny = length > 0.01 ? (dx / length) * direction : -1;
			const label =
				dimensionNames[axis] + ' ' + lengthLabel(bounds.mm[axis]);
			const path = `M${x(a) + nx * 3} ${y(a) + ny * 3}l${nx * 10} ${ny * 10}M${x(b) + nx * 3} ${y(b) + ny * 3}l${nx * 10} ${ny * 10}M${x(a) + nx * 11} ${y(a) + ny * 11}l${dx} ${dy}`;
			guides.push({
				label,
				path,
				x: mx + nx * 26,
				y: my + ny * 26,
				ax: mx + nx * 11,
				ay: my + ny * 11,
			});
		}
	return { guides, model, width: view.width, height: view.height };
}
