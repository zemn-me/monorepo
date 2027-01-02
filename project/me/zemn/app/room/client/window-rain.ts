import { studyReflectionGLSL } from './room-dimensions.js';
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
	targets: T.Object3D[],
	stepPhase: number
) {
	const { leaf, width, height, toggle } = light;
	const inward = probeNormal.clone();
	const along = new T.Vector3(inward.z, 0, -inward.x);
	const uniforms = {
		outside: { value: exterior },
		inside: { value: roomReflection },
		reflectionOrigin: { value: reflectionOrigin },
		inward: { value: inward },
		along: { value: along },
		probeNormal: { value: probeNormal },
		probeAlong: { value: along.clone() },
	};
	const optics = studyReflectionGLSL + `
    uniform samplerCube outside;
    uniform sampler2D inside;uniform vec3 reflectionOrigin;uniform vec3 inward;uniform vec3 along;
    uniform vec3 probeNormal;uniform vec3 probeAlong;
    varying vec3 world;
    vec3 transmitted(vec3 ray){return textureCube(outside,ray).rgb;}
    vec3 reflected(vec3 ray){
      // Project onto the same 100-degree perspective field as the room probe.
      float travel=studyWallDistance(world,ray);
      vec3 hit=world+ray*(travel>=0. ? travel : 3.5/max(.1,dot(ray,probeNormal)))-reflectionOrigin;
      vec2 uv=.5+vec2(-dot(hit,probeAlong)*.75,hit.y)/max(.1,dot(hit,probeNormal))*.41955;
      return texture2D(inside,clamp(uv,.002,.998)).rgb;
    }`;
	const glass = new T.Mesh(
		new T.PlaneGeometry(width, height),
		new T.ShaderMaterial({
			side: T.DoubleSide,
			uniforms,
			transparent: true,
			depthWrite: false,
			premultipliedAlpha: true,
			vertexShader: `varying vec3 world;void main(){world=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);}`,
			fragmentShader:
				optics +
				`
      vec3 displayRadiance(vec3 light){
        #ifdef TONE_MAPPING
          light=toneMapping(light);
        #endif
        return linearToOutputTexel(vec4(light,1.)).rgb;
      }
      void main(){
        vec3 ray=normalize(world-cameraPosition);
        float fresnel=.04+.96*pow(1.-abs(dot(ray,inward)),5.);
        vec3 reflectedRay=reflect(ray,inward);
        vec3 radiance=mix(transmitted(reflectedRay),reflected(reflectedRay),
          smoothstep(0.,.18,dot(reflectedRay,probeNormal)));
        // The framebuffer contains the garden seen through this pane. Fit the
        // premultiplied blend to Fresnel mixing over black and diffuse white
        // after display conversion, so the actual view supplies its detail.
        vec3 overBlack=displayRadiance(fresnel*radiance);
        vec3 overWhite=displayRadiance(mix(vec3(1.),radiance,fresnel));
        vec3 transmission=(overWhite-overBlack)/displayRadiance(vec3(1.));
        float alpha=1.-clamp(dot(transmission,vec3(.2126,.7152,.0722)),0.,1.);
        gl_FragColor=vec4(overBlack,alpha);
      }`,
		})
	);
	glass.geometry.computeBoundingBox();
	glass.intersectsFrustum = paneBounds(glass, glass.geometry.boundingBox!).intersects;
	glass.name = 'Window glass';
	glass.material.userData.optics='thin';
	glass.position.set(0, height / 2, -0.01);
	glass.userData.toggleSash = toggle;
	targets.push(glass);
	glass.renderOrder = 1;
	soundsLike(glass.material, 'glass');
	leaf.add(glass);
	const { drops, update } = createBeads(leaf,width,height,quarryColumns,quarryRows,stepPhase,uniforms,optics);
	drops.position.z = -0.012;
	return { drops, update, setGlazingVisible(visible: boolean) { glass.visible = drops.visible = visible; } };
}

