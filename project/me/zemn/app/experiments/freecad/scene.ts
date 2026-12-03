import { type Part, partPicker } from './picking.js';
import {
	type Axis,
	type Measurements,
	measurementGuide,
} from './measurement.js';
import { wrapYaw } from './angles.js';
import {
	appendMesh,
	type OrbitCamera,
	type RGB,
	type Vec3,
} from '#root/ts/3d/low_poly.js';
import { createSVGRenderer, svgSnapshotPaths } from '#root/ts/3d/svg_scene.js';
import {
	perspective,
	type StyledFace3D,
} from '#root/ts/math/wireframe_render.js';

// Each CAD configuration uses the same faces. Only the vertex positions change.
export interface AssemblyMesh {
	measurements: Record<string, Measurements>;
	parts: Part[];
	colors: RGB[];
	faces: [material: number, a: number, b: number, c: number][];
	poses: Record<string, Vec3[]>;
}

export interface Hover {
	part: Part;
	x: number;
	y: number;
	left: boolean;
	above: boolean;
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
	highlight: SVGGElement,
	model: AssemblyMesh,
	signal: AbortSignal,
	onRotation: (rotation: Rotation) => void,
	onHover: (hit: Hover | undefined) => void
) {
	const renderer = createSVGRenderer(svg, mount);
	const guide = measurementGuide(svg);
	const overlay = createSVGRenderer(svg, highlight);
	let selected: Part | undefined;
	let currentPose: string;
	let pick: ReturnType<typeof partPicker> | undefined;
	let cursor: { clientX: number; clientY: number } | undefined;
	let lastHit: Hover | undefined;

	function inspect() {
		let hit: Hover | undefined;
		if (cursor && pick) {
			const rect = svg.getBoundingClientRect();
			const x = cursor.clientX - rect.left,
				y = cursor.clientY - rect.top;
			if (x >= 0 && y >= 0 && x < rect.width && y < rect.height) {
				const part = pick(
					camera,
					projection,
					(x * projection.width) / rect.width,
					(y * projection.height) / rect.height
				);
				if (part)
					hit = {
						part,
						x,
						y,
						left: x > rect.width / 2,
						above: y > rect.height / 2,
					};
			}
		}
		if (
			hit?.part === lastHit?.part &&
			hit?.x === lastHit?.x &&
			hit?.y === lastHit?.y &&
			hit?.left === lastHit?.left &&
			hit?.above === lastHit?.above
		)
			return;
		lastHit = hit;
		onHover(hit);
	}

	function highlightPart(part: Part | undefined) {
		selected = part;
		highlight.style.display = part ? '' : 'none';
		if (part && currentPose) {
			const index = model.parts.indexOf(part);
			const end = model.parts[index + 1]?.firstFace ?? model.faces.length;
			const vertices = model.poses[currentPose]!;
			const polygons = model.faces
				.slice(part.firstFace, end)
				.map(([, a, b, c]) => [
					vertices[a]!,
					vertices[b]!,
					vertices[c]!,
				]);
			const faces: StyledFace3D[] = [];
			appendMesh(faces, polygons, [0, 0.64, 0.8], {
				position: [0, 0, 0],
				scale: [1, 1, 1],
			});
			overlay.setWorld(faces);
		}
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
			camera.yaw += Math.min(60, time - previousTime) * 0.00028;
		previousTime = time;
		renderer.render(camera, [], projection);
		if (selected) overlay.render(camera, [], projection);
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
		currentPose = name;
		pick = partPicker(model, name);
		highlightPart(selected);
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
	function zoom(factor: number) {
		redraw();
		camera.distance = Math.max(
			fitDistance * 0.35,
			Math.min(fitDistance * 3, camera.distance * factor)
		);
	}
	const fingers = new Map<number, { x: number; y: number }>();
	let orbiting = false;
	let pinchDistance = 0;
	function span() {
		const [a, b] = fingers.values();
		return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
	}
	svg.addEventListener(
		'pointerdown',
		e => {
			if (e.button !== 0 || fingers.size >= 2) return;
			cursor = undefined;
			redraw();
			svg.setPointerCapture(e.pointerId);
			fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
			pinchDistance = span();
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
			const dx = e.clientX - previous.x;
			const dy = e.clientY - previous.y;
			if (fingers.size === 1 && !orbiting) {
				// Let the browser claim a vertical pan before moving the camera.
				if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy)) return;
				orbiting = true;
			}
			fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
			if (fingers.size === 1) orbit(dx * 0.009, dy * 0.009);
			else {
				const distance = span();
				if (distance > 0 && pinchDistance > 0)
					zoom(pinchDistance / distance);
				pinchDistance = distance;
			}
		},
		{ signal }
	);
	svg.addEventListener(
		'lostpointercapture',
		e => {
			fingers.delete(e.pointerId);
			orbiting = false;
		},
		{ signal }
	);
	svg.addEventListener(
		'pointerleave',
		() => {
			cursor = undefined;
			redraw();
		},
		{ signal }
	);
	window.addEventListener(
		'scroll',
		() => {
			if (cursor) redraw();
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
			overlay.dispose();
			renderer.dispose(true);
		},
		{ once: true }
	);
	return {
		pose,
		highlightPart,
		measure,
		setAngle,
		setSpinning,
	};
}
