import type { Color, Material, Object3D, Ray, Triangle, Vector3 } from 'three';

interface TraceOptions {
	scene:Object3D;
	toGrid?:(point:Vector3)=>Vector3;
	exclude?:(object:Object3D)=>unknown;
	excludeMaterial?:(material:Material)=>unknown;
}
export function fixtureTracer(options:TraceOptions): {
	ray:Ray;
	surfaces():Iterable<Triangle & {colour:Color}>;
	blocked:(distanceSquared:number)=>boolean;
	surface:(origin:Vector3,direction:Vector3,range:number)=>{point:Vector3;normal:Vector3;albedo:number}|undefined;
};
