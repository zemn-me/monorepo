import * as T from 'three';

// A cell is covered only when all four corners lie inside one opaque
// partition. Windows, door reveals and sub-cell gaps stay visible.
export class PartitionDepth {
	private readonly width=48;
	private readonly height=32;
	private readonly depth=new Float64Array(this.width*this.height);
	private readonly clip=new T.Matrix4();
	private readonly localClip=new T.Matrix4();
	private readonly corners=Array.from({length:4},()=>new T.Vector4());
	private readonly polygon=Array.from({length:6},()=>new T.Vector4());
	private populated=false;

	update(camera:T.Camera,world:T.Matrix4,faces:readonly {corners:T.Vector3[];closed?:()=>boolean}[]) {
		this.depth.fill(Infinity);
		this.populated=false;
		this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
		this.localClip.multiplyMatrices(this.clip,world);
		for(const face of faces) {
			if(face.closed && !face.closed()) continue;
			for(let i=0;i<4;i++) {
				const p=face.corners[i]!;
				this.corners[i]!.set(p.x,p.y,p.z,1).applyMatrix4(this.localClip);
			}
			let count=0;
			// Clip against a plane beyond the camera near plane before dividing.
			const near=camera instanceof T.PerspectiveCamera ? camera.near+.001 : .1;
			for(let i=0;i<4;i++) {
				const a=this.corners[(i+3)%4]!,b=this.corners[i]!;
				if((a.w>near)!==(b.w>near)) this.polygon[count++]!.lerpVectors(a,b,(near-a.w)/(b.w-a.w));
				if(b.w>near) this.polygon[count++]!.copy(b);
			}
			if(count<3) continue;
			let bottom=this.height,top=0,far=0,area=0;
			for(let i=0;i<count;i++) {
				const p=this.polygon[i]!;
				far=Math.max(far,p.w);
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
				for(let x=left;x<=right;x++) {
					const index=y*this.width+x;
					this.depth[index]=Math.min(this.depth[index]!,far);
					this.populated=true;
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
		for(let row=bottom;row<=top;row++)
			for(let col=left;col<=right;col++)
				if(this.depth[row*this.width+col]!+.015>=near) return false;
		return true;
	}
}
