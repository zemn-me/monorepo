import { type Point3D, point, x, y, z } from '#root/ts/math/cartesian.js';
import {
	faceDoubleSided,
	faceFill,
	faceVertices,
	type StyledFace3D,
	styledFace,
} from '#root/ts/math/wireframe_render.js';

// Faces and their vertices are immutable; cached planes can be shared across frames.
// World-space tolerance keeps coplanar faces stable as the camera moves.
const epsilon = 1e-7;
type Plane = readonly [number, number, number, number];
/** Immutable tree node; continuations expose fields without a property-name ABI. */
export type FaceBSP = <R>(
	use: (
		plane: Plane,
		faces: readonly StyledFace3D[],
		front: FaceBSP | null,
		back: FaceBSP | null,
		uniform: boolean
	) => R
) => R;

function distance(p: Point3D, plane: Plane): number {
	return x(p) * plane[0] + y(p) * plane[1] + z(p) * plane[2] - plane[3];
}

const planeCache = new WeakMap<StyledFace3D, Plane | null>();

function facePlane(face: StyledFace3D): Plane | null {
	const cached = planeCache.get(face);
	if (cached !== undefined) return cached;
	const plane = computePlane(face);
	planeCache.set(face, plane);
	return plane;
}

function computePlane(face: StyledFace3D): Plane | null {
	const vertices = faceVertices(face);
	const a = vertices[0];
	if (!a) return null;
	for (let i = 1; i + 1 < vertices.length; i++) {
		const b = vertices[i]!,
			c = vertices[i + 1]!;
		const ux = x(b) - x(a),
			uy = y(b) - y(a),
			uz = z(b) - z(a);
		const vx = x(c) - x(a),
			vy = y(c) - y(a),
			vz = z(c) - z(a);
		const nx = uy * vz - uz * vy,
			ny = uz * vx - ux * vz,
			nz = ux * vy - uy * vx;
		const length = Math.hypot(nx, ny, nz);
		if (length < 1e-12) continue;
		return [
			nx / length,
			ny / length,
			nz / length,
			(nx * x(a) + ny * y(a) + nz * z(a)) / length,
		];
	}
	return null;
}

/** Cull before splitting so invisible surfaces do not create extra SVG fragments. */
export function visibleFaces(
	faces: readonly StyledFace3D[],
	eye: Point3D
): StyledFace3D[] {
	return faces.filter(face => {
		const plane = facePlane(face);
		return (
			plane !== null &&
			(faceDoubleSided(face) || distance(eye, plane) > epsilon)
		);
	});
}

function partition(
	faces: readonly StyledFace3D[],
	plane: Plane
): readonly [
	front: StyledFace3D[],
	back: StyledFace3D[],
	coplanar: StyledFace3D[],
] {
	const front: StyledFace3D[] = [],
		back: StyledFace3D[] = [],
		coplanar: StyledFace3D[] = [];
	for (const face of faces) {
		const vertices = faceVertices(face);
		let positive = false,
			negative = false;
		for (const vertex of vertices) {
			const d = distance(vertex, plane);
			positive ||= d > epsilon;
			negative ||= d < -epsilon;
			if (positive && negative) break;
		}
		if (!positive && !negative) {
			coplanar.push(face);
			continue;
		}
		if (!negative) {
			front.push(face);
			continue;
		}
		if (!positive) {
			back.push(face);
			continue;
		}
		// Only crossing polygons need per-vertex distances for interpolation.
		const distances = vertices.map(vertex => distance(vertex, plane));
		const f: Point3D[] = [],
			b: Point3D[] = [];
		for (let i = 0; i < vertices.length; i++) {
			const p = vertices[i]!,
				q = vertices[(i + 1) % vertices.length]!;
			const d = distances[i]!,
				e = distances[(i + 1) % distances.length]!;
			if (d >= -epsilon) f.push(p);
			if (d <= epsilon) b.push(p);
			if (
				(d > epsilon && e < -epsilon) ||
				(d < -epsilon && e > epsilon)
			) {
				const t = d / (d - e);
				const intersection = point<3>(
					x(p) + t * (x(q) - x(p)),
					y(p) + t * (y(q) - y(p)),
					z(p) + t * (z(q) - z(p))
				);
				f.push(intersection);
				b.push(intersection);
			}
		}
		if (f.length >= 3) {
			const split = face((_vertices, fill, layer, doubleSided) =>
				styledFace(f, fill, layer, doubleSided)
			);
			// Clipping changes the boundary, not the supporting plane.
			planeCache.set(split, facePlane(face));
			front.push(split);
		}
		if (b.length >= 3) {
			const split = face((_vertices, fill, layer, doubleSided) =>
				styledFace(b, fill, layer, doubleSided)
			);
			planeCache.set(split, facePlane(face));
			back.push(split);
		}
	}
	return [front, back, coplanar];
}

