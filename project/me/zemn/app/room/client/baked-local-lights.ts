import { ChamberPartitions } from './chamber-visibility.js';
import { expandLightmap } from './lightmap-codec.js';
export const orbitSamples=12;

import * as T from 'three';
import { studyReflectionGLSL } from './room-dimensions.js';
import { studySite, fromStudy, storey, houseOrigin, surveyGLSL } from './country-house-plan.js';
import { receiverRows, diffuseTransportShader, diffuseGrid, diffuseSliceRows, diffuseTexel, surfaceOffset, skyDirections, beamWeights } from './house-lighting.js';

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

// Use a CPU-only view of the same backing array. Three's updateRanges
// uploads one row per GL call, even for contiguous rectangular changes.
function rowUploader(atlas:T.DataTexture,renderer:T.WebGLRenderer) {
	const data=atlas.image.data as Float32Array;
	const source=new T.DataTexture(data,1024,atlas.image.height,T.RGBAFormat,T.FloatType);
	const destination=new T.Vector2();
	return (row:number,count:number)=>{
		source.image.data=data.subarray(4096*row,4096*(row+count));
		source.image.height=count;
		renderer.copyTextureToTexture(source,atlas,null,destination.set(0,row));
	};
}

// The projection and chart directories precede their samples. Upload
// backwards so each offset becomes visible only after all its data is on
// the GPU. The last row may share storage with a streaming slot.
export function completeLightAtlas(atlas:T.DataTexture,renderer:T.WebGLRenderer,
	initial:Int32Array,full:Int32Array) {
	if(initial.length!==full.length || surfaceOffset(initial)!==surfaceOffset(full))
		throw Error('Incompatible entry and house atlases');
	const target=atlas.image.data as Float32Array;
	const source=new Float32Array(full.buffer,full.byteOffset,full.length);
	const upload=rowUploader(atlas,renderer);
	const base=atlas.userData.depthRow;
	let end=Math.ceil(full.length/4096);
	return ()=>{
		const start=Math.max(0,end-32);
		target.set(source.subarray(start*4096,end*4096),(base+start)*4096);
		upload(base+start,end-start);
		end=start;
		return end===0;
	};
}

