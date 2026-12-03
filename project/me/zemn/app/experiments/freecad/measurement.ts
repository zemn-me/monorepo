import {
	type OrbitCamera,
	orbitPose,
	type Vec3,
} from '#root/ts/3d/low_poly.js';
import { cameraSpaceTransformFromPose } from '#root/ts/math/camera_pose.js';
import { point, x, y, z } from '#root/ts/math/cartesian.js';
import {
	type Perspective,
	projectCameraPoint,
} from '#root/ts/math/wireframe_render.js';
import { unwrap } from '#root/ts/result/result.js';

export interface Measurements {
	min: Vec3;
	max: Vec3;
	mm: Vec3;
}
export const dimensionNames = ['Width', 'Height', 'Depth'] as const;
export type Axis = 0 | 1 | 2;
const millimetres = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
export const lengthLabel = (length: number) =>
	millimetres.format(length) + ' mm';

export function measurementGuide(svg: SVGSVGElement) {
	const ns = 'http://www.w3.org/2000/svg';
	const group = document.createElementNS(ns, 'g');
	group.setAttribute('aria-hidden', 'true');
	group.setAttribute('data-measurement', '');
	group.setAttribute('pointer-events', 'none');
	const line = document.createElementNS(ns, 'path');
	const label = document.createElementNS(ns, 'text');
	group.append(line, label);
	svg.append(group);
	function setup(bounds: Measurements, axis: Axis) {
		const corners = Array.from({ length: 8 }, (_, i) =>
			point<3>(
				(i & 1 ? bounds.max : bounds.min)[0],
				(i & 2 ? bounds.max : bounds.min)[1],
				(i & 4 ? bounds.max : bounds.min)[2]
			)
		);
		const mask = 1 << axis;
		label.textContent = lengthLabel(bounds.mm[axis]);
		return (camera: OrbitCamera, projection: Perspective) => {
			const transform = unwrap(
				cameraSpaceTransformFromPose(orbitPose(camera))
			);
			const projected = corners.map(p => {
				const view = transform(p);
				return z(view) >= projection.nearPlane &&
					z(view) <= projection.farPlane
					? projectCameraPoint(view, projection)
					: null;
			});
			// Attach to the leftmost height edge, or the lowest width/depth edge.
			let best = -Infinity;
			let path = '';
			for (let i = 0; i < 8; i++) {
				if (i & mask) continue;
				const a = projected[i],
					b = projected[i | mask];
				if (!a || !b) continue;
				const ax = x(a),
					ay = y(a),
					bx = x(b),
					by = y(b);
				const dx = bx - ax,
					dy = by - ay,
					length = Math.hypot(dx, dy);
				if (length < 24) continue;
				const mx = (ax + bx) / 2,
					my = (ay + by) / 2;
				if (
					mx < 0 ||
					my < 0 ||
					mx > projection.width ||
					my > projection.height
				)
					continue;
				const score = axis === 1 ? -mx : my;
				if (score <= best) continue;
				best = score;
				const sign = (axis === 1 ? dy : dx) >= 0 ? 1 : -1;
				const nx = (-dy / length) * sign,
					ny = (dx / length) * sign;
				path = `M${ax + nx * 3} ${ay + ny * 3}l${nx * 11} ${ny * 11}M${bx + nx * 3} ${by + ny * 3}l${nx * 11} ${ny * 11}M${ax + nx * 11} ${ay + ny * 11}l${dx} ${dy}`;
				label.setAttribute(
					'x',
					String(
						Math.max(
							40,
							Math.min(projection.width - 40, mx + nx * 24)
						)
					)
				);
				label.setAttribute(
					'y',
					String(
						Math.max(
							12,
							Math.min(projection.height - 12, my + ny * 24)
						)
					)
				);
			}
			group.style.display = path ? '' : 'none';
			line.setAttribute('d', path);
		};
	}
	return { setup, dispose: () => group.remove() };
}
