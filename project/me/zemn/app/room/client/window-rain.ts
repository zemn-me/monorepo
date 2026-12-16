import { rainExposure, type Wind } from './wind.js';
import { quarryRows, quarryColumns, type buildSashWindow } from './sash-window.js';
import type { Climate } from './weather.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
// Simulation coordinates follow the outside face of each hinged iron light.
export function createWindowRain(
	light: ReturnType<typeof buildSashWindow>['lights'][number],
	exterior: T.CubeTexture,
	roomReflection: T.Texture,
	reflectionOrigin: T.Vector3,
	probeNormal: T.Vector3,
	lamps: readonly [T.Light, T.Light, T.Light, T.Light],
	targets: T.Object3D[]
) {
	const { leaf, width, height, toggle } = light;
	const pitchX = width / quarryColumns, pitchY = height / quarryRows;
	const capacity = 4200;
	const inward = probeNormal.clone();
	const along = new T.Vector3(inward.z, 0, -inward.x);
	const water: {
			x: number;
			y: number;
			pane: number;
			r: number;
			v: number;
			slip: number;
			trailX: number;
			trailY: number;
			age: number;
			pin: number;
			phase: number;
			distance: number;
		}[] = [],
		trails: {
			x: number;
			y: number;
			r: number;
			length: number;
			angle: number;
			life: number;
		}[] = [];
	const uniforms = {
		outside: { value: exterior },
		glassContrast: { value: 1 },
		inside: { value: roomReflection },
		reflectionOrigin: { value: reflectionOrigin },
		inward: { value: inward },
		along: { value: along },
		probeNormal: { value: probeNormal },
		probeAlong: { value: along.clone() },
		lampPower: { value: new T.Vector4() },
		lampPos: { value: lamps.map(light => light.position) },
	};
	const optics = `
    uniform float glassContrast;
    uniform samplerCube outside;
    uniform sampler2D inside;uniform vec3 reflectionOrigin;uniform vec3 inward;uniform vec3 along;
    uniform vec3 probeNormal;uniform vec3 probeAlong;
    uniform vec4 lampPower;uniform vec3 lampPos[4];
    varying vec3 world;
    vec3 transmitted(vec3 ray){return textureCube(outside,ray).rgb;}
    vec3 reflected(vec3 ray,float sharpness){
      // Project onto the same 100-degree perspective field as the room probe.
      vec3 hit=world+ray*3.5/max(.1,dot(ray,probeNormal))-reflectionOrigin;
      vec2 uv=.5+vec2(-dot(hit,probeAlong)*.75,hit.y)/max(.1,dot(hit,probeNormal))*.41955;
      vec3 room=texture2D(inside,clamp(uv,.002,.998)).rgb*1.8;
      for(int i=0;i<4;i++){
        vec3 path=lampPos[i]-world;
        float lobe=pow(max(dot(normalize(path),ray),0.),sharpness);
        room+=vec3(1.,.69,.39)*lobe*.65*lampPower[i]/(1.+.16*dot(path,path));
      }
      return room;
    }`;
	const glass = new T.Mesh(
		new T.PlaneGeometry(width, height),
		new T.ShaderMaterial({
			side: T.DoubleSide,
			uniforms,
			transparent: true,
			depthWrite: false,
			blending: T.AdditiveBlending,
			vertexShader: `varying vec3 world;void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`,
			fragmentShader:
				optics +
				`
      void main(){
        vec3 ray=normalize(world-cameraPosition);
        float fresnel=.04+.72*pow(1.-abs(dot(ray,inward)),5.);
        vec3 reflectedRay=reflect(ray,inward);
        vec3 radiance=mix(transmitted(reflectedRay),reflected(reflectedRay,850.),
          smoothstep(0.,.18,dot(reflectedRay,probeNormal)));
        gl_FragColor=vec4(radiance*fresnel,glassContrast);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
		})
	);
	glass.name = 'Window glass';
	glass.position.set(0, height / 2, -0.01);
	glass.userData.toggleSash = toggle;
	targets.push(glass);
	glass.renderOrder = 1;
	soundsLike(glass.material, 'glass');
	leaf.add(glass);
	const drops = new T.InstancedMesh(
		new T.PlaneGeometry(2, 2),
		new T.ShaderMaterial({
			side: T.DoubleSide,
			uniforms,
			transparent: true,
			depthWrite: false,
			vertexShader: `varying vec2 bead;varying vec3 world;
      void main(){
        bead=position.xy;world=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
			fragmentShader:
				optics +
				`
      varying vec2 bead;
      void main(){
        vec2 q=bead;q.x*=1.+.13*q.y;float r=dot(q,q);if(r>=1.)discard;
        vec3 n=normalize(along*(q.x*.91)+vec3(0,q.y*.91,0)+inward*sqrt(max(.012,1.-r)));
        vec3 ray=normalize(world-cameraPosition);
        n=faceforward(n,ray,n);
        vec3 bent=refract(ray,n,1./1.333);
        float f=.025+.69*pow(1.-max(dot(-ray,n),0.),5.);
        vec3 reflectedRay=reflect(ray,n);
        vec3 reflection=mix(transmitted(reflectedRay),reflected(reflectedRay,36.),
          smoothstep(0.,.18,dot(reflectedRay,probeNormal)));
        vec3 color=mix(transmitted(bent),reflection,f);
        gl_FragColor=vec4(color,1.-smoothstep(1.-clamp(fwidth(r),.05,.7),1.,r));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
		}),
		capacity
	);
	drops.name = 'Water on window';
	drops.position.set(-width / 2, 0, -0.012);
	drops.instanceMatrix.setUsage(T.DynamicDrawUsage);
	drops.count = 0;
	drops.raycast = () => {};
	drops.boundingSphere = new T.Sphere(
		new T.Vector3(width / 2, height / 2, 0),
		Math.hypot(width, height) / 2 + 0.04
	);
	drops.renderOrder = 2;
	leaf.add(drops);
	const pose = new T.Object3D(),
		step = 1 / 30;
	let clock = 0,
		carry = 0,
		untilImpact = 0,
		started = false;
	const random = Math.random;
	function deposit() {
		if (water.length >= 1900)
			water.splice(Math.floor(random() * water.length), 1);
		const col = Math.floor(random() * quarryColumns),
			row = Math.floor(random() * quarryRows);
		const x = (col + 0.085 + 0.83 * random()) * pitchX;
		const y = (row + 0.085 + 0.83 * random()) * pitchY;
		const r = 0.0012 + 0.0042 * random() ** 2.8;
		water.push({
			x,
			slip: 0,
			trailX: x,
			trailY: y,
			y,
			pane: row * quarryColumns + col,
			r,
			v: 0,
			age: started ? 0 : 1,
			pin: 0.0035 + 0.0025 * random(),
			phase: random() * 6.28,
			distance: 0,
		});
	}
	const cell = 0.019,
		columns = Math.ceil(width / cell) + 2,
		buckets = new Int32Array(columns * (Math.ceil(height / cell) + 2)),
		next = new Int32Array(1900);
	function simulate(intensity: number, crosswind: number, exposure: number) {
		clock += step;
		if (intensity) {
			untilImpact -= step * width * height * (2.9 + 16.2 * intensity) * exposure;
			while (untilImpact <= 0) {
				deposit();
				untilImpact -= Math.log(Math.max(0.0001, random()));
			}
		}
		buckets.fill(-1);
		for (let i = 0; i < water.length; i++) {
			const d = water[i]!;
			if (!d.r) continue;
			d.age += step;
			d.r = Math.max(0, d.r - step * (intensity ? 0.000012 : 0.000085));
			// Larger drops overcome contact-line pinning. Runoff deposits a thin wet thread.
			const target = Math.min(
				0.33,
				Math.max(0, d.r / (d.v > 0.003 ? d.pin * 0.84 : d.pin) - 1) *
					0.57
			);
			d.v += (target - d.v) * (1 - Math.exp(-step * 8));
			const travel = d.v * step;
			d.y -= travel;
			// Air shear acts on mobile rivulets; smaller pinned beads resist it.
			const side = d.v * 0.012 * crosswind * Math.abs(crosswind);
			d.slip += (side - d.slip) * (1 - Math.exp(-step * 6));
			const drift =
				step * d.slip +
				travel * 0.13 * Math.sin(d.phase + d.y * 38 + clock * 0.7);
			d.x += drift;
			d.distance += Math.hypot(travel, drift);
			if (d.distance > 0.007 && trails.length < 2200) {
				const length = d.distance,
					thin = d.r * 0.24;
				trails.push({
					x: (d.x + d.trailX) / 2,
					y: (d.y + d.trailY) / 2,
					angle: Math.atan2(d.x - d.trailX, d.trailY - d.y),
					r: thin,
					length,
					life: 1,
				});
				d.r = Math.cbrt(
					Math.max(0, d.r ** 3 - thin * thin * length * 0.09)
				);
				d.distance = 0;
				d.trailX = d.x;
				d.trailY = d.y;
			}
			const py = d.y - Math.floor(d.pane / quarryColumns) * pitchY,
				px = d.x - (d.pane % quarryColumns) * pitchX;
			if (
				py < 0.026 + d.r ||
				px < 0.024 + d.r ||
				px > pitchX - 0.024 - d.r ||
				d.r < 0.00055
			) {
				d.r = 0;
				continue;
			}
			const key =
				1 +
				Math.floor(d.x / cell) +
				columns * (1 + Math.floor(d.y / cell));
			for (let dy = -columns; dy <= columns; dy += columns)
				for (let dx = -1; dx <= 1; dx++) {
					for (
						let j = buckets[key + dy + dx] ?? -1;
						j >= 0;
						j = next[j]!
					) {
						const other = water[j]!;
						if (!other.r || d.pane !== other.pane) continue;
						if (
							(d.x - other.x) ** 2 + (d.y - other.y) ** 2 >
							(d.r + other.r) ** 2
						)
							continue;
						const a = d.r ** 3,
							b = other.r ** 3;
						d.x = (a * d.x + b * other.x) / (a + b);
						d.y = (a * d.y + b * other.y) / (a + b);
						d.v = (a * d.v + b * other.v) / (a + b);
						d.r = Math.cbrt(a + b);
						d.trailX = d.x;
						d.trailY = d.y;
						d.distance = 0;
						other.r = 0;
					}
				}
			next[i] = buckets[key]!;
			buckets[key] = i;
		}
		for (let i = water.length - 1; i >= 0; i--)
			if (!water[i]!.r) water.splice(i, 1);
		for (let i = trails.length - 1; i >= 0; i--) {
			trails[i]!.life -= step * 0.55;
			if (trails[i]!.life <= 0) trails.splice(i, 1);
		}
	}
	function update(elapsed: number, w: Climate, wind: Wind) {
		leaf.getWorldDirection(inward);
		along.set(inward.z, 0, -inward.x);
		uniforms.glassContrast.value = 1 / (1 + 14 * w.daylight);
		uniforms.lampPower.value.set(
			lamps[0].intensity,
			lamps[1].intensity,
			lamps[2].intensity,
			lamps[3].intensity
		);
		const exposure = rainExposure(wind, inward.x, inward.z);
		const intensity = w.kind === 'rain' ? w.wet : 0;
		if (!started) {
			if (intensity)
				for (let i = 0; i < 96 * width * height * intensity * exposure; i++) deposit();
			started = true;
		}
		if (!water.length && !intensity && !trails.length) {
			drops.count = 0;
			return;
		}
		carry += Math.min(0.15, elapsed);
		if (carry < step) return;
		while (carry >= step) {
			simulate(intensity, wind.x * inward.z - wind.z * inward.x, exposure);
			carry -= step;
		}
		let count = 0;
		function place(
			x: number,
			y: number,
			rx: number,
			ry: number,
			angle = 0
		) {
			pose.position.set(x, y, 0);
			pose.rotation.z = angle;
			pose.scale.set(rx, ry, 1);
			pose.updateMatrix();
			drops.setMatrixAt(count++, pose.matrix);
		}
		for (const t of trails)
			place(t.x, t.y, t.r * t.life, t.length * 0.62, t.angle);
		for (const d of water) {
			const flatten =
				1 + 0.34 * Math.exp(-d.age * 19) * Math.cos(d.age * 53);
			place(d.x, d.y, d.r * flatten, (d.r * (1 + d.v * 3)) / flatten);
		}
		drops.count = count;
		drops.instanceMatrix.needsUpdate = true;
	}
	return { update };
}
