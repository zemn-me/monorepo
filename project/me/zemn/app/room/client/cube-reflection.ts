import * as T from 'three';

// Capture one face per animation frame. Generate filtered levels only after
// all six faces have been drawn, and preserve the active screen or XR target.
export function captureReflectionFace(renderer: T.WebGLRenderer, scene: T.Scene, probe: T.CubeCamera, face: number) {
	if (probe.coordinateSystem !== renderer.coordinateSystem) {
		probe.coordinateSystem = renderer.coordinateSystem;
		probe.updateCoordinateSystem();
	}
	probe.updateMatrixWorld();
	const target = renderer.getRenderTarget(), previousFace = renderer.getActiveCubeFace();
	const mip = renderer.getActiveMipmapLevel(), xr = renderer.xr.enabled;
	const texture = probe.renderTarget.texture, mipmaps = texture.generateMipmaps;
	try {
		renderer.xr.enabled = false;
		texture.generateMipmaps = mipmaps && face === 5;
		renderer.setRenderTarget(probe.renderTarget, face);
		renderer.render(scene, probe.children[face] as T.PerspectiveCamera);
	} finally {
		renderer.setRenderTarget(target, previousFace, mip);
		texture.generateMipmaps = mipmaps;
		renderer.xr.enabled = xr;
	}
	if (face === 5) texture.needsPMREMUpdate = true;
}