/** Splitting crossing polygons is essential: a single average depth cannot order them. */
export function buildFaceBSP(
	input: readonly StyledFace3D[],
	optimizeForOrbit = false
): FaceBSP | null {
	return build(
		input.filter(face => facePlane(face) !== null),
		undefined,
		undefined,
		optimizeForOrbit
	);
}

// Entry points reject degenerate faces once; partitioning preserves valid planes.
function build(
	faces: readonly StyledFace3D[],
	eye?: Point3D,
	output?: StyledFace3D[],
	optimizeForOrbit = false
): FaceBSP | null {
	if (!faces.length) return null;
	// Equal opaque color cannot occlude itself. Keep it as one batch until a foreign
	// surface enters this leaf, then resolve their intersections together.
	const fill = faceFill(faces[0]!);
	if (
		faces.length > 1 &&
		/^#[\da-f]{6}$/i.test(fill) &&
		faces.every(face => faceFill(face) === fill)
	) {
		if (output) {
			output.push(...faces);
			return null;
		}
		const plane = facePlane(faces[0]!)!;
		return use => use(plane, faces, null, null, true);
	}
	// Sample splitter candidates to balance traversal without a quadratic plane search.
	let best = facePlane(faces[0]!)!,
		bestScore = Infinity;
	const stride = Math.max(1, Math.floor(faces.length / 4));
	const sampleStride = optimizeForOrbit
		? 1
		: Math.max(1, Math.floor(faces.length / 32));
	const candidates: Plane[] = [];
	if (optimizeForOrbit) {
		if (faces.length > 20) {
			// CAD components often have an axial separating plane. Search actual
			// polygon bounds for a balanced cut before splitting through fittings.
			for (const [axis, coord] of [x, y, z].entries()) {
				const starts: number[] = [],
					ends: number[] = [];
				for (const face of faces) {
					let lo = Infinity,
						hi = -Infinity;
					for (const p of faceVertices(face)) {
						const v = coord(p);
						lo = Math.min(lo, v);
						hi = Math.max(hi, v);
					}
					starts.push(lo);
					ends.push(hi);
				}
				starts.sort((a, b) => a - b);
				ends.sort((a, b) => a - b);
				let below = 0,
					above = 0,
					score = Infinity,
					cut = 0;
				for (const pos of starts) {
					while (below < ends.length && ends[below]! <= pos + epsilon)
						below++;
					while (
						above < starts.length &&
						starts[above]! < pos - epsilon
					)
						above++;
					const front = faces.length - below,
						back = above;
					if (!front || !back) continue;
					const cost =
						Math.max(0, back - below) * 32 + Math.abs(front - back);
					if (cost < score) {
						score = cost;
						cut = pos;
					}
				}
				if (score < Infinity)
					candidates.push([
						Number(axis === 0),
						Number(axis === 1),
						Number(axis === 2),
						cut,
					]);
			}
		}
	} else if (faces.length > 32) {
		let minX = Infinity,
			minY = Infinity,
			minZ = Infinity;
		let maxX = -Infinity,
			maxY = -Infinity,
			maxZ = -Infinity;
		for (const face of faces)
			for (const p of faceVertices(face)) {
				minX = Math.min(minX, x(p));
				minY = Math.min(minY, y(p));
				minZ = Math.min(minZ, z(p));
				maxX = Math.max(maxX, x(p));
				maxY = Math.max(maxY, y(p));
				maxZ = Math.max(maxZ, z(p));
			}
		candidates.push(
			[1, 0, 0, (minX + maxX) / 2],
			[0, 1, 0, (minY + maxY) / 2],
			[0, 0, 1, (minZ + maxZ) / 2]
		);
	}
	for (let i = 0; i < faces.length; i += stride) {
		const plane = facePlane(faces[i]!);
		if (plane) candidates.push(plane);
	}
	for (const plane of candidates) {
		let front = 0,
			back = 0,
			splits = 0;
		for (let j = 0; j < faces.length; j += sampleStride) {
			let positive = false,
				negative = false;
			for (const vertex of faceVertices(faces[j]!)) {
				const d = distance(vertex, plane);
				positive ||= d > epsilon;
				negative ||= d < -epsilon;
				if (positive && negative) break;
			}
			if (positive) front++;
			if (negative) back++;
			if (positive && negative) splits++;
		}
		const score =
			splits * (optimizeForOrbit ? 32 : 8) + Math.abs(front - back);
		if (score < bestScore) {
			best = plane;
			bestScore = score;
		}
	}
	const [front, back, coplanar] = partition(faces, best);
	// Moving geometry is consumed once. Fuse construction and traversal instead
	// of allocating a closure for every node of a tree we would immediately drop.
	if (eye && output) {
		const facing = distance(eye, best) >= 0;
		build(facing ? back : front, eye, output);
		output.push(...coplanar);
		build(facing ? front : back, eye, output);
		return null;
	}
	const ahead = build(front, undefined, undefined, optimizeForOrbit),
		behind = build(back, undefined, undefined, optimizeForOrbit);
	return use => use(best, coplanar, ahead, behind, false);
}

