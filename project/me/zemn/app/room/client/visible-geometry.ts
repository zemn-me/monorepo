import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

type List=ReturnType<T.WebGLRenderer['renderLists']['get']>;
type Item=List['opaque'][number];

interface Span {start:number;end:number;part:number}
interface Batch {
	draw:T.Mesh;
	original:T.Matrix4;
	copy:(member:number,write:number)=>void;
	finish:(length:number)=>void;
	dispose:()=>void;
	spans:Span[];
	members:number[];
	previous:number[];
	count:number;
	item?:Item;
}

// Keep the original mesh-local vertices and shader inputs. Per-vertex matrix
// columns allow unlike small shapes to share a draw while preserving timber
// grain, normal transforms and every original instance colour.
function expandInstances(parts:T.InstancedMesh[]) {
	const first=parts[0]!;
	const vertices=parts.reduce((n,p)=>n+p.count*p.geometry.attributes.position!.count,0);
	const indices=parts.reduce((n,p)=>n+p.count*p.geometry.index!.count,0);
	const geometry=new T.BufferGeometry();
	for(const [name,a] of Object.entries(first.geometry.attributes) as [string,T.BufferAttribute][]) {
		const output=new T.BufferAttribute(new (a.array.constructor as T.TypedArrayConstructor)(vertices*a.itemSize),a.itemSize,a.normalized);
		output.gpuType=a.gpuType;
		geometry.setAttribute(name,output);
	}
	const matrices=new Float32Array(vertices*16);
	const colours=first.instanceColor ? new Float32Array(vertices*3) : undefined;
	const index=vertices>65535 ? new Uint32Array(indices) : new Uint16Array(indices);
	let vertex=0,element=0;
	for(const part of parts) {
		const g:T.BufferGeometry=part.geometry,size=g.attributes.position!.count;
		for(let i=0;i<part.count;i++) {
			for(const [name,a] of Object.entries(g.attributes))
				geometry.attributes[name]!.array.set(a.array,vertex*a.itemSize);
			const matrix=part.instanceMatrix.array.subarray(i*16,i*16+16);
			const colour=part.instanceColor?.array.subarray(i*3,i*3+3);
			for(let j=vertex;j<vertex+size;j++) {
				matrices.set(matrix,j*16);
				if(colours && colour) colours.set(colour,j*3);
			}
			for(const n of g.index!.array) index[element++]=vertex+n;
			vertex+=size;
		}
	}
	geometry.setIndex(new T.BufferAttribute(index,1));
	geometry.setAttribute('instanceMatrix',new T.BufferAttribute(matrices,16));
	if(colours) geometry.setAttribute('instanceColor',new T.BufferAttribute(colours,3));
	return geometry;
}

