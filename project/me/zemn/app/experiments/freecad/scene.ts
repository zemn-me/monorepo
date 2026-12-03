import { cameraSpaceTransformFromPose } from '#root/ts/math/camera_pose.js';
import { point, type Point3D, x, y, z } from '#root/ts/math/cartesian.js';
import { unwrap } from '#root/ts/result/result.js';
import { type Part, partPicker } from './picking.js';
import {
	type Axis,
	type Measurements,
	measurementGuide,
} from './measurement.js';
import { wrapYaw } from './angles.js';
import {
	appendMesh,
	orbitPose,
	type OrbitCamera,
	type RGB,
	type Vec3,
} from '#root/ts/3d/low_poly.js';
import { createSVGRenderer, svgSnapshotPaths } from '#root/ts/3d/svg_scene.js';
import {
	perspective,
	projectWorldPoint,
	type StyledFace3D,
} from '#root/ts/math/wireframe_render.js';

// Each CAD configuration uses the same faces. Only the vertex positions change.
export interface ModelNode {
	id: string;
	name: string;
	children: ModelNode[];
}

export interface AssemblyMesh {
	tree: ModelNode[];
	measurements: Record<string, Measurements>;
	parts: Part[];
	colors: RGB[];
	faces: [material: number, a: number, b: number, c: number][];
	poses: Record<string, Vec3[]>;
}

