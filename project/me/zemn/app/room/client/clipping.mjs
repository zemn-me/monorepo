// Offline mesh audit. Distances are metres. The tolerance is for float32
// placement error across the estate, not a clearance around objects.
import * as T from 'three';
const epsilon = 0.00001;
const axes = ['x', 'y', 'z'];
const vector = () => new T.Vector3();
const scratch = vector();

export function solids(root) {
	const parts = [];
	// Compose locally. Render-time culling can leave matrixWorld stale.
	function visit(node, parent, names) {
		if (!node.visible) return;
		if (node.matrixAutoUpdate) node.updateMatrix();
		const world = new T.Matrix4().multiplyMatrices(parent, node.matrix);
		if (node.name) names = [...names, node.name];
		if (node.isMesh) {
			const materials = Array.isArray(node.material) ? node.material : [node.material];
			const geometry = node.geometry;
			if (
				geometry.attributes.position &&
				materials.some(m => m.visible && m.colorWrite && (m.depthWrite || !m.transparent))
			) {
				if (!geometry.boundingBox) geometry.computeBoundingBox();
				for (let i = 0; i < (node.isInstancedMesh ? node.count : 1); i++) {
					const matrix = world.clone();
					if (node.isInstancedMesh) {
						const local = new T.Matrix4();
						node.getMatrixAt(i, local);
						matrix.multiply(local);
					}
					const box = geometry.boundingBox.clone().applyMatrix4(matrix);
					if (box.isEmpty()) continue;
					const owner = node.userData.furnitureOwners?.[i];
					parts.push({ box, matrix, geometry, name: names.join('/') || 'House', index: i, owner });
				}
			}
		}
		for (const child of node.children) visit(child, world, names);
	}
	visit(root, new T.Matrix4(), []);
	return parts;
}

// Split by triangle centre. The local hierarchy is reusable for every
// instance of a shape. Transform only branches reached by a candidate pair.
const trees = new WeakMap();
function hierarchy(g) {
	if (trees.has(g)) return trees.get(g);
	const p = g.attributes.position;
	const vertex = i => (g.index ? g.index.getX(i) : i);
	const end = Math.min(g.index?.count ?? p.count, g.drawRange.start + g.drawRange.count);
	const faces = [];
	for (let i = g.drawRange.start; i + 2 < end; i += 3) {
		const ids = [vertex(i), vertex(i + 1), vertex(i + 2)];
		const bounds = new T.Box3();
		for (const id of ids) bounds.expandByPoint(scratch.fromBufferAttribute(p, id));
		faces.push({ ids, bounds, centre: bounds.getCenter(vector()) });
	}
	function split(items) {
		const box = new T.Box3();
		for (const f of items) box.union(f.bounds);
		if (items.length <= 6) return { box, items };
		const size = box.getSize(vector());
		const axis = size.x > size.y && size.x > size.z ? 'x' : size.y > size.z ? 'y' : 'z';
		items.sort((a, b) => a.centre[axis] - b.centre[axis]);
		const mid = items.length >> 1;
		return { box, children: [split(items.slice(0, mid)), split(items.slice(mid))] };
	}
	const tree = split(faces);
	trees.set(g, tree);
	return tree;
}
function branch(part, tree) {
	const box = tree.box.clone().applyMatrix4(part.matrix);
	return { box, part, tree };
}
function children(node) {
	return (node.children ??= node.tree.children.map(child => branch(node.part, child)));
}
function triangle(node, face, out) {
	const { geometry, matrix } = node.part;
	const p = geometry.attributes.position;
	out.a.fromBufferAttribute(p, face.ids[0]).applyMatrix4(matrix);
	out.b.fromBufferAttribute(p, face.ids[1]).applyMatrix4(matrix);
	out.c.fromBufferAttribute(p, face.ids[2]).applyMatrix4(matrix);
	return out;
}

const pa = new T.Plane(),
	pb = new T.Plane(),
	line = vector();
const aInterval = [0, 0],
	bInterval = [0, 0];
// A proper crossing straddles both face planes and has a positive
// interval on their common line. Touching edges and flush joints don't.
function cut(t, plane, interval) {
	const a = plane.distanceToPoint(t.a),
		b = plane.distanceToPoint(t.b),
		c = plane.distanceToPoint(t.c);
	if (Math.min(a, b, c) >= -epsilon || Math.max(a, b, c) <= epsilon) return false;
	const u = t.a.dot(line),
		v = t.b.dot(line),
		w = t.c.dot(line);
	let i = 0;
	if (a < 0 !== b < 0) interval[i++] = u + ((v - u) * a) / (a - b);
	if (b < 0 !== c < 0) interval[i++] = v + ((w - v) * b) / (b - c);
	if (c < 0 !== a < 0) interval[i++] = w + ((u - w) * c) / (c - a);
	if (interval[0] > interval[1]) [interval[0], interval[1]] = [interval[1], interval[0]];
	return true;
}
const ta = new T.Triangle(),
	tb = new T.Triangle();
