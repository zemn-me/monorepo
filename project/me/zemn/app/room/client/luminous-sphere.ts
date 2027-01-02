// Radii in metres. The sphere represents the luminous glass or diffuser.
// Intensities are specified in the far field, independently of source area.
export const lampRadius={
	pendant:.145, hall:.29, bracket:.0965, bayBracket:.0915,
	basin:.085, bayBulb:.021, table:.205, lantern:.107,
} as const;

import { sphereColumns, sphereRows } from './sphere-transfer.js';

// Outside the horizon band, the integral over a uniformly luminous sphere
// is exactly I*cos(theta)/d². The grazing band uses a unit-light Cycles bake.
// Four neighbouring columns live in an RGBA texel in the house lighting atlas.
export function sphereIrradianceGLSL(firstTexel:number) {
	return `
float sphereSample(ivec2 cell) {
	int i=cell.x+${sphereColumns}*cell.y;
	return sourceData(${firstTexel}+i/4)[i%4];
}
float sphereIrradiance(vec3 delta,vec3 normal,float radius) {
	float distance2=dot(delta,delta),radius2=radius*radius;
	if(distance2<=radius2) return 1./radius2;
	float inv=inversesqrt(distance2),sine=radius*inv,cosine=dot(normal,delta)*inv;
	if(cosine>=sine) return cosine/distance2;
	if(cosine<=-sine) return 0.;
	vec2 uv=vec2((cosine/sine+1.)*${(sphereColumns-1)/2}.,
		clamp(sine*${sphereRows}.-.5,0.,${sphereRows-1}.));
	ivec2 a=ivec2(floor(uv)),b=min(a+1,ivec2(${sphereColumns-1},${sphereRows-1}));
	vec2 t=fract(uv);
	float weight=mix(mix(sphereSample(a),sphereSample(ivec2(b.x,a.y)),t.x),
		mix(sphereSample(ivec2(a.x,b.y)),sphereSample(b),t.x),t.y);
	return weight*sine/distance2;
}`;
}
