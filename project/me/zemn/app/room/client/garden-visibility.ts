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
	function admitsMesh(object: T.Mesh, view?:T.Frustum) {
		// The sky projects to infinity in the vertex shader. Respect the
		// same unbounded-mesh contract as the renderer for every such mesh.
		if (unrestricted && !view) return true;
		// The rig can move skinned vertices outside the geometry's bind-pose
		// bounds. Submit these few animals whenever a window is in view.
		if (object instanceof T.SkinnedMesh || object instanceof T.BatchedMesh || object.morphTargetInfluences) return unrestricted || windows.some(window => window.visible);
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
		// Three first tests a sphere. Long eaves and floor panels can pass
		// that test while their entire box lies outside the camera.
		if(view && !view.intersectsBox(box.world)) return false;
		if (lookingIntoStudy && !interior.containsBox(box.world)) return true;
		return admits(box.world);
	}
	return {
		update, admits, admitsMesh,
		get unrestricted() { return unrestricted; },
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

// These landscapes cover both sides of the house. Retain one draw and
// the original triangle order, omitting only complete strips outside the
// current camera. The index buffer also serves collision and shadow passes.
export function landscapeRanges(geometry:T.BufferGeometry) {
	const index=geometry.index!,positions=geometry.getAttribute('position');
	const stride=3*64,boxes:T.Box3[]=[],point=new T.Vector3();
	for(let i=0;i<index.count;i+=stride) {
		const box=new T.Box3();
		for(let j=i;j<Math.min(index.count,i+stride);j++)
			box.expandByPoint(point.fromBufferAttribute(positions,index.getX(j)));
		boxes.push(box.expandByScalar(.001));
	}
	const bytes=index.array.BYTES_PER_ELEMENT;
	const ranges={starts:new Int32Array(boxes.length),counts:new Int32Array(boxes.length),length:0};
	const clip=new T.Matrix4(),view=new T.Frustum();
	return (camera:T.Camera,world:T.Matrix4)=>{
		clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(world);
		view.setFromProjectionMatrix(clip,camera.coordinateSystem,camera.reversedDepth);
		const start=geometry.drawRange.start,end=Math.min(index.count,start+geometry.drawRange.count);
		ranges.length=0;
		let last=-1;
		for(let i=Math.floor(start/stride);i*stride<end;i++) {
			if(!view.intersectsBox(boxes[i]!)) continue;
			const from=Math.max(start,i*stride),to=Math.min(end,(i+1)*stride);
			if(last!==from) {
				ranges.starts[ranges.length]=from*bytes;
				ranges.counts[ranges.length++]=0;
			}
			const k=ranges.length-1;
			ranges.counts[k]=ranges.counts[k]!+to-from;
			last=to;
		}
		return ranges;
	};
}

// Keep the renderer's ordinary frustum and the room's window apertures as
// separate tests. A branch outside the visitor's view can still cast a shadow.
export function cullGardenForViewer(renderer: T.WebGLRenderer, scene: T.Scene, garden: T.Object3D,
	viewer: T.Camera, needsGardenShadow: () => boolean, probe?:T.Scene) {
	const sight = gardenVisibility(), parts = new WeakSet<T.Object3D>();
	let mainView: ReturnType<typeof sight.eye>, mainTarget: T.WebGLRenderTarget | null = null;
	const fabric=garden.getObjectByName('Hall and landing');
	const partitions=fabric?.userData.chamberPartitions;
	type ChamberView=ReturnType<ChamberPartitions['forViewer']>;
	const byCamera=new WeakMap<T.Camera,ChamberView>();
	let chamberEyes:ChamberView[]=[];
	function chamberVisible(mesh:T.Mesh,room:string|undefined) {
		if(chamberEyes.length===0) return true;
		for(let i=0;i<chamberEyes.length;i++) if(chamberEyes[i]!.admits(mesh,room)) return true;
		return false;
	}
	const landscapes=new WeakMap<T.Object3D,ReturnType<typeof landscapeRanges>>();
	const multi='supportsStaticIndexRanges' in renderer && renderer.extensions.has('WEBGL_multi_draw');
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
		if(multi && part.userData.staticLandscape && part.geometry.index)
			landscapes.set(part,landscapeRanges(part.geometry));
		const room=ownership.get(part),behindWalls=!Array.isArray(part.material) &&
			!part.material.userData.wind && !(part.material instanceof T.ShaderMaterial);
		const intersects = part.intersectsFrustum;
		part.intersectsFrustum = function(frustum) {
			if (!intersects.call(this, frustum)) return false;
			// The shadow renderer binds the light's own target before testing
			// casters. Its rays can reach indoors from beyond the visible sash.
			if(renderer.getRenderTarget() !== mainTarget) return true;
			const view=frustum instanceof T.Frustum && behindWalls && !Array.isArray(this.material) &&
				!(this.material as T.MeshStandardMaterial).displacementMap ? frustum : undefined;
			// Outside the study the window test reduces to a box/frustum test.
			// Use the same transformed box as the partition test in that case.
			if(mainView?.unrestricted && behindWalls && chamberEyes.length===1)
				return chamberEyes[0]!.admits(this,room,view);
			return (!mainView || mainView.admitsMesh(this,view)) && (!behindWalls || chamberVisible(this,room));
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
		const select=landscapes.get(object);
		if(select && drawScene===scene && camera===viewer && renderer.getRenderTarget()===mainTarget &&
			object instanceof T.Mesh && object.geometry===geometry && material===object.material &&
			!(material as T.MeshStandardMaterial).wireframe && !group) {
			const ranges=select(camera,object.matrixWorld);
			if(!ranges.length) return;
			const mesh=object as T.Mesh & {staticIndexRanges?:typeof ranges};
			mesh.staticIndexRanges=ranges;
			try { draw(camera,drawScene,geometry,material,object,group); }
			finally { mesh.staticIndexRanges=undefined; }
			return;
		}
		draw(camera,drawScene,geometry,material,object,group);
	};
	// Three has updated both eye matrices at this boundary. Keep full
	// geometry for reflection and sunlight passes regardless of the visitor's pose.
	const before=scene.onBeforeRender,after=scene.onAfterRender;
	// Three can render a mirror inside an already started view. Each camera
	// uses its own occluders and restores the enclosing view on return.
	const courtSide = garden.getObjectByName("Screened courtyard elevations");
	const passes:{garden:boolean;court:boolean;main:typeof mainView;study:typeof studyView;
		target:T.WebGLRenderTarget|null;chambers:ChamberView[]}[]=[];
	scene.onBeforeRender=function(...args) {
		before.apply(this,args);
		const camera=args[2],primary=camera===viewer || camera instanceof T.ArrayCamera;
		passes.push({garden:garden.visible,court:courtSide?.visible??false,main:mainView,study:studyView,target:mainTarget,chambers:chamberEyes});
		mainView=undefined;
		studyView=undefined;
		chamberEyes=[];
		mainTarget=renderer.getRenderTarget();
		if(this!==probe && (primary || camera instanceof T.PerspectiveCamera)) {
			const openView=sight.update(camera,!!garden.userData.houseVisible);
			mainView=sight.eye(camera);
			const seesStudy=studySight.update(camera,true);
			if(primary) studyVisible=seesStudy;
			studyView=studySight.eye(camera);
			garden.visible=openView || needsGardenShadow();
		}
		if (courtSide) courtSide.visible = !primary || !mainView || mainView.unrestricted ||
			!!garden.userData.houseVisible || needsGardenShadow();
		if(fabric && partitions instanceof ChamberPartitions && (this===probe || garden.userData.houseVisible)) {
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
		if(courtSide) courtSide.visible=pass.court;
		mainView=pass.main;
		studyView=pass.study;
		mainTarget=pass.target;
		chamberEyes=pass.chambers;
		after.apply(this,args);
	};
	// The exterior cube has its own scene and cannot inherit a visitor's
	// window restrictions. Each cube face still benefits from opaque walls.
	if(probe) {
		probe.onBeforeRender=scene.onBeforeRender;
		probe.onAfterRender=scene.onAfterRender;
	}
	// Lending copies are bound after this traversal. Apply only the
	// architectural occluders, since these books live outside the study.
	const late=new WeakSet<T.Object3D>();
	function registerInterior(root:T.Object3D) {
		root.traverse(part=>{
			if(!(part instanceof T.Mesh) || parts.has(part) || late.has(part)) return;
			late.add(part);
			const intersects=part.intersectsFrustum;
			part.intersectsFrustum=function(frustum) {
				return intersects.call(this,frustum) &&
					(renderer.getRenderTarget()!==mainTarget || chamberVisible(this,undefined));
			};
		});
	}
	return Object.assign(() => studyVisible,{registerInterior});
}