export type FaceBSPSlot = 'static' | 'coplanar' | 'front' | 'back' | 'root';

/** Visit stable paint slots so moving polygons never displace static SVG elements. */
export function visitFaceBSP(
	tree: FaceBSP | null,
	eye: Point3D,
	moving: readonly StyledFace3D[],
	emit: (
		node: FaceBSP | null,
		slot: FaceBSPSlot,
		faces: readonly StyledFace3D[]
	) => void
): void {
	function visit(
		node: FaceBSP | null,
		extra: readonly StyledFace3D[],
		parent: FaceBSP | null,
		slot: FaceBSPSlot
	): void {
		if (!node) {
			if (extra.length) {
				const ordered: StyledFace3D[] = [];
				build(extra, eye, ordered);
				emit(parent, slot, ordered);
			}
			return;
		}
		node((plane, faces, ahead, behind, uniform) => {
			if (uniform) {
				if (!extra.length) emit(node, 'static', faces);
				else {
					const ordered: StyledFace3D[] = [];
					build([...faces, ...extra], eye, ordered);
					emit(node, 'coplanar', ordered);
				}
				return;
			}
			const [frontFaces, backFaces, coplanar] = partition(extra, plane);
			const front = distance(eye, plane) >= 0;
			visit(
				front ? behind : ahead,
				front ? backFaces : frontFaces,
				node,
				front ? 'back' : 'front'
			);
			if (faces.length) emit(node, 'static', faces);
			if (coplanar.length) emit(node, 'coplanar', coplanar);
			visit(
				front ? ahead : behind,
				front ? frontFaces : backFaces,
				node,
				front ? 'front' : 'back'
			);
		});
	}
	visit(
		tree,
		moving.filter(face => facePlane(face) !== null),
		null,
		'root'
	);
}

/** Insert moving faces into a cached static tree, then paint from far to near. */
export function orderFaceBSP(
	tree: FaceBSP | null,
	eye: Point3D,
	moving: readonly StyledFace3D[] = []
): StyledFace3D[] {
	const result: StyledFace3D[] = [];
	visitFaceBSP(tree, eye, moving, (_node, _slot, faces) =>
		result.push(...faces)
	);
	return result;
}
