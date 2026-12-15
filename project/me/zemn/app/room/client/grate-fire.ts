import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildGrateFire(w: SceneWorkshop, x: number, front: number) {
	const position = new T.Vector3(x, 0.24, front + 0.055);
	const iron = w.mat(0x353432);
	for (const dx of [-0.24, 0.24])
		w.box(iron, x + dx, 0.13, front + 0.04, 0.019, 0.16, 0.14);
	for (const y of [0.135, 0.19])
		w.box(iron, x, y, front - 0.028, 0.5, 0.018, 0.015);
	// The incandescent bed shows through the gaps between faceted, ash-dark coals.
	const embers = w.mat(0x5d2216, { emissive: 0xed4708 });
	w.box(embers, x, 0.151, front + 0.055, 0.445, 0.028, 0.128);
	const char = w.mat(0x302624, { roughness: 1, flatShading: true });
	const coal = new T.IcosahedronGeometry(1, 0);
	for (let i = 0; i < 24; i++) {
		const row = Math.floor(i / 8);
		w.solid(
			coal,
			char,
			x + ((i % 8) - 3.5) * 0.054 + 0.009 * Math.sin(i * 1.7),
			0.171 + 0.008 * Math.sin(i * 2.3),
			front + 0.012 + row * 0.043,
			0.035,
			0.021 + 0.008 * Math.cos(i),
			0.032,
			i,
			i * 0.9,
			i * 0.4
		);
	}
	// Integrate moving wisps through a single small volume, sampled along each eye's ray.
	const flame = new T.ShaderMaterial({
		uniforms: { time: { value: 0 }, strength: { value: 0 } },
		transparent: true,
		depthWrite: false,
		blending: T.AdditiveBlending,
		vertexShader: `
			varying vec3 entry;
			varying vec3 eye;
			void main() {
				entry = position;
				eye = (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz;
				gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
			}`,
		fragmentShader: `
			varying vec3 entry;
			varying vec3 eye;
			uniform float time;
			uniform float strength;
			void main() {
				vec3 dir = normalize(entry - eye);
				vec3 face = mix(vec3(-1.), vec3(1.), step(vec3(0.), dir));
				vec3 farSide = (0.5 - entry*face) / max(abs(dir),vec3(0.00001));
				float stride = min(min(farSide.x, farSide.y), farSide.z) / 18.;
				vec3 light = vec3(0.);
				for (int i = 0; i < 18; ++i) {
					vec3 p = entry + (float(i)+0.5)*stride*dir;
					float h = (p.y+0.5) / max(0.02,strength);
					float drift = sin(9.*h - 4.1*time + p.z*5.) + 0.5*sin(16.*h - 6.7*time + p.x*12.);
					float u = p.x + drift*(0.012+0.037*h);
					float plume = 0.53 + 0.22*cos(u*36. + p.z*5.) + 0.19*sin(u*19. + time*2.2) + 0.09*cos(u*55.-3.*time);
					float edge = plume - h - 2.5*p.z*p.z - 2.4*u*u;
					float density = smoothstep(0.,0.22,edge) * smoothstep(0.,0.07,h) * (1.-smoothstep(0.37,0.49,abs(p.x)));
					vec3 colour = mix(vec3(1.,0.115,0.014), vec3(1.6,0.74,0.16), smoothstep(0.02,0.5,edge));
					light += density * colour * stride * 4.;
				}
				gl_FragColor = vec4(light*strength,1.);
				#include <colorspace_fragment>
			}`,
	});
	const tongues = w.mesh(w.cube, flame, x, 0.359, position.z);
	tongues.name = 'Coal fire';
	tongues.userData.emitsLight = true;
	tongues.scale.set(0.5, 0.38, 0.145);
	const glow = new T.PointLight(0xff9c46, 0, 3.5, 2);
	glow.name = 'Firelight';
	glow.position.set(x, 0.31, front - 0.085);
	w.scene.add(glow);
	let strength = 0;
	return {
		position,
		advance(lit: boolean, dt: number) {
			strength = T.MathUtils.damp(
				strength,
				lit ? 1 : 0,
				lit ? 2.6 : 4,
				dt
			);
			if (!lit && strength < 0.003) strength = 0;
			const time = (flame.uniforms.time!.value += dt);
			tongues.visible = glow.visible = strength > 0;
			flame.uniforms.strength!.value = strength;
			embers.emissiveIntensity = strength * 0.75;
			glow.intensity =
				strength *
				(1.6 +
					0.23 * Math.sin(time * 7.1) +
					0.13 * Math.sin(time * 12.7));
			return strength;
		},
	};
}
