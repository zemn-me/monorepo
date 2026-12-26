import { PartitionDepth } from './partition-depth.js';
import * as T from 'three';
import { shell } from './room-dimensions.js';
import { bath, firstFloor, groundFloor, houseOrigin, studyDepth, studyDoor, studySite, studyWidth, washroomPlans, roomAt, storey } from './country-house-plan.js';

interface PartitionFace {
	rooms?: readonly string[];
	floor?: number;
	corners: T.Vector3[];
	closed?: () => boolean;
}

// Bounds are in the local coordinates of the architectural shell. Only
// apply the table while both the eye and the entire receiver lie inside.
const roomVolumes=[groundFloor,firstFloor].flatMap((plan,level)=>plan.rooms.map(([name,w,s,e,n])=>({
	name,level,
	eye:new T.Box3(new T.Vector3(-e+.12,level*storey+.35,s+.12),new T.Vector3(-w-.12,level*storey+2.25,n-.12)),
	target:new T.Box3(new T.Vector3(-e,level*storey,s),new T.Vector3(-w,(level+1)*storey,n)),
})));
export interface RoomVisibility {
	hidden: number[][];
	occluders: number[][];
}
const volumeByRoom=new Map(roomVolumes.map((v,i)=>[v.level+'/'+v.name,i]));
function corners(box:T.Box3) {
	const result:T.Vector3[]=[];
	for(const x of [box.min.x,box.max.x]) for(const y of [box.min.y,box.max.y]) for(const z of [box.min.z,box.max.z])
		result.push(new T.Vector3(x,y,z));
	return result;
}

// Keep the central plane slightly inside the plaster. A reveal, an open screen
// or a gap between two wall boards must never count as an opaque surface.
export class ChamberPartitions {
	private readonly faces: PartitionFace[]=[];
	wall(rooms:readonly string[],floor:number,vertical:boolean,line:number,from:number,to:number,base:number,top:number,closed?:()=>boolean) {
		const point=(along:number,y:number)=>new T.Vector3(vertical ? -line : -along,y,vertical ? along : line);
		const low=from+0.004,high=to-0.004;
		if(high<=low) return;
		this.faces.push({rooms,floor,closed,corners:[point(low,base+0.004),point(high,base+0.004),
			point(high,top-0.004),point(low,top-0.004)]});
	}

	// Use the physical footprint, excluding collision tolerances and stair voids.
	deck(west:number,south:number,east:number,north:number,height:number) {
		this.faces.push({corners:[
			new T.Vector3(-west,height,south),new T.Vector3(-east,height,south),
			new T.Vector3(-east,height,north),new T.Vector3(-west,height,north),
		]});
	}

	// Pressure loss in dB along the direct ray. Apertures are gaps in these
	// same partition faces, and a door's live predicate follows its latch.
	acousticLoss(studyDoorClosed?:()=>boolean) {
		// These fittings live in separate scene groups, outside the visibility bake.
		const fittings=new ChamberPartitions();
		fittings.deck(0,0,studyWidth,studyDepth,storey+shell.ceiling);
		if(studyDoorClosed) fittings.wall([],1,false,studyDepth,studyDoor-.46,studyDoor+.46,storey,storey+2.13,studyDoorClosed);
		const base=washroomPlans.bathroom.floorHeight,top=base+washroomPlans.bathroom.height;
		fittings.deck(bath.west,bath.south,bath.east,bath.north,base);
		for(const x of [bath.west,bath.east]) fittings.wall([],2,true,x,bath.south,bath.north,base,top);
		fittings.wall([],2,false,bath.north,bath.west,bath.east,base,top);
		const barriers=[...this.faces,...fittings.faces].map(face=>{
			const bounds=new T.Box3().setFromPoints(face.corners);
			const axis:'x'|'y'|'z'=bounds.min.x===bounds.max.x ? 'x' : bounds.min.y===bounds.max.y ? 'y' : 'z';
			return {bounds,axis,value:bounds.min[axis],closed:face.closed};
		});
		const a=new T.Vector3(),b=new T.Vector3(),hit=new T.Vector3();
		return (source:{x:number;y:number;z:number},ear:typeof source)=>{
			for(const [out,p] of [[a,source],[b,ear]] as const)
				out.set(p.x-studySite.z+houseOrigin.z,p.y+storey,p.z+studySite.x-houseOrigin.x);
			let db=0;
			for(const {bounds,axis,value,closed} of barriers) {
				const t=(value-a[axis])/(b[axis]-a[axis]);
				if(!(t>0 && t<1) || (closed && !closed())) continue;
				hit.lerpVectors(a,b,t);
				hit[axis]=value;
				if(bounds.containsPoint(hit)) db+=closed ? 11 : axis==='y' ? 20 : 16;
				if(db>=48) return 48;
			}
			return db;
		};
	}

	visibility?:RoomVisibility;

	// A rectangle screens two convex boxes if it cuts every corner-to-corner
	// segment in its interior. The intersection of their convex hull with
	// the wall plane is the convex hull of those crossings.
	bakeVisibility():RoomVisibility {
		const barriers=this.faces.filter(face=>!face.closed).map(face=>({
			plane:new T.Plane().setFromCoplanarPoints(face.corners[0]!,face.corners[1]!,face.corners[2]!),
			bounds:new T.Box3().setFromPoints(face.corners).expandByScalar(1e-8),
		}));
		const targets=roomVolumes.map(volume=>corners(volume.target));
		const crossing=new T.Vector3();
		const hidden=roomVolumes.map(volume=>{
			const eyes=corners(volume.eye);
			return targets.flatMap((points,i)=>barriers.some(({plane,bounds})=>eyes.every(eye=>{
				const a=plane.distanceToPoint(eye);
				return points.every(point=>{
					const b=plane.distanceToPoint(point);
					return a*b < 0 && bounds.containsPoint(crossing.lerpVectors(eye,point,a/(a-b)));
				});
			})) ? [i] : []);
		});
		const occluders=roomVolumes.map(({level,name,target})=>this.faces.flatMap((face,index)=>{
			if(face.rooms) return face.floor===level && face.rooms.includes(name) ? [index] : [];
			const [sw,,ne]=face.corners;
			return sw!.x>=target.min.x && ne!.x<=target.max.x && sw!.z<=target.max.z && ne!.z>=target.min.z ? [index] : [];
		}));
		return {hidden,occluders};
	}

