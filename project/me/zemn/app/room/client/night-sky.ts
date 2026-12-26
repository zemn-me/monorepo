import {
	Body, Equator, Illumination, KM_PER_AU, MakeTime, Observer, RotationAxis, Rotation_EQJ_HOR,
} from 'astronomy-engine';
import * as T from 'three';
import { pointSourceGain } from './telescope-optics.js';
import type { Climate } from './weather.js';
import { brightStars } from '#root/project/me/zemn/app/room/sky/bright-stars.js';

const planets = [Body.Mercury, Body.Venus, Body.Mars, Body.Jupiter, Body.Saturn];

// Clear-sky direct normal illuminance in lux. Krisciunas & Schaefer (1991),
// eq. 20, gives illuminance in foot-candles at the mean orbital distances.
// Surface incidence is applied by the renderer; horizontal lux is this times sin(altitude).
export function lunarIlluminance(sineAltitude:number, phaseDegrees:number, observerKm:number, sunAU:number) {
	if(sineAltitude<=0) return 0;
	const altitude=Math.asin(Math.min(1,sineAltitude))*180/Math.PI;
	const airMass=1/(sineAltitude+.50572*(6.07995+altitude)**-1.6364);
	const magnitude=3.84+.026*phaseDegrees+4e-9*phaseDegrees**4+.16*airMass;
	return 10.7639*10**(-.4*magnitude)*(384400/observerKm)**2/sunAU**2;
}

