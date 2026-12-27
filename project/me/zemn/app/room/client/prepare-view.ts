import * as T from 'three';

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
	root.traverseVisible(object=>{
		if(!(object instanceof T.Mesh || object instanceof T.Line || object instanceof T.Points || object instanceof T.Sprite)) return;
		if(!camera.layers.test(object.layers)) return;
		const material=object.material;
		if(Array.isArray(material) ? !material.some(m=>m.visible) : !material.visible) return;
		if(object.frustumCulled && !frusta.some(frustum=>object.intersectsFrustum(frustum))) return;
		visible.push(object);
	});
	const pending:Promise<unknown>[]=[];
	// Limit consecutive JS submissions while the driver links earlier batches.
	// Only the traversal is borrowed. The real meshes keep their world parents.
	const batch=new T.Group();
	let first=0, last=0;
	batch.traverse=visit=>{for(let i=first;i<last;i++) visit(visible[i]!);};
	let slice=performance.now();
	while(first<visible.length){
		last=Math.min(first+64,visible.length);
		pending.push(renderer.compileAsync(batch,camera,scene));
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
