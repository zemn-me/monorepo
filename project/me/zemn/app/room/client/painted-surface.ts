import * as T from 'three';

type Paint = (ctx: CanvasRenderingContext2D, width: number, height: number) => void;
interface Artwork {
	readonly enlarged: boolean;
	width: number;
	height: number;
	adapt(density: number, limit: number, now: number): boolean;
}
const surfaces = new WeakMap<T.Texture, Artwork>();

// Painters work in logical coordinates at every resolution. A mutable surface
// can replace its painter with redraw(), which also retains it for later zooms.
export function paintedSurface(width: number, height: number, initial: Paint, baseScale = 1) {
	const canvas = document.createElement('canvas');
	canvas.width = Math.ceil(width * baseScale);
	canvas.height = Math.ceil(height * baseScale);
	const context = canvas.getContext('2d');
	if (!context) throw new Error('Canvas 2D is unavailable');
	const ctx = context;
	const texture = new T.CanvasTexture(canvas);
	texture.colorSpace = T.SRGBColorSpace;
	texture.anisotropy = 8;
	let paint = initial, scale = baseScale, lastNeeded = 0;
	function redraw(next = paint) {
		paint = next;
		ctx.clearRect(0, 0, canvas.width, canvas.height);
		ctx.beginPath();
		ctx.save();
		ctx.scale(canvas.width / width, canvas.height / height);
		try { paint(ctx, width, height); } finally { ctx.restore(); }
		texture.needsUpdate = true;
	}
	redraw();
	function adapt(density: number, limit: number, now: number) {
		if (density > scale / 3) lastNeeded = now;
		if (density <= scale && (scale === baseScale || now - lastNeeded < 1000)) return false;
		const next = Math.min(Math.max(1, limit / Math.max(width, height)),
			2 ** Math.ceil(Math.log2(Math.max(baseScale, density))));
		if (next === scale) return false;
		// Release GPU storage before changing dimensions. All materials keep
		// the same texture, sampler settings and UV transform.
		texture.dispose();
		canvas.width = Math.round(width * next);
		canvas.height = Math.round(height * next);
		scale = next;
		lastNeeded = now;
		redraw();
		return true;
	}
	surfaces.set(texture, { width, height, adapt, get enlarged() { return scale > baseScale; } });
	return { texture, width, height, redraw };
}

const uvMetrics = new WeakMap<T.BufferGeometry, {
	u: T.Vector3; v: T.Vector3; revision: number;
}>();
function textureAxes(g: T.BufferGeometry) {
	const cached = uvMetrics.get(g);
	const uv = g.getAttribute('uv'), p = g.getAttribute('position'), idx = g.index;
	const position = p instanceof T.InterleavedBufferAttribute ? p.data : p;
	const coords = uv instanceof T.InterleavedBufferAttribute ? uv.data : uv;
	const revision = position.version + (coords?.version ?? 0);
	if (cached?.revision === revision) return cached;
	const u = new T.Vector3(), v = new T.Vector3();
	if (cached) g.computeBoundingBox();
	// Local metres per UV unit, including partial-page UVs and curved surfaces.
	for (let i = 0; uv && i + 2 < (idx?.count ?? p.count); i += 3) {
		const a = idx?.getX(i) ?? i, b = idx?.getX(i+1) ?? i+1, c = idx?.getX(i+2) ?? i+2;
		const ub = uv.getX(b)-uv.getX(a), vb = uv.getY(b)-uv.getY(a);
		const uc = uv.getX(c)-uv.getX(a), vc = uv.getY(c)-uv.getY(a);
		const det = ub*vc - uc*vb;
		if (Math.abs(det) < 1e-10) continue;
		for (let k = 0; k < 3; k++) {
			const db = p.getComponent(b,k)-p.getComponent(a,k), dc = p.getComponent(c,k)-p.getComponent(a,k);
			u.setComponent(k, Math.max(u.getComponent(k), Math.abs((db*vc-dc*vb)/det)));
			v.setComponent(k, Math.max(v.getComponent(k), Math.abs((dc*ub-db*uc)/det)));
		}
	}
	const axes = { u, v, revision };
	uvMetrics.set(g, axes);
	return axes;
}

