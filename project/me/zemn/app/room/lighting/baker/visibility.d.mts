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
type VisibilityInput = TraceOptions | {tracer:ReturnType<typeof fixtureTracer>};
export function bakeFixtureVisibility(options:VisibilityInput & {
	grid:{columns:number;levels:number;rows:number;west:number;bottom:number;south:number;scale:number};
	sources:number[][];
	bits?:number[];
	spans?:number[][];
}):Buffer;
