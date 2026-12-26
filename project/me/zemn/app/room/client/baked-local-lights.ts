// Each stationary emitter has an octahedral depth map. Two 12-bit distances
// fit exactly in one float of the existing house lighting atlas.
export const lampMapSize=80, lampRange=32, orbitSamples=12;

import * as T from 'three';
import { studyReflectionGLSL } from './room-dimensions.js';
import { houseOrigin, surveyGLSL } from './country-house-plan.js';
import { diffuseTransportShader, diffuseGrid, stairWallWords } from './house-lighting.js';

// Per-source half-float transfer coefficients are CPU data. Only the sum for
// the current switch positions is uploaded to the existing lighting texture.
export function readDiffuseBake(data:Int32Array) {
	if(data[data.length-1]!==0x44524631) throw Error('Missing diffuse lighting coefficients');
	const end=data.length-2,start=end-data[end]!;
	if(start<0 || start>=end) throw Error('Invalid diffuse lighting offset');
	const channels=[];
	for(let p=start;p<end;) {
		const id=data[p]!,point=new T.Vector3().fromArray(data,p+1).multiplyScalar(.001);
		const count=data[p+4]!;
		p+=5;
		if(count<0 || p+count>end || p>end) throw Error('Invalid diffuse lighting channel');
		channels.push({id,point,values:data.subarray(p,p+count)});
		p+=count;
	}
	return {atlas:data.subarray(0,start),channels};
}

export function bindDiffuseLighting(bake:ReturnType<typeof readDiffuseBake>,texture:T.DataTexture,
	scene:T.Scene,fixturePower:(index:number)=>number) {
	const native:(T.PointLight|T.SpotLight)[]=[];
	scene.traverse(o=>{if(o instanceof T.PointLight || o instanceof T.SpotLight) native.push(o);});
	const {channels,atlas}=bake;
	const point=new T.Vector3();
	// An orbit has several baked positions. At any instant its power belongs
	// to the nearest sample, and co-located spot and point lobes stay separate.
	const powers=new Float64Array(channels.length);
	const previous=new Float64Array(channels.length);
	const bindings=native.map(light=>{
		const id=light instanceof T.SpotLight ? -2 : -1;
		light.getWorldPosition(point);
		const candidates=channels.flatMap((c,i)=>c.id===id ? [i] : []);
		if(!candidates.some(i=>channels[i]!.point.distanceToSquared(point)<.000004))
			throw Error('Missing diffuse transport for '+light.name);
		const matches=candidates.filter(i=>channels[i]!.point.distanceToSquared(point)<.000004);
		return {light,candidates:light.userData.orbitRadius ? candidates : matches};
	});
	const cells=diffuseGrid.width*diffuseGrid.depth*diffuseGrid.height;
	const sum=new Float64Array(cells);
	const data=texture.image.data as Float32Array;
	const start=(texture.image.height-Math.ceil(atlas.length/4096))*4096+atlas.length-cells;
	const lookup=Float32Array.from({length:0x7c00},(_,i)=>T.DataUtils.fromHalfFloat(i));
	let first=true,last=-Infinity;
	return (now=performance.now())=>{
		// Direct fire and orbit lighting still move every frame. Reflected
		// spill is low frequency, so coalesce small changes before uploading.
		if(now-last<80) return;
		last=now;
		powers.fill(0);
		for(const [i,c] of channels.entries()) if(c.id>=0) powers[i]=fixturePower(c.id);
		for(const {light,candidates} of bindings) {
			if(!light.visible || !light.intensity) continue;
			light.getWorldPosition(point);
			const index=candidates.reduce((a,b)=>channels[a]!.point.distanceToSquared(point)<=channels[b]!.point.distanceToSquared(point) ? a : b);
			powers[index]=powers[index]!+light.intensity;
		}
		let low=cells,high=-1;
		for(const [i,c] of channels.entries()) {
			const delta=powers[i]!-previous[i]!;
			if(!delta) continue;
			previous[i]=powers[i]!;
			let cell=0;
			for(const word of c.values) {
				cell+=word>>>16;
				sum[cell]=sum[cell]!+delta*lookup[word&65535]!;
				low=Math.min(low,cell); high=Math.max(high,cell);
			}
		}
		const initialUpload=first;
		if(first) {low=0;high=cells-1;first=false;}
		if(high<low) return;
		for(let i=low;i<=high;i++) data[start+i]=(atlas[atlas.length-cells+i]!&0xff0000)|T.DataUtils.toHalfFloat(Math.max(0,sum[i]!));
		// Three uploads each range as a single horizontal run of RGBA texels.
		const stride=4*texture.image.width;
		for(let p=Math.floor((start+low)/4)*4;p<start+high+1;) {
			const end=Math.min(p-p%stride+stride,Math.ceil((start+high+1)/4)*4);
			texture.addUpdateRange(p,end-p);
			p=end;
		}
		if(initialUpload) texture.clearUpdateRanges();
		texture.needsUpdate=true;
	};
}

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
			if(!program.fragmentShader.includes('vec2 roomTransport(') && !program.fragmentShader.includes('terrainReturn')) {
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
