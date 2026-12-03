import {
	appendMesh,
	type OrbitCamera,
	type RGB,
	type Vec3,
} from '#root/ts/3d/low_poly.js';
import { createSVGRenderer } from '#root/ts/3d/svg_scene.js';
import type { StyledFace3D } from '#root/ts/math/wireframe_render.js';

// Each CAD configuration uses the same faces. Only the vertex positions change.
interface AssemblyMesh {
	colors: RGB[];
	faces: [material: number, ...vertices: number[]][];
	poses: Record<string, Vec3[]>;
}

export async function openAssembly(
	svg: SVGSVGElement,
	url: string,
	signal: AbortSignal
) {
	const response = await fetch(url, { signal });
	if (!response.ok) throw new Error('Model download failed');
	const model: AssemblyMesh = await response.json();
	signal.throwIfAborted();
	const renderer = createSVGRenderer(svg);
	const camera: OrbitCamera = {
		target: [0, 0, 0],
		yaw: 0,
		pitch: 0,
		distance: 1,
	};
	const fitDistance = 2.35;
	let frame = 0;
	function redraw() {
		if (frame) return;
		frame = requestAnimationFrame(() => {
			frame = 0;
			renderer.render(camera, []);
		});
	}
	function reset() {
		camera.yaw = -0.42;
		camera.pitch = 0.3;
		camera.distance = fitDistance;
		redraw();
	}
	function pose(name: string) {
		const points = model.poses[name]!;
		const faces: StyledFace3D[] = [];
		const geometry = model.colors.map((): Vec3[][] => []);
		for (const [material, ...indices] of model.faces) {
			geometry[material]!.push(indices.map(i => points[i]!));
		}
		for (const [material, polygons] of geometry.entries()) {
			appendMesh(faces, polygons, model.colors[material]!, {
				position: [0, 0, 0],
				scale: [1, 1, 1],
			});
		}
		renderer.setWorld(faces);
		reset();
	}
	function orbit(dx: number, dy: number) {
		camera.yaw += dx;
		camera.pitch = Math.max(-1.5, Math.min(1.5, camera.pitch + dy));
		redraw();
	}
	function zoom(factor: number) {
		camera.distance = Math.max(
			fitDistance * 0.35,
			Math.min(fitDistance * 3, camera.distance * factor)
		);
		redraw();
	}
	const fingers = new Map<number, { x: number; y: number }>();
	function span() {
		const [a, b] = fingers.values();
		return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
	}
	svg.addEventListener(
		'pointerdown',
		e => {
			if (e.button !== 0 || fingers.size >= 2) return;
			svg.setPointerCapture(e.pointerId);
			fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
		},
		{ signal }
	);
	svg.addEventListener(
		'pointermove',
		e => {
			const previous = fingers.get(e.pointerId);
			if (!previous) return;
			const oldSpan = span();
			fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
			if (fingers.size === 1)
				orbit(
					(previous.x - e.clientX) * 0.009,
					(e.clientY - previous.y) * 0.009
				);
			else if (oldSpan > 0 && span() > 0) zoom(oldSpan / span());
		},
		{ signal }
	);
	svg.addEventListener(
		'lostpointercapture',
		e => fingers.delete(e.pointerId),
		{ signal }
	);
	svg.addEventListener(
		'wheel',
		e => {
			e.preventDefault();
			zoom(e.deltaY > 0 ? 1.1 : 1 / 1.1);
		},
		{ passive: false, signal }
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
	const observer = new ResizeObserver(redraw);
	observer.observe(svg);
	signal.addEventListener(
		'abort',
		() => {
			observer.disconnect();
			cancelAnimationFrame(frame);
			renderer.dispose();
		},
		{ once: true }
	);
	return { pose, reset, zoom };
}
