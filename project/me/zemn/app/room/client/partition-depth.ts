import * as T from 'three';

interface Face {corners:T.Vector3[];closed?:()=>boolean}
interface Region {box:T.Box3;children?:Region[];faces?:Face[]}

function partitionRegions(all:readonly Face[]): Region {
	const members=all.map(face=>({face,box:new T.Box3().setFromPoints(face.corners)}));
	function group(items:typeof members):Region {
		const box=new T.Box3();
		for(const item of items) box.union(item.box);
		if(items.length<=12) return {box,faces:items.map(i=>i.face)};
		const size=box.getSize(new T.Vector3());
		const axis=size.x>size.y && size.x>size.z ? 'x' : size.y>size.z ? 'y' : 'z';
		items.sort((a,b)=>a.box.min[axis]+a.box.max[axis]-b.box.min[axis]-b.box.max[axis]);
		const mid=items.length>>1;
		return {box,children:[group(items.slice(0,mid)),group(items.slice(mid))]};
	}
	return group(members);
}

// A cell is covered only when all four corners lie inside one opaque
// partition. Windows, door reveals and sub-cell gaps stay visible.
export class PartitionDepth {
	private readonly width=96;
	private readonly height=64;
	private readonly depth=new Float64Array(this.width*this.height);
	private readonly blocks=new Float64Array(this.width*this.height/64);
	private readonly clip=new T.Matrix4();
	private readonly localClip=new T.Matrix4();
	private readonly corners=Array.from({length:4},()=>new T.Vector4());
	private readonly polygon=Array.from({length:6},()=>new T.Vector4());
	private populated=false;
	private faces?:readonly Face[];
	private tree?:Region;
	private readonly frustum=new T.Frustum();
	private readonly visible:Face[]=[];
	private readonly pending:Region[]=[];

	update(camera:T.Camera,world:T.Matrix4,faces:readonly Face[]) {
		this.depth.fill(0);
		this.populated=false;
		this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
		this.localClip.multiplyMatrices(this.clip,world);
		const near=camera instanceof T.PerspectiveCamera ? camera.near+.001 : .1;
		if(this.faces!==faces) {this.faces=faces;this.tree=partitionRegions(faces);}
		this.frustum.setFromProjectionMatrix(this.localClip);
		this.visible.length=0;
		this.pending.push(this.tree!);
		while(this.pending.length) {
			const node=this.pending.pop()!;
			if(!this.frustum.intersectsBox(node.box)) continue;
			if(node.faces) this.visible.push(...node.faces);
			else this.pending.push(...node.children!);
		}
		for(const face of this.visible) {
			if(face.closed && !face.closed()) continue;
			let outside=31;
			for(let i=0;i<4;i++) {
				const p=face.corners[i]!;
				const v=this.corners[i]!.set(p.x,p.y,p.z,1).applyMatrix4(this.localClip);
				outside &= (v.x < -v.w ? 1 : 0) | (v.x > v.w ? 2 : 0) | (v.y < -v.w ? 4 : 0) | (v.y > v.w ? 8 : 0) | (v.w <= near ? 16 : 0);
			}
			if(outside) continue;
			let count=0;
			// Clip against a plane beyond the camera near plane before dividing.
			for(let i=0;i<4;i++) {
				const a=this.corners[(i+3)%4]!,b=this.corners[i]!;
				if((a.w>near)!==(b.w>near)) this.polygon[count++]!.lerpVectors(a,b,(near-a.w)/(b.w-a.w));
				if(b.w>near) this.polygon[count++]!.copy(b);
			}
			if(count<3) continue;
			let bottom=this.height,top=0,area=0;
			for(let i=0;i<count;i++) {
				const p=this.polygon[i]!;
				p.x=(p.x/p.w+1)*this.width/2;
				p.y=(p.y/p.w+1)*this.height/2;
				bottom=Math.min(bottom,p.y);top=Math.max(top,p.y);
			}
			for(let i=0;i<count;i++) {
				const a=this.polygon[i]!,b=this.polygon[(i+1)%count]!;
				area+=a.x*b.y-a.y*b.x;
			}
			if(Math.abs(area)<2) continue;
			const sign=Math.sign(area);
			// Reciprocal clip W is affine over a projected planar face. Bound
			// the furthest point of each cell, even for a long oblique wall.
			const a=this.polygon[0]!;
			let dx=0,dy=0,det=0;
			for(let i=1;i+1<count;i++) {
				const b=this.polygon[i]!,c=this.polygon[i+1]!;
				const bx=b.x-a.x,by=b.y-a.y,cx=c.x-a.x,cy=c.y-a.y;
				const cross=bx*cy-by*cx;
				if(Math.abs(cross)<=Math.abs(det)) continue;
				det=cross;
				const bz=1/b.w-1/a.w,cz=1/c.w-1/a.w;
				dx=(bz*cy-cz*by)/det;
				dy=(bx*cz-cx*bz)/det;
			}
			if(Math.abs(det)<1e-7) continue;
			const first=1/a.w-a.x*dx-a.y*dy+Math.min(0,dx)+Math.min(0,dy);
			for(let y=Math.max(0,Math.ceil(bottom));y<Math.min(this.height,Math.floor(top));y++) {
				let left=0,right=this.width-1;
				// Intersect the half planes of every edge, inset by a whole
				// pixel footprint. A row can then be filled as a single span.
				for(let i=0;i<count && left<=right;i++) {
					const a=this.polygon[i]!,b=this.polygon[(i+1)%count]!;
					const nx=(a.y-b.y)*sign,ny=(b.x-a.x)*sign;
					const offset=ny*(y-a.y)-nx*a.x+Math.min(nx,0)+Math.min(ny,0);
					if(nx>0) left=Math.max(left,Math.ceil((1e-7-offset)/nx));
					else if(nx<0) right=Math.min(right,Math.floor((1e-7-offset)/nx));
					else if(offset<1e-7) right=-1;
				}
				if(left>right) continue;
				this.populated=true;
				const row=y*this.width;
				const origin=first+y*dy;
				for(let x=left;x<=right;x++) {
					const index=row+x;
					this.depth[index]=Math.max(this.depth[index]!,origin+x*dx);
				}
			}
		}
		if(this.populated) {
			// Minimum reciprocal depth proves that every cell in the block
			// screens the target. Mixed edge blocks retain their exact test.
			this.blocks.fill(Infinity);
			for(let y=0;y<this.height;y++) {
				const row=y*this.width,blockRow=(y>>3)*(this.width>>3);
				for(let x=0;x<this.width;x+=8) {
					const block=blockRow+(x>>3);
					if(this.blocks[block]===0) continue;
					let minimum=this.blocks[block]!;
					for(let cell=row+x;cell<row+x+8;cell++) minimum=Math.min(minimum,this.depth[cell]!);
					this.blocks[block]=minimum;
				}
			}
		}
	}