	forViewer(fabric:T.Object3D) {
		const visibility=this.visibility;
		const depth=new PartitionDepth();
		const faces=this.faces;
		const inverse=new T.Matrix4(),eye=new T.Vector3(),cameraLocal=new T.Vector3();
		const cones=this.faces.map(face=>({face,corners:face.corners.map(()=>new T.Vector3()),
			planes:Array.from({length:5},()=>new T.Plane())}));
		const roomCones=visibility?.occluders.map(indices=>indices.map(i=>cones[i]!));
		const active:typeof cones=[];
		const centre=new T.Vector3();
		const boxes=new WeakMap<T.Mesh,{matrix:T.Matrix4,local:T.Box3,world:T.Box3}>();
		let room:string|undefined;
		const hidden=new Map<string,T.Box3[]>();
		const localBounds=new T.Box3();
		let previousVolume=-2;
		return {
			update(camera:T.Camera) {
				active.length=0;
				eye.setFromMatrixPosition(camera.matrixWorld);
				cameraLocal.copy(eye).applyMatrix4(inverse.copy(fabric.matrixWorld).invert());
				const floor=Math.floor(cameraLocal.y/storey);
				const plan=floor===0 ? groundFloor : floor===1 ? firstFloor : undefined;
				room=plan && roomAt(plan,-cameraLocal.x,cameraLocal.z);
				const index=room ? volumeByRoom.get(floor+'/'+room) : undefined;
				const volume=visibility && index!==undefined && roomVolumes[index]!.eye.containsPoint(cameraLocal) ? index : -1;
				if(volume!==previousVolume) {
					hidden.clear();
					for(const index of visibility?.hidden[volume] ?? []) {
						const target=roomVolumes[index]!;
						const boxes=hidden.get(target.name) ?? [];
						boxes.push(target.target);
						hidden.set(target.name,boxes);
					}
					previousVolume=volume;
				}
				if(!room) return;
				depth.update(camera,fabric.matrixWorld,faces);
				for(const cone of (index!==undefined && roomCones ? roomCones[index]! : cones)) {
					const {face,corners,planes}=cone;
					if(face.closed && !face.closed()) continue;
					if(face.rooms) {
						if(face.floor!==floor || !face.rooms.includes(room)) continue;
					} else {
						const [sw,,ne]=face.corners;
						if(cameraLocal.x>sw!.x || cameraLocal.x<ne!.x ||
							cameraLocal.z<sw!.z || cameraLocal.z>ne!.z) continue;
					}
					centre.set(0,0,0);
					for(const [i,p] of corners.entries()) centre.add(p.copy(face.corners[i]!).applyMatrix4(fabric.matrixWorld));
					centre.multiplyScalar(0.25);
					const wall=planes[4]!.setFromCoplanarPoints(corners[0]!,corners[1]!,corners[2]!);
					const distance=wall.distanceToPoint(eye);
					if(Math.abs(distance)<0.1) continue;
					if(distance>0) wall.negate();
					for(let i=0;i<4;i++) {
						const edge=planes[i]!.setFromCoplanarPoints(eye,corners[i]!,corners[(i+1)%4]!);
						if(edge.distanceToPoint(centre)<0) edge.negate();
					}
					active.push(cone);
				}
			},
			admits(mesh:T.Mesh,owner:string|undefined) {
				if(!room || !mesh.frustumCulled ||
					mesh instanceof T.SkinnedMesh || mesh instanceof T.BatchedMesh || mesh.morphTargetInfluences) return true;
				const source=mesh instanceof T.InstancedMesh ? mesh : mesh.geometry;
				if(!source.boundingBox) source.computeBoundingBox();
				const local=source.boundingBox;
				if(!local) return true;
				let box=boxes.get(mesh);
				if(!box) {
					box={matrix:mesh.matrixWorld.clone(),local:local.clone(),world:local.clone().applyMatrix4(mesh.matrixWorld)};
					boxes.set(mesh,box);
				} else if(!box.matrix.equals(mesh.matrixWorld) || !box.local.equals(local)) {
					box.matrix.copy(mesh.matrixWorld);box.local.copy(local);box.world.copy(local).applyMatrix4(mesh.matrixWorld);
				}
				if(depth.hides(box.world)) return false;
				if(owner===room) return true;
				const blocked=owner && hidden.get(owner);
				if(blocked) {
					localBounds.copy(box.world).applyMatrix4(inverse);
					if(blocked.some(volume=>volume.containsBox(localBounds))) return false;
				}
				const {min,max}=box.world;
				for(const {planes} of active) {
					// A convex box is hidden only if even its least-covered
					// corner is behind the wall and inside every edge plane.
					let hidden=true;
					for(const plane of planes) {
						const {x,y,z}=plane.normal;
						if(x*(x>=0 ? min.x:max.x)+y*(y>=0 ? min.y:max.y)+z*(z>=0 ? min.z:max.z)+plane.constant<=0.015) {
							hidden=false;
							break;
						}
					}
					if(hidden) return false;
				}
				return true;
			},
		};
	}
}
