import type { Climate } from './weather.js';
import { soundsLike } from './contact-material.js';
import * as T from 'three';
// Local coordinates are metres along the outside of the study's four-by-three sash.
export function createWindowRain(
	scene: T.Scene,
	exterior: T.Texture,
	roomReflection: T.Texture,
	lamps: readonly [T.Light, T.Light, T.Light]
) {
	const pitchX = 0.61,
		pitchY = 0.745,
		width = 4 * pitchX,
		height = 3 * pitchY,
		capacity = 4200;
	const water: {
			x: number;
			y: number;
			pane: number;
			r: number;
			v: number;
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
			life: number;
		}[] = [];
	const uniforms = {
		outside: { value: exterior },
		inside: { value: roomReflection },
		lampPower: { value: new T.Vector3() },
		lampPos: { value: lamps.map(light => light.position) },
	};
	// Compress only the outer part of the lake projection for grazing views through the sash.
	const landscapeUV = `
    vec2 lakeUV(vec2 worldXY){
      vec2 v=(worldXY-vec2(-1.8,4.05))/vec2(34.,15.);
      vec2 edge=max(abs(v)-.31,0.);
      return .5+sign(v)*(min(abs(v),.31)+.189*edge/(.189+edge));
    }`;
	const lake = new T.Mesh(
		new T.PlaneGeometry(360, 180),
		new T.ShaderMaterial({
			uniforms,
			vertexShader: `varying vec2 xy;void main(){vec4 p=modelMatrix*vec4(position,1.);xy=p.xy;gl_Position=projectionMatrix*viewMatrix*p;}`,
			fragmentShader:
				`uniform sampler2D outside;varying vec2 xy;` +
				landscapeUV +
				`
      void main(){gl_FragColor=vec4(texture2D(outside,lakeUV(xy)).rgb,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
		})
	);
	lake.name = 'Weather-lit lake';
	lake.position.set(-1.8, 4.05, -18);
	lake.raycast = () => {};
	scene.add(lake);
	const optics =
		landscapeUV +
		`
    uniform sampler2D outside,inside;
    uniform vec3 lampPower,lampPos[3];
    varying vec3 world;
    vec3 transmitted(vec3 ray){
      vec2 lake=world.xy+ray.xy*((-18.0-world.z)/min(-0.10,ray.z));
      return texture2D(outside,lakeUV(lake)).rgb;
    }
    vec3 reflected(vec3 ray,float sharpness){
      vec2 uv=vec2(.5-atan(ray.x,ray.z)/3.14159,.5+asin(clamp(ray.y,-1.,1.))/2.4);
      vec3 room=texture2D(inside,clamp(uv,.002,.998)).rgb*.28;
      for(int i=0;i<3;i++){
        vec3 path=lampPos[i]-world;
        float lobe=pow(max(dot(normalize(path),ray),0.),sharpness);
        room+=vec3(1.,.69,.39)*lobe*22.*lampPower[i]/(1.+.16*dot(path,path));
      }
      return room;
    }`;
	const glass = new T.Mesh(
		new T.PlaneGeometry(width, height),
		new T.ShaderMaterial({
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
        float fresnel=.04+.72*pow(1.-abs(ray.z),5.);
        gl_FragColor=vec4(reflected(reflect(ray,vec3(0,0,1)),850.)*fresnel,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
		})
	);
	glass.name = 'Window glass';
	glass.position.set(-3.27 + width / 2, 0.91 + height / 2, -3.454);
	glass.renderOrder = 1;
	soundsLike(glass.material, 'glass');
	scene.add(glass);
	const drops = new T.InstancedMesh(
		new T.PlaneGeometry(2, 2),
		new T.ShaderMaterial({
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
        vec3 n=normalize(vec3(q*.91,sqrt(max(.012,1.-r))));
        vec3 ray=normalize(world-cameraPosition);
        vec3 bent=refract(ray,n,1./1.333);
        float f=.025+.69*pow(1.-max(dot(-ray,n),0.),5.);
        vec3 reflection=reflected(reflect(ray,n),36.);
        vec3 color=mix(transmitted(bent),reflection,f);
        gl_FragColor=vec4(color,1.-smoothstep(1.-clamp(fwidth(r),.05,.7),1.,r));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
		}),
		capacity
	);
	drops.name = 'Water on window';
	drops.position.set(-3.27, 0.91, -3.452);
	drops.instanceMatrix.setUsage(T.DynamicDrawUsage);
	drops.count = 0;
	drops.raycast = () => {};
	drops.boundingSphere = new T.Sphere(
		new T.Vector3(width / 2, height / 2, 0),
		Math.hypot(width, height) / 2 + 0.04
	);
	drops.renderOrder = 2;
	scene.add(drops);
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
		const col = Math.floor(random() * 4),
			row = Math.floor(random() * 3);
		const r = 0.0012 + 0.0042 * random() ** 2.8;
		water.push({
			x: (col + 0.085 + 0.83 * random()) * pitchX,
			y: (row + 0.085 + 0.83 * random()) * pitchY,
			pane: row * 4 + col,
			r,
			v: 0,
			age: 0,
			pin: 0.0035 + 0.0025 * random(),
			phase: random() * 6.28,
			distance: 0,
		});
	}
	const cell = 0.019,
		columns = 132,
		buckets = new Int32Array(columns * 122),
		next = new Int32Array(1900);
	function simulate(intensity: number) {
		clock += step;
		if (intensity) {
			untilImpact -= step * (15 + 85 * intensity);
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
			d.x += travel * 0.13 * Math.sin(d.phase + d.y * 38 + clock * 0.7);
			d.distance += travel;
			if (d.distance > 0.007 && trails.length < 2200) {
				const length = d.distance,
					thin = d.r * 0.24;
				trails.push({
					x: d.x,
					y: d.y + length / 2,
					r: thin,
					length,
					life: 1,
				});
				d.r = Math.cbrt(
					Math.max(0, d.r ** 3 - thin * thin * length * 0.09)
				);
				d.distance = 0;
			}
			const py = d.y - Math.floor(d.pane / 4) * pitchY,
				px = d.x - (d.pane % 4) * pitchX;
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
	function update(elapsed: number, w: Climate) {
		uniforms.lampPower.value.set(
			lamps[0].intensity,
			lamps[1].intensity,
			lamps[2].intensity
		);
		const intensity = w.kind === 'rain' ? w.wet : 0;
		if (!started) {
			started = true;
			if (intensity)
				for (let i = 0; i < 500 * intensity; i++) {
					deposit();
					water[water.length - 1]!.age = 1;
				}
		}
		if (!water.length && !intensity && !trails.length) {
			drops.count = 0;
			return;
		}
		carry += Math.min(0.15, elapsed);
		if (carry < step) return;
		while (carry >= step) {
			simulate(intensity);
			carry -= step;
		}
		let count = 0;
		function place(x: number, y: number, rx: number, ry: number) {
			pose.position.set(x, y, 0);
			pose.scale.set(rx, ry, 1);
			pose.updateMatrix();
			drops.setMatrixAt(count++, pose.matrix);
		}
		for (const t of trails) place(t.x, t.y, t.r * t.life, t.length * 0.62);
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
