import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { bakeLampDepth } from './lamp-depth.js';
import { lampRange } from '../../client/baked-local-lights.js';
import { buildStudyFittings } from '../../client/study-fittings.js';
import { gallerySubjects } from '../../client/seasonal-gallery.js';
import * as T from 'three';
import { fixtureTracer } from '../baker/visibility.mjs';
import { buildArchitecture } from '../../client/architecture.js';
import { createSceneWorkshop } from '../../client/scene-workshop.js';

const scene=new T.Scene();
const texture=new T.Texture();
const surfaceTexture=new T.CanvasTexture<HTMLCanvasElement>();
const workshop=createSceneWorkshop(scene,texture,texture,texture);
workshop.surface=(width,height)=>({width,height,texture:surfaceTexture,redraw(){}});
buildArchitecture(workshop,texture,[]);
workshop.finishStaticMeshes();
const fittings=new T.Scene(),hearthScene=new T.Scene();
function modellingWorkshop(root:T.Scene) {
	const w=createSceneWorkshop(root,texture,texture,texture);
	w.surface=workshop.surface;
	return w;
}
const lamps=modellingWorkshop(fittings);
const prints=new Map<string,T.Texture<HTMLImageElement>>();
for(const path of process.argv.slice(2)){
	const bytes=readFileSync(path);
	const {width,height}=await sharp(bytes).metadata();
	const digest=createHash('sha256').update(bytes).digest('hex');
	prints.set(digest,new T.Texture({width,height} as HTMLImageElement));
}
const gallery=gallerySubjects().map(hero=>{
	const image=prints.get(hero.poster.src.split('/').pop()!.split('.')[0]!);
	if(!image) throw Error('Missing gallery image dimensions for '+hero.caption);
	return {caption:hero.caption,date:hero.date,texture:image};
});
const hearth=modellingWorkshop(hearthScene);
const {hearth:fireplace}=buildStudyFittings(hearth,[],gallery,null,lamps);
// The summer front hangs shut only while the fire is out.
fireplace.advance(true,1,{draw:0,heat:0,leanX:0,leanZ:0});
hearth.finishStaticMeshes();
const emitters:T.Vector3[]=[];
function collect(light:T.Object3D) {
	if(!(light instanceof T.PointLight || light instanceof T.SpotLight)) return;
	const p=light.getWorldPosition(new T.Vector3());
	if(!emitters.some(source=>source.distanceToSquared(p)<1e-8)) emitters.push(p);
}
fittings.traverse(collect);
hearthScene.traverse(collect);
scene.add(hearthScene);
const lampTracer=fixtureTracer({scene,exclude:part=>part.userData.emitsLight || part.userData.operate,
	excludeMaterial:material=>material.userData.leadedPane || (material instanceof T.MeshStandardMaterial && material.emissiveMap)});
const metadata=[];
for(const source of emitters){
	metadata.push(...source.toArray().map(v=>Math.round(v*1000)),0);
	const origin=source;
	process.stdout.write(bakeLampDepth(direction=>{
		const hit=lampTracer.surface(origin,direction,lampRange);
		return hit ? origin.distanceTo(hit.point) : lampRange;
	}));
}
process.stdout.write(Buffer.from(new Int32Array([...metadata,emitters.length]).buffer));
