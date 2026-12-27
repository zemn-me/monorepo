import { expandLightmap } from './lightmap-codec.js';
// Each stationary emitter has an octahedral depth map. Two 12-bit distances
// fit exactly in one float of the existing house lighting atlas.
export const lampMapSize=80, lampRange=32, orbitSamples=12;

import * as T from 'three';
import { studyReflectionGLSL } from './room-dimensions.js';
import { houseOrigin, surveyGLSL } from './country-house-plan.js';
import { diffuseTransportShader, diffuseGrid, diffuseSliceRows, diffuseTexel, stairLightingFormat, skyDirections, beamWeights } from './house-lighting.js';

// Reconstruct scene-linear radiance once at load. Only the sum for
// the current switch positions is uploaded to the existing lighting texture.
export function readDiffuseBake(data:Int32Array) {
	data=expandLightmap(data);
	const raw=data[data.length-1]===0x44524633;
	if(!raw && data[data.length-1]!==0x44524631) throw Error('Missing diffuse lighting coefficients');
	const end=data.length-2,start=end-data[end]!;
	if(start<0 || start>=end) throw Error('Invalid diffuse lighting offset');
	const channels=[];
	for(let p=start;p<end;) {
		const id=data[p]!,point=new T.Vector3().fromArray(data,p+1).multiplyScalar(.001);
		const count=data[p+4]!;
		p+=5;
		if(count<0 || (raw && count%4!==0) || p+count>end || p>end) throw Error('Invalid diffuse lighting channel');
		channels.push({id,point,radiance:raw ? new Float32Array(data.buffer,data.byteOffset+4*p,count) : undefined,values:data.subarray(p,p+count)});
		p+=count;
	}
	return {atlas:data.subarray(0,start),channels};
}

export function bindDiffuseLighting(bake:ReturnType<typeof readDiffuseBake>,texture:T.DataTexture,
	scene:T.Scene,fixturePower:(index:number)=>number, sun?:T.DirectionalLight, sky?:Pick<T.HemisphereLight,'color'|'intensity'|'visible'>) {
	const native:(T.PointLight|T.SpotLight)[]=[];
	scene.traverse(o=>{if(!o.userData.reservedLamp && (o instanceof T.PointLight || o instanceof T.SpotLight)) native.push(o);});
	const {channels,atlas}=bake;
	const point=new T.Vector3();
	// An orbit has several baked positions. At any instant its power belongs
	// to the nearest sample, and co-located spot and point lobes stay separate.
	const powers=new Float64Array(channels.length);
	const previous=new Float64Array(3*channels.length);
	const direction=new T.Vector3();
	const weights=new Float64Array(skyDirections.length);
	const daylight=new T.Color(), delta=new T.Color();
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
	const sum=new Float64Array(3*cells);
	const data=texture.image.data as Float32Array;
	const bakedHeight:number=texture.userData.bakedHeight ?? texture.image.height;
	const rows=bakedHeight-Math.ceil(atlas.length/4096)-diffuseSliceRows;
	const lookup=Float32Array.from({length:0x7c00},(_,i)=>T.DataUtils.fromHalfFloat(i));
	const touched=new Uint8Array(cells), changedCells=new Uint32Array(cells);
	const texels=Uint32Array.from({length:cells},(_,cell)=>diffuseTexel(cell,rows));
	const dirtyStart=new Int32Array(diffuseSliceRows), dirtyEnd=new Int32Array(diffuseSliceRows);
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
		if(sun) {
			direction.subVectors(sun.position,sun.target.position).normalize();
			beamWeights(-direction.x,direction.y,direction.z,weights);
		}
		let count=0;
		for(const [i,c] of channels.entries()) {
			const k=3*i;
			if(c.id<=-3) {
				const sample=-3-c.id;
				daylight.setRGB(0,0,0);
				if(sun?.visible) daylight.copy(sun.color).multiplyScalar(sun.intensity*weights[sample]!);
				if(sky?.visible) daylight.add(delta.copy(sky.color).multiplyScalar(sky.intensity*skyDirections[sample]!.weight));
			} else daylight.setScalar(powers[i]!);
			delta.fromArray(previous,k);
			delta.setRGB(daylight.r-delta.r,daylight.g-delta.g,daylight.b-delta.b);
			if(!delta.r && !delta.g && !delta.b) continue;
			// Compare to the last uploaded value so slow solar motion accumulates.
			if(c.id<=-3 && Math.abs(delta.r)<.001*daylight.r+1e-9 &&
				Math.abs(delta.g)<.001*daylight.g+1e-9 && Math.abs(delta.b)<.001*daylight.b+1e-9) continue;
			daylight.toArray(previous,k);
			let cell=0;
			for(let n=0;n<c.values.length;) {
				const word=c.values[n++]!;
				let red:number,green:number,blue:number;
				if(c.radiance) {
					cell=word;
					red=Math.PI*c.radiance[n++]!;
					green=Math.PI*c.radiance[n++]!;
					blue=Math.PI*c.radiance[n++]!;
				} else {
					cell+=word>>>16;
					red=lookup[word&65535]!;
					green=red*.65;
					blue=red*.35;
				}
				const at=3*cell;
				sum[at]=sum[at]!+delta.r*red;
				sum[at+1]=sum[at+1]!+delta.g*green;
				sum[at+2]=sum[at+2]!+delta.b*blue;
				if(!first && !touched[cell]) {
					touched[cell]=1;
					changedCells[count++]=cell;
				}
			}
		}
		const initialUpload=first;
		first=false;
		if(!initialUpload && count===0) return;
		dirtyStart.fill(-1);
		let dirty=false;
		for(let i=0;i<(initialUpload ? cells : count);i++) {
			const cell=initialUpload ? i : changedCells[i]!,pixel=texels[cell]!,at=4*pixel;
			touched[cell]=0;
			let changed=initialUpload;
			for(let channel=0;channel<3;channel++) {
				const value=Math.fround(Math.max(0,sum[3*cell+channel]!));
				if(value!==data[at+channel]) {
					data[at+channel]=value;
					changed=true;
				}
			}
			if(!changed) continue;
			dirty=true;
			if(initialUpload) data[at+3]=((atlas[atlas.length-cells+cell]!>>16)&127)/127;
			else {
				const row=Math.floor(pixel/1024)-rows;
				const start=dirtyStart[row]!;
				if(start<0) dirtyStart[row]=dirtyEnd[row]=pixel;
				else {
					dirtyStart[row]=Math.min(start,pixel);
					dirtyEnd[row]=Math.max(dirtyEnd[row]!,pixel);
				}
			}
		}
		if(!dirty) return;
		if(initialUpload) texture.clearUpdateRanges();
		else for(let row=0;row<dirtyStart.length;row++) {
			const start=dirtyStart[row]!;
			if(start>=0) texture.addUpdateRange(4*start,4*(dirtyEnd[row]!-start+1));
		}
		texture.needsUpdate=true;
	};
}