// Coalesce the opaque ranges that the renderer has already selected. The
// originals retain their raycasts, shadow silhouettes and per-camera culling.
// Constrain each batch to one model matrix so material-space UVs and normals
// remain identical, including on shaders supplied by the house.
export function collectVisibleArchitecture(renderer:T.WebGLRenderer,scene:T.Scene,root:T.Object3D,probe?:T.Scene) {
	// Proxies enter the list after Three has uploaded the original meshes.
	// Use the native draw path unless this renderer can upload replacements.
	if(!('supportsStaticIndexRanges' in renderer)) return ()=>{};
	root.updateWorldMatrix(true,true);
	const bins=new Map<string,T.Mesh[]>();
	root.traverse(part=>{
		if(!(part instanceof T.Mesh) || part instanceof T.BatchedMesh ||
			part instanceof T.SkinnedMesh || part.morphTargetInfluences || part.onBeforeRender!==T.Object3D.prototype.onBeforeRender ||
			part.onAfterRender!==T.Object3D.prototype.onAfterRender || Array.isArray(part.material) || part.material.transparent ||
			!(part.material instanceof T.MeshStandardMaterial) || (part.material instanceof T.MeshPhysicalMaterial && part.material.transmission>0) || !part.material.depthWrite ||
			part.geometry.drawRange.start!==0 || part.geometry.drawRange.count!==Infinity) return;
		const g:T.BufferGeometry=part.geometry;
		if(!g.index || !g.attributes.position || Object.values(g.attributes).some(a=>!(a instanceof T.BufferAttribute))) return;
		const attributes=Object.entries(g.attributes).sort(([a],[b])=>a.localeCompare(b)).map(([name,a])=>[name,a.itemSize,a.normalized,a.array.constructor.name].join(':'));
		const expandable=part instanceof T.InstancedMesh && g.index.count<=240 && part.count*g.attributes.position.count<=4096;
		const variant=part instanceof T.InstancedMesh ? (expandable ? 'small' : 'instance/'+part.geometry.id)+'/'+!!part.instanceColor : 'solid';
		if(part instanceof T.InstancedMesh && part.morphTexture) return;
		const key=[variant,part.material.id,part.receiveShadow,part.layers.mask,part.renderOrder,...attributes,...part.matrixWorld.elements].join('/');
		const bin=bins.get(key);
		if(bin) bin.push(part);
		else bins.set(key,[part]);
	});
	const sources=new WeakMap<T.Object3D,{batch:Batch;span:Span;eligible:()=>boolean}>();
	const batches:Batch[]=[];
	for(const parts of bins.values()) {
		if(parts.length<5) continue;
		const first=parts[0]!;
		let draw:T.Mesh,copy:Batch['copy'],finish:Batch['finish'],dispose:Batch['dispose'];
		const expanded=first instanceof T.InstancedMesh && parts.some(p=>p.geometry!==first.geometry);
		if(expanded && (parts as T.InstancedMesh[]).reduce((n,p)=>n+p.count*p.geometry.attributes.position!.count,0)>100000) continue;
		if(first instanceof T.InstancedMesh && !expanded) {
			const copies=parts as T.InstancedMesh[];
			const instanced=new T.InstancedMesh(first.geometry,first.material,copies.reduce((n,p)=>n+p.count,0));
			instanced.instanceMatrix.setUsage(T.DynamicDrawUsage);
			if(first.instanceColor) instanced.instanceColor=new T.InstancedBufferAttribute(new Float32Array(instanced.count*3),3).setUsage(T.DynamicDrawUsage);
			draw=instanced;
			copy=(member,write)=>{
				const p=copies[member]!;
				instanced.instanceMatrix.array.set(p.instanceMatrix.array.subarray(0,p.count*16),write*16);
				if(instanced.instanceColor && p.instanceColor)
					instanced.instanceColor.array.set(p.instanceColor.array.subarray(0,p.count*3),write*3);
			};
			finish=count=>{
				instanced.count=count;
				for(const attr of [instanced.instanceMatrix,instanced.instanceColor]) if(attr) {
					attr.clearUpdateRanges();attr.addUpdateRange(0,count*attr.itemSize);attr.needsUpdate=true;
				}
			};
			dispose=()=>instanced.dispose();
		} else {
			const merged=expanded ? expandInstances(parts as T.InstancedMesh[]) : mergeGeometries(parts.map(p=>p.geometry));
			if(!merged?.index) continue;
			if(expanded) {
				const mesh=new T.InstancedMesh(merged,first.material,1);
				if((first as T.InstancedMesh).instanceColor) mesh.setColorAt(0,new T.Color(0xffffff));
				draw=mesh;
			} else draw=new T.Mesh(merged,first.material);
			if('supportsStaticIndexRanges' in renderer && renderer.extensions.has('WEBGL_multi_draw')) {
				// The vertex and index buffers stay immutable when crossing a
				// doorway. Only the list of visible byte ranges changes.
				const ranges={starts:new Int32Array(parts.length),counts:new Int32Array(parts.length),length:0};
				Object.assign(draw,{staticIndexRanges:ranges});
				const bytes=merged.index.array.BYTES_PER_ELEMENT;
				copy=(member,write)=>{
					if(write===0) ranges.length=0;
					const {start,end}=batch.spans[member]!;
					const last=ranges.length-1;
					if(last>=0 && ranges.starts[last]!+ranges.counts[last]!*bytes===start*bytes) {
						ranges.counts[last]=ranges.counts[last]!+end-start;
					} else {
						ranges.starts[ranges.length]=start*bytes;
						ranges.counts[ranges.length++]=end-start;
					}
				};
				finish=()=>{};
			} else {
				const all=Uint32Array.from(merged.index.array);
				const indices=merged.index.setUsage(T.DynamicDrawUsage);
				copy=(member,write)=>{
					const span=batch.spans[member]!;
					indices.array.set(all.subarray(span.start,span.end),write);
				};
				finish=count=>{
					merged.setDrawRange(0,count);
					indices.clearUpdateRanges();indices.addUpdateRange(0,count);indices.needsUpdate=true;
				};
			}
			dispose=()=>{if(draw instanceof T.InstancedMesh) draw.dispose();merged.dispose();};
		}
		Object.assign(draw,{renderListProxy:true});
		draw.matrixWorld.copy(first.matrixWorld);
		draw.matrixAutoUpdate=false;
		draw.receiveShadow=first.receiveShadow;
		draw.layers.mask=first.layers.mask;
		draw.renderOrder=first.renderOrder;
		const batch:Batch={draw,original:first.matrixWorld.clone(),copy,finish,dispose,spans:[],members:[],previous:[],count:0};
		let next=0;
		for(const [i,part] of parts.entries()) {
			const start=next;
			next+=part instanceof T.InstancedMesh ? part.count*(expanded ? part.geometry.index!.count : 1) : part.geometry.index!.count;
			const span={start,end:next,part:i};
			batch.spans.push(span);
			const geometry=part.geometry,index=geometry.index!,attributes=[index,...Object.values(geometry.attributes)] as T.BufferAttribute[];
			const names=Object.keys(geometry.attributes);
			const versions=attributes.map(a=>a.version);
			const instances=part instanceof T.InstancedMesh ? part : undefined;
			const matrixVersion=instances?.instanceMatrix.version,colourVersion=instances?.instanceColor?.version,originalCount=instances?.count;
			sources.set(part,{batch,span,eligible:()=>geometry===part.geometry && geometry.index===index &&
				part.layers.mask===draw.layers.mask && part.renderOrder===draw.renderOrder && part.receiveShadow===draw.receiveShadow &&
				geometry.drawRange.start===0 && geometry.drawRange.count===Infinity &&
				(!instances || (instances.count===originalCount && instances.instanceMatrix.version===matrixVersion &&
				instances.instanceColor?.version===colourVersion)) && attributes.every((a,i)=>a.version===versions[i] && (i===0 || geometry.attributes[names[i-1]!]===a))});
		}
		batches.push(batch);
	}
	// The primary list is independent of the nested mirror and cube lists.
	// The outdoor cube and the main scene render sequentially. Share the
	// immutable geometry and repack membership for each level-zero list.
	const restore=(probe ? [scene,probe] : [scene]).map(view=>{
		const list=renderer.renderLists.get(view,0);
		const finish=list.finish;
		list.finish=function() {
			finish.call(this);
			// Three builds a single opaque list for the union of the two eye
			// frusta. Bins include the layer mask, so each eye still applies
			// its own layer test to exactly the same set of surfaces.
			if(view.overrideMaterial) return;
			let out=0;
			for(const batch of batches) batch.count=0;
			for(const item of list.opaque) {
				const source=sources.get(item.object);
				if(!source || item.group || item.groupOrder!==0 || item.object.layers.mask!==source.batch.draw.layers.mask || source.batch.draw.material!==item.material ||
					(item.material as T.MeshStandardMaterial).wireframe || !source.eligible() || !item.object.matrixWorld.equals(source.batch.original)) {
					list.opaque[out++]=item;
					continue;
				}
				const {batch,span}=source;
				if(batch.count===0) {
					batch.item??={...item,object:batch.draw,geometry:batch.draw.geometry,id:batch.draw.id};
					batch.item.z=item.z;
					list.opaque[out++]=batch.item;
				}
				batch.members[batch.count++]=span.part;
			}
			list.opaque.length=out;
			for(const batch of batches) {
				const {count,members,previous,spans}=batch;
				if(!count || (previous.length===count && previous.every((n,i)=>n===members[i]))) continue;
				let write=0;
				for(let i=0;i<count;i++) {
					const number=members[i]!;
					const span=spans[number]!;
					batch.copy(number,write);
					write+=span.end-span.start;
					previous[i]=number;
				}
				previous.length=count;
				batch.finish(write);
			}
		};
		return ()=>{list.finish=finish;};
	});
	return ()=>{
		for(const reset of restore) reset();
		for(const batch of batches) batch.dispose();
	};
}

