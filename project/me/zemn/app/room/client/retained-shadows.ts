import * as T from 'three';

// Keep fitted sources in the world light list when their furnishings are occluded.
// Three includes light counts in the program key for every lit material.
export function installFixedLights(scene:T.Scene, furniture:T.Object3D) {
	const lights:T.Light[]=[];
	furniture.traverse(part=>{if(part instanceof T.Light) lights.push(part);});
	for(const light of lights) scene.attach(light);
}

type RoomLight = T.SpotLight | T.PointLight | T.DirectionalLight;
type Caster = {
	matrix: T.Matrix4;
	bounds: T.Box3;
	morph: number[];
	geometry: T.BufferGeometry;
	position: T.BufferAttribute | T.InterleavedBufferAttribute;
	positionVersion: number;
	index: T.BufferAttribute | null;
	indexVersion: number;
	instances?: T.InstancedBufferAttribute;
	instanceVersion: number;
	count: number;
	start: number;
	range: number;
	materials: number[];
	seen: number;
};

type DepthMaterial = {
	version: number; visible: boolean; side: T.Side; shadowSide: T.Side | null; cutoff: number; map?: T.Texture | null;
	alpha?: T.Texture | null; alphaVersion: number; mapVersion: number; stamp: number; seen: number;
};

// A vertex in a morph pose is a weighted sum of the base and target
// positions. Bound each term in the same coordinate system before summing.
function posedShadowBounds() {
	const cache = new WeakMap<T.BufferAttribute | T.InterleavedBufferAttribute, {version: number; box: T.Box3}>();
	const point = new T.Vector3();
	function attributeBounds(attribute: T.BufferAttribute | T.InterleavedBufferAttribute) {
		const version = attribute instanceof T.InterleavedBufferAttribute ? attribute.data.version : attribute.version;
		let entry = cache.get(attribute);
		if (entry?.version === version) return entry.box;
		entry ??= {version, box: new T.Box3()};
		entry.box.makeEmpty();
		for (let i = 0; i < attribute.count; i++)
			entry.box.expandByPoint(point.fromBufferAttribute(attribute, i));
		entry.version = version;
		cache.set(attribute, entry);
		return entry.box;
	}
	return (box: T.Box3, geometry: T.BufferGeometry, weights: readonly number[]) => {
		const targets = geometry.morphAttributes.position;
		if (!targets?.length) return;
		const base = attributeBounds(geometry.getAttribute('position'));
		const weight = geometry.morphTargetsRelative ? 1 : 1 - weights.reduce((sum, value) => sum + value, 0);
		box.min.copy(weight < 0 ? base.max : base.min).multiplyScalar(weight);
		box.max.copy(weight < 0 ? base.min : base.max).multiplyScalar(weight);
		for (let i = 0; i < targets.length; i++) {
			const influence = weights[i] ?? 0;
			if (!influence) continue;
			const target = attributeBounds(targets[i]!);
			box.min.addScaledVector(influence < 0 ? target.max : target.min, influence);
			box.max.addScaledVector(influence < 0 ? target.min : target.max, influence);
		}
	};
}

