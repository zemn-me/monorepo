import { ChamberPartitions } from './chamber-visibility.js';
import * as T from 'three';
import { doorCentre, shell, studyWindows, windowHead, windowSill } from './room-dimensions.js';

// The opening at the inner plaster face bounds every sightline through
// the masonry reveal, including when the casements swing outwards.
const jambAllowance = 0.14;
const apertures = [...studyWindows,{x:doorCentre,z:shell.north,width:0.98,wall:'north'}].map(({x, z, width, wall}) => {
	const halfWidth = width / 2 + jambAllowance;
	const dx = wall !== 'west' ? halfWidth : 0;
	const dz = wall === 'west' ? halfWidth : 0;
	const sill = (wall==='north' ? 0 : windowSill) - jambAllowance;
	const head = (wall==='north' ? 2.22 : windowHead) + jambAllowance;
	const corners = [
		new T.Vector3(x-dx, sill, z-dz), new T.Vector3(x+dx, sill, z+dz),
		new T.Vector3(x+dx, head, z+dz), new T.Vector3(x-dx, head, z-dz),
	];
	const bounds = new T.Box3().setFromPoints(corners);
	if (wall !== 'west') { bounds.min.z -= jambAllowance; bounds.max.z += jambAllowance; }
	else { bounds.min.x -= jambAllowance; bounds.max.x += jambAllowance; }
	return {wall,door:wall==='north',corners, bounds, centre: bounds.getCenter(new T.Vector3())};
});

// An indoor eye sees exterior geometry through the two glazed openings.
// Keep anything touching a jamb, including swaying vegetation. Reflections
// and shadow maps have their own viewpoints and do not use these planes.
export function gardenWindowView(lookingIntoStudy=false) {
	const eye = new T.Vector3(), clip = new T.Matrix4(), frustum = new T.Frustum();
	const windows = apertures.map(aperture => ({
		...aperture, planes: aperture.corners.map(() => new T.Plane()), visible: false,
	}));
	let unrestricted = true;
	function update(camera: T.Camera,doorOpen=false) {
		eye.setFromMatrixPosition(camera.matrixWorld);
		const outdoors = eye.x <= shell.east || eye.x >= shell.west - 0.15 || eye.z <= shell.south + 0.15 ||
			eye.z >= shell.north || eye.y <= 0 || eye.y >= shell.ceiling;
		unrestricted = lookingIntoStudy ? eye.x>=shell.east-jambAllowance && eye.x<=shell.west+jambAllowance &&
			eye.z>=shell.south-jambAllowance && eye.z<=shell.north+jambAllowance &&
			eye.y>=-jambAllowance && eye.y<=shell.ceiling+jambAllowance : outdoors;
		if (unrestricted) return;
		frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
		for (const window of windows) {
			// A ray entering a convex room can only enter a wall from its outer face.
			const canEnter = !lookingIntoStudy || (window.wall==='west' ? eye.x>=shell.west-jambAllowance :
				window.wall==='south' ? eye.z<=shell.south+jambAllowance : eye.z>=shell.north-jambAllowance);
			window.visible = canEnter && (!window.door || doorOpen) && frustum.intersectsBox(window.bounds);
			if (!window.visible) continue;
			window.planes.forEach((plane,i) => {
				plane.setFromCoplanarPoints(eye,window.corners[i]!,window.corners[(i+1)%4]!);
				if (plane.distanceToPoint(window.centre)<0) plane.negate();
			});
		}
	}
	const interior = new T.Box3(new T.Vector3(shell.east,0,shell.south),new T.Vector3(shell.west,shell.ceiling,shell.north));
	const extremity = new T.Vector3();
	function admits(bounds: T.Box3) {
		if (unrestricted) return true;
		for (const window of windows) {
			if (!window.visible) continue;
			let inside = true;
			for (const plane of window.planes) {
				const n = plane.normal;
				extremity.set(n.x>0 ? bounds.max.x : bounds.min.x, n.y>0 ? bounds.max.y : bounds.min.y,
					n.z>0 ? bounds.max.z : bounds.min.z);
				if (plane.distanceToPoint(extremity) < -0.3) { inside=false; break; }
			}
			if (inside) return true;
		}
		return false;
	}
	// A moving eye changes the four jamb planes, but usually none of the
	// hundreds of orchard, hedge and meadow boxes. Refresh an entry as soon
	// as its local bounds or its installed transform changes.
	const boxes = new WeakMap<T.Mesh, {local: T.Box3; matrix: T.Matrix4; world: T.Box3}>();
	function admitsMesh(object: T.Mesh) {
		// The sky projects to infinity in the vertex shader. Respect the
		// same unbounded-mesh contract as the renderer for every such mesh.
		if (unrestricted) return true;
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
		if (lookingIntoStudy && !interior.containsBox(box.world)) return true;
		return admits(box.world);
	}
	return {
		update, admits, admitsMesh,
		get visible() { return unrestricted || windows.some(window => window.visible); },
	};
}

