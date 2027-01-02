import * as T from 'three';
import { cloudShader } from './night-sky.js';

// Scatter after the room is drawn so a bright source can veil a dark glazing bar.
// The small depth-tested probe estimates the fraction of the photosphere visible
// in this eye. All copies stay on the GPU.
export function solarGlare(sky:{
	solar:T.IUniform<T.Vector3>; sunColor:T.IUniform<T.Color>; solarRadius:T.IUniform<number>;
	cloud:T.IUniform<number>; drift:T.IUniform<number>;
}) {
	const sun=sky.solar.value, tint=sky.sunColor.value, radius=sky.solarRadius;
	const size=16;
	const saved=new T.FramebufferTexture(size,size);
	const mask=new T.FramebufferTexture(size,size);
	const geometry=new T.PlaneGeometry(2,2);
	const uniforms={
		solar:sky.solar,cloud:sky.cloud,drift:sky.drift,
		box:{value:new T.Vector4()}, depth:{value:1}, saved:{value:saved}, mask:{value:mask},
		discUV:{value:new T.Vector2()}, sourceUV:{value:new T.Vector2()},
		colour:{value:new T.Color()}, clearDay:{value:0}, spread:{value:1},
	};
	const vertexShader=`
		uniform vec4 box;
		uniform float depth;
		varying vec2 localUV;
		void main(){
			localUV=uv;
			gl_Position=vec4(box.xy+position.xy*box.zw,depth,1.);
		}`;
	const stamp=new T.ShaderMaterial({uniforms,vertexShader,depthWrite:false,
		fragmentShader:'void main(){gl_FragColor=vec4(1.,0.,1.,1.);}'});
	const restore=new T.ShaderMaterial({uniforms,vertexShader,depthTest:false,depthWrite:false,
		fragmentShader:'varying vec2 localUV; uniform sampler2D saved; void main(){gl_FragColor=texture2D(saved,localUV);}'});
	const scatter=new T.ShaderMaterial({
		uniforms,depthTest:false,depthWrite:false,transparent:true,
		// Screen blend approaches display white continuously, so the glare can lift a
		// black glazing bar without clipping an entire pane of already-bright sky.
		blending:T.CustomBlending,blendSrc:T.OneMinusDstColorFactor,blendDst:T.OneFactor,
		blendSrcAlpha:T.ZeroFactor,blendDstAlpha:T.OneFactor,
		vertexShader:vertexShader.replace('void main(){',`
			${cloudShader}
			uniform vec3 solar;
			uniform sampler2D mask;
			uniform vec2 discUV,sourceUV;
			varying float transmission;
			void main(){
				transmission=0.;
				for(int i=0;i<16;i++){
					float n=float(i)+.5;
					vec2 p=vec2(cos(2.39996*n),sin(2.39996*n))*sqrt(n/16.);
					vec3 c=texture2D(mask,sourceUV+p*discUV).rgb;
					transmission+=clamp(min(c.r,c.b)-c.g,0.,1.)/16.;
				}
				float clearSky=1.-cloudCover(cloudField(solar));
				transmission*=clearSky*clearSky;`),
		fragmentShader:`varying vec2 localUV; varying float transmission; uniform vec3 colour;
			uniform float spread,clearDay;
			void main(){
				float r=length(2.*localUV-1.);
				float core=r/(.062*spread),wing=r/(.43*spread);
				float energy=(.51/(1.+core*core)+.49/(1.+wing*wing))*(1.-smoothstep(.7,1.,r));
				energy+=clearDay*.24/(1.+wing*wing)*(1.-energy)*(1.-smoothstep(.65,1.,r));
				// Compress the peak of veiling glare while retaining the broader tail.
				// This leaves display headroom between bright sky and the solar limb.
				energy=mix(energy,1.-exp(-1.50*energy),clearDay);
				gl_FragColor=vec4(colour*energy*transmission,0.);
			}`,
	});
	const quadGroup={start:0,count:6,materialIndex:0};
	const glare=new T.Mesh(geometry,scatter);
	scatter.userData.finish='atmosphere';
	glare.name='Solar glare';
	glare.frustumCulled=false;
	glare.renderOrder=Infinity;
	glare.raycast=()=>{};
	const white=new T.Color(1,1,1);
	const viewport=new T.Vector4(), pixel=new T.Vector2(), direction=new T.Vector3();
	let energy=0;
	glare.onBeforeRender=(renderer,scene,camera)=>{
		uniforms.colour.value.setScalar(0);
		if(!(camera instanceof T.PerspectiveCamera)) return;
		const target=renderer.getRenderTarget();
		// A reflection probe can render during an immersive session with XR disabled.
		// WebGL cannot copyTexSubImage2D from a multisampled user framebuffer.
		// The atmospheric aureole still renders as part of the sky in those eyes.
		if(target && target.samples>0) return;
		if(target) {
			if(!renderer.xr.enabled || !renderer.xr.isPresenting) return;
			const layer=renderer.xr.getBaseLayer();
			// Legacy XRWebGLLayer framebuffers may be multisampled even if the
			// Three render target wrapping them reports zero samples.
			if(!layer || !('textureWidth' in layer) || !renderer.xr.getCamera().cameras.some(eye=>eye===camera)) return;
		}
		direction.copy(sun).transformDirection(camera.matrixWorldInverse);
		if(direction.z>=0) return;
		direction.multiplyScalar(camera.far*.98).applyMatrix4(camera.projectionMatrix);
		renderer.getCurrentViewport(viewport);
		const cx=viewport.x+(direction.x+1)*viewport.z/2,cy=viewport.y+(direction.y+1)*viewport.w/2;
		pixel.set(Math.floor(cx-size/2),Math.floor(cy-size/2));
		if(pixel.x<viewport.x || pixel.y<viewport.y || pixel.x+size>viewport.x+viewport.z || pixel.y+size>viewport.y+viewport.w) return;
		const focal=viewport.w*camera.projectionMatrix.elements[5]/2;
		const probeRadius=Math.min(size/2-.6,focal*Math.tan(radius.value));
		uniforms.discUV.value.setScalar(probeRadius/size);
		uniforms.sourceUV.value.set((cx-pixel.x)/size,(cy-pixel.y)/size);
		uniforms.box.value.set(2*(pixel.x+size/2-viewport.x)/viewport.z-1,2*(pixel.y+size/2-viewport.y)/viewport.w-1,size/viewport.z,size/viewport.w);
		uniforms.depth.value=direction.z;
		renderer.copyFramebufferToTexture(saved,pixel);
		renderer.renderBufferDirect(camera,scene,geometry,stamp,glare,quadGroup);
		renderer.copyFramebufferToTexture(mask,pixel);
		renderer.renderBufferDirect(camera,scene,geometry,restore,glare,quadGroup);
		const width=2*focal*Math.tan(.16);
		uniforms.box.value.set(direction.x,direction.y,width/viewport.z,width/viewport.w);
		uniforms.clearDay.value=T.MathUtils.smoothstep(sun.y,.09,.24);
		uniforms.colour.value.copy(tint).lerp(white,.35*uniforms.clearDay.value).multiplyScalar(energy);
		uniforms.spread.value=1+.45*(1-T.MathUtils.smoothstep(sun.y,.04,.45));
	};
	return {glare,update(beam:number){
		energy=beam;
		glare.visible=energy>.001 && sun.y>0;
	},dispose(){
		for(const resource of [stamp,restore,scatter,geometry,saved,mask]) resource.dispose();
	}};
}