// The astronomy library uses north, west, zenith. The room uses west, up, north.
export function localSky(date: Date, latitude: number, longitude: number, yaw=0) {
	const time = MakeTime(date);
	const observer = new Observer(latitude, longitude, 0);
	const [x, y, z] = Rotation_EQJ_HOR(time, observer).rot;
	const horizon = new T.Matrix3().set(
		x![1]!, y![1]!, z![1]!,
		x![2]!, y![2]!, z![2]!,
		x![0]!, y![0]!, z![0]!,
	);
	if(yaw) horizon.premultiply(new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationY(yaw)));
	function equatorial(body: Body) {
		const { vec } = Equator(body, time, observer, false, true);
		return new T.Vector3(vec.x, vec.y, vec.z);
	}
	const moon = equatorial(Body.Moon).applyMatrix3(horizon);
	const solar = equatorial(Body.Sun).applyMatrix3(horizon);
	const solarRadius = 695700 / (KM_PER_AU * solar.length());
	const pole = RotationAxis(Body.Moon, time).north;
	const moonNorth = new T.Vector3(pole.x, pole.y, pole.z).applyMatrix3(horizon);
	const moonSun = solar.clone().sub(moon);
	const sunMoonAU=moonSun.length();
	moonSun.normalize();
	const moonRadius = 1737.4 / (KM_PER_AU * moon.length());
	return {
		horizon, sunMoonAU, solarRadius, solar: solar.normalize(), moonRadius, moonSun, moonNorth, moon: moon.normalize(),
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

// Fraction of the photosphere outside the lunar silhouette. Between contacts
// the overlap is the sum of a circular segment from each disc.
function visibleSun(sun: number, moon: number, separation: number) {
	if (separation >= sun + moon) return 1;
	if (separation <= Math.abs(sun - moon)) return Math.max(0, 1 - (moon/sun)**2);
	const chord = (separation**2 + sun**2 - moon**2) / (2*separation);
	function segment(radius: number, distance: number) {
		const angle = Math.acos(T.MathUtils.clamp(distance / radius, -1, 1));
		return radius**2 * (angle - Math.sin(angle)*Math.cos(angle));
	}
	return T.MathUtils.clamp(1 - (segment(sun, chord) + segment(moon, separation-chord)) / (Math.PI*sun**2), 0, 1);
}

// Interpolate on the unit sphere, including half-turns between opposite directions.
function directionTrack(from: T.Vector3, to: T.Vector3) {
	const start = from.clone();
	const arc = new T.Quaternion().setFromUnitVectors(start, to);
	const turn = new T.Quaternion();
	return (amount: number, out: T.Vector3) =>
		out.copy(start).applyQuaternion(turn.identity().slerp(arc, amount));
}

export function nightSky(yaw=0) {
	const uniforms = {
		horizon: {value: new T.Matrix3()}, moon: {value: new T.Vector3()}, moonRadius: {value: 0},
		lunarLux: {value: 0}, sunMoonAU: {value: 1}, moonNorth: {value: new T.Vector3()}, scintillationTime: {value: 0},
		moonSun: {value: new T.Vector3()}, solar: {value: new T.Vector3()}, solarRadius: {value: 0}, solarVisibility: {value: 1},
		stellarGain: {value: 1}, night: {value: 0}, cloud: {value: 0}, drift: {value: 0}, pixelRatio: {value: 1},
		meteorHead: {value: new T.Vector3()}, meteorTail: {value: new T.Vector3()}, meteorLight: {value: 0},
	};
	const records = new DataView(Uint8Array.from(atob(brightStars), c => c.charCodeAt(0)).buffer);
	const count = records.byteLength / 8;
	const positions = new T.Float32BufferAttribute(new Float32Array(3*(count+planets.length)), 3);
	const magnitudes = new T.Float32BufferAttribute(new Float32Array(count+planets.length), 1);
	const colours = new T.Float32BufferAttribute(new Float32Array(3*(count+planets.length)), 3);
	for (let i = 0; i < count; i++) {
		const offset = 8*i;
		positions.setXYZ(i, records.getInt16(offset)/32767, records.getInt16(offset+2)/32767, records.getInt16(offset+4)/32767);
		magnitudes.setX(i, records.getInt8(offset+6)/16);
		const bv = records.getInt8(offset+7)/64;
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
			uniform vec3 solar;
			uniform float scintillationTime;
			// Independent turbulent layers sampled at different crossing rates.
			// Interpolated noise changes flux without shifting stellar positions.
			float fluctuation(float seed,float t){
				float f=fract(t);
				vec2 k=vec2(seed,floor(t));
				return mix(hash(k),hash(k+vec2(0.,1.)),f*f*(3.-2.*f))-.5;
			}
			attribute float magnitude; attribute vec3 tint;
			uniform mat3 horizon; uniform vec3 moon; uniform float moonRadius,lunarLux,night,pixelRatio,stellarGain;
			varying vec3 starColour; varying float intensity;
			void main(){
				vec3 d=horizon*position;
				float clearSky=1.-cloudCover(cloudField(d));
				float airMass=1./max(.1,d.y);
				float extinction=.16*(airMass-1.);
				float glare=(lunarLux/.27)*max(moon.y,0.)*(.4+2.*pow(max(0.,dot(d,moon)),16.));
				float apparent=magnitude+extinction+glare-2.5*log2(stellarGain)/log2(10.);
				intensity=night*clearSky*smoothstep(0.,.09,d.y)*step(moonRadius,length(d-moon));
				intensity*=1.1*exp2(-.56*(apparent-1.))*(1.-smoothstep(6.7,7.8,apparent));
				if(gl_VertexID<${count} && scintillationTime>0.){
					float seed=float(gl_VertexID);
					float t=scintillationTime+hash(vec2(seed,4.));
					float signal=fluctuation(seed,t*4.3)+.7*fluctuation(seed+13.,t*11.7)+.35*fluctuation(seed+29.,t*21.);
					// Point sources scintillate more through a longer atmospheric
					// path. Extended planetary discs average out the fluctuations.
					intensity*=1.+min(.72,.24*pow(airMass,.82))*signal;
				}
				starColour=tint;
				// Unresolved sources share one optical footprint. Allow enough
				// samples for subpixel motion even on a single-density display.
				gl_PointSize=max(4.,3.*pixelRatio);
				vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*d,1.);
				gl_Position=p.xyww;
			}`,
		fragmentShader: `
			varying vec3 starColour; varying float intensity;
			void main(){
				vec2 r=2.*gl_PointCoord-1.;
				// A narrow Gaussian point spread, with a soft brightness shoulder
				// so bright stars never clip into flat, Moon-bright discs.
				float peak=.82*intensity/(.82+intensity);
				float opacity=peak*exp(-8.*dot(r,r));
				gl_FragColor=vec4(starColour,opacity);
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`,
	}));
	points.name = 'Catalogue stars and planets';
	points.onBeforeRender = (renderer,_scene,camera) => {
		uniforms.pixelRatio.value = renderer.getPixelRatio();
		uniforms.stellarGain.value = pointSourceGain(camera);
	};
	points.frustumCulled = false;
	points.raycast = () => {};
	points.renderOrder = -99;

	// Sample the ephemeris only at dial destinations. Interpolate orbital
	// motion in J2000 separately from the shared rotation of the whole sky.
	let destination: Climate | undefined;
	let sample: ((amount: number) => void) | undefined;
	const frame = new T.Matrix4(), orientation = new T.Quaternion();
	const direction = new T.Vector3();
	function update(target: Climate, amount: number) {
		if (target !== destination) {
			const sky = localSky(new Date(target.skyEpoch), target.latitude, target.longitude,yaw);
			const prior = !!destination;
			destination = target;
			const from = orientation.clone();
			const to = new T.Quaternion().setFromRotationMatrix(frame.setFromMatrix3(sky.horizon));
			const inverseFrom = from.clone().invert(), inverseTo = to.clone().invert();
			const tracks = (['solar', 'moon', 'moonSun', 'moonNorth'] as const).map(key => {
				const end = sky[key].clone().applyQuaternion(inverseTo);
				const start = prior ? uniforms[key].value.clone().applyQuaternion(inverseFrom) : end;
				return {out: uniforms[key].value, at: directionTrack(start, end)};
			});
			const solarRadius = prior ? uniforms.solarRadius.value : sky.solarRadius;
			const moonRadius = prior ? uniforms.moonRadius.value : sky.moonRadius;
			const startSunMoonAU=prior ? uniforms.sunMoonAU.value : sky.sunMoonAU;
			const planetTracks = sky.planets.map(({direction: end, magnitude}, i) => ({
				at: directionTrack(prior ? direction.fromBufferAttribute(positions, count+i).normalize() : end, end),
				fromMagnitude: prior ? magnitudes.getX(count+i) : magnitude,
				magnitude,
			}));
			sample = mix => {
				orientation.slerpQuaternions(prior ? from : to, to, mix);
				uniforms.horizon.value.setFromMatrix4(frame.makeRotationFromQuaternion(orientation));
				for (const track of tracks) track.at(mix, track.out).applyQuaternion(orientation);
				uniforms.solarRadius.value = T.MathUtils.lerp(solarRadius, sky.solarRadius, mix);
				uniforms.moonRadius.value = T.MathUtils.lerp(moonRadius, sky.moonRadius, mix);
				uniforms.sunMoonAU.value=T.MathUtils.lerp(startSunMoonAU,sky.sunMoonAU,mix);
				const phase=Math.acos(T.MathUtils.clamp(-uniforms.moon.value.dot(uniforms.moonSun.value),-1,1));
				uniforms.lunarLux.value=lunarIlluminance(uniforms.moon.value.y,T.MathUtils.radToDeg(phase),
					1737.4/uniforms.moonRadius.value,uniforms.sunMoonAU.value);
				uniforms.solarVisibility.value = visibleSun(uniforms.solarRadius.value, uniforms.moonRadius.value,
					uniforms.solar.value.distanceTo(uniforms.moon.value));
				planetTracks.forEach((track, i) => {
					track.at(mix, direction);
					positions.setXYZ(count+i, direction.x, direction.y, direction.z);
					magnitudes.setX(count+i, T.MathUtils.lerp(track.fromMagnitude, track.magnitude, mix));
				});
				// The star catalogue occupies the unchanged prefix of both attributes.
				positions.clearUpdateRanges();
				magnitudes.clearUpdateRanges();
				positions.addUpdateRange(3*count, 3*planets.length);
				magnitudes.addUpdateRange(count, planets.length);
				positions.needsUpdate = magnitudes.needsUpdate = true;
			};
		}
		if (amount === 0 && uniforms.solarRadius.value > 0) return;
		sample?.(amount);
		if (amount === 1) sample = undefined;
	}

	// Sporadic meteors have no predictable ephemeris. Pick a new atmospheric
	// track after each passage, in monotonic time so the midnight dial can hold.
	const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : undefined;
	const start = new T.Vector3(), tangent = new T.Vector3();
	let next = 0, peak = 0;
	function advance(now: number) {
		uniforms.scintillationTime.value = reducedMotion?.matches ? 0 : now / 1000;
		uniforms.meteorLight.value = 0;
		if (!points.visible || reducedMotion?.matches) return;
		if (!next || now > next+750) {
			next = now + 16000 + 44000*Math.random();
			// Model five visual magnitudes, with about 2.512 times as many
			// meteors per fainter magnitude (IMO population index). Since flux
			// falls by that same factor, inverse peak flux is uniform in [1, 100].
			peak = 1 / (1 + 99 * Math.random());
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
		uniforms.meteorLight.value = peak*Math.sin(Math.PI*t)*uniforms.night.value;
	}
	return {points, uniforms, update, advance};
}