// Save the last rendered state for this light, independently of the visitor.
// A disappearing or reparented caster invalidates its former silhouette too.
export function shadowChanges() {
	const previous = new Map<T.Mesh, Caster>(), changes: T.Box3[] = [];
	let clip: T.Box3 | T.Sphere | undefined, face: T.Frustum | undefined;
	let sequence = 0, materialStamp = 0, wasUnbounded = false;
	const finishes = new WeakMap<T.Material, DepthMaterial>();
	function finishStamp(material: T.Material) {
		const old = finishes.get(material);
		if (old?.seen === sequence) return old.stamp;
		const {version, visible, side, shadowSide, alphaTest: cutoff} = material;
		const standard = material as T.MeshStandardMaterial;
		const alpha = standard.alphaMap, map = cutoff ? standard.map : null;
		const alphaVersion = alpha?.version ?? 0, mapVersion = map?.version ?? 0;
		if (old && old.version === version && old.visible === visible && old.side === side && old.shadowSide === shadowSide &&
			old.cutoff === cutoff && old.alpha === alpha && old.map === map &&
			old.alphaVersion === alphaVersion && old.mapVersion === mapVersion) {
			old.seen = sequence;
			return old.stamp;
		}
		finishes.set(material,{version, visible, side, shadowSide, cutoff, alpha, map, alphaVersion, mapVersion,
			stamp: ++materialStamp, seen: sequence});
		return materialStamp;
	}
	const swept: T.Box3[] = [], poseBounds = posedShadowBounds();
	function outside(box: T.Box3) {
		return (clip && !clip.intersectsBox(box)) ||
			(face && !face.intersectsBox(box));
	}
	function include(box: T.Box3) {
		if (box.isEmpty() || outside(box)) return;
		const b = swept[changes.length] ??= new T.Box3();
		changes.push(b.copy(box));
	}
	function removeMissing(record:Caster,part:T.Mesh) {
		if(record.seen===sequence) return;
		include(record.bounds);
		previous.delete(part);
	}
	function displaced(material: T.Material) { return !!(material as T.MeshStandardMaterial).displacementMap; }
	function scan(scene: T.Scene, camera: T.Camera, casterVolume?: T.Box3 | T.Sphere, shadowFace?: T.Frustum) {
		clip = casterVolume;
		face = shadowFace;
		sequence++;
		changes.length = 0;
		let unbounded = false;
		scene.traverseVisible(part => {
			if (!part.castShadow || !part.layers.test(camera.layers)) return;
			if (!(part instanceof T.Mesh)) {
				if (part instanceof T.Line || part instanceof T.Points) unbounded = true;
				return;
			}
			if (!part.frustumCulled || part instanceof T.SkinnedMesh ||
				part.customDepthMaterial || part.customDistanceMaterial || part instanceof T.BatchedMesh ||
				part instanceof T.InstancedMesh && part.morphTexture) {
				unbounded = true;
				return;
			}
			const material = part.material;
			if (clip && (Array.isArray(material) ? material.some(displaced) : displaced(material))) {
				unbounded = true;
				return;
			}
			const g = part.geometry, position = g.getAttribute('position');
			const positionVersion = position instanceof T.InterleavedBufferAttribute ? position.data.version : position.version;
			const indexVersion = g.index?.version ?? 0;
			const instances = part instanceof T.InstancedMesh ? part.instanceMatrix : undefined;
			const instanceVersion = instances?.version ?? 0;
			const count = part instanceof T.InstancedMesh ? part.count : 0;
			const morph = part.morphTargetInfluences;
			let record = previous.get(part);
			const changedShape = !record || record.geometry !== g || record.position !== position ||
				record.positionVersion !== positionVersion || record.index !== g.index || record.indexVersion !== indexVersion ||
				record.instances !== instances || record.instanceVersion !== instanceVersion || record.count !== count;
			// A rigid caster outside every cube face can change finish or draw
			// range without touching a texel. Still follow geometry and transforms
			// so crossing back into reach invalidates its new silhouette.
			if (record && clip && !changedShape && !morph && record.matrix.equals(part.matrixWorld) && outside(record.bounds)) {
				record.seen = sequence;
				return;
			}
			const stamp = Array.isArray(material) ? 0 : finishStamp(material);
			const recompute = !!record && changedShape;
			if (record) {
				record.seen = sequence;
				const sameMaterial = Array.isArray(material) ? record.materials.length === material.length &&
					material.every((m,i) => record!.materials[i] === finishStamp(m)) : record.materials[0] === stamp;
				if (!changedShape && sameMaterial && record.start === g.drawRange.start &&
					record.range === g.drawRange.count && record.matrix.equals(part.matrixWorld) &&
					!morph?.some((weight,i) => weight !== record!.morph[i])) return;
				include(record.bounds);
			} else {
				record = {matrix: new T.Matrix4(), bounds: new T.Box3(), morph: [], materials: [],
					geometry: g, position, positionVersion, index: g.index, indexVersion, instances, instanceVersion, count,
					start: g.drawRange.start, range: g.drawRange.count, seen: sequence};
				previous.set(part, record);
			}
			const shape = part instanceof T.InstancedMesh ? part : g;
			if (!shape.boundingBox || recompute) shape.computeBoundingBox();
			record.bounds.copy(shape.boundingBox!);
			if (morph && !(part instanceof T.InstancedMesh)) poseBounds(record.bounds, g, morph);
			record.bounds.applyMatrix4(part.matrixWorld);
			record.matrix.copy(part.matrixWorld);
			if (morph) for (let i=0; i<morph.length; i++) record.morph[i] = morph[i]!;
			record.geometry = g;
			record.position = position;
			record.positionVersion = positionVersion;
			record.index = g.index;
			record.indexVersion = indexVersion;
			record.instances = instances;
			record.instanceVersion = instanceVersion;
			record.count = count;
			record.start = g.drawRange.start;
			record.range = g.drawRange.count;
			if (Array.isArray(material)) {
				record.materials.length = material.length;
				material.forEach((m,i) => { record!.materials[i] = finishStamp(m); });
			} else {
				record.materials.length = 1;
				record.materials[0] = stamp;
			}
			include(record.bounds);
		});
		// Avoid creating an iterator pair per caster on every light scan.
		previous.forEach(removeMissing);
		const full = unbounded || wasUnbounded;
		wasUnbounded = unbounded;
		return full ? undefined : changes;
	}
	return Object.assign(scan, { boundsFor: (caster: T.Mesh) => previous.get(caster)?.bounds });
}

