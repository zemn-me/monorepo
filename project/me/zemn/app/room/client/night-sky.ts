import {
	Body, Equator, Illumination, KM_PER_AU, MakeTime, Observer, Rotation_EQJ_HOR,
} from 'astronomy-engine';
import * as T from 'three';
import { brightStars } from '#root/project/me/zemn/app/room/sky/bright-stars.js';

const planets = [Body.Mercury, Body.Venus, Body.Mars, Body.Jupiter, Body.Saturn];

// The astronomy library uses north, west, zenith. The room uses west, up, north.
export function localSky(date: Date, latitude: number, longitude: number) {
	const time = MakeTime(date);
	const observer = new Observer(latitude, longitude, 0);
	const [x, y, z] = Rotation_EQJ_HOR(time, observer).rot;
	const horizon = new T.Matrix3().set(
		x![1]!, y![1]!, z![1]!,
		x![2]!, y![2]!, z![2]!,
		x![0]!, y![0]!, z![0]!,
	);
	function equatorial(body: Body) {
		const { vec } = Equator(body, time, observer, false, true);
		return new T.Vector3(vec.x, vec.y, vec.z);
	}
	const moon = equatorial(Body.Moon).applyMatrix3(horizon);
	const moonSun = equatorial(Body.Sun).applyMatrix3(horizon).sub(moon).normalize();
	const moonRadius = 1737.4 / (KM_PER_AU * moon.length());
	return {
		horizon, moonRadius, moonSun, moon: moon.normalize(),
		planets: planets.map(body => ({
			direction: equatorial(body).normalize(), magnitude: Illumination(body, time).mag,
		})),
	};
}

export const cloudShader = `
uniform float cloud, drift;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);}
float cloudField(vec3 d){
	vec2 p=d.xz/(max(d.y,0.)+.18)*1.45+vec2(drift,0.);
	return .57*noise(p)+.28*noise(2.*p)+.15*noise(4.*p);
}
float cloudCover(float field){return smoothstep(.86-cloud*.78,1.06-cloud*.78,field);}
`;

export function nightSky() {
	const uniforms = {
		horizon: {value: new T.Matrix3()}, moon: {value: new T.Vector3()}, moonRadius: {value: 0},
		moonSun: {value: new T.Vector3()},
		night: {value: 0}, cloud: {value: 0}, drift: {value: 0}, pixelRatio: {value: 1},
		meteorHead: {value: new T.Vector3()}, meteorTail: {value: new T.Vector3()}, meteorLight: {value: 0},
	};
	const count = brightStars.length / 4;
	const positions = new T.Float32BufferAttribute(new Float32Array(3*(count+planets.length)), 3);
	const magnitudes = new T.Float32BufferAttribute(new Float32Array(count+planets.length), 1);
	const colours = new T.Float32BufferAttribute(new Float32Array(3*(count+planets.length)), 3);
	for (let i = 0; i < count; i++) {
		const offset = 4*i;
		const ra = T.MathUtils.degToRad(brightStars[offset]!);
		const dec = T.MathUtils.degToRad(brightStars[offset+1]!);
		positions.setXYZ(i, Math.cos(dec)*Math.cos(ra), Math.cos(dec)*Math.sin(ra), Math.sin(dec));
		magnitudes.setX(i, brightStars[offset+2]!);
		const bv = T.MathUtils.clamp(brightStars[offset+3]!, -0.4, 1.8);
		colours.setXYZ(i, 1+0.15*bv, 1-0.08*Math.max(bv,0), 1.05-0.24*bv);
	}
	// Mercury, Venus, Mars, Jupiter and Saturn.
	colours.array.set([1,.92,.84, 1,.98,.90, 1,.63,.46, 1,.90,.78, 1,.90,.68], 3*count);
	const geometry = new T.BufferGeometry();
	geometry.setAttribute('position', positions);
	geometry.setAttribute('magnitude', magnitudes);
	geometry.setAttribute('tint', colours);
	const points = new T.Points(geometry, new T.ShaderMaterial({
		uniforms, transparent: true, depthWrite: false,
		vertexShader: `
			${cloudShader}
			attribute float magnitude; attribute vec3 tint;
			uniform mat3 horizon; uniform vec3 moon; uniform float moonRadius,night,pixelRatio;
			varying vec3 starColour; varying float intensity;
			void main(){
				vec3 d=horizon*position;
				float clearSky=1.-cloudCover(cloudField(d));
				intensity=night*clearSky*clearSky*smoothstep(0.,.15,d.y)*step(moonRadius,length(d-moon));
				intensity*=clamp(1.45*exp2(-.48*(magnitude-1.)),.13,2.7);
				starColour=tint;
				gl_PointSize=pixelRatio*clamp(5.4-.55*magnitude,2.2,6.4);
				vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*d,1.);
				gl_Position=p.xyww;
			}`,
		fragmentShader: `
			varying vec3 starColour; varying float intensity;
			void main(){
				vec2 r=2.*gl_PointCoord-1.;
				float opacity=intensity*exp(-2.4*dot(r,r))*(1.-smoothstep(.65,1.,length(r)));
				gl_FragColor=vec4(starColour,min(1.,opacity));
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`,
	}));
	points.name = 'Catalogue stars and planets';
	points.onBeforeRender = renderer => { uniforms.pixelRatio.value = renderer.getPixelRatio(); };
	points.frustumCulled = false;
	points.raycast = () => {};
	points.renderOrder = -99;

	let lastMinute = NaN, lastLat = NaN, lastLon = NaN;
	function update(epoch: number, latitude: number, longitude: number) {
		const minute = Math.floor(epoch / 60000);
		if (minute === lastMinute && latitude === lastLat && longitude === lastLon) return;
		lastMinute = minute; lastLat = latitude; lastLon = longitude;
		const sky = localSky(new Date(epoch), latitude, longitude);
		uniforms.horizon.value.copy(sky.horizon);
		uniforms.moon.value.copy(sky.moon);
		uniforms.moonSun.value.copy(sky.moonSun);
		uniforms.moonRadius.value = sky.moonRadius;
		sky.planets.forEach(({direction, magnitude}, i) => {
			positions.setXYZ(count+i, direction.x, direction.y, direction.z);
			magnitudes.setX(count+i, magnitude);
		});
		positions.needsUpdate = magnitudes.needsUpdate = true;
	}

	// Sporadic meteors have no predictable ephemeris. Pick a new atmospheric
	// track after each passage, in monotonic time so the midnight dial can hold.
	const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined;
	const start = new T.Vector3(), tangent = new T.Vector3();
	let next = 0;
	function meteor(now: number) {
		uniforms.meteorLight.value = 0;
		if (!points.visible || reducedMotion?.matches) return;
		if (!next || now > next+750) {
			next = now + 16000 + 44000*Math.random();
			const az = 2*Math.PI*Math.random(), alt = .28 + .92*Math.random();
			start.set(Math.cos(az)*Math.cos(alt), Math.sin(alt), Math.sin(az)*Math.cos(alt));
			const side = Math.random() < .5 ? -1 : 1;
			tangent.set(-side*Math.sin(az), -.6, side*Math.cos(az));
			tangent.addScaledVector(start, -tangent.dot(start)).normalize();
		}
		const t = (now-next)/750;
		if (t<0) return;
		uniforms.meteorHead.value.copy(start).addScaledVector(tangent,.32*t).normalize();
		uniforms.meteorTail.value.copy(start).addScaledVector(tangent,.32*Math.max(0,t-.30)).normalize();
		uniforms.meteorLight.value = Math.sin(Math.PI*t)*uniforms.night.value;
	}
	return {points, uniforms, update, meteor};
}