export interface PartAnnotation {
	part: Part;
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface Rotation {
	yaw: number;
	pitch: number;
	spinning: boolean;
}

function surfaces(mesh: AssemblyMesh, name: string) {
	const points = mesh.poses[name]!;
	const faces: StyledFace3D[] = [];
	const geometry = mesh.colors.map((): Vec3[][] => []);
	for (const [material, a, b, c] of mesh.faces)
		geometry[material]!.push([points[a]!, points[b]!, points[c]!]);
	for (const [material, polygons] of geometry.entries()) {
		appendMesh(faces, polygons, mesh.colors[material]!, {
			position: [0, 0, 0],
			scale: [1, 1, 1],
		});
	}
	return faces;
}

const fitDistance = 2.35;
const initialCamera = (): OrbitCamera => ({
	target: [0, 0, 0],
	yaw: -0.42,
	pitch: 0.3,
	distance: fitDistance,
});
export const initialViewport = [640, 460] as const;
export function firstFrame(model: AssemblyMesh, pose: string) {
	return svgSnapshotPaths(
		surfaces(model, pose),
		[],
		initialCamera(),
		perspective(...initialViewport, { focalScale: 0.95 })
	);
}

export function openAssembly(
	svg: SVGSVGElement,
	mount: SVGGElement,
	model: AssemblyMesh,
	signal: AbortSignal,
	onRotation: (rotation: Rotation) => void,
	onAnnotation: (annotation: PartAnnotation | undefined) => void,
	onSelect: (part: Part) => void
) {
	const renderer = createSVGRenderer(svg, mount);
	const guide = measurementGuide(svg);
	let selected: Part | ModelNode | undefined;
	let positions: Vec3[] = [];
	let vertices: Point3D[] = [];
	const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
	rect.setAttribute('aria-hidden', 'true');
	rect.setAttribute('data-selection-bounds', '');
	rect.setAttribute('pointer-events', 'none');
	rect.style.display = 'none';
	mount.after(rect);

	function updateVertices() {
		const ids = new Set<string>();
		function include(item: Part | ModelNode) {
			ids.add(item.id);
			if ('children' in item) item.children.forEach(include);
		}
		if (selected) include(selected);
		const indices = new Set<number>();
		model.parts.forEach((part, i) => {
			if (!ids.has(part.id)) return;
			const end = model.parts[i + 1]?.firstFace ?? model.faces.length;
			for (let f = part.firstFace; f < end; f++) {
				const [, a, b, c] = model.faces[f]!;
				indices.add(a);
				indices.add(b);
				indices.add(c);
			}
		});
		vertices = Array.from(indices, i => point<3>(...positions[i]!));
	}
	function drawSelection() {
		if (!vertices.length) {
			rect.style.display = 'none';
			return;
		}
		const transform = unwrap(
			cameraSpaceTransformFromPose(orbitPose(camera))
		);
		const { width, height, focalScale } = projection;
		const focal = Math.min(width, height) * focalScale;
		const view = point<3>(0, 0, 0);
		let left = width,
			right = 0,
			top = height,
			bottom = 0;
		// Poses fit the unit sphere; the fixed orbit keeps every vertex in front of the near plane.
		for (const vertex of vertices) {
			transform(vertex, view);
			const scale = focal / z(view),
				px = width / 2 + x(view) * scale,
				py = height / 2 - y(view) * scale;
			left = Math.min(left, px);
			right = Math.max(right, px);
			top = Math.min(top, py);
			bottom = Math.max(bottom, py);
		}
		left = Math.max(0, left);
		top = Math.max(0, top);
		right = Math.min(width, right);
		bottom = Math.min(height, bottom);
		rect.style.display = right > left && bottom > top ? '' : 'none';
		rect.setAttribute('x', String(left));
		rect.setAttribute('y', String(top));
		rect.setAttribute('width', String(right - left));
		rect.setAttribute('height', String(bottom - top));
	}
	let picker: ReturnType<typeof partPicker> | undefined;
	let cursor: { clientX: number; clientY: number } | undefined;
	let hovered: Part | undefined;
	let last: PartAnnotation | undefined;

	function pickAt(clientX: number, clientY: number) {
		const rect = svg.getBoundingClientRect();
		const px = clientX - rect.left,
			py = clientY - rect.top;
		if (px < 0 || py < 0 || px >= rect.width || py >= rect.height)
			return undefined;
		return picker?.pick(
			camera,
			projection,
			(px * projection.width) / rect.width,
			(py * projection.height) / rect.height
		);
	}
	function inspect() {
		if (!picker) return;
		if (cursor) {
			hovered = pickAt(cursor.clientX, cursor.clientY);
			cursor = undefined;
		}
		const part =
			hovered ??
			(selected && 'firstFace' in selected ? selected : undefined);
		const anchor = part && picker.anchors.get(part);
		const projected =
			anchor &&
			unwrap(projectWorldPoint(anchor, orbitPose(camera), projection));
		let annotation: PartAnnotation | undefined;
		if (part && projected) {
			const px = x(projected),
				py = y(projected);
			const { width, height } = projection;
			if (px >= 0 && py >= 0 && px <= width && py <= height)
				annotation = { part, x: px, y: py, width, height };
		}
		if (
			annotation?.part === last?.part &&
			annotation?.x === last?.x &&
			annotation?.y === last?.y &&
			annotation?.width === last?.width &&
			annotation?.height === last?.height
		)
			return;
		last = annotation;
		onAnnotation(annotation);
	}

	function selectPart(part: Part | ModelNode | undefined) {
		selected = part;
		updateVertices();
		hovered = undefined;
		cursor = undefined;
		redraw();
	}
	let axis: Axis = 0;
	let bounds: Measurements | undefined;
	let drawGuide: ReturnType<typeof guide.setup> | undefined;
	function measure(value: Axis) {
		axis = value;
		if (bounds) drawGuide = guide.setup(bounds, axis);
		redraw();
	}
	const camera = initialCamera();
	const rad = Math.PI / 180;
	const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
	let spinning = !reducedMotion.matches;
	let frame = 0,
		previousTime = 0;
	let ready = false;
	let projection = perspective(
		Math.max(1, svg.clientWidth),
		Math.max(1, svg.clientHeight),
		{ focalScale: 0.95 }
	);
	let reported: Rotation | undefined;
	function draw(time: number) {
		frame = 0;
		if (!ready) return;
		if (previousTime && time - previousTime < 15.8) {
			redraw();
			return;
		}
		if (spinning && previousTime)
			camera.yaw += Math.min(60, time - previousTime) * 0.00014;
		previousTime = time;
		renderer.render(camera, [], projection);
		drawSelection();
		inspect();
		drawGuide?.(camera, projection);
		const next = {
			yaw: wrapYaw(camera.yaw / rad),
			pitch: camera.pitch / rad,
			spinning,
		};
		if (
			!reported ||
			next.yaw !== reported.yaw ||
			next.pitch !== reported.pitch ||
			next.spinning !== reported.spinning
		) {
			reported = next;
			onRotation(next);
		}
		if (spinning) redraw();
	}
	function redraw() {
		if (!frame) frame = requestAnimationFrame(draw);
	}
	function setSpinning(value: boolean) {
		spinning = value;
		previousTime = 0;
		redraw();
	}
	reducedMotion.addEventListener(
		'change',
		e => {
			if (e.matches) setSpinning(false);
		},
		{ signal }
	);
	function pose(name: string) {
		positions = model.poses[name]!;
		updateVertices();
		picker = partPicker(model, name);
		hovered = undefined;
		cursor = undefined;
		bounds = model.measurements[name];
		measure(axis);
		renderer.setWorld(surfaces(model, name));
		ready = true;
		redraw();
	}
	function setAngle(axis: 'yaw' | 'pitch', value: number) {
		redraw();
		camera[axis] = value * rad;
	}
	function orbit(dx: number, dy: number) {
		redraw();
		camera.yaw += dx;
		camera.pitch = Math.max(
			-89 * rad,
			Math.min(89 * rad, camera.pitch + dy)
		);
	}
	const fingers = new Map<number, { x: number; y: number }>();
	let tap: { id: number; x: number; y: number } | undefined;
	const tapSlop = 6;
	function withinTap(e: PointerEvent) {
		return (
			tap &&
			tap.id === e.pointerId &&
			Math.hypot(e.clientX - tap.x, e.clientY - tap.y) <= tapSlop
		);
	}
	let orbiting = false;
	let multiTouch = false;
	svg.addEventListener(
		'pointerdown',
		e => {
			if (e.button !== 0) return;
			cursor = undefined;
			hovered = undefined;
			redraw();
			tap =
				fingers.size === 0
					? { id: e.pointerId, x: e.clientX, y: e.clientY }
					: undefined;
			svg.setPointerCapture(e.pointerId);
			fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
			multiTouch ||= fingers.size > 1;
			orbiting = e.pointerType !== 'touch';
		},
		{ signal }
	);
	svg.addEventListener(
		'pointermove',
		e => {
			const previous = fingers.get(e.pointerId);
			if (!previous) {
				if (e.pointerType !== 'touch') {
					cursor = { clientX: e.clientX, clientY: e.clientY };
					redraw();
				}
				return;
			}
			if (multiTouch || withinTap(e)) return;
			tap = undefined;
			const dx = e.clientX - previous.x;
			const dy = e.clientY - previous.y;
			if (!orbiting) {
				// Let the browser claim a vertical pan before moving the camera.
				if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy)) return;
				orbiting = true;
			}
			fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
			orbit(dx * 0.009, dy * 0.009);
		},
		{ signal }
	);
	svg.addEventListener(
		'pointerup',
		e => {
			if (withinTap(e)) {
				const part = pickAt(e.clientX, e.clientY);
				if (part) onSelect(part);
			}
			tap = undefined;
		},
		{ signal }
	);
	svg.addEventListener(
		'lostpointercapture',
		e => {
			if (tap?.id === e.pointerId) tap = undefined;
			fingers.delete(e.pointerId);
			if (!fingers.size) multiTouch = false;
			orbiting = false;
		},
		{ signal }
	);
	svg.addEventListener(
		'pointerleave',
		() => {
			cursor = undefined;
			hovered = undefined;
			redraw();
		},
		{ signal }
	);
	window.addEventListener(
		'scroll',
		() => {
			if (cursor || hovered) {
				cursor = undefined;
				hovered = undefined;
				redraw();
			}
		},
		{ signal, capture: true, passive: true }
	);
	svg.addEventListener(
		'keydown',
		e => {
			const steps: Record<string, [number, number]> = {
				ArrowLeft: [-1, 0],
				ArrowRight: [1, 0],
				ArrowUp: [0, 1],
				ArrowDown: [0, -1],
			};
			const delta = steps[e.key];
			if (!delta) return;
			e.preventDefault();
			orbit((delta[0] * Math.PI) / 12, (delta[1] * Math.PI) / 12);
		},
		{ signal }
	);
	const observer = new ResizeObserver(() => {
		projection = perspective(
			Math.max(1, svg.clientWidth),
			Math.max(1, svg.clientHeight),
			{ focalScale: 0.95 }
		);
		redraw();
	});
	observer.observe(svg);
	signal.addEventListener(
		'abort',
		() => {
			observer.disconnect();
			cancelAnimationFrame(frame);
			guide.dispose();
			rect.remove();
			renderer.dispose(true);
		},
		{ once: true }
	);
	return {
		pose,
		selectPart,
		measure,
		setAngle,
		setSpinning,
	};
}