// Cache the thin light's world bounds across views and stationary frames.
// A sphere covers a large empty area when the hinge is turned edge-on.
function paneBounds(object: T.Object3D, local: T.Box3) {
	const world = new T.Box3(), matrix = new T.Matrix4();
	let dirty = true;
	return {
		changed() { dirty = true; },
		intersects(frustum: T.Frustum | T.FrustumArray) {
			if (dirty || !matrix.equals(object.matrixWorld)) {
				matrix.copy(object.matrixWorld);
				world.copy(local).applyMatrix4(matrix);
				dirty = false;
			}
			return frustum.intersectsBox(world);
		},
	};
}

// Keep the water physics and optics identical across glazing types. Only the
// probe projection and the spacing of the lead cames depend on the window.
function createBeads(leaf:T.Object3D, width:number, height:number, quarryColumns:number, quarryRows:number,
	stepPhase:number, uniforms:Record<string,T.IUniform> & {inward:T.IUniform<T.Vector3>;along:T.IUniform<T.Vector3>}, optics:string, capacity=4200) {
	const {inward:{value:inward},along:{value:along}}=uniforms;
	const pitchX = width / quarryColumns, pitchY = height / quarryRows;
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
        vec3 reflection=mix(transmitted(reflectedRay),reflected(reflectedRay),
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
	drops.position.x = -width / 2;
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
		carry = stepPhase * step,
		untilImpact = 0,
		started = false;
	const random = Math.random;
	// Simulation runs on every pane. Prepare its display matrices only when
	// Three admits it to an actual view, before WebGLObjects uploads them.
	let matricesDirty = false;
	// A fresh bead has a maximum radius of 5.4 mm. The splash and
	// downhill stretch together fit within 3.1 radii at maximum velocity.
	let largestBead = 0.0054;
	const localWater = new T.Box3(new T.Vector3(), new T.Vector3(width, height, 0)).expandByScalar(3.1 * largestBead);
	const wetBounds = paneBounds(drops, localWater), extent = new T.Vector3();
	function includeWater(x: number, y: number, radius: number) {
		extent.set(x - radius, y - radius, 0);
		if (!localWater.containsPoint(extent)) { localWater.expandByPoint(extent); wetBounds.changed(); }
		extent.set(x + radius, y + radius, 0);
		if (!localWater.containsPoint(extent)) { localWater.expandByPoint(extent); wetBounds.changed(); }
	}
	drops.intersectsFrustum = frustum => {
		if (!drops.count || !wetBounds.intersects(frustum)) return false;
		if (matricesDirty) writeMatrices();
		return true;
	};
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
	function slide(d: (typeof water)[number], crosswind: number) {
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
			const x = (d.x + d.trailX) / 2, y = (d.y + d.trailY) / 2;
			includeWater(x, y, thin + length * 0.62);
			trails.push({
				x, y,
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
	}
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
			// Pinned beads still evaporate and collide. With no motion, both
			// drift and travel are exactly zero and leave no trail to advance.
			if (d.v || d.slip || d.r > d.pin || d.distance > 0.007) slide(d, crosswind);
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
						if (d.r > largestBead) {
							largestBead = d.r;
							includeWater(0, 0, 3.1 * d.r);
							includeWater(width, height, 3.1 * d.r);
						}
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
		drops.count = trails.length + water.length;
		matricesDirty = true;
	}
	function writeMatrices() {
		matricesDirty = false;
		let count = 0;
		for (const t of trails) {
			pose.position.set(t.x, t.y, 0);
			pose.rotation.z = t.angle;
			pose.scale.set(t.r * t.life, t.length * 0.62, 1);
			pose.updateMatrix();
			drops.setMatrixAt(count++, pose.matrix);
		}
		for (const d of water) {
			const flatten =
				1 + 0.34 * Math.exp(-d.age * 19) * Math.cos(d.age * 53);
			pose.matrix.makeScale(d.r * flatten, (d.r * (1 + d.v * 3)) / flatten, 1);
			pose.matrix.setPosition(d.x, d.y, 0);
			drops.setMatrixAt(count++, pose.matrix);
		}
		// Only the live beads and trails below count are submitted. An open
		// sash can retain thousands of spare matrix slots through a shower.
		drops.instanceMatrix.clearUpdateRanges();
		if (count) {
			drops.instanceMatrix.addUpdateRange(0, count * 16);
			drops.instanceMatrix.needsUpdate = true;
		}
	}
	return { update, drops };
}

export interface RainPane {
	centre:T.Vector3;
	yaw:number;
	width:number;
	height:number;
	columns:number;
	rows:number;
	offset:number;
	hinge?:{pivot:T.Vector3; readonly angle:number};
}

// The house has a single interior cube probe. A study sash instead has a
// perspective probe facing into the room. Both sample the same exterior.
const houseOptics = `
	uniform samplerCube outside, inside;
	uniform vec3 inward, along, probeNormal;
	varying vec3 world;
	vec3 transmitted(vec3 ray){return textureCube(outside,ray).rgb;}
	vec3 reflected(vec3 ray){return textureCube(inside,ray).rgb;}
`;

export function createHouseRain({house,panes}:{house:T.Group;panes:RainPane[]}, outside:T.CubeTexture, inside:T.CubeTexture) {
	const group=new T.Group();
	group.name='Rain on house windows';
	group.matrixAutoUpdate=false;
	function wetPane(p:RainPane, phase:number, capacity?:number) {
		const frame=new T.Group();
		group.add(frame);
		const normal=new T.Vector3(0,0,1).applyAxisAngle(T.Object3D.DEFAULT_UP,p.yaw).transformDirection(group.matrix);
		const beads=createBeads(frame,p.width,p.height,p.columns,p.rows,phase,{
			outside:{value:outside},inside:{value:inside},probeNormal:{value:normal},
			inward:{value:new T.Vector3()},along:{value:new T.Vector3()},
		},houseOptics,capacity);
		beads.drops.position.z=-p.offset;
		return {frame,...beads};
	}
	const active=new Map<RainPane,ReturnType<typeof wetPane>>();
	const local=new T.Vector3();
	function release(p:RainPane,wet:ReturnType<typeof wetPane>) {
		group.remove(wet.frame);
		wet.drops.dispose();
		wet.drops.geometry.dispose();
		wet.drops.material.dispose();
		active.delete(p);
	}
	function update(eye:T.Vector3 | undefined,elapsed:number,w:Climate,wind:Wind) {
		if(!eye) {
			if(active.size) active.forEach((wet,p)=>release(p,wet));
			return;
		}
		const raining=w.kind==='rain' && w.wet>0;
		if(!raining && !active.size) return;
		house.worldToLocal(local.copy(eye));
		group.matrix.copy(house.matrixWorld);
		group.matrixWorldNeedsUpdate=true;
		// Allocate instance buffers only within viewing range. Hysteresis
		// keeps the same rivulets when pacing beside a bank of windows.
		for(let i=0;i<panes.length;i++) {
			const p=panes[i]!;
			let wet=active.get(p);
			const distance=local.distanceToSquared(p.centre);
			if(!wet) {
				if(!raining || distance>36) continue;
				wet=wetPane(p,(i*.618034)%1);
				active.set(p,wet);
			}
			const {frame,drops}=wet;
			if(distance>49 || (!raining && !drops.count)) {
				release(p,wet);
				continue;
			}
			frame.position.copy(p.centre);
			if(p.hinge) frame.position.sub(p.hinge.pivot).applyAxisAngle(T.Object3D.DEFAULT_UP,p.hinge.angle).add(p.hinge.pivot);
			frame.position.y-=p.height/2;
			frame.rotation.y=p.yaw+(p.hinge?.angle ?? 0);
			wet.update(elapsed,w,wind);
		}
	}
	// Keep a single instance of the shader alive across dry stretches.
	// Otherwise disposing the last nearby pane also evicts its mirror
	// program, forcing a synchronous link on the next approach.
	function surveySample() {
		if(!panes.length) return;
		const {frame,drops}=wetPane(panes[0]!,0,1);
		group.remove(frame);
		frame.remove(drops);
		drops.count=1;
		return drops;
	}
	return {group,update,surveySample};
}
