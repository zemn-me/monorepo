import type { Color, Material, Object3D, Ray, Triangle, Vector3 } from 'three';

interface TraceOptions {
	scene:Object3D;
	reflectance?:(part:Object3D,material:Material)=>Color;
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

export function visibleTriangles(options:TraceOptions):Iterable<{tri:Triangle & {colour:Color};ids:number[];instance:number;reflected:boolean;part:Object3D;material:Material}>;
export function transportOpacity(part:Object3D,material:Material):number;
export function transportMaterial(material:Material):{kind:string;ior:number;pitch?:number;relief?:number}|undefined;
export function finishProfile(part:Object3D,material:Material):{kind:string;roughness:number;metalness:number;coat?:number;sheen?:number}|undefined;
export function linearMean(data:ArrayLike<number>,cutoff?:number,srgb?:boolean):number[];