export function bindDiffuseLighting(bake:ReturnType<typeof readDiffuseBake>,texture:T.DataTexture,
	scene:T.Scene,fixturePower:(index:number)=>number, sun?:T.DirectionalLight, sky?:Pick<T.HemisphereLight,'color'|'intensity'|'visible'>, renderer?:T.WebGLRenderer, replacing=false) {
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
	const rows=(texture.userData.depthRow ?? texture.image.height-Math.ceil(atlas.length/4096))-diffuseSliceRows;
	const lookup=new Float32Array(channels.some(c=>!c.radiance) ? 0x7c00 : 0);
	for(let i=0;i<lookup.length;i++) lookup[i]=T.DataUtils.fromHalfFloat(i);
	const touched=new Uint8Array(cells), changedCells=new Uint32Array(cells);
	const texels=new Uint32Array(cells);
	for(let cell=0;cell<cells;cell++) texels[cell]=diffuseTexel(cell,rows);
	const dirtyStart=new Int32Array(diffuseSliceRows), dirtyEnd=new Int32Array(diffuseSliceRows);
	const upload=renderer && rowUploader(texture,renderer);
	let first=true,last=-Infinity;
	// Prime the replacement in parallel with row uploads. Only the private
	// accumulator changes here. The first visible update reconciles switches,
	// sky and fire motion against the latest values before publishing.
	let cursor=0;
	let worker:Worker|undefined,waiting=false,ready=false;
	let pixels:Float32Array|undefined;
	const requested=new Float64Array(previous.length);
	function offload(thread:Worker) {
		if(!upload || first || channels.some(c=>!c.radiance)) {thread.terminate();return;}
		const offsets=Uint32Array.from(channels.flatMap(c=>{
			const offset=(c.values.byteOffset-atlas.byteOffset)/4;
			return [offset,offset+c.values.length];
		}));
		pixels=data.slice(4096*rows,4096*(rows+diffuseSliceRows));
		requested.set(previous);
		thread.onmessage=(event:MessageEvent<Float32Array>)=>{
			pixels=event.data;
			waiting=false;
			ready=true;
		};
		thread.onerror=()=>{
			thread.terminate();
			worker=undefined;
			first=true;
			last=-Infinity;
		};
		thread.postMessage({offsets,texels:texels.map(t=>t-rows*1024),previous,sum});
		worker=thread;
	}
	function update(now=performance.now(),prime=false) {
		// Direct fire and orbit lighting still move every frame. Reflected
		// spill is low frequency, so coalesce small changes before uploading.
		if(worker && ready) {
			data.set(pixels!,rows*4096);
			upload!(rows,diffuseSliceRows);
			ready=false;
		}
		if(worker && waiting) return;
		if(!prime) {
			if(now-last<80) return;
			last=now;
		}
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
		let count=0,words=0,send=false;
		const applied=worker ? requested : previous;
		for(let i=prime ? cursor : 0;i<channels.length;i++) {
			if(prime && words>=131072) break;
			const c=channels[i]!;
			if(prime) cursor=i+1;
			const k=3*i;
			if(c.id<=-3) {
				const sample=-3-c.id;
				daylight.setRGB(0,0,0);
				if(sun?.visible) daylight.copy(sun.color).multiplyScalar(sun.intensity*weights[sample]!);
				if(sky?.visible) daylight.add(delta.copy(sky.color).multiplyScalar(sky.intensity*skyDirections[sample]!.weight));
			} else daylight.setScalar(powers[i]!);
			delta.fromArray(applied,k);
			delta.setRGB(daylight.r-delta.r,daylight.g-delta.g,daylight.b-delta.b);
			if(!delta.r && !delta.g && !delta.b) continue;
			// Compare to the last uploaded value so slow solar motion accumulates.
			if(c.id<=-3 && Math.abs(delta.r)<.001*daylight.r+1e-9 &&
				Math.abs(delta.g)<.001*daylight.g+1e-9 && Math.abs(delta.b)<.001*daylight.b+1e-9) continue;
			daylight.toArray(applied,k);
			if(worker) {send=true;continue;}
			words+=c.values.length;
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
		if(worker) {
			if(send) {
				worker.postMessage({power:requested,pixels},[pixels!.buffer as ArrayBuffer]);
				waiting=true;
			}
			return;
		}
		if(prime) return;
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
		if(upload && (!initialUpload || replacing)) {
			upload(rows,diffuseSliceRows);
			return;
		}
		if(initialUpload) texture.clearUpdateRanges();
		else for(let row=0;row<dirtyStart.length;row++) {
			const start=dirtyStart[row]!;
			if(start>=0) texture.addUpdateRange(4*start,4*(dirtyEnd[row]!-start+1));
		}
		texture.needsUpdate=true;
	}
	return Object.assign(update,{offload,prime(){
		if(first && cursor<channels.length) update(0,true);
		return !first || cursor===channels.length;
	}});
}

export function localLampRecords(data:Int32Array) {
	const end=surfaceOffset(data);
	const fixed=data[end-1]!,count=data[end-2]!;
	const start=end-2-4*count;
	if(start<=0) throw Error('Invalid lamp metadata');
	const planes=new Float32Array(data.buffer,data.byteOffset,start);
	if(count<1 || fixed<1 || planes[0]!==fixed+count) throw Error('Missing local lamp shadow bake');
	const records=Array.from({length:count},(_,i)=>({
		index:i,point:new T.Vector3().fromArray(data,start+i*4).multiplyScalar(.001),orbit:data[start+i*4+3]===1,
	}));
	return {records,fixed,planes};
}

export function installLocalLampBake(renderer:T.WebGLRenderer,scene:T.Scene,atlas:T.DataTexture,data:Int32Array) {
	const {records,fixed}=localLampRecords(data);
	const row=atlas.userData.depthRow ?? atlas.image.height-Math.ceil(data.length/4096);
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
	vec3 lampSurfaceNormal;
	float localLampVisibility(int lamp,vec3 source,vec3 receiver){
		vec3 ray=(receiver-source)*mat3(viewMatrix);
		vec3 normal=cross(dFdx(receiver),dFdy(receiver))*mat3(viewMatrix);
		normal*=inversesqrt(max(dot(normal,normal),1.e-30));
		vec3 world=cameraPosition+receiver*mat3(viewMatrix);
		vec3 p=vec3(${(studySite.z-houseOrigin.z).toFixed(6)}-world.x,world.y+${storey.toFixed(6)},world.z+(${(studySite.x-houseOrigin.x).toFixed(6)}));
		float weight=receiverWeight(ray);
		float direct=weight>0. ? receiverRadiance(${fixed}+lamp,p,vec3(-normal.x,normal.yz)) : -1.;
		// Three applies the cosine and inverse-square terms after this
		// lookup. Divide them out once for a baked unit point source.
		float cosine=dot(-normalize(ray),normal);
		if(direct>=0. && cosine>.001){
			float visibility=direct*3.14159265*dot(ray,ray)/cosine;
			if(weight>=1.) return visibility;
			return mix(fixtureVisibility(${fixed}+lamp,vec3(-ray.x,ray.yz),vec3(-normal.x,normal.yz)),visibility,weight);
		}
		return fixtureVisibility(${fixed}+lamp,vec3(-ray.x,ray.yz),vec3(-normal.x,normal.yz));
	}`;
	// Catalogue cutoffs have exactly zero flux beyond their radius. Reject
	// them before normalizing the ray, evaluating decay or looking up its bake.
	const pars=T.ShaderChunk.lights_pars_begin.replace(/struct (PointLight|SpotLight) \{/g,indexed ? '$&\nint lightBakeIndex;' : '$&').replace(
		/vec3 lVector = (pointLight|spotLight)\.position - geometryPosition;/g,
		`$&
		// A standard BRDF is exactly zero on the back hemisphere. Coats
		// may use a different normal, and toon ramps need both sides.
		#if defined(STANDARD) && !defined(USE_CLEARCOAT)
		if(dot(lVector,lampSurfaceNormal)<=0.) {
			light.direction=vec3(0.); light.visible=false; light.color=vec3(0.); return;
		}
		#endif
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
			program.uniforms.receiverLamps={value:atlas.userData.receiverLamps};
			program.uniforms.receiverMin={value:atlas.userData.receiverMin};
			program.uniforms.receiverMax={value:atlas.userData.receiverMax};
			if(!program.fragmentShader.includes('vec4 roomTransport(') && !program.fragmentShader.includes('terrainReturn')) {
				const transport=diffuseTransportShader(row,true,atlas.magFilter===T.LinearFilter,!!(atlas.userData.slots || atlas.userData.receiverSlots));
				program.fragmentShader=transport+'\n'+program.fragmentShader.replace('#include <lights_fragment_maps>',`
					#include <lights_fragment_maps>
					vec3 bounceWorld=cameraPosition-vViewPosition*mat3(viewMatrix);
					vec3 bounceSite=${surveyGLSL('bounceWorld')};
					vec3 probe=vec3(bounceSite.z-(${houseOrigin.z}),bounceSite.y,bounceSite.x-(${houseOrigin.x}));
					irradiance+=roomTransport(probe).rgb;
				`);
			}
			program.fragmentShader=program.fragmentShader.replace('#include <lights_fragment_begin>',T.ShaderChunk.lights_fragment_begin);
			program.fragmentShader=compactLightLoop(compactLightLoop(program.fragmentShader,'Point'),'Spot')
				.replace('IncidentLight directLight;', 'lampSurfaceNormal=geometryNormal;\nIncidentLight directLight;');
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

export type SurfaceMaps = readonly {centre: readonly number[], url: string, planarBytes?: boolean, zigzagStride?: number, logDepth?: boolean, gain?: number}[];

// Reconstruct once per code, keeping expm1 out of the upload loop.
let depthCodes:Uint16Array | undefined;
const transmissionCodes=new Map<number,Uint16Array>();
function prepareDepthCodes() {
	depthCodes=Uint16Array.from({length:8192},(_,n)=>
		n ? T.DataUtils.toHalfFloat(Math.min(65504,Math.max(.001,Math.expm1((n-1)/800)/.16))) : 0);
}

// Copy a bounded range into the GPU staging buffer. Use byte views so
// packed half floats never pass through JS number conversion.
export function copySurfaceRows(target:Uint8Array,offset:number,planes:Uint8Array,first:number,end:number,zigzagStride=0,logDepth=false,gain=1) {
	if(logDepth && !depthCodes) prepareDepthCodes();
	// Undo the nominal shade factor once per code, not per frame. The
	// measured transmission can exceed the nominal one through open rims.
	let visibilityCodes=transmissionCodes.get(gain);
	if(logDepth && !visibilityCodes) {
		visibilityCodes=Uint16Array.from({length:26},(_,n)=>T.DataUtils.toHalfFloat(gain*Math.sin(n*Math.PI/50)**2));
		transmissionCodes.set(gain,visibilityCodes);
	}
	const size=planes.length/4;
	let depth=0,visibility=0;
	// Each scanline restarts both predictors. For a partial upload,
	// reconstruct only the prefix of its first row before writing.
	const start=zigzagStride ? first-first%zigzagStride : first;
	for(let i=start;i<end;i++) {
		const v=planes[i]! | planes[i+size]!<<8;
		const d=planes[i+2*size]! | planes[i+3*size]!<<8;
		if(zigzagStride) {
			if(i%zigzagStride===0) depth=visibility=0;
			visibility+=(v>>>1)^-(v&1);
			depth+=(d>>>1)^-(d&1);
			if(i<first) continue;
		} else {
			visibility=v;
			depth=d;
		}
		if(logDepth) {
			const v=visibilityCodes![visibility]!,d=depthCodes![depth]!;
			target[offset++]=v;
			target[offset++]=v>>>8;
			target[offset++]=d;
			target[offset++]=d>>>8;
			continue;
		}
		target[offset++]=visibility;
		target[offset++]=visibility>>>8;
		target[offset++]=depth;
		target[offset++]=depth>>>8;
	}
}

// Keep the all-house triangle bake resident. Stream the nearest powered
// sources into spare rows of the same texture, without consuming a sampler.
export function streamSurfaceMaps(atlas:T.DataTexture,maps:SurfaceMaps|undefined,
	depths:Int32Array,scene:T.Scene,fixturePower:(index:number)=>number,signal:AbortSignal,receiverIndex?:string,renderer?:T.WebGLRenderer) {
	const slots:number=atlas.userData.slots;
	if(!maps || (!slots && !atlas.userData.receiverSlots)) return;
	const {fixed,records}=localLampRecords(depths);
	if(maps.length!==fixed+records.length) throw Error('Incomplete Cycles surface manifest');
	const native:(T.Light & {lightBakeIndex:number})[]=[];
	scene.traverse(part=>{
		if(part instanceof T.Light && 'lightBakeIndex' in part && typeof part.lightBakeIndex==='number')
			native.push(part as T.Light & {lightBakeIndex:number});
	});
	const upload=renderer && rowUploader(atlas,renderer);
	const receivers=streamReceivers(atlas,receiverIndex,signal,i=>i<fixed ? fixturePower(i)>0 :
		native.some(l=>l.visible && l.intensity>0 && fixed+l.lightBakeIndex===i),maps,upload);
	const stride=4096,rows=512,header=(atlas.image.height-1)*stride;
	const data=atlas.image.data as Float32Array;
	const bytesView=new Uint8Array(data.buffer,data.byteOffset,data.byteLength);
	// Only one panorama is in transit at a time. Return its staging buffer
	// to the worker after the last GPU upload. Failure falls back to HTTP.
	let worker:Worker|undefined,reply:((bytes:ArrayBuffer|null)=>void)|undefined;
	function stopCache() {
		worker?.terminate();
		worker=undefined;
		reply?.(null);
		reply=undefined;
	}
	if(slots && typeof Worker!=='undefined') {
		void import('./open-stone-worker.js').then(m=>m.openStoneWorker('Panorama cache')).then(cache=>{
			if(signal.aborted) return cache.terminate();
			worker=cache;
			cache.onerror=cache.onmessageerror=stopCache;
			cache.onmessage=({data})=>{reply?.(data);reply=undefined;};
			signal.addEventListener('abort',stopCache,{once:true});
		}).catch(stopCache);
	}
	function requestBuffer(cache:Worker,url:string,blob?:Blob) {
		return new Promise<ArrayBuffer|null>(resolve=>{
			reply=resolve;
			cache.postMessage({url,blob});
		});
	}
	async function read(url:string) {
		if(worker) {
			const stored=await requestBuffer(worker,url);
			if(stored) return stored;
		}
		signal.throwIfAborted();
		const response=await fetch(url,{signal,priority:'low',cache:'force-cache'});
		if(!response.ok) throw Error('Cycles map unavailable');
		if(!worker) return response.arrayBuffer();
		// Keep fetch on the page for cancellation and resource timing. Let
		// the worker allocate and fill the 8 MiB contiguous staging buffer.
		const blob=await response.blob();
		signal.throwIfAborted();
		const pixels=worker && await requestBuffer(worker,url,blob);
		signal.throwIfAborted();
		return pixels ?? blob.arrayBuffer();
	}
	const resident=Array<number>(slots).fill(-1),retry=new Map<number,number>();
	let next=0,busy=false,pending:{lamp:number,slot:number,pixels:Uint8Array,row:number}|undefined;
	function point(lamp:number,row:number) {
		data[header+lamp]=row;
		atlas.addUpdateRange(header+lamp-lamp%4,4);
		atlas.needsUpdate=true;
	}
	const domains:Map<number,T.Box3>|undefined=atlas.userData.lampDomains;
	const fabric=scene.getObjectByName('Hall and landing');
	const partitions=fabric?.userData.chamberPartitions;
	const walls=fabric && partitions instanceof ChamberPartitions ? partitions.forLighting(fabric) : undefined;
	const frustum=new T.Frustum(),projection=new T.Matrix4();
	return (eye:T.Vector3,now:number,camera?:T.Camera)=>{
		if(signal.aborted) return;
		receivers?.(eye,now);
		if(!slots) return;
		if(pending) {
			const {lamp,slot,pixels,row}=pending;
			const start=atlas.userData.base+slot*rows;
			if(!row && resident[slot]!>=0) point(resident[slot]!,0);
			// Copy a contiguous 256 KiB rectangle per frame and publish
			// the index only once the last row has arrived.
			const end=Math.min(row+16,rows);
			const offset=(start+row)*stride*4;
			if(maps[lamp]!.planarBytes) copySurfaceRows(bytesView,offset,pixels,row*stride,end*stride,maps[lamp]!.zigzagStride,maps[lamp]!.logDepth,maps[lamp]!.gain);
			else bytesView.set(pixels.subarray(row*stride*4,end*stride*4),offset);
			if(upload) upload(start+row,end-row);
			else for(let r=row;r<end;r++) atlas.addUpdateRange((start+r)*stride,stride);
			pending.row=end;
			if(end===rows) {
				point(lamp,start);
				resident[slot]=lamp;
				worker?.postMessage({url:maps[lamp]!.url,pixels:pixels.buffer},[pixels.buffer]);
				pending=undefined;
			}
			if(!upload) atlas.needsUpdate=true;
			return;
		}
		if(busy || now<next) return;
		next=now+300;
		const site=fromStudy(eye.x,eye.z);
		const active=new Set(native.filter(l=>l.visible && l.intensity>0).map(l=>fixed+l.lightBakeIndex));
		const nearest=maps.map(({centre:p},i)=>({i,d:Math.hypot(
			p[0]!-(site.z-houseOrigin.z),p[1]!-(eye.y+storey),p[2]!-(site.x-houseOrigin.x)
		)*(resident.includes(i) ? .85 : 1)})).filter(({i,d})=>d<12 && now>=(retry.get(i)??0) &&
			(i<fixed ? fixturePower(i)>0 : active.has(i))).sort((a,b)=>a.d-b.d).slice(0,slots).map(a=>a.i);
		// Keep existing maps resident during turns. Defer a new download only
		// if the entire receiver volume is outside the desktop view.
		if(camera) frustum.setFromProjectionMatrix(projection.multiplyMatrices(
			camera.projectionMatrix,camera.matrixWorldInverse),camera.coordinateSystem,camera.reversedDepth);
		let tested=false;
		const lamp=nearest.find(i=>{
			const domain=domains?.get(i);
			if(resident.includes(i)) return false;
			if(!camera || !domain) return true;
			if(!frustum.intersectsBox(domain)) return false;
			if(!tested) {walls?.update(camera);tested=true;}
			return !walls?.hides(domain);
		});
		if(lamp===undefined) return;
		const slot=resident.findIndex(i=>!nearest.includes(i));
		busy=true;
		void read(maps[lamp]!.url).then(bytes=>{
			if(bytes.byteLength!==stride*rows*4) throw Error('Invalid Cycles map size');
			if(!signal.aborted) pending={lamp,slot,pixels:new Uint8Array(bytes),row:0};
		}).catch(error=>{
			if(!signal.aborted) {
				console.warn('Using triangle shadows for lamp',lamp,error);
				retry.set(lamp,performance.now()+60000);
			}
		}).finally(()=>{busy=false;});
	};
}

type Sector=[number,number,number,string];
type ReceiverPage=[number,number,number,number,number,number,string,2];

export function unpackReceiverPage(bytes:Uint8Array) {
	const count=bytes.length/4;
	if(bytes.length%16 || count<8 || count>receiverRows*4096) throw Error('Invalid receiver tree length');
	const out=new Float32Array(count),bits=new Uint32Array(out.buffer);
	for(let i=0;i<count;i++){
		bits[i]=bytes[i]! | bytes[count+i]!<<8 | bytes[2*count+i]!<<16 | bytes[3*count+i]!<<24;
		if(!Number.isFinite(out[i])) throw Error('Invalid receiver tree value');
	}
	return out;
}

function receiverBucket([x,y,z,lamp]:ReceiverPage) {
	return (73*x+157*y+307*z+53*lamp)&511;
}

// Keep a separate directory for surface radiance. A missing entry leaves
// the projected shadow in use until the matching page has arrived.
export function streamReceivers(atlas:T.DataTexture,index:string|undefined,signal:AbortSignal,
	powered:(lamp:number)=>boolean,maps?:SurfaceMaps,uploadRows?:(row:number,count:number)=>void) {
	const slots:number=atlas.userData.receiverSlots,base:number=atlas.userData.receiverBase;
	if(!index || !slots) return;
	// Identical bytes can serve different lamps or cells. Keep their
	// directory entries distinct even when the asset URL is shared.
	const ids=new WeakMap<ReceiverPage,string>();
	const id=(p:ReceiverPage)=>{
		let key=ids.get(p);
		if(!key) ids.set(p,key=p.slice(0,5).join('/'));
		return key;
	};
	const resident=new Map<string,{slot:number,page:ReceiverPage,size:number}>();
	const data=atlas.image.data as Float32Array;
	const stride=4096,header=(atlas.image.height-2)*stride;
	const sectors=new Map<string,ReceiverPage[]>();
	let manifest:Sector[]|undefined,next=0;
	const pending=new Set<string>(),retry=new Map<string,number>();
	const ready:{page:ReceiverPage,pixels:Float32Array}[]=[];
	let wanted=new Set<string>();
	function load(url:string,read:(response:Response)=>Promise<void>) {
		if(pending.has(url) || performance.now()<(retry.get(url)??0)) return;
		pending.add(url);
		void fetch(url,{signal,priority:'low',cache:'force-cache'}).then(response=>{
			if(!response.ok) throw Error('Receiver load failed '+response.status);
			return read(response);
		}).catch(error=>{
			if(!signal.aborted) {
				console.warn('Using projected shadows',error);
				retry.set(url,performance.now()+60000);
			}
		}).finally(()=>pending.delete(url));
	}
	function install(page:ReceiverPage,pixels:Float32Array) {
		let slot=resident.size;
		if(slot===slots) {
			const old=[...resident].find(([url])=>!wanted.has(url));
			if(!old) return;
			slot=old[1].slot;
			resident.delete(old[0]);
		}
		const start=(base+receiverRows*slot)*stride;
		data.set(pixels,start);
		const length=Math.ceil(pixels.length/stride)*stride;
		if(uploadRows) uploadRows(start/stride,length/stride);
		else for(let i=0;i<length;i+=stride) atlas.addUpdateRange(start+i,stride);
		resident.set(id(page),{slot,page,size:pixels.length/4});
		const low=atlas.userData.receiverMin,high=atlas.userData.receiverMax;
		// A conservative mask rejects missing lamps before a dependent texture
		// read. Aliases above 127 still go through the full page lookup.
		const lamps:Int32Array=atlas.userData.receiverLamps;
		lamps.fill(0);
		low.fill(Infinity);
		high.fill(-Infinity);
		data.fill(0,header,header+stride);
		// Sorted runs handle hash collisions and split trees. At most 128
		// resident pages means no more than eight comparisons per lookup.
		const sorted=[...resident.values()].sort(({page:a},{page:b})=>
			receiverBucket(a)-receiverBucket(b) || a[0]-b[0] || a[1]-b[1] || a[2]-b[2] || a[3]-b[3] || a[4]-b[4]);
		for(const [i,{slot,page,size}] of sorted.entries()) {
			const [x,y,z,lamp,first,last]=page;
			const word=(lamp>>5)&3;
			lamps[word]=lamps[word]! | (1<<(lamp&31));
			low[0]=Math.min(low[0],x);low[1]=Math.min(low[1],y);low[2]=Math.min(low[2],z);
			high[0]=Math.max(high[0],x+1);high[1]=Math.max(high[1],y+1);high[2]=Math.max(high[2],z+1);
			const bucket=header+4*receiverBucket(page);
			if(!data[bucket+1]) data[bucket]=i;
			data[bucket+1]=data[bucket+1]!+1;
			data.set([x,y,z,lamp+1,first,last,base+receiverRows*slot,size],header+2048+8*i);
		}
		atlas.addUpdateRange(header,stride);
		atlas.needsUpdate=true;
	}
	return (eye:T.Vector3,now:number)=>{
		if(signal.aborted) return;
		if(!manifest) {
			load(index,async r=>{manifest=await r.json();});
			return;
		}
		const upload=ready.shift();
		if(upload && wanted.has(id(upload.page))) install(upload.page,upload.pixels);
		if(now<next) return;
		next=now+120;
		const site=fromStudy(eye.x,eye.z);
		const x=site.z-houseOrigin.z,y=eye.y+storey,z=site.x-houseOrigin.x;
		const candidates:{page:ReceiverPage,d:number}[]=[];
		for(const [sx,sy,sz,url] of manifest) {
			if(Math.hypot(4*sx+2-x,4*sy+2-y,4*sz+2-z)>8) {
				// Sector directories are immutable and small. Reuse them on return.
				continue;
			}
			const sector=sectors.get(url);
			if(!sector) {
				if(pending.size<6) load(url,async r=>{sectors.set(url,await r.json());});
				continue;
			}
			for(const page of sector) {
				if(!powered(page[3])) continue;
				// A nearby surface can have many tiny contributions from remote
				// lamps. Keep the bulb and its surrounding receivers together
				// before spending slots on light arriving from other rooms.
				const bulb=maps?.[page[3]]?.centre;
				const a=page[0]+.5,b=page[1]+.5,c=page[2]+.5;
				const range=bulb ? Math.hypot(a-bulb[0]!,b-bulb[1]!,c-bulb[2]!) : 0;
				const d=Math.hypot(a-x,b-y,c-z)+.65*range;
				candidates.push({page,d:resident.has(id(page)) ? .85*d : d});
			}
		}
		const near=candidates.sort((a,b)=>a.d-b.d).slice(0,slots);
		wanted=new Set(near.map(({page})=>id(page)));
		for(const {page} of near) {
			if(pending.size+ready.length>=6) break;
			const url=page[6];
			if(resident.has(id(page)) || ready.some(r=>id(r.page)===id(page))) continue;
			load(url,async r=>{
				const buffer=await r.arrayBuffer();
				if(page[7]!==2) throw Error('Unsupported receiver format');
				const pixels=unpackReceiverPage(new Uint8Array(buffer));
				if(!signal.aborted) ready.push({page,pixels});
			});
		}
	};
}