export function localLampRecords(data:Int32Array) {
	const end=data.length-diffuseGrid.width*diffuseGrid.height*diffuseGrid.depth-stairLightingFormat(data).total;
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
	// Precompute the first intersection vector for each baked ray. The
	// receiver then needs one plane test per tap, even at grazing incidence.
	const width=atlas.image.width,base=atlas.image.height,columns=Math.floor(width/lampMapSize);
	const height=base+lampMapSize*Math.ceil(records.length/columns);
	const image=new Float32Array(width*height*4);
	image.set(atlas.image.data as Float32Array);
	const direction=new T.Vector3();
	for(let y=0;y<lampMapSize;y++) for(let x=0;x<lampMapSize;x++) {
		const u=(x+.5)*2/lampMapSize-1,v=(y+.5)*2/lampMapSize-1;
		direction.set(u,v,1-Math.abs(u)-Math.abs(v));
		if(direction.z<0) direction.set((1-Math.abs(v))*Math.sign(u),(1-Math.abs(u))*Math.sign(v),direction.z);
		direction.normalize();
		const pixel=x+y*lampMapSize;
		for(const {index} of records) {
			const word=data[offset+index*lampMapSize*lampMapSize/2+(pixel>>1)]!;
			const distance=((word>>((pixel&1)*12))&4095)*(lampRange/4095)+.015;
			const at=4*(x+(index%columns)*lampMapSize+width*(base+y+Math.floor(index/columns)*lampMapSize));
			image[at]=direction.x*distance;image[at+1]=direction.y*distance;
			image[at+2]=direction.z*distance;image[at+3]=distance;
		}
	}
	atlas.userData.bakedHeight=base;
	atlas.image={data:image,width,height};
	atlas.needsUpdate=true;
	const position=new T.Vector3();
	scene.traverse(part=>{
		if(!(part instanceof T.PointLight || part instanceof T.SpotLight)) return;
		part.getWorldPosition(position);
		const record=records.find(r=>r.point.distanceToSquared(position)<.000004);
		if(!record)
			throw Error('Missing baked visibility for '+(part.name || part.type)+' at '+position.toArray().join(', '));
		if(record.orbit) {
			const orbit=records.filter(r=>r.orbit);
			Object.defineProperty(part,'lightBakeIndex',{configurable:true,get(){
				position.setFromMatrixPosition(part.matrixWorld);
				let closest=record,distance=Infinity;
				for(const sample of orbit) {
					const d=sample.point.distanceToSquared(position);
					if(d<distance) {closest=sample;distance=d;}
				}
				return closest.index;
			}});
		} else Object.assign(part,{lightBakeIndex:record.index});
	});
	// Visibility of the building changes at the study threshold. Keep the
	// shader array sizes stable by reserving each hidden local light's slot.
	const reserved:(T.PointLight|T.SpotLight)[]=[];
	scene.traverse(light=>{
		if(!(light instanceof T.PointLight || light instanceof T.SpotLight) ||
			light.castShadow || (light instanceof T.SpotLight && light.map)) return;
		const dark=light instanceof T.PointLight ? new T.PointLight(0,0) : new T.SpotLight(0,0);
		dark.layers.mask=light.layers.mask;
		dark.userData.reservedLamp=true;
		Object.assign(dark,{lightBakeIndex:0});
		Object.defineProperty(dark,'visible',{get(){
			for(let parent:T.Object3D|null=light;parent;parent=parent.parent) {
				if(!parent.visible) return true;
				if(parent===scene) return false;
			}
			return true;
		}});
		reserved.push(dark);
	});
	scene.add(...reserved);
	// Stock Three builds can still use the atlas. Match the light by its
	// camera-independent world position when the renderer lacks index uniforms.
	const indexed='supportsStaticIndexRanges' in renderer;
	const fallback=indexed ? '' : `int closestBakedLamp(vec3 source){
		vec3 p=cameraPosition+source*mat3(viewMatrix);
		float best=1e30;
		int index=0;
		${records.map(r=>`{vec3 d=p-vec3(${r.point.toArray().map(v=>v.toFixed(3)).join(',')});float d2=dot(d,d);if(d2<best){best=d2;index=${r.index};}}`).join('\n')}
		return index;
	}`;
	const shader=fallback+`
	float lampTap(ivec2 tile,ivec2 uv,vec3 normal,float plane,float fallback){
		vec4 hit=texelFetch(houseApertures,tile+uv,0);
		float projected=dot(hit.xyz,normal);
		if(plane*projected<=0.) return step(fallback,hit.w);
		return max(step(${lampRange}.,hit.w),step(abs(plane),abs(projected)));
	}
	float localLampVisibility(int lamp,vec3 source,vec3 receiver){
		vec3 ray=(receiver-source)*mat3(viewMatrix);
		float distanceToLamp=length(ray);
		if(distanceToLamp<.035)return 1.;
		vec3 oct=ray/dot(abs(ray),vec3(1.));
		vec2 dir=oct.z>=0. ? oct.xy : (1.-abs(oct.yx))*mix(vec2(-1.),vec2(1.),greaterThanEqual(oct.xy,vec2(0.)));
		vec2 uv=clamp((dir*.5+.5)*${lampMapSize}.-.5,vec2(0.),vec2(${lampMapSize-1}.));
		ivec2 a=ivec2(floor(uv)),b=min(a+1,ivec2(${lampMapSize-1}));
		ivec2 tile=ivec2((lamp%${columns})*${lampMapSize},${base}+(lamp/${columns})*${lampMapSize});
		vec3 normal=cross(dFdx(receiver),dFdy(receiver))*mat3(viewMatrix);
		float plane=dot(ray,normal);
		vec4 lit=vec4(lampTap(tile,a,normal,plane,distanceToLamp),lampTap(tile,ivec2(b.x,a.y),normal,plane,distanceToLamp),
			lampTap(tile,ivec2(a.x,b.y),normal,plane,distanceToLamp),lampTap(tile,b,normal,plane,distanceToLamp));
		return mix(mix(lit.x,lit.y,fract(uv.x)),mix(lit.z,lit.w,fract(uv.x)),fract(uv.y));
	}`;
	// Catalogue cutoffs have exactly zero flux beyond their radius. Reject
	// them before normalizing the ray, evaluating decay or looking up its bake.
	const pars=T.ShaderChunk.lights_pars_begin.replace(/struct (PointLight|SpotLight) \{/g,indexed ? '$&\nint lightBakeIndex;' : '$&').replace(
		/vec3 lVector = (pointLight|spotLight)\.position - geometryPosition;/g,
		`$&
		if(all(equal($1.color,vec3(0.))) || ($1.distance>0. && dot(lVector,lVector)>$1.distance*$1.distance)) {
			light.direction=vec3(0.); light.visible=false; light.color=vec3(0.); return;
		}`).replace(/(light\.color \*= getDistanceAttenuation\( lightDistance, (pointLight|spotLight)\.distance, \2\.decay \);)/g,
		'$1\nif(any(greaterThan(light.color,vec3(0.)))) light.color *= localLampVisibility('+(indexed ? '$2.lightBakeIndex' : 'closestBakedLamp($2.position)')+',$2.position,geometryPosition);');
	// Shadow and cookie samplers require constant indices in WebGL. Only
	// unroll those lights. The remaining bulbs share one compiled BRDF and
	// visibility lookup, even when the study has many dark reserved slots.
	function compactLightLoop(source:string,kind:'Point'|'Spot') {
		const type=kind.toUpperCase(), length='NUM_'+type+'_LIGHTS';
		const count=kind==='Point' ? 'NUM_POINT_LIGHT_SHADOWS' :
			'(NUM_SPOT_LIGHT_SHADOWS + NUM_SPOT_LIGHT_MAPS - NUM_SPOT_LIGHT_SHADOWS_WITH_MAPS)';
		const header='for ( int i = 0; i < '+length+'; i ++ ) {';
		const start=source.indexOf(header);
		if(start<0) return source;
		const end=source.indexOf('#pragma unroll_loop_end',start);
		const body=source.slice(start+header.length,end);
		const prefix='#pragma unroll_loop_start';
		const direct='RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );';
		const name=kind.toLowerCase()+'Light';
		return source.slice(0,source.lastIndexOf(prefix,start))+
			'#if '+count+' > 0\n'+prefix+'\n'+header+'\n#if UNROLLED_LOOP_INDEX < '+count+'\n'+
			body.slice(0,body.lastIndexOf('}'))+'\n#endif\n}\n#pragma unroll_loop_end\n#endif\n'+
			'for (int bulb = '+count+'; bulb < '+length+'; ++bulb) {\n'+
			name+' = '+name+'s[bulb];\nif(any(notEqual('+name+'.color,vec3(0.)))) {\n'+
			'get'+kind+'LightInfo('+name+',geometryPosition,directLight);\n'+
			'if(any(notEqual(directLight.color,vec3(0.)))) '+direct+'\n}\n}\n'+
			source.slice(end+'#pragma unroll_loop_end'.length);
	}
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
			if(!program.fragmentShader.includes('#include <lights_fragment_begin>') &&
				!program.fragmentShader.includes('IncidentLight directLight;')) return;
			if(material instanceof T.MeshStandardMaterial)
				program.fragmentShader=program.fragmentShader.replace('#include <envmap_physical_pars_fragment>',studyReflectionGLSL+'\n'+radiance);
			program.uniforms.houseApertures={value:atlas};
			if(!program.fragmentShader.includes('vec4 roomTransport(') && !program.fragmentShader.includes('terrainReturn')) {
				const transport=diffuseTransportShader(row,true,atlas.magFilter===T.LinearFilter);
				program.fragmentShader=transport+'\n'+program.fragmentShader.replace('#include <lights_fragment_maps>',`
					#include <lights_fragment_maps>
					vec3 bounceWorld=cameraPosition-vViewPosition*mat3(viewMatrix);
					vec3 bounceSite=${surveyGLSL('bounceWorld')};
					vec3 probe=vec3(bounceSite.z-(${houseOrigin.z}),bounceSite.y,bounceSite.x-(${houseOrigin.x}));
					irradiance+=roomTransport(probe).rgb;
				`);
			}
			program.fragmentShader=program.fragmentShader.replace('#include <lights_fragment_begin>',T.ShaderChunk.lights_fragment_begin);
			program.fragmentShader=compactLightLoop(compactLightLoop(program.fragmentShader,'Point'),'Spot');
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
	return ()=>{scene.remove(...reserved); renderer.renderBufferDirect=render;};
}
