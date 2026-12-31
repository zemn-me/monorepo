import * as T from 'three';

// compileAsync links the shaders but Three defers reflection of attributes
// and uniforms to first use. Query after the startup fence, while the GPU
// queue is empty. A mid-walk query can synchronously drain unrelated draws.
export function warmLinkedPrograms(programs:readonly {isReady?():boolean; getUniforms():unknown}[]) {
	for (const program of programs) {
		if (program.isReady?.()) program.getUniforms();
	}
}

// Some drawables appear only when the lighting changes. Prepare their
// programs alongside a visible sibling without enabling them for rendering.
const companions = new WeakMap<T.Object3D,T.Object3D>();
export function prepareAlongside(anchor:T.Object3D, companion:T.Object3D) {
	companions.set(anchor,companion);
}

// compileAsync visits hidden descendants too. Submit only drawables for this
// camera and use the actual scene for lights, fog and environment defines.
export async function prepareView(renderer:T.WebGLRenderer, scene:T.Scene, view:T.Camera | T.CubeCamera,
	signal:AbortSignal, root:T.Object3D=scene) {
	if(!renderer.extensions.has('KHR_parallel_shader_compile')) return;
	signal.throwIfAborted();
	scene.updateMatrixWorld();
	view.updateWorldMatrix(true,true);
	const cameras=view instanceof T.CubeCamera ? view.children as T.Camera[] : [view];
	const camera=cameras[0]!;
	const frusta=cameras.map(c=>new T.Frustum().setFromProjectionMatrix(
		new T.Matrix4().multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse),
		c.coordinateSystem,c.reversedDepth));
	const visible:T.Object3D[]=[];
	function collect(object:T.Object3D,scheduled=false) {
		if(!(object instanceof T.Mesh || object instanceof T.Line || object instanceof T.Points || object instanceof T.Sprite)) return;
		if(!camera.layers.test(object.layers)) return;
		const material=object.material;
		if(Array.isArray(material) ? !material.some(m=>m.visible) : !material.visible) return;
		if(!scheduled && object.frustumCulled && !frusta.some(frustum=>object.intersectsFrustum(frustum))) return;
		visible.push(object);
	}
	root.traverseVisible(object=>{
		collect(object);
		const companion=companions.get(object);
		// A hidden train has no current world transform. Its parked bounds
		// cannot predict the cameras it will cross during the journey.
		if(companion && !companion.visible) companion.traverse(part=>collect(part,true));
	});
	const pending:Promise<unknown>[]=[];
	// Limit consecutive JS submissions while the driver links earlier batches.
	// Only the traversal is borrowed. The real meshes keep their world parents.
	const batch=new T.Group();
	let first=0, last=0;
	batch.traverse=visit=>{for(let i=first;i<last;i++) visit(visible[i]!);};
	// Each compileAsync traverses the scene again for lights. Increase the
	// batch only when the preceding submission left time in the 6 ms slice.
	let slice=performance.now(),size=64;
	while(first<visible.length){
		last=Math.min(first+size,visible.length);
		const started=performance.now();
		pending.push(renderer.compileAsync(batch,camera,scene));
		const cost=performance.now()-started;
		if(cost<3) size=Math.min(512,size*2);
		else if(cost>6) size=Math.max(32,size/2);
		first=last;
		if(performance.now()-slice>=6 && first<visible.length){
			await new Promise<void>(resolve=>setTimeout(resolve,0));
			signal.throwIfAborted();
			slice=performance.now();
		}
	}
	await Promise.all(pending);
}


// Submit the union of the six faces before the first blocking cube draw.
// Compile with the same colour space and environment as the capture.
export async function prepareReflection(renderer:T.WebGLRenderer,scene:T.Scene,probe:T.CubeCamera,signal:AbortSignal) {
	if(!renderer.extensions.has('KHR_parallel_shader_compile')) return;
	if(probe.coordinateSystem!==renderer.coordinateSystem) {
		probe.coordinateSystem=renderer.coordinateSystem;
		probe.updateCoordinateSystem();
	}
	const target=renderer.getRenderTarget(),face=renderer.getActiveCubeFace();
	const mip=renderer.getActiveMipmapLevel();
	try {
		renderer.setRenderTarget(probe.renderTarget,0);
		await prepareView(renderer,scene,probe,signal);
	} finally {
		renderer.setRenderTarget(target,face,mip);
	}
}

