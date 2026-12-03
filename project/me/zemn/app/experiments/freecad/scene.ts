import {
	appendMesh,
	type OrbitCamera,
	type RGB,
	type Vec3,
} from '#root/ts/3d/low_poly.js';
import { createSVGRenderer } from '#root/ts/3d/svg_scene.js';
import {
	perspective,
	type StyledFace3D,
} from '#root/ts/math/wireframe_render.js';

// Each CAD configuration uses the same faces. Only the vertex positions change.
interface SurfaceMesh {
	faces: [material: number, first: number, ...vertices: number[]][];
	poses: Record<string, Vec3[]>;
}

interface AssemblyMesh extends SurfaceMesh {
	colors: RGB[];
	motion: SurfaceMesh;
}

export interface Rotation {
	yaw: number;
	pitch: number;
	roll: number;
	spinning: boolean;
}

function surfaces(mesh: SurfaceMesh, name: string, colors: RGB[]) {
	const points = mesh.poses[name]!;
	const faces: StyledFace3D[] = [];
	const geometry = colors.map((): Vec3[][] => []);
	// Quantized CAD outlines can deviate slightly from a plane. The BSP needs planar faces.
	for (const [material, first, ...edge] of mesh.faces) {
		for (let i = 1; i < edge.length; i++)
			geometry[material]!.push([
				points[first]!,
				points[edge[i - 1]!]!,
				points[edge[i]!]!,
			]);
	}
	for (const [material, polygons] of geometry.entries()) {
		appendMesh(faces, polygons, colors[material]!, {
			position: [0, 0, 0],
			scale: [1, 1, 1],
		});
	}
	return faces;
}

export async function openAssembly(
	svg: SVGSVGElement,
	url: string,
	signal: AbortSignal,
	onRotation: (rotation: Rotation) => void
) {
	const response = await fetch(url, { signal });
	if (!response.ok) throw new Error('Model download failed');
	const model: AssemblyMesh = await response.json();
	signal.throwIfAborted();
	const namespace = 'http://www.w3.org/2000/svg';
	const mount = document.createElementNS(namespace, 'g');
	svg.append(mount);
	function layer() {
		const group = document.createElementNS(namespace, 'g');
		mount.append(group);
		return { group, renderer: createSVGRenderer(svg, group) };
	}
	const detail = layer(),
		motion = layer();
	const fitDistance = 2.35;
	const camera: OrbitCamera = {
		target: [0, 0, 0],
		yaw: -0.42,
		pitch: 0.3,
		distance: fitDistance,
	};
	const rad = Math.PI / 180;
	const wrap = (deg: number) => {
		const angle = ((((deg + 180) % 360) + 360) % 360) - 180;
		return angle === -180 && deg > 0 ? 180 : angle;
	};
	let roll = 0;
	const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
	let spinning = !reducedMotion.matches;
	let frame = 0,
		previousTime = 0,
		movingUntil = 0;
	let ready = false;
	let projection = perspective(
		Math.max(1, svg.clientWidth),
		Math.max(1, svg.clientHeight)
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
		const moving = spinning || time < movingUntil;
		const active = moving ? motion : detail;
		motion.group.style.display = moving ? '' : 'none';
		detail.group.style.display = moving ? 'none' : '';
		mount.setAttribute(
			'transform',
			`rotate(${roll} ${projection.width / 2} ${projection.height / 2})`
		);
		active.renderer.render(camera, [], projection);
		const next = {
			yaw: Math.round(wrap(camera.yaw / rad)),
			pitch: Math.round(camera.pitch / rad),
			roll: Math.round(roll),
			spinning,
		};
		if (
			!reported ||
			next.yaw !== reported.yaw ||
			next.pitch !== reported.pitch ||
			next.roll !== reported.roll ||
			next.spinning !== reported.spinning
		) {
			reported = next;
			onRotation(next);
		}
		if (moving) redraw();
	}
	function redraw() {
		if (!frame) frame = requestAnimationFrame(draw);
	}
	function manual() {
		spinning = false;
		movingUntil = performance.now() + 160;
		redraw();
	}
	function reset() {
		setSpinning(false);
		camera.yaw = -0.42;
		camera.pitch = 0.3;
		camera.distance = fitDistance;
		roll = 0;
	}
	function setSpinning(value: boolean) {
		spinning = value;
		previousTime = 0;
		movingUntil = 0;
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
		detail.renderer.setWorld(surfaces(model, name, model.colors));
		motion.renderer.setWorld(surfaces(model.motion, name, model.colors));
		ready = true;
		redraw();
	}
	function setAngle(axis: 'yaw' | 'pitch' | 'roll', value: number) {
		manual();
		if (axis === 'roll') roll = value;
		else camera[axis] = value * rad;
	}
	function orbit(dx: number, dy: number) {
		manual();
		// Undo screen roll before mapping a drag to the two orbit angles.
		const cos = Math.cos(roll * rad),
			sin = Math.sin(roll * rad);
		camera.yaw += cos * dx + sin * dy;
		camera.pitch = Math.max(
			-89 * rad,
			Math.min(89 * rad, camera.pitch - sin * dx + cos * dy)
		);
	}
	function zoom(factor: number) {
		manual();
		camera.distance = Math.max(
			fitDistance * 0.35,
			Math.min(fitDistance * 3, camera.distance * factor)
		);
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
			setSpinning(false);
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
					(e.clientX - previous.x) * 0.009,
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
	const observer = new ResizeObserver(() => {
		projection = perspective(
			Math.max(1, svg.clientWidth),
			Math.max(1, svg.clientHeight)
		);
		redraw();
	});
	observer.observe(svg);
	signal.addEventListener(
		'abort',
		() => {
			observer.disconnect();
			cancelAnimationFrame(frame);
			detail.renderer.dispose();
			motion.renderer.dispose();
			mount.remove();
		},
		{ once: true }
	);
	return { pose, reset, zoom, setAngle, setSpinning };
}
