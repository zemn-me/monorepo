import * as T from 'three';
import { soundsLike } from './contact-material.js';

// Keep room reflections at a distance. Only nearby facets need to refract
// a freshly rendered view of the surrounding scene.
export function cutGlass(geometry: T.BufferGeometry, name: string,
	refractive: T.MeshPhysicalMaterial, reflective: T.MeshPhysicalMaterial, distance: number) {
	const near = new T.Mesh(geometry, soundsLike(refractive, 'glass'));
	near.name = name;
	near.userData.cutGlass = true;
	const far = new T.Mesh(geometry, soundsLike(reflective, 'glass'));
	far.visible = false;
	const detail = new T.LOD();
	detail.addLevel(near, 0);
	detail.addLevel(far, distance, 0.10);
	return detail;
}
