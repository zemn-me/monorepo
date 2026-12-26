import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const fruitStoreYaw = -0.74;

// A loading spur serves a ventilated fruit store with a raised masonry sill.
export function fruitStore(garden: T.Group, x: number, y: number, z: number, grain: T.Texture, finish: { boards: T.Texture; slate: T.Texture; wood: T.Texture }) {
	const store = new T.Group();
	store.name = 'Orchard fruit store';
	store.position.set(x, y, z);
	store.rotation.y = fruitStoreYaw;
	garden.add(store);
	const oak = new T.MeshLambertMaterial({color: 0xffffff, map: finish.wood});
	const boards = new T.MeshLambertMaterial({map: finish.boards, vertexColors:true});
	const lining = new T.MeshLambertMaterial({map:finish.wood,color:0x493b28});
	const slate = new T.MeshLambertMaterial({map: finish.slate});
	const brick = new T.MeshLambertMaterial({color: 0x997b67, map: grain});
	function timber(material: T.Material, px: number, py: number, pz: number, w: number, h: number, d: number) {
		const geometry = new T.BoxGeometry(w,h,d);
		if (material === boards || material === slate || material === oak) {
			const points = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv');
			for (let i = 0; i < points.count; i++) {
				const x = points.getX(i), y = points.getY(i), z = points.getZ(i);
				if (material === slate) uv.setXY(i,(z+pz)/3,(x+px)/3);
				else if (material === oak) {
					const along = h >= w && h >= d ? y : w > d ? x : z;
					const across = h >= w && h >= d ? x+z : y;
					uv.setXY(i,along/1.8 + 0.31*Math.sin(px+pz), across/1.8+py*0.68);
				}
				else if (w>h || d>h) {
					const along=w>d ? x+px : z+pz;
					// Vary the cut across the grain while following the course around the return.
					const stripe=0.048+0.091*(Math.abs(Math.round(py*17))%10);
					uv.setXY(i,stripe+y/h*0.052,along*0.56+py*0.47);
				} else uv.setXY(i,(Math.abs(normal.getX(i)) > 0.5 ? z+pz : x+px)/1.6,(y+py)/1.6);
			}
		}
		if (material === boards) {
			const pos=geometry.getAttribute('position'), n=geometry.getAttribute('normal'), colors: number[]=[];
			for (let i=0;i<pos.count;i++) {
				const top=pos.getY(i)>0;
				const outside=pz> -0.10 ? n.getZ(i)>0.9 : Math.abs(n.getX(i))>0.9;
				const weather=0.82+0.12*Math.sin(41.3*py+px*0.6+pz)+0.04*Math.cos(33*py);
				// Damp at the sill stains the lowest courses; the projecting
				// lap cuts skylight from the board immediately underneath.
				const damp = 0.62 + 0.38*T.MathUtils.smoothstep(py + pos.getY(i),0.20,0.69);
				const shade=outside ? weather*damp*(top ? 0.76 : 1) : n.getY(i)<-0.9 ? 0.24 : 0.53;
				colors.push(shade,shade*0.97,shade*0.90);
			}
			geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3));
		}
		const part = new T.Mesh(geometry, material);
		part.position.set(px,py,pz);
		part.castShadow = part.receiveShadow = true;
		store.add(part);
		return part;
	}
	const plinth = timber(brick, 0,-0.13,-1.8,4.72,0.65,3.68);
	// Openings pass through the shell. A door left ajar shows the threshold
	// and jamb; the high shutters regulate ventilation above the fruit racks.
	// Feather-edged boarding overlaps the course below. Cut the courses to
	// the actual opening widths. The lower butt stands proud of the shadow
	// line and both carry through around the return wall.
	function boarding(side: number, left: number, right: number, low: number, high: number) {
		const courses=Math.max(1,Math.round((high-low)/0.205)), pitch=(high-low)/courses;
		for (let j=0;j<courses;j++) {
			const y=low+(j+0.5)*pitch, middle=(left+right)/2, span=right-left;
			const plank = side ? timber(boards,side*2.275,y,middle,0.071,pitch+0.013,span) :
				timber(boards,middle,y,-0.021,span,pitch+0.013,0.071);
			if (side) plank.rotation.z=side*0.093;
			else plank.rotation.x=-0.093;
		}
	}
	for (const side of [-1,1]) {
		const wall = side*2.27;
		boarding(side,-3.59,-0.01,0.19,0.99);
		boarding(side,-3.59,-0.01,1.74,2.34);
		for (const [a,b] of [[-3.59,-3.09],[-2.05,-1.65],[-0.61,-0.01]] as const)
			boarding(side,a,b,0.99,1.74);
		for (const centre of [-1.13,-2.57]) {
			timber(oak,wall,1.00,centre,0.24,0.08,1.10);
			for (const end of [-0.53,0.53]) timber(oak,wall,1.36,centre+end,0.19,0.75,0.065);
			for (let i=0;i<3;i++) timber(oak,wall-side*0.065,1.12+i*0.23,centre,0.11,0.087,1.04).rotation.z=side*0.55;
		}
	}
	timber(lining,0,1.26,-3.54,4.63,2.14,0.12);
	const bargeboard = new T.MeshLambertMaterial({color: 0xdfd3bb, map: finish.wood});
	for (const side of [-1,1]) {
		const spans=[[0.55,1.04,0.19,2.34],[1.04,1.84,0.19,1.29],[1.04,1.84,1.96,2.34],[1.84,2.31,0.19,2.34]] as const;
		for (const [a,b,low,high] of spans)
			boarding(0,Math.min(side*a,side*b),Math.max(side*a,side*b),low,high);
		timber(oak,side*2.29,1.24,0.035,0.095,2.15,0.105);
	}
	boarding(0,-0.55,0.55,2.18,2.34);
	for (let i=0;i<28;i++) {
		const px=(i-13.5)*0.165, rise=(2.31-Math.abs(px))*0.51;
		timber(boards,px,2.34+rise/2,-0.06,0.161,rise+0.016,0.08);
	}
	timber(oak,0,2.34,0.026,4.65,0.085,0.088);
	const door = new T.Group();
	door.position.set(-0.53,0.19,0);
	door.rotation.y = -0.86;
	store.add(door);
	for (let i=0;i<6;i++) {
		const board = timber(oak,0.088+i*0.175,0.98,0,0.171,1.96,0.044);
		door.add(board);
	}
	// Strap hinges transfer the door weight into its jamb. Outer ledges
	// and a diagonal brace are visible when it stands open to the yard.
	const hardware = new T.MeshLambertMaterial({color:0x474741});
	for (const py of [0.32,1.71]) door.add(timber(hardware,0.29,py,0.057,0.57,0.035,0.012));
	const brace = timber(oak,0.54,0.98,0.049,0.088,1.66,0.055);
	brace.rotation.z = -0.51;
	door.add(brace);
	for (const py of [0.28,1.67]) door.add(timber(boards,0.52,py,0.045,1.01,0.085,0.06));
	const floor = timber(oak,0,0.21,-1.61,4.42,0.055,3.22);
	for (const px of [-1.44,1.44]) {
		timber(oak,px,1.28,0.035,0.85,0.09,0.17);
		for (const side of [-1,1]) {
			timber(oak,px+side*0.40,1.62,0.068,0.064,0.66,0.10);
		}
		timber(oak,px,1.95,0.08,0.92,0.077,0.14);
		for (const side of [-1,1]) timber(lining,px+side*0.38,1.62,-0.095,0.043,0.61,0.27);
		timber(lining,px,1.92,-0.10,0.79,0.065,0.28);
		for (let i=0;i<3;i++) timber(oak,px,1.38+i*0.20,-0.068,0.74,0.089,0.17).rotation.x=0.63;
	}
	// Air moves between slatted bins and out through the opposing side vents.
	for (const z of [-1.05,-2.6]) {
		for (const y of [0.46,0.84]) {
			timber(oak,-1.64,y,z,0.82,0.055,1.12);
			for (const side of [-1,1]) for (const rail of [0.08,0.20])
				timber(oak,-1.64+side*0.40,y+rail,z,0.031,0.083,1.12);
		}
	}
	const sill=timber(brick,0,0.07,0.21,1.36,0.22,0.49);
	for (const px of [-0.57,0.57]) timber(oak,px,1.18,0.016,0.08,2.0,0.087);
	timber(oak,0,2.20,0.016,1.22,0.10,0.087);
	for (const side of [-1,1]) {
		timber(bargeboard,side*1.28,2.79,0.17,2.90,0.11,0.07).rotation.z=-side*Math.atan(0.51);
		timber(slate,side*1.28,2.86,-1.82,2.9,0.12,4.05).rotation.z=-side*Math.atan(0.51);
	}
	// A lean-to covers the sorting bench and its empty picking trays. The
	// posts stand on independent brick shoes above the damp soil.
	for (const pz of [-3.38,-0.35]) {
		timber(brick,-3.74,0.14,pz,0.24,0.36,0.24);
		timber(oak,-3.74,1.06,pz,0.12,1.67,0.12);
		timber(oak,-3.58,1.71,pz,0.10,0.52,0.10).rotation.z=-0.72;
		timber(oak,-3.04,2.05,pz,1.72,0.13,0.11).rotation.z=0.31;
	}
	timber(oak,-3.74,1.90,-1.86,0.13,0.14,3.25);
	timber(slate,-3.06,2.13,-1.88,1.94,0.065,3.56).rotation.z=0.31;
	timber(oak,-2.96,0.85,-2.22,0.74,0.10,1.68);
	for (const px of [-3.24,-2.68]) for(const pz of [-2.92,-1.52])
		timber(oak,px,0.42,pz,0.075,0.84,0.075);
	for (const layer of [0,1]) {
		const level=0.93+0.19*layer;
		for (const side of [-1,1]) {
			timber(oak,-2.96+0.27*side,level+0.07,-2.28,0.032,0.14,0.66);
			timber(oak,-2.96,level+0.07,-2.28+0.32*side,0.52,0.14,0.034);
		}
	}
	const metal=new T.MeshLambertMaterial({color:0x55564e});
	const pipe = new T.Mesh(new T.CylinderGeometry(0.045,0.045,1.47,12),metal);
	pipe.position.set(-3.82,1.10,-0.37);
	store.add(pipe);
	const butt= new T.Mesh(new T.LatheGeometry([[0.26,0],[0.32,0.38],[0.29,0.78]]
		.map(([r,h])=>new T.Vector2(r,h)),28), oak);
	butt.position.set(-3.85,0,-0.38); store.add(butt);
	for(const level of [0.12,0.59]) {
		const hoop=new T.Mesh(new T.CylinderGeometry(0.304,0.304,0.038,28,1,true),metal);
		hoop.position.set(-3.85,level,-0.38); store.add(hoop);
	}
	// These fitted boards have unique grain coordinates but move together.
	// Submit one mesh per finish, keeping the hinged leaf in its own frame.
	// Keep the horizontal deck and sill outlines in store coordinates before
	// batching bakes each board's transform into its shared render mesh.
	const floorBounds = [floor,plinth,sill].map(part=>{
		part.geometry.computeBoundingBox();
		part.updateMatrix();
		return part.geometry.boundingBox!.clone().applyMatrix4(part.matrix);
	});
	for (const frame of [store, door]) {
		const cutLists = new Map<T.Material, T.BufferGeometry[]>();
		for (const part of [...frame.children]) {
			if (!(part instanceof T.Mesh) || !(part.geometry instanceof T.BoxGeometry)) continue;
			part.updateMatrix();
			const cuts = cutLists.get(part.material) ?? [];
			cuts.push(part.geometry.applyMatrix4(part.matrix));
			cutLists.set(part.material, cuts);
			frame.remove(part);
		}
		for (const [finish, cuts] of cutLists) {
			const boards = new T.Mesh(mergeGeometries(cuts), finish);
			boards.castShadow = boards.receiveShadow = true;
			frame.add(boards);
			for (const cut of cuts) cut.dispose();
		}
	}
	const site = new T.Vector3();
	const containsXZ=(bounds:T.Box3) => site.x>=bounds.min.x && site.x<=bounds.max.x
		&& site.z>=bounds.min.z && site.z<=bounds.max.z;
	function surfaceAt(x:number,z:number) {
		store.worldToLocal(site.set(x,y,z));
		for(const [index,bounds] of floorBounds.entries()) {
			if(containsXZ(bounds))
				return {height:store.matrixWorld.elements[13]+bounds.max.y, material:index===0 ? 'wood' as const : 'stone' as const};
		}
	}
	// The floor, raised plinth and sill are horizontal rectangles in the
	// rotated store. Intersect their actual top elevations on selection only.
	const plane=new T.Plane(new T.Vector3(0,1,0));
	const groundTarget=new T.Object3D();
	groundTarget.raycast=(ray,hits)=>{
		if(ray.ray.direction.y>=0) return;
		for(const bounds of floorBounds) {
			plane.constant=-(store.matrixWorld.elements[13]+bounds.max.y);
			if(!ray.ray.intersectPlane(plane,site)) continue;
			const distance=site.distanceTo(ray.ray.origin);
			if(distance<ray.near || distance>ray.far) continue;
			store.worldToLocal(site);
			if(containsXZ(bounds))
				hits.push({distance,point:ray.ray.at(distance,new T.Vector3()),object:groundTarget});
		}
	};
	return {surfaceAt,groundTarget};
}
