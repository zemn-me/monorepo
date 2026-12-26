import { studyYaw, toStudy } from './country-house-plan.js';
// Weaver fig. 50 compass: north points about 11° east of the entrance
// axis. The valley survey uses west and north, the library uses the
// entrance and service axes. Register the south terrace to the orchard walk.
export const siteYaw = Math.atan2(49,10);
export const skyYaw = siteYaw-studyYaw;
const c = Math.cos(siteYaw), s = Math.sin(siteYaw);
export const librarySite = {x:14,z:9};
export function onEstate(x:number,z:number) {
	return {x:librarySite.x+c*x-s*z,z:librarySite.z+s*x+c*z};
}
export function fromEstate(x:number,z:number) {
	const u=x-librarySite.x,v=z-librarySite.z;
	return {x:c*u+s*v,z:-s*u+c*v};
}

export function estateToStudy(x:number,z:number) {
	const site=fromEstate(x,z);
	return toStudy(site.x,site.z);
}