// The overhead survey cannot see through roofs. Give one batch per
// casement finish a real draw in the one-pixel loading pass. The driver
// can defer vertex layout and blending work until after compileAsync.
export function warmCasements(root:T.Object3D,draw:(panes:Iterable<T.InstancedMesh>)=>void) {
	const representatives=new Map<T.Material,T.InstancedMesh>();
	root.traverse(part=>{
		if(part instanceof T.InstancedMesh && part.geometry.hasAttribute('windowUV') &&
			!Array.isArray(part.material) && part.material.userData.reflectingPane &&
			part.frustumCulled && !representatives.has(part.material)) representatives.set(part.material,part);
	});
	// showCasements keeps the moving group hidden until the eye is near it.
	// Only this synchronous loading draw may temporarily expose that branch.
	const hidden=new Set<T.Object3D>();
	try {
		for(const mesh of representatives.values()) {
			mesh.frustumCulled=false;
			for(let p:T.Object3D|null=mesh;p && p!==root;p=p.parent) {
				if(!p.visible) {hidden.add(p);p.visible=true;}
			}
		}
		draw(representatives.values());
	} finally {
		for(const mesh of representatives.values()) mesh.frustumCulled=true;
		for(const part of hidden) part.visible=false;
	}
}

// During the one-pixel doorway survey only, each object needs its geometry
// and each of its materials submitted once. Keep the ordinary list builder,
// including its visibility and batch updates, intact for every direction.
export function surveyDraw(renderer:T.WebGLRenderer, scene:T.Scene) {
	const seen=new WeakMap<T.Object3D,Set<T.Material>>();
	return (camera:T.Camera)=>{
		const list=renderer.renderLists.get(scene,0), finish=list.finish;
		try {
			list.finish=function() {
				finish.call(this);
				for(const items of [this.opaque,this.transparent,this.transmissive]) {
					let count=0;
					for(const item of items) {
						let materials=seen.get(item.object);
						if(!materials) seen.set(item.object,materials=new Set());
						if(materials.has(item.material)) continue;
						materials.add(item.material);
						items[count++]=item;
					}
					items.length=count;
				}
			};
			renderer.render(scene,camera);
		} finally {
			list.finish=finish;
		}
	};
}

// Draw only missing screen and reflection layouts in the one-pixel survey.
// Keep the real world matrices, vertex attributes and material identities.
export function warmReflectionDetails(root:T.Object3D,draw:(mirror:Set<T.Object3D>,cube:Set<T.Object3D>)=>void) {
	const mirror=new Set<T.Object3D>(),cube=new Set<T.Object3D>();
	const hidden=new Set<T.Object3D>(),culled=new Set<T.Object3D>();
	try {
		root.traverse(part=>{
			if(part.userData.rainSurvey) mirror.add(part);
			else if(!(part instanceof T.Mesh)) return;
			else if(part.name==='Orchard gravel walks') mirror.add(part);
			else if(part.name!=='Fireside settle cushion' && part.name!=='Mantel candle flame') {
				let branch:T.Object3D|null=part;
				while(branch && branch!==root && branch.name!=='Guest room furnishings') branch=branch.parent;
				if(!branch || branch===root) return;
				if(part instanceof T.InstancedMesh &&
					(part.material instanceof T.MeshPhysicalMaterial || part.material instanceof T.MeshBasicMaterial)) mirror.add(part);
				else if(part.parent?.name==='Guest room bedside lamp') cube.add(part);
				else return;
			}
			if(part.frustumCulled) {culled.add(part);part.frustumCulled=false;}
			for(let parent:T.Object3D|null=part;parent && parent!==root;parent=parent.parent)
				if(!parent.visible) {hidden.add(parent);parent.visible=true;}
		});
		draw(mirror,cube);
	} finally {
		for(const part of culled) part.frustumCulled=true;
		for(const part of hidden) part.visible=false;
	}
}

// The exterior probe has a different light set from the indoor cube. A
// movable furnishing may first enter its view long after startup. Reuse the
// original attributes and material without reparenting the real fitting.
export function warmExteriorDetails(probe:T.Scene,details:Iterable<T.Object3D>,draw:(samples:T.Group)=>void) {
	const samples=new T.Group();
	for(const item of details) {
		if(!(item instanceof T.Mesh)) continue;
		const mesh=new T.Mesh(item.geometry,item.material);
		mesh.frustumCulled=false;
		mesh.matrixAutoUpdate=false;
		mesh.matrix.copy(item.matrixWorld);
		samples.add(mesh);
	}
	if(!samples.children.length) return;
	probe.add(samples);
	try {draw(samples);} finally {probe.remove(samples);}
}
