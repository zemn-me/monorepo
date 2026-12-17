// Summer dairy turnout in the western pasture. The cattle stay clear of the mowing field.
import * as T from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

type GrazingModel = Pick<GLTF,'scene'|'animations'>;

// The mixer advances at 25 Hz. Between poses, both the colour and shadow
// passes can reuse the last bone texture, including in reduced-motion mode.
// World matrices also catch movement of the pasture or an animal's parents.
class GrazingSkeleton extends T.Skeleton {
	private lastPose?: T.Matrix4[];

	override update() {
		const previous = this.lastPose;
		if (previous?.every((matrix, i) => matrix.equals(this.bones[i]!.matrixWorld))) return;
		super.update();
		if (previous) this.bones.forEach((bone, i) => previous[i]!.copy(bone.matrixWorld));
		else this.lastPose = this.bones.map(bone => bone.matrixWorld.clone());
	}
}

export function grazingHerd(garden:T.Group, models:readonly [GrazingModel,GrazingModel], ground:(x:number,z:number)=>number,
	reducedMotion: Pick<MediaQueryList,'matches'> | undefined = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')) {
	const [near,far]=models;
	const herd=new T.Group();
	herd.name='Dairy cattle in the west pasture';
	garden.add(herd);
	function skin(root:T.Object3D) {
		return root.getObjectByProperty('isSkinnedMesh',true) as T.SkinnedMesh<T.BufferGeometry,T.MeshStandardMaterial>;
	}
	const coarse=skin(far.scene);
	const finishes=models.map(model=>{
		const original=skin(model.scene).material;
		const finish=new T.MeshLambertMaterial({color:original.color,map:original.map,side:original.side});
		original.dispose();
		return finish;
	});
	const mixers:T.AnimationMixer[]=[];
	const shadowPoints:number[]=[],shadowColours:number[]=[],shadowIndices:number[]=[];
	const sites=[
		[58.3,1.2,1.31,0.99,'graze',0.9],
		[55.8,7.2,-0.69,1.03,'graze',3.4],
		[55.5,13.1,2.15,0.96,'idle',4.3],
		[45.2,14.1,-2.55,1.02,'graze',2.2],
	] as const;
	for(const [x,z,yaw,size,clip,phase] of sites) {
		const animal=clone(near.scene);
		const detail=skin(animal);
		const distant=coarse.clone(false);
		// Both published LODs have the same joints and different quantized
		// vertex ranges. Reuse the live bones with the far mesh's own inverse binds.
		const {bones, boneInverses} = detail.skeleton;
		detail.skeleton = new GrazingSkeleton(bones, boneInverses);
		distant.bind(new GrazingSkeleton(bones,coarse.skeleton.boneInverses),coarse.bindMatrix);
		const lod=new T.LOD();
		detail.parent!.add(lod);
		for(const [i,mesh] of [detail,distant].entries()) {
			const surface=mesh as T.SkinnedMesh<T.BufferGeometry,T.Material>;
			surface.material=finishes[i]!;
			surface.receiveShadow=true;
			// Three caches the first posed sphere; grazing can move beyond it.
			surface.frustumCulled=false;
			lod.addLevel(mesh,i===0 ? 0 : 26,0.10);
		}
		const mixer=new T.AnimationMixer(animal);
		const action=mixer.clipAction(T.AnimationClip.findByName(near.animations,clip)!);
		action.time=phase;
		action.timeScale=0.91+phase*0.037;
		action.play();
		mixer.update(0);
		mixers.push(mixer);

		const sn=Math.sin(yaw),cs=Math.cos(yaw);
		// The native hoof soles are level at Y=0. Sample the actual stance
		// across the two hooves and between the fore and hind feet.
		const at=(across:number,along:number)=>ground(x+size*(cs*across+sn*along),z+size*(-sn*across+cs*along));
		const slopeR=(at(0.21,0)-at(-0.21,0))/(0.42*size);
		const slopeF=(at(0,0.76)-at(0,-0.63))/(1.39*size);
		const right=new T.Vector3(cs,slopeR,-sn);
		const forward=new T.Vector3(sn,slopeF,cs).normalize();
		const up=new T.Vector3().crossVectors(forward,right).normalize();
		right.crossVectors(up,forward).normalize();
		animal.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(right,up,forward));
		animal.scale.setScalar(size);
		animal.position.set(x,ground(x,z),z);
		herd.add(animal);

		// Soft occlusion from the belly and legs, draped on the same pasture
		// as the feet. The study's directional shadow map stops at the orchard.
		const start=shadowPoints.length/3;
		shadowPoints.push(x,ground(x,z)+0.009,z);
		shadowColours.push(1,1,1,0.24);
		for(const radius of [0.62,1]) for(let i=0;i<16;i++) {
			const a=i*Math.PI/8,across=0.65*radius*Math.cos(a),along=1.25*radius*Math.sin(a);
			const xx=x+size*(cs*across+sn*along),zz=z+size*(-sn*across+cs*along);
			shadowPoints.push(xx,ground(xx,zz)+0.009,zz);
			shadowColours.push(1,1,1,radius===1 ? 0 : 0.16);
		}
		for(let i=0;i<16;i++) {
			const a=start+1+i,b=start+1+(i+1)%16;
			shadowIndices.push(start,b,a,a,b,b+16,a,b+16,a+16);
		}
	}
	const contact=new T.BufferGeometry();
	contact.setAttribute('position',new T.Float32BufferAttribute(shadowPoints,3));
	contact.setAttribute('color',new T.Float32BufferAttribute(shadowColours,4));
	contact.setIndex(shadowIndices);
	const shade=new T.Mesh(contact,new T.MeshBasicMaterial({color:0x231f17,vertexColors:true,transparent:true,depthWrite:false}));
	herd.add(shade);
	let last=-Infinity;
	return {
		turnOut(visible:boolean) {herd.visible=visible;},
		advance(now:number) {
			if (!herd.visible || reducedMotion?.matches) { last = -Infinity; return; }
			if (now-last<40) return;
			const seconds=Number.isFinite(last) ? Math.min(0.12,(now-last)/1000) : 0;
			last=now;
			for(const mixer of mixers) mixer.update(seconds);
		},
	};
}
