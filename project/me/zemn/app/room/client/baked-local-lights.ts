// Each stationary emitter has an octahedral depth map. Two 12-bit distances
// fit exactly in one float of the fixture lighting atlas.
export const lampMapSize=80, lampRange=32;

import * as T from 'three';
import { studyReflectionGLSL } from './room-dimensions.js';
export function localLampRecords(data:Int32Array,end=data.length) {
	const count=data[end-1]!;
	const start=end-1-4*count;
	const offset=start-count*lampMapSize*lampMapSize/2;
	if(!Number.isInteger(count) || count<1 || offset<0) throw Error('Missing local lamp shadow bake');
	const records=Array.from({length:count},(_,i)=>({
		index:i,point:new T.Vector3().fromArray(data,start+i*4).multiplyScalar(.001),
	}));
	return {records,offset};
}

export function installLocalLampBake(renderer:T.WebGLRenderer,scene:T.Scene,atlas:T.DataTexture,data:Int32Array,end=data.length) {
	const {records,offset}=localLampRecords(data,end);
	const row=atlas.image.height-Math.ceil(data.length/4096);
	const position=new T.Vector3();
	scene.traverse(part=>{
		if(!(part instanceof T.PointLight || part instanceof T.SpotLight)) return;
		part.getWorldPosition(position);
		if(!records.some(r=>r.point.distanceToSquared(position)<.000004))
			throw Error('Missing baked visibility for '+(part.name || part.type)+' at '+position.toArray().join(', '));
	});
	// Fixed source positions are uniforms, so every pixel in a draw takes
	// the same branch. Three may reorder lights between reflection cameras.
	function select(list:typeof records):string {
		if(list.length===1) {
			const {point,index}=list[0]!;
			const source='vec3('+point.toArray().map(n=>n.toFixed(3)).join(',')+')';
			return 'return distance(p,'+source+') < .002 ? '+index+' : -1;';
		}
		const bounds=new T.Box3().setFromPoints(list.map(r=>r.point)).getSize(new T.Vector3());
		const axis=bounds.x>bounds.y && bounds.x>bounds.z ? 'x' : bounds.y>bounds.z ? 'y' : 'z';
		list.sort((a,b)=>a.point[axis]-b.point[axis]);
		const mid=list.length>>1;
		const cut=(list[mid-1]!.point[axis]+list[mid]!.point[axis])/2;
		// Move equal coordinates together; identical positions share a map.
		let split=list.findIndex(r=>r.point[axis]>=cut);
		if(split<=0) split=list.findIndex(r=>r.point[axis]>list[0]!.point[axis]);
		const boundary=(list[split-1]!.point[axis]+list[split]!.point[axis])/2;
		return 'if(p.'+axis+'<'+boundary.toFixed(5)+'){'+select(list.slice(0,split))+'}else{'+select(list.slice(split))+'}';
	}
	const shader=`
	int localLampIndex(vec3 p){
		${select(records)}
	}
	float lampDepth(int lamp,ivec2 uv){
		int pixel=uv.x+uv.y*${lampMapSize};
		int i=${offset}+lamp*${lampMapSize*lampMapSize/2}+pixel/2;
		int packedDepth=int(texelFetch(houseApertures,ivec2((i/4)%1024,${row}+i/4096),0)[i%4]);
		return float((packedDepth>>((pixel%2)*12))&4095)*${(lampRange/4095).toFixed(9)};
	}
	// Each depth describes a different ray. Compare it with the point on
	// the receiver plane pierced by that ray, including at grazing angles.
	float receiverDepth(ivec2 pixel,vec3 normal,float plane,float fallback){
		vec2 uv=(vec2(pixel)+.5)*(2./${lampMapSize}.)-1.;
		vec3 direction=vec3(uv,1.-abs(uv.x)-abs(uv.y));
		if(direction.z<0.) direction.xy=(1.-abs(uv.yx))*sign(uv);
		float incidence=dot(normal,normalize(direction));
		return plane*incidence>0. ? min(${lampRange}.,plane/incidence) : fallback;
	}
	float localLampVisibility(vec3 source,vec3 receiver){
		vec3 p=cameraPosition+source*mat3(viewMatrix);
		vec3 ray=(receiver-source)*mat3(viewMatrix);
		float distanceToLamp=length(ray);
		if(distanceToLamp<.035)return 1.;
		vec3 oct=ray/dot(abs(ray),vec3(1.));
		vec2 dir=oct.z>=0. ? oct.xy : (1.-abs(oct.yx))*mix(vec2(-1.),vec2(1.),greaterThanEqual(oct.xy,vec2(0.)));
		vec2 uv=clamp((dir*.5+.5)*${lampMapSize}.-.5,vec2(0.),vec2(${lampMapSize-1}.));
		ivec2 a=ivec2(floor(uv)),b=min(a+1,ivec2(${lampMapSize-1}));
		int lamp=localLampIndex(p);
		if(lamp<0)return 1.;
		vec4 depth=vec4(lampDepth(lamp,a),lampDepth(lamp,ivec2(b.x,a.y)),lampDepth(lamp,ivec2(a.x,b.y)),lampDepth(lamp,b));
		vec3 normal=cross(dFdx(receiver),dFdy(receiver))*mat3(viewMatrix);
		float plane=dot(ray,normal);
		vec4 expected=vec4(receiverDepth(a,normal,plane,distanceToLamp),
			receiverDepth(ivec2(b.x,a.y),normal,plane,distanceToLamp),
			receiverDepth(ivec2(a.x,b.y),normal,plane,distanceToLamp),receiverDepth(b,normal,plane,distanceToLamp));
		vec4 lit=step(expected-.015,depth);
		return mix(mix(lit.x,lit.y,fract(uv.x)),mix(lit.z,lit.w,fract(uv.x)),fract(uv.y));
	}`;
	const pars=T.ShaderChunk.lights_pars_begin.replace(/(light\.color \*= getDistanceAttenuation\( lightDistance, (pointLight|spotLight)\.distance, \2\.decay \);)/g,
		'$1\nif(any(greaterThan(light.color,vec3(0.)))) light.color *= localLampVisibility($2.position,geometryPosition);');
	const radiance=T.ShaderChunk.envmap_physical_pars_fragment.replace(
		'envMapRotation * reflectVec',
		'envMapRotation * studyReflectionRay(cameraPosition-vViewPosition*mat3(viewMatrix), reflectVec)'
	);
	const installed=new WeakSet<T.Material>();
	function prepare(material:T.Material) {
		if(installed.has(material)) return;
		installed.add(material);
		if(!(material instanceof T.MeshStandardMaterial || material instanceof T.MeshLambertMaterial ||
			material instanceof T.MeshPhongMaterial || material instanceof T.MeshToonMaterial)) return;
		const old=material.onBeforeCompile.bind(material),key=material.customProgramCacheKey();
		material.customProgramCacheKey=()=>key+'-baked-local-lamps';
		material.onBeforeCompile=(program,glRenderer)=>{
			old(program,glRenderer);
			if(material instanceof T.MeshStandardMaterial)
				program.fragmentShader=program.fragmentShader.replace('#include <envmap_physical_pars_fragment>',studyReflectionGLSL+'\n'+radiance);
			program.uniforms.houseApertures={value:atlas};
			const declaration=program.fragmentShader.includes('uniform highp sampler2D houseApertures;') ? '' : 'uniform highp sampler2D houseApertures;\n';
			program.fragmentShader=program.fragmentShader.replace('#include <lights_pars_begin>',declaration+shader+'\n'+pars);
		};
		material.needsUpdate=true;
	}
	scene.traverse(part=>{
		if(part instanceof T.Mesh) for(const m of Array.isArray(part.material) ? part.material : [part.material]) prepare(m);
	});
	// Also cover books and other materials created after the initial compile.
	const render=renderer.renderBufferDirect;
	renderer.renderBufferDirect=function(camera,world,geometry,material,object,group){
		prepare(material);
		return render.call(this,camera,world,geometry,material,object,group);
	};
	return ()=>{renderer.renderBufferDirect=render;};
}

export function installStudyFixtureDepth(renderer:T.WebGLRenderer,scene:T.Scene,data:Int32Array) {
	const height=Math.ceil(data.length/4096);
	const pixels=new Float32Array(height*4096);
	pixels.set(data);
	const atlas=new T.DataTexture(pixels,1024,height,T.RGBAFormat,T.FloatType);
	atlas.needsUpdate=true;
	const disconnect=installLocalLampBake(renderer,scene,atlas,data);
	return ()=>{disconnect();atlas.dispose();};
}
