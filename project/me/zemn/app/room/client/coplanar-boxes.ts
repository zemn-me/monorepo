import * as T from 'three';

type Rect = readonly [number,number,number,number];
interface Face { mesh:T.Mesh; index:number; rect:Rect; remaining?:Rect[] }

function subtract(rect:Rect, cut:Rect):Rect[] {
	const [a,b,c,d]=rect;
	const l=Math.max(a,cut[0]), r=Math.min(b,cut[1]), low=Math.max(c,cut[2]), high=Math.min(d,cut[3]);
	if(r-l<1e-6 || high-low<1e-6) return [rect];
	const pieces:Rect[]=[];
	if(l>a) pieces.push([a,l,c,d]);
	if(r<b) pieces.push([r,b,c,d]);
	if(low>c) pieces.push([l,r,c,low]);
	if(high<d) pieces.push([l,r,high,d]);
	return pieces;
}

// Fixed masonry and joinery meet at laps and rebates. Give the smaller
// facing piece the shared surface and cut that footprint out of its backing.
// Moving groups and transparent panes must retain their own complete faces.
export function joinBoxFaces(parts:Iterable<T.Object3D>, unit:T.BoxGeometry) {
	const planes=new Map<string,Face[]>(), touched=new Map<T.Mesh,Map<number,Face>>();
	for(const mesh of parts) {
		if(!(mesh instanceof T.Mesh) || mesh.geometry!==unit || mesh instanceof T.InstancedMesh ||
			mesh.quaternion.w!==1 || mesh.children.length || mesh.name || Object.keys(mesh.userData).length ||
			Array.isArray(mesh.material) || mesh.material.transparent || !mesh.visible) continue;
		for(let k=0;k<3;k++) {
			const a=(k+1)%3,b=(k+2)%3,p=mesh.position,s=mesh.scale;
			const rect:Rect=[p.getComponent(a)-s.getComponent(a)/2,p.getComponent(a)+s.getComponent(a)/2,
				p.getComponent(b)-s.getComponent(b)/2,p.getComponent(b)+s.getComponent(b)/2];
			for(let sign=0;sign<=1;sign++) {
				const index=k*2+sign;
				const key=index+'/'+Math.round((p.getComponent(k)+(sign ? -0.5 : 0.5)*s.getComponent(k))*1e6);
				const face={mesh,index,rect};
				const faces=planes.get(key);
				if(faces) faces.push(face); else planes.set(key,[face]);
			}
		}
	}
	function area(r:Rect) {return (r[1]-r[0])*(r[3]-r[2]);}
	for(const faces of planes.values()) {
		faces.sort((a,b)=>a.rect[0]-b.rect[0]);
		for(let i=0;i<faces.length;i++) {
			const a=faces[i]!;
			for(let j=i+1;j<faces.length;j++) {
				const b=faces[j]!;
				if(b.rect[0]>=a.rect[1]-1e-6) break;
				if(Math.min(b.rect[3],a.rect[3])-Math.max(b.rect[2],a.rect[2])<1e-6) continue;
				const [back,front]=area(a.rect)>area(b.rect) ? [a,b] : [b,a];
				back.remaining=(back.remaining ?? [back.rect]).flatMap(r=>subtract(r,front.rect));
				let edits=touched.get(back.mesh);
				if(!edits) touched.set(back.mesh,edits=new Map());
				edits.set(back.index,back);
			}
		}
	}
	const original=unit.attributes.position!;
	for(const [mesh,edits] of touched) {
		const positions:number[]=[],normals:number[]=[],uv:number[]=[],indices:number[]=[];
		for(let index=0;index<6;index++) {
			const k=Math.floor(index/2),a=(k+1)%3,b=(k+2)%3,face=edits.get(index);
			const pieces=face?.remaining ?? [[0,1,0,1] as const];
			for(const rect of pieces) {
				const start=positions.length/3;
				for(let v=0;v<4;v++) {
					const vertex=index*4+v;
					const point=new T.Vector3().fromBufferAttribute(original,vertex);
					const fraction=(axis:number,end:number)=>face ?
						(rect[end+Number(point.getComponent(axis)>0)]!-face.rect[end]!)/(face.rect[end+1]!-face.rect[end]!) :
						point.getComponent(axis)+0.5;
					const u=fraction(a,0),w=fraction(b,2);
					point.setComponent(a,u-0.5); point.setComponent(b,w-0.5);
					positions.push(point.x,point.y,point.z);
					const normal=[0,0,0];normal[k]=index%2 ? -1 : 1;
					normals.push(...normal);
					// Three's unrotated box maps U across Z/X and V up Y/Z.
					uv.push(k===0 ? 0.5+(index%2 ? 1 : -1)*point.z : 0.5+(k===2 && index%2 ? -1 : 1)*point.x,
						k===1 ? 0.5+(index%2 ? 1 : -1)*point.z : 0.5+point.y);
				}
				indices.push(start,start+2,start+1,start+2,start+3,start+1);
			}
		}
		if(!indices.length) {mesh.removeFromParent();continue;}
		const surface=new T.BufferGeometry();
		surface.setAttribute('position',new T.Float32BufferAttribute(positions,3));
		surface.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
		surface.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
		surface.setIndex(indices);
		mesh.geometry=surface;
	}
}