// On a retained depth face, clear and redraw the complete depth column for
// each affected texel. A static object behind a moving caster must be drawn
// into the exposed pixels when the caster moves away.
export function shadowRectangle() {
	const clip = new T.Matrix4(), crop = new T.Matrix4();
	const frustum = new T.Frustum(), rectangle = new T.Vector4(), viewBox = new T.Box3();
	const projected = new T.Box3(), area = new T.Box3();
	const boxCorners = Array.from({length: 8}, () => new T.Vector3());
	const frustumCorners = boxCorners.map(() => new T.Vector3());
	const boxPlanes = [
		new T.Plane(new T.Vector3(1,0,0)), new T.Plane(new T.Vector3(-1,0,0)),
		new T.Plane(new T.Vector3(0,1,0)), new T.Plane(new T.Vector3(0,-1,0)),
		new T.Plane(new T.Vector3(0,0,1)), new T.Plane(new T.Vector3(0,0,-1)),
	];
	const ends = new T.Vector3();
	const edges: [number,number][] = [];
	for (let i=0;i<8;i++) for (const axis of [1,2,4]) {
		if (!(i & axis)) edges.push([i,i|axis]);
	}
	function projectClippedEdges(corners: T.Vector3[], planes: T.Plane[]) {
		for (const [i,j] of edges) {
			const a = corners[i]!, b = corners[j]!;
			let first = 0, last = 1;
			for (const plane of planes) {
				// A slight outward bias keeps tangencies on the conservative side.
				const from = plane.distanceToPoint(a) + 1e-7;
				const to = plane.distanceToPoint(b) + 1e-7;
				if (from < 0 && to < 0) { last = -1; break; }
				if (from < 0) first = Math.max(first, from/(from-to));
				if (to < 0) last = Math.min(last, from/(from-to));
				if (first > last) break;
			}
			if (first > last) continue;
			area.expandByPoint(ends.lerpVectors(a,b,first).applyMatrix4(clip));
			area.expandByPoint(ends.lerpVectors(a,b,last).applyMatrix4(clip));
		}
	}
	return (camera: T.PerspectiveCamera | T.OrthographicCamera, changes: T.Box3[], width: number, height: number) => {
		clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
		frustum.setFromProjectionMatrix(clip,camera.coordinateSystem,camera.reversedDepth);
		area.makeEmpty();
		let preparedCorners = false;
		for (const box of changes) {
			if (!frustum.intersectsBox(box)) continue;
			if (!(camera instanceof T.PerspectiveCamera) ||
				viewBox.copy(box).applyMatrix4(camera.matrixWorldInverse).max.z < -camera.near) {
				area.union(projected.copy(box).applyMatrix4(clip));
				continue;
			}
			// A box can cross the infinite near plane metres outside the beam.
			// Every vertex of the clipped convex volume lies on an edge of the
			// box or an edge of the frustum. Project only those surviving edges.
			if (!Number.isFinite(camera.far)) return;
			if (!preparedCorners) {
				const lowZ = camera.reversedDepth || camera.coordinateSystem === T.WebGPUCoordinateSystem ? 0 : -1;
				for (let i=0;i<8;i++) frustumCorners[i]!.set(i&1 ? 1 : -1,
					i&2 ? 1 : -1, i&4 ? 1 : lowZ).unproject(camera);
				preparedCorners = true;
			}
			const {min,max} = box;
			for (let i=0;i<8;i++) boxCorners[i]!.set(i&1 ? max.x : min.x,
				i&2 ? max.y : min.y, i&4 ? max.z : min.z);
			boxPlanes[0]!.constant = -min.x; boxPlanes[1]!.constant = max.x;
			boxPlanes[2]!.constant = -min.y; boxPlanes[3]!.constant = max.y;
			boxPlanes[4]!.constant = -min.z; boxPlanes[5]!.constant = max.z;
			projectClippedEdges(boxCorners,frustum.planes);
			projectClippedEdges(frustumCorners,boxPlanes);
		}
		if (area.isEmpty()) return {rectangle: rectangle.set(0,0,0,0), frustum};
		const x = Math.max(0, Math.floor((area.min.x+1)*width/2)-2);
		const y = Math.max(0, Math.floor((area.min.y+1)*height/2)-2);
		const right = Math.min(width, Math.ceil((area.max.x+1)*width/2)+2);
		const top = Math.min(height, Math.ceil((area.max.y+1)*height/2)+2);
		const w = right-x, h = top-y;
		if (w <= 0 || h <= 0) return {rectangle: rectangle.set(0,0,0,0), frustum};
		if (w === width && h === height) return;
		crop.set(width/w,0,0,(width-2*x-w)/w, 0,height/h,0,(height-2*y-h)/h, 0,0,1,0, 0,0,0,1);
		frustum.setFromProjectionMatrix(crop.multiply(clip),camera.coordinateSystem,camera.reversedDepth);
		return {rectangle: rectangle.set(x,y,w,h), frustum};
	};
}