export function gardenVisibility(lookingIntoStudy=false) {
	const eyes = new WeakMap<T.Camera, ReturnType<typeof gardenWindowView>>();
	function updateEye(camera: T.Camera,doorOpen:boolean) {
		let view = eyes.get(camera);
		if (!view) { view = gardenWindowView(lookingIntoStudy); eyes.set(camera,view); }
		view.update(camera,doorOpen);
		return view.visible;
	}
	function update(camera: T.Camera,doorOpen=false) {
		if (!(camera instanceof T.ArrayCamera)) return updateEye(camera,doorOpen);
		let visible = camera.cameras.length === 0;
		for (const eye of camera.cameras) if (updateEye(eye,doorOpen)) visible = true;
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
	const fabric=garden.getObjectByName('Hall and landing');
	const partitions=fabric?.userData.chamberPartitions;
	type ChamberView=ReturnType<ChamberPartitions['forViewer']>;
	const byCamera=new WeakMap<T.Camera,ChamberView>();
	let chamberEyes:ChamberView[]=[];
	function chamberVisible(mesh:T.Mesh,room:string|undefined) {
		return chamberEyes.length===0 || chamberEyes.some(eye=>eye.admits(mesh,room));
	}
	const ownership=new WeakMap<T.Mesh,string>();
	// An opaque wall screens glass and foliage as well as masonry. Camera-
	// facing and wind-deformed meshes keep their own visibility bounds.
	fabric?.traverse(group=>{
		const room=group.userData.furnishedChamber;
		if(typeof room==='string') group.traverse(child=>{if(child instanceof T.Mesh) ownership.set(child,room);});
	});
	garden.traverse(part => {
		const bounds=part.userData.rigidFurnishingBounds;
		if(part instanceof T.Group && bounds instanceof T.Box3) {
			const world=new T.Box3(),matrix=new T.Matrix4();
			const geometry=new T.BufferGeometry();
			geometry.boundingBox=bounds;
			const proxy=new T.Mesh(geometry);
			proxy.matrixWorld=part.matrixWorld;
			const disable=()=>{delete (part as T.Group & {intersectsRenderBranch?:unknown}).intersectsRenderBranch;};
			part.addEventListener('childadded',disable);
			Object.assign(part,{intersectsRenderBranch(frustum:T.Frustum) {
				if(world.isEmpty() || !matrix.equals(part.matrixWorld)) {
					matrix.copy(part.matrixWorld);world.copy(bounds).applyMatrix4(matrix);
				}
				return frustum.intersectsBox(world) && chamberVisible(proxy,undefined);
			}});
		}
		if (!(part instanceof T.Mesh)) return;
		parts.add(part);
		const room=ownership.get(part),behindWalls=!Array.isArray(part.material) &&
			!part.material.userData.wind && !(part.material instanceof T.ShaderMaterial);
		const intersects = part.intersectsFrustum;
		part.intersectsFrustum = function(frustum) {
			if (!intersects.call(this, frustum)) return false;
			// The shadow renderer binds the light's own target before testing
			// casters. Its rays can reach indoors from beyond the visible sash.
			if(renderer.getRenderTarget() !== mainTarget) return true;
			return (!mainView || mainView.admitsMesh(this)) && (!behindWalls || chamberVisible(this,room));
		};
	});
	// Furniture can move or be picked up. Use its current world bounds so a
	// book carried out through the door stays visible throughout the house.
	const studySight=gardenVisibility(true);
	let studyVisible=true;
	let studyView:ReturnType<typeof studySight.eye>;
	scene.traverse(part=>{
		if (!(part instanceof T.Mesh) || parts.has(part) || part instanceof T.SkinnedMesh || part instanceof T.BatchedMesh || part.morphTargetInfluences) return;
		const intersects=part.intersectsFrustum;
		part.intersectsFrustum=function(frustum) {
			return intersects.call(this,frustum) && (!studyView || renderer.getRenderTarget()!==mainTarget || studyView.admitsMesh(this) && chamberVisible(this,undefined));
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
	const before=scene.onBeforeRender,after=scene.onAfterRender;
	// Three can render a mirror inside an already started view. Each camera
	// uses its own occluders and restores the enclosing view on return.
	const passes:{garden:boolean;main:typeof mainView;study:typeof studyView;
		target:T.WebGLRenderTarget|null;chambers:ChamberView[]}[]=[];
	scene.onBeforeRender=function(...args) {
		before.apply(this,args);
		const camera=args[2],primary=camera===viewer || camera instanceof T.ArrayCamera;
		passes.push({garden:garden.visible,main:mainView,study:studyView,target:mainTarget,chambers:chamberEyes});
		mainView=undefined;
		studyView=undefined;
		chamberEyes=[];
		mainTarget=renderer.getRenderTarget();
		if(primary || camera instanceof T.PerspectiveCamera) {
			const openView=sight.update(camera,!!garden.userData.houseVisible);
			mainView=sight.eye(camera);
			const seesStudy=studySight.update(camera,true);
			if(primary) studyVisible=seesStudy;
			studyView=studySight.eye(camera);
			garden.visible=openView || needsGardenShadow();
		}
		if(fabric && partitions instanceof ChamberPartitions && garden.userData.houseVisible) {
			const eyes=camera instanceof T.ArrayCamera ? camera.cameras : [camera];
			for(const eye of eyes) {
				if(!(eye instanceof T.PerspectiveCamera)) continue;
				let view=byCamera.get(eye);
				if(!view) {view=partitions.forViewer(fabric);byCamera.set(eye,view);}
				view.update(eye);
				chamberEyes.push(view);
			}
		}
	};
	scene.onAfterRender=function(...args) {
		const pass=passes.pop()!;
		garden.visible=pass.garden;
		mainView=pass.main;
		studyView=pass.study;
		mainTarget=pass.target;
		chamberEyes=pass.chambers;
		after.apply(this,args);
	};
	return () => studyVisible;
}