// Three renders the whole opaque list a second time for the glass grip and
// inkwell. Bound every possible ray exit by expanding their world boxes by
// the scaled glass thickness, then keep the background in that subfrustum.
// Rolled windows bend rays again on exit and need the unrestricted pass.
export function transmissionBackdrop(opaque:Item[],glass:Item[],camera:T.Camera,target:{width:number;height:number}) {
	if(!(camera instanceof T.PerspectiveCamera) || !glass.length) return;
	const clip=new T.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
	const bounds=new T.Box3(),corner=new T.Vector4();
	let left=1,right=-1,bottom=1,top=-1;
	for(const {object,material} of glass) {
		if(!(object instanceof T.Mesh) || !object.userData.cutGlass || object instanceof T.InstancedMesh ||
			!(material instanceof T.MeshPhysicalMaterial) || !material.flatShading || material.roughnessMap ||
			material.normalMap || material.displacementMap || material.thicknessMap) return;
		const geometry=object.geometry;
		if(!geometry.boundingBox) geometry.computeBoundingBox();
		if(!geometry.boundingBox) return;
		bounds.copy(geometry.boundingBox).applyMatrix4(object.matrixWorld)
			.expandByScalar(material.thickness*object.matrixWorld.getMaxScaleOnAxis());
		// Reserve a bicubic filter footprint at the coarser of the two mip levels.
		const padding=4*2**Math.ceil(Math.log2(target.width)*Math.max(.045,material.roughness));
		for(let i=0;i<8;i++) {
			corner.set((i&1?bounds.max:bounds.min).x,(i&2?bounds.max:bounds.min).y,
				(i&4?bounds.max:bounds.min).z,1).applyMatrix4(clip);
			if(corner.w<=camera.near) return;
			const x=corner.x/corner.w,y=corner.y/corner.w;
			left=Math.min(left,x-2*padding/target.width);
			right=Math.max(right,x+2*padding/target.width);
			bottom=Math.min(bottom,y-2*padding/target.height);
			top=Math.max(top,y+2*padding/target.height);
		}
	}
	if(!(right>left && top>bottom)) return;
	const crop=new T.Matrix4().set(
		2/(right-left),0,0,-(right+left)/(right-left),
		0,2/(top-bottom),0,-(top+bottom)/(top-bottom),
		0,0,1,0, 0,0,0,1);
	const view=new T.Frustum().setFromProjectionMatrix(crop.multiply(clip),camera.coordinateSystem,camera.reversedDepth);
	return opaque.filter(({object})=>!object.frustumCulled || !(object instanceof T.Mesh) ||
		'renderListProxy' in object || object.intersectsFrustum(view));
}
