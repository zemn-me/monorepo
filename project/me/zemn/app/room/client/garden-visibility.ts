import * as T from 'three';
import { shell, studyWindows, windowHead, windowSill } from './room-dimensions.js';

// The opening at the inner plaster face bounds every sightline through
// the masonry reveal, including when the casements swing outwards.
const jambAllowance = 0.14;
const apertures = studyWindows.map(({x, z, width, wall}) => {
	const halfWidth = width / 2 + jambAllowance;
	const dx = wall === 'south' ? halfWidth : 0;
	const dz = wall === 'west' ? halfWidth : 0;
	const sill = windowSill - jambAllowance, head = windowHead + jambAllowance;
	const corners = [
		new T.Vector3(x-dx, sill, z-dz), new T.Vector3(x+dx, sill, z+dz),
		new T.Vector3(x+dx, head, z+dz), new T.Vector3(x-dx, head, z-dz),
	];
	const bounds = new T.Box3().setFromPoints(corners);
	if (wall === 'south') { bounds.min.z -= jambAllowance; bounds.max.z += jambAllowance; }
	else { bounds.min.x -= jambAllowance; bounds.max.x += jambAllowance; }
	return {corners, bounds, centre: bounds.getCenter(new T.Vector3())};
});

// An indoor eye sees exterior geometry through the two glazed openings.
// Keep anything touching a jamb, including swaying vegetation. Reflections
// and shadow maps have their own viewpoints and do not use these planes.
export function gardenWindowView() {
	const eye = new T.Vector3(), clip = new T.Matrix4(), frustum = new T.Frustum();
	const windows = apertures.map(aperture => ({
		...aperture, planes: aperture.corners.map(() => new T.Plane()), visible: false,
	}));
	let outdoors = true;
	function update(camera: T.Camera) {
		eye.setFromMatrixPosition(camera.matrixWorld);
		outdoors = eye.x <= shell.east || eye.x >= shell.west - 0.15 || eye.z <= shell.south + 0.15 ||
			eye.z >= shell.north || eye.y <= 0 || eye.y >= shell.ceiling;
		if (outdoors) return;
		frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
		for (const window of windows) {
			window.visible = frustum.intersectsBox(window.bounds);
			if (!window.visible) continue;
			window.planes.forEach((plane,i) => {
				plane.setFromCoplanarPoints(eye,window.corners[i]!,window.corners[(i+1)%4]!);
				if (plane.distanceToPoint(window.centre)<0) plane.negate();
			});
		}
	}
	const extremity = new T.Vector3();
	function admits(bounds: T.Box3) {
		return outdoors || windows.some(window => window.visible && window.planes.every(plane => {
			const n = plane.normal;
			extremity.set(n.x>0 ? bounds.max.x : bounds.min.x, n.y>0 ? bounds.max.y : bounds.min.y,
				n.z>0 ? bounds.max.z : bounds.min.z);
			return plane.distanceToPoint(extremity) >= -0.3;
		}));
	}
	// A moving eye changes the four jamb planes, but usually none of the
	// hundreds of orchard, hedge and meadow boxes. Refresh an entry as soon
	// as its local bounds or its installed transform changes.
	const boxes = new WeakMap<T.Mesh, {local: T.Box3; matrix: T.Matrix4; world: T.Box3}>();
	function admitsMesh(object: T.Mesh) {
		// The sky projects to infinity in the vertex shader. Respect the
		// same unbounded-mesh contract as the renderer for every such mesh.
		if (outdoors) return true;
		// The rig can move skinned vertices outside the geometry's bind-pose
		// bounds. Submit these few animals whenever a window is in view.
		if (object instanceof T.SkinnedMesh) return windows.some(window => window.visible);
		if (!object.frustumCulled) return true;
		const source = object instanceof T.InstancedMesh ? object : object.geometry;
		if (!source.boundingBox) source.computeBoundingBox();
		const local = source.boundingBox;
		if (!local) return true;
		let box = boxes.get(object);
		if (!box) {
			box = {local: local.clone(), matrix: object.matrixWorld.clone(), world: local.clone().applyMatrix4(object.matrixWorld)};
			boxes.set(object, box);
		} else if (!box.matrix.equals(object.matrixWorld) || !box.local.equals(local)) {
			box.local.copy(local);
			box.matrix.copy(object.matrixWorld);
			box.world.copy(local).applyMatrix4(box.matrix);
		}
		return admits(box.world);
	}
	return {
		update, admits, admitsMesh,
		get visible() { return outdoors || windows.some(window => window.visible); },
	};
}

export function gardenVisibility() {
	const eyes = new WeakMap<T.Camera, ReturnType<typeof gardenWindowView>>();
	function updateEye(camera: T.Camera) {
		let view = eyes.get(camera);
		if (!view) { view = gardenWindowView(); eyes.set(camera,view); }
		view.update(camera);
		return view.visible;
	}
	function update(camera: T.Camera) {
		if (!(camera instanceof T.ArrayCamera)) return updateEye(camera);
		let visible = camera.cameras.length === 0;
		for (const eye of camera.cameras) if (updateEye(eye)) visible = true;
		return visible;
	}
	return {update, eye: (camera: T.Camera) => eyes.get(camera)};
}

// Keep the renderer's ordinary frustum and the room's window apertures as
// separate tests. A branch outside the visitor's view can still cast a shadow.
export function cullGardenForViewer(renderer: T.WebGLRenderer, scene: T.Scene, garden: T.Object3D,
	viewer: T.Camera, needsGardenShadow: () => boolean) {
	const sight = gardenVisibility(), parts = new WeakSet<T.Object3D>();
	let mainView: ReturnType<typeof sight.eye>, mainTarget: T.WebGLRenderTarget | null = null;
	garden.traverse(part => {
		if (!(part instanceof T.Mesh)) return;
		parts.add(part);
		const intersects = part.intersectsFrustum;
		part.intersectsFrustum = function(frustum) {
			if (!intersects.call(this, frustum)) return false;
			// The shadow renderer binds the light's own target before testing
			// casters. Its rays can reach indoors from beyond the visible sash.
			return !mainView || renderer.getRenderTarget() !== mainTarget || mainView.admitsMesh(this);
		};
	});
	const draw = renderer.renderBufferDirect.bind(renderer);
	renderer.renderBufferDirect = (camera,drawScene,geometry,material,object,group) => {
		// XR submits each eye separately. Unbounded sky and animated skins
		// bypass the renderer's frustum test and keep their own visibility rules.
		if ((!mainView || !object.frustumCulled) && drawScene === scene && parts.has(object) &&
			object instanceof T.Mesh && sight.eye(camera)?.admitsMesh(object) === false) return;
		draw(camera,drawScene,geometry,material,object,group);
	};
	// Three has updated both eye matrices at this boundary. Keep full
	// geometry for reflection and sunlight passes regardless of the visitor's pose.
	const before = scene.onBeforeRender, after = scene.onAfterRender;
	scene.onBeforeRender = function(...args) {
		before.apply(this, args);
		const camera = args[2];
		mainView = undefined;
		if (camera !== viewer && !(camera instanceof T.ArrayCamera)) return;
		const openView = sight.update(camera);
		mainView = sight.eye(camera);
		mainTarget = renderer.getRenderTarget();
		garden.visible = openView || needsGardenShadow();
	};
	scene.onAfterRender = function(...args) {
		garden.visible = true;
		mainView = undefined;
		after.apply(this, args);
	};
}