	hides(box:T.Box3) {
		if(!this.populated) return false;
		const m=this.clip.elements;
		const x=(box.min.x+box.max.x)/2,y=(box.min.y+box.max.y)/2,z=(box.min.z+box.max.z)/2;
		const dx=box.max.x-x,dy=box.max.y-y,dz=box.max.z-z;
		const w=m[3]*x+m[7]*y+m[11]*z+m[15],dw=Math.abs(m[3])*dx+Math.abs(m[7])*dy+Math.abs(m[11])*dz;
		const near=w-dw,far=w+dw;
		if(near<=.05) return false;
		const cx=m[0]*x+m[4]*y+m[8]*z+m[12],rx=Math.abs(m[0])*dx+Math.abs(m[4])*dy+Math.abs(m[8])*dz;
		const cy=m[1]*x+m[5]*y+m[9]*z+m[13],ry=Math.abs(m[1])*dx+Math.abs(m[5])*dy+Math.abs(m[9])*dz;
		const left=Math.max(0,Math.floor((1+(cx-rx)/(cx<rx?near:far))*this.width/2));
		const right=Math.min(this.width-1,Math.floor((1+(cx+rx)/(cx+rx>0?near:far))*this.width/2));
		const bottom=Math.max(0,Math.floor((1+(cy-ry)/(cy<ry?near:far))*this.height/2));
		const top=Math.min(this.height-1,Math.floor((1+(cy+ry)/(cy+ry>0?near:far))*this.height/2));
		if(left>right || bottom>top) return false;
		const inverseNear=1/(near-.015);
		for(let by=bottom>>3;by<=(top>>3);by++) for(let bx=left>>3;bx<=(right>>3);bx++) {
			if(this.blocks[by*(this.width>>3)+bx]!>inverseNear) continue;
			const column=Math.max(bx*8,left),end=Math.min(bx*8+7,right);
			for(let y=Math.max(by*8,bottom);y<=Math.min(by*8+7,top);y++) {
				const row=y*this.width;
				for(let x=column;x<=end;x++) if(this.depth[row+x]!<=inverseNear) return false;
			}
		}
		return true;
	}
}
