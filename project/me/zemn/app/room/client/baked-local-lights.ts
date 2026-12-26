// Each stationary emitter has an octahedral depth map. Two 12-bit distances
// fit exactly in one float of the existing house lighting atlas.
export const lampMapSize=80, lampRange=32, orbitSamples=12;

import * as T from 'three';
import { studyReflectionGLSL } from './room-dimensions.js';
import { houseOrigin, surveyGLSL } from './country-house-plan.js';
import { diffuseTransportShader, diffuseGrid, stairWallWords } from './house-lighting.js';

export function localLampRecords(data:Int32Array) {
	const end=data.length-diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth-stairWallWords;
	const count=data[end-1]!;
	const start=end-1-4*count;
	const offset=start-count*lampMapSize*lampMapSize/2;
	if(!Number.isInteger(count) || count<1 || offset<0) throw Error('Missing local lamp shadow bake');
	const records=Array.from({length:count},(_,i)=>({
		index:i,point:new T.Vector3().fromArray(data,start+i*4).multiplyScalar(.001),orbit:data[start+i*4+3]===1,
	}));
	return {records,offset};
}

export function installLocalLampBake(renderer:T.WebGLRenderer,scene:T.Scene,atlas:T.DataTexture,data:Int32Array) {
	const {records,offset}=localLampRecords(data);
	const row=atlas.image.height-Math.ceil(data.length/4096);
	const gl=(p:T.Vector3)=>'vec3('+p.toArray().map(v=>v.toFixed(3)).join(',')+')';
	const orbit=records.filter(r=>r.orbit);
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
		if(list.length===1)return 'return '+list[0]!.index+';';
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
	const centre=orbit.reduce((sum,r)=>sum.add(r.point),new T.Vector3()).multiplyScalar(1/orbit.length);
	const axis=orbit[0]!.point.clone().sub(centre).normalize(),quarter=orbit[orbitSamples/4]!.point.clone().sub(centre).normalize();
	const shader=`
	int localLampIndex(vec3 p){
		vec3 d=p-${gl(centre)};
		if(abs(d.y)<.01 && abs(length(d.xz)-${orbit[0]!.point.distanceTo(centre).toFixed(3)})<.01){
			float angle=atan(dot(d,${gl(quarter)}),dot(d,${gl(axis)}));
			return ${orbit[0]!.index}+int(mod(floor(angle*${(orbitSamples/(2*Math.PI)).toFixed(8)}+.5),${orbitSamples}.));
		}
		${select(records.filter(r=>!r.orbit))}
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
			if(!program.fragmentShader.includes('vec2 roomTransport(')) {
				const transport=diffuseTransportShader(row,true,data.length);
				program.fragmentShader=transport+'\n'+program.fragmentShader.replace('#include <lights_fragment_maps>',`
					#include <lights_fragment_maps>
					vec3 bounceWorld=cameraPosition-vViewPosition*mat3(viewMatrix);
					vec3 bounceSite=${surveyGLSL('bounceWorld')};
					vec3 probe=vec3(bounceSite.z-(${houseOrigin.z}),bounceSite.y,bounceSite.x-(${houseOrigin.x}));
					irradiance+=vec3(1.,.65,.35)*roomTransport(probe).x;
				`);
			}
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
