import * as T from 'three';

type Axis = 'x'|'y'|'z';
interface Panel {
	box:T.Box3;
	axis:Axis;
	u:Axis;
	v:Axis;
	closed?:()=>boolean;
}
interface Node {
	box:T.Box3;
	panels?:Panel[];
	left?:Node;
	right?:Node;
}

function tree(panels:Panel[]):Node {
	const box=new T.Box3();
	for(const panel of panels) box.union(panel.box);
	if(panels.length<=8) return {box,panels};
	const size=box.getSize(new T.Vector3());
	const axis=size.x>size.y && size.x>size.z ? 'x' : size.y>size.z ? 'y' : 'z';
	panels.sort((a,b)=>a.box.min[axis]+a.box.max[axis]-b.box.min[axis]-b.box.max[axis]);
	const middle=panels.length>>1;
	return {box,left:tree(panels.slice(0,middle)),right:tree(panels.slice(middle))};
}

// Any rectangle that hides a box must intersect the segment to its centre.
// Search that segment in the static building, then test the full silhouette.
export function panelVisibility(faces:readonly {corners:T.Vector3[];closed?:()=>boolean}[]){
	const panels:Panel[]=[];
	for(const face of faces) {
		const box=new T.Box3().setFromPoints(face.corners);
		const axis=(['x','y','z'] as const).find(a=>box.max[a]-box.min[a]<1e-6);
		if(!axis || face.closed) continue;
		const u=axis==='x' ? 'y' : 'x',v=axis==='z' ? 'y' : 'z';
		// Inscribe the rectangle. A skew or bevel must not fill a corner.
		if(face.corners.some(p=>Math.min(p[u]-box.min[u],box.max[u]-p[u])>1e-6 ||
			Math.min(p[v]-box.min[v],box.max[v]-p[v])>1e-6)) continue;
		panels.push({axis,u,v,box,closed:face.closed});
	}
	const root=tree(panels);
	const centre=new T.Vector3(),inverse=new T.Vector3();
	// Intersect the finite centre segment directly in parameter space.
	// The reciprocal is shared by every node visited for this query.
	function intersects(box:T.Box3) {
		let lo=0,hi=1;
		const {min,max}=box;
		if(Number.isFinite(inverse.x)) {
			const a=(min.x-cellCentre.x)*inverse.x,b=(max.x-cellCentre.x)*inverse.x;
			lo=Math.max(lo,Math.min(a,b));
			hi=Math.min(hi,Math.max(a,b));
			if(hi<lo) return false;
		} else if(cellCentre.x<min.x || cellCentre.x>max.x) return false;
		if(Number.isFinite(inverse.y)) {
			const a=(min.y-cellCentre.y)*inverse.y,b=(max.y-cellCentre.y)*inverse.y;
			lo=Math.max(lo,Math.min(a,b));
			hi=Math.min(hi,Math.max(a,b));
			if(hi<lo) return false;
		} else if(cellCentre.y<min.y || cellCentre.y>max.y) return false;
		if(Number.isFinite(inverse.z)) {
			const a=(min.z-cellCentre.z)*inverse.z,b=(max.z-cellCentre.z)*inverse.z;
			lo=Math.max(lo,Math.min(a,b));
			hi=Math.min(hi,Math.max(a,b));
			if(hi<lo) return false;
		} else if(cellCentre.z<min.z || cellCentre.z>max.z) return false;
		return true;
	}
	const cellCentre=new T.Vector3();
	function covers(a:Axis,eye:T.Box3,b:T.Box3,panel:T.Box3,lo:number,hi:number) {
		const lower=b.min[a]-eye.min[a],upper=b.max[a]-eye.max[a];
		return eye.min[a]+lower*(lower<0 ? hi:lo)>=panel.min[a]+.0005 &&
			eye.max[a]+upper*(upper>0 ? hi:lo)<=panel.max[a]-.0005;
	}
	function hidden(node:Node,eye:T.Box3,b:T.Box3):boolean {
		if(!intersects(node.box)) return false;
		if(!node.panels) return hidden(node.left!,eye,b) || hidden(node.right!,eye,b);
		for(const {axis,u,v,box,closed} of node.panels) {
			const wall=box.min[axis],positive=eye.max[axis]<wall-.015;
			if(positive ? b.min[axis]<=wall+.015 : eye.min[axis]<=wall+.015 || b.max[axis]>=wall-.015) continue;
			const nearEye=positive ? eye.max[axis] : eye.min[axis],farEye=positive ? eye.min[axis] : eye.max[axis];
			const farTarget=positive ? b.max[axis] : b.min[axis],nearTarget=positive ? b.min[axis] : b.max[axis];
			const lo=(wall-nearEye)/(farTarget-nearEye),hi=(wall-farEye)/(nearTarget-farEye);
			if(covers(u,eye,b,box,lo,hi) && covers(v,eye,b,box,lo,hi) && (!closed || closed())) return true;
		}
		return false;
	}
	return (eye:T.Box3,b:T.Box3)=>{
		eye.getCenter(cellCentre);
		b.getCenter(centre);
		inverse.set(1/(centre.x-cellCentre.x),1/(centre.y-cellCentre.y),1/(centre.z-cellCentre.z));
		return hidden(root,eye,b);
	};
}