// The two plants and the clock can move at opposite ends of the study.
// One bounding rectangle then clears most of the sun map. Partition across
// the projected room only when the second traversal saves at least half the area.
function sunlightRegions() {
	const clip = new T.Matrix4(), total = new T.Box3();
	const halves = [new T.Box3(), new T.Box3()] as const;
	const groups: [T.Box3[], T.Box3[]] = [[], []];
	const boxes: T.Box3[] = [];
	const cube = new T.Box3(new T.Vector3(-1,-1,-1), new T.Vector3(1,1,1));
	const area = (b: T.Box3) => (b.max.x-b.min.x)*(b.max.y-b.min.y);
	return (camera: T.OrthographicCamera, changes: T.Box3[]) => {
		clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
		total.makeEmpty();
		let count = 0;
		for (const box of changes) {
			const projected = boxes[count++] ??= new T.Box3();
			projected.copy(box).applyMatrix4(clip).intersect(cube);
			total.union(projected);
		}
		// The full map spans four square units in normalized device coordinates.
		if (total.isEmpty() || area(total) < 4 / 16) return;
		const middle = total.min.y + total.max.y;
		for (const half of halves) half.makeEmpty();
		for (const group of groups) group.length = 0;
		for (let i=0; i<changes.length; i++) {
			const box = changes[i]!;
			const bounds = boxes[i]!;
			const side = bounds.min.y + bounds.max.y < middle ? 0 : 1;
			groups[side].push(box);
			halves[side].union(bounds);
		}
		if (!halves[0].isEmpty() && !halves[1].isEmpty() &&
			area(halves[0]) + area(halves[1]) < area(total) / 2) return groups;
	};
}