// At the draw boundary the actual mesh, instance transforms, material and eye
// are known. A painter needs no registration with a particular furniture item.
export function adaptPaintedSurfaces(renderer: T.WebGLRenderer) {
	const draw = renderer.renderBufferDirect.bind(renderer);
	const viewport = new T.Vector4(), world = new T.Matrix4(), inverse = new T.Matrix4();
	const eye = new T.Vector3(), near = new T.Vector3(), sizes = new T.Vector3(), axis = new T.Vector3();
	const limit = Math.min(2048, renderer.capabilities.maxTextureSize);
	const slots = new WeakMap<T.Material, string[]>();
	// Observe one eighth of the visible objects per simulation frame. Both
	// eyes contribute to the same maximum for textures used in stereo.
	let frame = 0, settledFrames = 0, lastPoseTime = 0, settleAt = 0;
	const position = new T.Vector3(), previousPosition = new T.Vector3();
	const rotation = new T.Quaternion(), previousRotation = new T.Quaternion();
	const frustum = new T.Frustum(), projection = new T.Matrix4(), bounds = new T.Box3();
	const observed = new Map<Artwork, number>(), pending = new Map<Artwork, number>();
	const enlarged = new Set<Artwork>();
	function nextFrame(now: number, viewer: T.Object3D) {
		viewer.getWorldPosition(position);
		viewer.getWorldQuaternion(rotation);
		// Compare against the last stable pose. Frame-to-frame speed drops
		// to zero when a visitor reverses direction, even mid-approach.
		// Let submillimetre headset jitter through while accumulating a
		// slow camera drift over several frames.
		if (!lastPoseTime || position.distanceToSquared(previousPosition)>0.004**2 ||
			rotation.angleTo(previousRotation)>0.008) {
			// Keep the existing print sharpness while the reader turns. A new
			// high-resolution impression is worthwhile once a view settles.
			settleAt = now + 450;
			settledFrames = 0;
			pending.clear();
			observed.clear();
			previousPosition.copy(position);
			previousRotation.copy(rotation);
		}
		lastPoseTime = now;
		frame++;
		if (now < settleAt) return;
		if (settledFrames >= 8) {
			// A stowed book stops submitting its pages. After observing every
			// draw bucket, allow its enlarged canvases to return to their base size.
			for (const art of enlarged) if (!observed.has(art)) pending.set(art, 0);
			for (const [art, density] of observed) pending.set(art, density);
			observed.clear();
			settledFrames = 0;
		}
		settledFrames++;
		// Repaint at most one canvas before the main draw. Shared surfaces
		// use the highest density of all their instances in the sample.
		for (const [art, density] of pending) {
			pending.delete(art);
			if (art.adapt(density, limit, now)) {
				if (art.enlarged) enlarged.add(art);
				else enlarged.delete(art);
				break;
			}
		}
	}
	renderer.renderBufferDirect = (camera, scene, g, material, obj, group) => {
		if (lastPoseTime < settleAt || obj.id % 8 !== frame % 8 || !(camera instanceof T.PerspectiveCamera) ||
			(renderer.getRenderTarget() && !(renderer.xr.isPresenting && renderer.xr.getCamera().cameras.some(eyeCamera => eyeCamera === camera)))) {
			draw(camera, scene, g, material, obj, group);
			return;
		}
		let keys = slots.get(material);
		if (!keys) {
			keys = Object.keys(material).filter(key => key === 'map' || key.endsWith('Map'));
			slots.set(material, keys);
		}
		for (const key of keys) {
			const map = (material as unknown as Record<string, T.Texture | null>)[key];
			const art = map && surfaces.get(map);
			if (!art || Math.max(art.width, art.height) >= limit) continue;
			const axes = textureAxes(g);
			if (!g.boundingBox) g.computeBoundingBox();
			renderer.getCurrentViewport(viewport);
			eye.setFromMatrixPosition(camera.matrixWorld);
			const focal = viewport.w * camera.projectionMatrix.elements[5] / 2;
			let demand = 0;
			const instanced = obj instanceof T.InstancedMesh;
			frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
			for (let i = 0; i < (instanced ? obj.count : 1); i++) {
				if (instanced) {
					obj.getMatrixAt(i, world);
					world.premultiply(obj.matrixWorld);
				} else world.copy(obj.matrixWorld);
				// A nearby dial can lie behind the eye while its bounding sphere still straddles the frustum.
				if (!frustum.intersectsBox(bounds.copy(g.boundingBox!).applyMatrix4(world))) continue;
				near.copy(eye).applyMatrix4(inverse.copy(world).invert());
				g.boundingBox!.clampPoint(near, near);
				near.applyMatrix4(world).applyMatrix4(camera.matrixWorldInverse);
				sizes.setFromMatrixScale(world);
				const texel = Math.max(
					axis.copy(axes.u).multiply(sizes).length() / (art.width * Math.abs(map.repeat.x)),
					axis.copy(axes.v).multiply(sizes).length() / (art.height * Math.abs(map.repeat.y))
				);
				demand = Math.max(demand, focal * texel / Math.max(camera.near, -near.z));
			}
			observed.set(art, Math.max(observed.get(art) ?? 0, demand));
		}
		draw(camera, scene, g, material, obj, group);
	};
	return nextFrame;
}