function crosses(a, b) {
	if (!a.box.intersectsBox(b.box)) return false;
	if (
		a.tree.children &&
		(!b.tree.children || a.box.getSize(scratch).lengthSq() > b.box.getSize(scratch).lengthSq())
	)
		return children(a).some(c => crosses(c, b));
	if (b.tree.children) return children(b).some(c => crosses(a, c));
	for (const f of a.tree.items) {
		triangle(a, f, ta);
		if (!b.box.intersectsTriangle(ta)) continue;
		ta.getPlane(pa);
		for (const g of b.tree.items) {
			triangle(b, g, tb).getPlane(pb);
			line.crossVectors(pa.normal, pb.normal).normalize();
			if (
				cut(ta, pb, aInterval) &&
				cut(tb, pa, bInterval) &&
				Math.min(aInterval[1], bInterval[1]) - Math.max(aInterval[0], bInterval[0]) > epsilon
			)
				return true;
		}
	}
	return false;
}

// Also catch nesting and aligned solids whose faces meet only along
// edges. Cast in opposite directions to avoid treating sheets as volumes.
const dirs = [
	new T.Vector3(0.371, 0.539, 0.913).normalize(),
	new T.Vector3(0.731, -0.857, 0.213).normalize(),
];
const ray = new T.Ray(),
	hit = vector();
function count(node, distances) {
	if (!ray.intersectsBox(node.box)) return;
	if (node.tree.children) {
		for (const child of children(node)) count(child, distances);
		return;
	}
	for (const face of node.tree.items) {
		triangle(node, face, ta);
		if (ray.intersectTriangle(ta.a, ta.b, ta.c, false, hit)) {
			const d = hit.distanceTo(ray.origin);
			if (!distances.some(x => Math.abs(x - d) < epsilon)) distances.push(d);
		}
	}
}
function inside(node, p) {
	if (!node.box.containsPoint(p)) return false;
	ray.origin.copy(p);
	for (const dir of dirs)
		for (const sign of [1, -1]) {
			ray.direction.copy(dir).multiplyScalar(sign);
			const distances = [];
			count(node, distances);
			if (distances.length % 2 === 0 || distances.some(d => d < epsilon)) return false;
		}
	return true;
}
const intersection = new T.Box3(),
	probe = vector();
export function clips(a, b) {
	intersection.copy(a.box).intersect(b.box);
	if (intersection.isEmpty()) return false;
	const A = (a.root ??= branch(a, hierarchy(a.geometry)));
	const B = (b.root ??= branch(b, hierarchy(b.geometry)));
	if (crosses(A, B)) return true;
	if (axes.some(k => intersection.max[k] - intersection.min[k] <= epsilon)) return false;
	intersection.getCenter(probe);
	if (inside(A, probe) && inside(B, probe)) return true;
	// A concave solid's bounding centre can be outside it.
	for (const [part, other] of [
		[a, B],
		[b, A],
	]) {
		const p = part.geometry.attributes.position;
		const start = part.geometry.drawRange.start;
		if (
			part.geometry.drawRange.count >= 3 &&
			p.count &&
			inside(
				other,
				probe
					.fromBufferAttribute(p, part.geometry.index?.getX(start) ?? start)
					.applyMatrix4(part.matrix)
			)
		)
			return true;
	}
	return false;
}

export function audit(parts, report, movedOnly = false) {
	// Sweep the longest horizontal axis instead of comparing every pair.
	parts.sort((a, b) => a.box.min.z - b.box.min.z);
	for (let i = 0; i < parts.length; i++) {
		const a = parts[i];
		for (let j = i + 1; j < parts.length; j++) {
			const b = parts[j];
			if (b.box.min.z > a.box.max.z) break;
			// A room-wide batch may contain multiple pieces, and one piece
			// may span several named meshes (cushions, turned legs, etc.).
			if (a.owner || b.owner ? a.owner === b.owner : a.name === b.name) continue;
			if ((!movedOnly || a.moved || b.moved) && a.box.intersectsBox(b.box) && clips(a, b)) report(a, b);
		}
		a.root = undefined;
	}
}