// The minimum view-space z is attained at a corner of the local bounds.
// Preserve the orientation of a tilted fitting when testing its light's near plane.
export function behindLightNearPlane(box: T.Box3, modelView: T.Matrix4, near: number) {
	const m = modelView.elements;
	const farthestZ = m[14] + m[2] * (m[2] < 0 ? box.max.x : box.min.x) +
		m[6] * (m[6] < 0 ? box.max.y : box.min.y) + m[10] * (m[10] < 0 ? box.max.z : box.min.z);
	return farthestZ > -near + 1e-6;
}

// The orchard and room suns have separate full-resolution depth maps. During
// a change of sunlight, give an allocated orchard map a frame of its own;
// alternating turns keeps room casters moving during a long weather transition.
export function scheduleRoomShadows(lights: RoomLight[], sun: T.DirectionalLight) {
	const shadows = lights.map(light => {
		light.shadow.autoUpdate = false;
		light.shadow.needsUpdate = true;
		return {light, last: -Infinity};
	});
	let cursor = 0, gaveOrchardTurn = false;
	return (now: number, orchard: T.DirectionalLightShadow, moving: boolean) => {
		if (orchard.map && orchard.needsUpdate && !gaveOrchardTurn &&
			shadows.every(({light}) => !light.visible || light.intensity <= 0 || light.shadow.map)) {
			gaveOrchardTurn = true;
			return;
		}
		gaveOrchardTurn = false;
		for (let offset = 0; offset < shadows.length; offset++) {
			const index = (cursor + offset) % shadows.length, state = shadows[index]!;
			if (state.light.intensity <= 0 || !state.light.visible) {
				state.last = -Infinity;
				continue;
			}
			// Leaves, clock and drapery still move between interactions.
			const period = moving ? 48 : state.light === sun ? 80 : 150;
			if (now - state.last < period) continue;
			state.light.shadow.needsUpdate = true;
			state.last = now;
			cursor = (index + 1) % shadows.length;
			break;
		}
	};
}

export function retainRoomShadows(renderer: T.WebGLRenderer, scene: T.Scene, lights: RoomLight[]) {
	const states = lights.map(light => ({
		light, splitSun: light instanceof T.DirectionalLight ? sunlightRegions() : undefined,
		cube: light instanceof T.PointLight ? new T.Box3() : undefined,
		spot: light instanceof T.SpotLight ? new T.Sphere() : undefined, scan: shadowChanges(), scanned: false, projection: [] as number[], map: light.shadow.map, changes: [] as T.Box3[] | undefined,
	}));
	const calculate = shadowRectangle(), oldScissor = new T.Vector4();
	let active: ReturnType<typeof calculate>;
	let casterBounds: ReturnType<typeof shadowChanges>['boundsFor'] | undefined;
	let reach: T.Sphere | undefined;
	let pointCube: T.Box3 | undefined;
	let emptyFace = false;
	function finishFace() {
		if (emptyFace) {
			scene.visible = true;
			emptyFace = false;
		}
		active = undefined;
		reach = undefined;
		pointCube = undefined;
		casterBounds = undefined;
	}
	const setTarget = renderer.setRenderTarget.bind(renderer);
	let renderShadows = renderer.shadowMap.render.bind(renderer.shadowMap);
	const retainedRender: typeof renderer.shadowMap.render = (requested, targetScene, eye) => {
		const partial = targetScene === scene && renderer.shadowMap.type === T.PCFShadowMap;
		const entryTarget = renderer.getRenderTarget(), entryFace = renderer.getActiveCubeFace();
		const entryLevel = renderer.getActiveMipmapLevel();
		let completed = false;
		try {
			for (const state of states) {
				state.changes = undefined;
				state.scanned = false;
				const {light} = state, shadow = light.shadow;
				if (!partial || !shadow.needsUpdate || !requested.includes(light)) continue;
				const camera = shadow.camera;
				// Reprojection changes the location of every stored depth sample.
				// Compare the projection numerically. Stringifying both matrices
				// for every scan produced short-lived strings even for fixed lamps.
				const view=state.projection;
				let offset=0, sameProjection=view.length>0;
				function component(value:number) {
					if(view[offset]!==value) sameProjection=false;
					view[offset++]=value;
				}
				for(const value of light.matrixWorld.elements) component(value);
				if(!(light instanceof T.PointLight)) for(const value of light.target.matrixWorld.elements) component(value);
				component(eye.layers.mask);
				component(shadow.mapSize.x); component(shadow.mapSize.y);
				component(camera.near); component(camera.far); component(camera.zoom);
				if(light instanceof T.SpotLight) {
					component(light.angle); component(light.distance); component(light.shadow.focus);
					component(shadow.radius); component(shadow.bias); component(shadow.normalBias);
				} else if(light instanceof T.DirectionalLight) {
					component(light.shadow.camera.left); component(light.shadow.camera.right);
					component(light.shadow.camera.top); component(light.shadow.camera.bottom);
				} else component(light.distance);
				// The six axis-aligned point faces have this exact union, even
				// when the source has no attenuation cutoff or the visitor is outside.
				const cube = state.cube;
				if (cube && light instanceof T.PointLight) {
					const far = light.distance || light.shadow.camera.far;
					cube.min.setFromMatrixPosition(light.matrixWorld);
					cube.max.copy(cube.min).addScalar(far+1e-6);
					cube.min.addScalar(-far-1e-6);
				}
				const retained = shadow.map && shadow.map === state.map && sameProjection;
				// Only a previously rendered, identical projection supplies a valid
				// spot frustum and PCF footprint for its old and new silhouettes.
				const spot = retained && state.spot && !state.spot.isEmpty() ? state.spot : undefined;
				const changes = state.scan(scene,eye,cube ?? spot,spot ? shadow.getFrustum() : undefined);
				state.scanned = true;
				if (changes && retained) {
					if (!changes.length) shadow.needsUpdate = false;
					else {
						const regions = state.splitSun && light instanceof T.DirectionalLight && renderer.shadowMap.autoUpdate &&
							shadow.autoUpdate === false && shadow.map && shadow.map.width === shadow.mapSize.x &&
							shadow.map.height === shadow.mapSize.y && state.splitSun(light.shadow.camera, changes);
						if (regions) {
							// Render one crop alone, then the other in the normal pass.
							// Each clears and repaints the complete depth column.
							state.changes = regions[0];
							renderShadows([light],targetScene,eye);
							shadow.needsUpdate = true;
							state.changes = regions[1];
						} else state.changes = changes;
					}
				}
			}
			renderShadows(requested,targetScene,eye);
			for (const state of states) state.map = state.light.shadow.map;
			completed = true;
		} catch (error) {
			// A face may already be cleared while the caster scan describes
			// its new pose. Rebuild depth even if that pose stays unchanged.
			invalidate();
			throw error;
		} finally {
			for (const state of states) { state.changes = undefined; state.scanned = false; }
			finishFace();
			// Three restores the caller's framebuffer and scissor on normal exit.
			if (!completed) setTarget(entryTarget,entryFace,entryLevel);
		}
	};
	renderer.shadowMap.render = retainedRender;
	renderer.setRenderTarget = (target, face, level) => {
		finishFace();
		const state = target && states.find(s => s.scanned && s.light.shadow.map === target);
		if (state && state.cube) {
			pointCube = state.cube;
			casterBounds = state.scan.boundsFor;
		}
		if (state && state.spot) state.spot.makeEmpty();
		if (target && state && state.spot && state.light instanceof T.SpotLight && state.light.distance > 0 && state.light.shadow.bias === 0) {
			const { light } = state, { camera, radius, normalBias } = light.shadow;
			// At a lit receiver the view depth cannot exceed its distance to the
			// bulb. A neighboring PCF tap can see sideways by the disk radius
			// plus a bilinear texel. Allow that entire footprint at maximum depth.
			const projection = camera.projectionMatrix.elements;
			const texel = Math.max(1/projection[0], 1/projection[5]) * 2 / Math.min(target.width,target.height);
			reach = state.spot;
			reach.center.setFromMatrixPosition(light.matrixWorld);
			reach.radius = (light.distance + Math.abs(normalBias)) * (1 + Math.SQRT2*(Math.abs(radius)+1)*texel);
			casterBounds = state.scan.boundsFor;
		}
		if (!target || !state?.changes) return setTarget(target,face,level);
		active = calculate(state.light.shadow.camera,state.changes,target.width,target.height);
		if (!active) return setTarget(target,face,level);
		casterBounds = state.scan.boundsFor;
		const oldTest = target.scissorTest;
		oldScissor.copy(target.scissor);
		target.scissorTest = true;
		target.scissor.copy(active.rectangle);
		try {
			setTarget(target,face,level);
			// An empty scissor retains every depth sample. Three would still
			// traverse every shadow caster before reaching the draw callback.
			if (!active.rectangle.z && scene.visible) {
				scene.visible = false;
				emptyFace = true;
			}
		} finally {
			target.scissorTest = oldTest;
			target.scissor.copy(oldScissor);
		}
	};
	const draw = renderer.renderBufferDirect.bind(renderer);
	renderer.renderBufferDirect = (eye,drawScene,geometry,material,object,group) => {
		// A signed morph can extend beyond its geometry sphere. The scan bounds
		// enclose its actual weights, including the old silhouette when it moves.
		if ((active || reach || pointCube) && !drawScene && object instanceof T.Mesh && object.frustumCulled) {
			if (active && !object.morphTargetInfluences && !object.intersectsFrustum(active.frustum)) return;
			// A long board's sphere can cross the cropped face even when every
			// corner misses it. The caster scan already holds its current world bounds.
			const bounds = casterBounds?.(object);
			if (bounds && (material instanceof T.MeshDepthMaterial || material instanceof T.MeshDistanceMaterial) &&
				!material.displacementMap && (reach && !bounds.intersectsSphere(reach) ||
					pointCube && !pointCube.intersectsBox(bounds) ||
					active && !active.frustum.intersectsBox(bounds))) return;
		}
		if (!drawScene && eye instanceof T.PerspectiveCamera &&
			(material instanceof T.MeshDepthMaterial || material instanceof T.MeshDistanceMaterial) &&
			!material.displacementMap && object instanceof T.Mesh &&
			object.frustumCulled && !(object instanceof T.InstancedMesh || object instanceof T.SkinnedMesh) &&
			!object.morphTargetInfluences && !object.customDepthMaterial && !object.customDistanceMaterial) {
			// A wide, shallow shade straddles its own lamp's frustum sphere,
			// even when every vertex lies behind the light's near plane.
			if (!geometry.boundingBox) geometry.computeBoundingBox();
			if (behindLightNearPlane(geometry.boundingBox!, object.modelViewMatrix, eye.near)) return;
		}
		draw(eye,drawScene,geometry,material,object,group);
	};
	function invalidate() {
		for (const state of states) {
			state.projection.length = 0;
			state.light.shadow.needsUpdate = true;
		}
	}
	function restore() {
		if (renderer.shadowMap.render !== retainedRender) {
			renderShadows = renderer.shadowMap.render.bind(renderer.shadowMap);
			renderer.shadowMap.render = retainedRender;
		}
		invalidate();
	}
	renderer.domElement.addEventListener('webglcontextrestored', restore);
	return () => renderer.domElement.removeEventListener('webglcontextrestored', restore);
}
