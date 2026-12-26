import type { HearthRoom } from './country-house-plan.js';
import { indexSurface } from './rigid-parts.js';
import { fireSurface } from './fire-surfaces.js';
import type { HearthDraught } from './wind.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';

export function buildGrateFire(w: SceneWorkshop, x: number, front: number, targets:T.Object3D[] = []) {
	const position = new T.Vector3(x, 0.24, front + 0.055);
	const iron = w.mat(0x353432);
	for (const dx of [-0.24, 0.24])
		w.box(iron, x + dx, 0.13, front + 0.04, 0.019, 0.16, 0.14);
	for (const y of [0.135, 0.19])
		w.box(iron, x, y, front - 0.028, 0.5, 0.018, 0.015);
	// Open firebars support two irregular layers of coal. Small cinders fall below.
	for (let i = 0; i < 9; i++)
		w.box(
			iron,
			x + (i - 4) * 0.052,
			0.147,
			front + 0.052,
			0.012,
			0.014,
			0.154
		);
	const maps = fireSurface('coal');
	const embers = w.mat(0xffffff, {
		map: maps.skin,
		bumpMap: maps.skin,
		bumpScale: 0.0024,
		emissive: 0xffffff,
		emissiveMap: maps.heat,
		roughness: 0.97,
	});
	const lumps = Array.from({ length: 6 }, (_, k) => {
		const shape = new T.IcosahedronGeometry(1, 4);
		const pts = shape.getAttribute('position');
		for (let n = 0; n < pts.count; n++) {
			const a = pts.getX(n),
				b = pts.getY(n),
				c = pts.getZ(n);
			const r =
				0.9 +
				0.15 * Math.sin(4 * a + 3 * c + k) * Math.sin(5 * b - k) +
				0.09 * Math.cos(7 * c + 2 * a);
			pts.setXYZ(n, r * a, r * b, r * c);
		}
		// Preserve the continuous pre-deformation normals across the UV seams.
		indexSurface(shape);
		return shape;
	});
	let seed = 621;
	const random = () =>
		(seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
	for (let i = 0; i < 48; i++) {
		const upper = i >= 30,
			index = upper ? i - 30 : i,
			cols = upper ? 6 : 10;
		const col = index % cols,
			row = Math.floor(index / cols);
		const px =
			(col - (cols - 1) / 2) * (upper ? 0.065 : 0.044) +
			(random() - 0.5) * 0.022;
		const z = (row - 1) * 0.045 + (random() - 0.5) * 0.023;
		w.solid(
			lumps[i % lumps.length]!,
			embers,
			x + px,
			(upper ? 0.196 : 0.166) + random() * 0.014,
			position.z + z,
			0.028 + random() * 0.022,
			0.022 + random() * 0.016,
			0.029 + random() * 0.012,
			random() * 3,
			random() * 6,
			random() * 2
		);
	}
	const ash = w.mat(0x63594e, { roughness: 1, map: maps.skin });
	for (let i = 0; i < 45; i++) {
		const r = 0.002 + 0.008 * random();
		w.solid(
			lumps[i % 6]!,
			ash,
			x + (random() - 0.5) * 0.55,
			0.048 + r * 0.4,
			front - 0.07 + (random() - 0.5) * 0.13,
			r,
			r * 0.46,
			r * 0.8,
			0,
			random() * 6,
			0
		);
	}
	embers.addEventListener('dispose', () => maps.heat?.dispose());
	const flame = flameMaterial();
	const tongues = w.mesh(w.cube, flame, x, 0.359, position.z);
	tongues.name = 'Coal fire';
	tongues.userData.emitsLight = true;
	tongues.scale.set(0.5, 0.38, 0.145);

	const glow = new T.PointLight(0xff9c46, 0, 3.5, 0.7);
	glow.name = 'Firelight';
	glow.position.set(x, 0.27, front + 0.042);
	glow.castShadow = false;
	// The mouth admits firelight onto the hearthstone through the front bars.
	const spill = new T.SpotLight(0xff9c46, 0, 3.5, 1.22, 0.6, 1);
	spill.position.copy(glow.position);
	spill.target.position.set(x, 0.04, front - 0.52);
	// Both lobes originate in the grate and share its baked visibility.
	w.scene.add(glow, spill, spill.target);
	const fire=fireController(position,tongues,embers,glow,spill);
	const damper=grateDamper(w.scene,x+.20,.118,front-.048,iron,fire.setOpen);
	targets.push(...damper.children);
	return fire;
}

function flameMaterial() {
	// Integrate moving wisps through a single small volume, sampled along each eye's ray.
	return new T.ShaderMaterial({
		uniforms: {
			time: { value: 0 },
			strength: { value: 0 },
			lean: { value: new T.Vector2() },
			draw: { value: 0 },
		},
		transparent: true,
		depthWrite: false,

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
			uniform float draw;
			uniform vec2 lean;

			float hash3(vec3 p) {
                    p=fract(p*vec3(.1031,.11369,.13787));
                    p+=dot(p,p.yxz+19.19);
                    return fract((p.x+p.y)*p.z);
                }
                float noise3(vec3 p) {
                    vec3 i=floor(p), f=fract(p);
                    f=f*f*(3.-2.*f);
                    vec4 v=mix(vec4(hash3(i),hash3(i+vec3(0,1,0)),hash3(i+vec3(0,0,1)),hash3(i+vec3(0,1,1))),
                        vec4(hash3(i+vec3(1,0,0)),hash3(i+vec3(1,1,0)),hash3(i+vec3(1,0,1)),hash3(i+1.)),f.x);
                    return mix(mix(v.x,v.y,f.y),mix(v.z,v.w,f.y),f.z);
                }
			void main() {
				vec3 dir=normalize(entry-eye);
				vec3 face=mix(vec3(-1.),vec3(1.),step(vec3(0.),dir));
				vec3 farSide=(0.5-entry*face)/max(abs(dir),vec3(.00001));
				float stride=min(min(farSide.x,farSide.y),farSide.z)/48.;
                float jitter=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
				vec3 light=vec3(0.);
                float transmission=1.;
                for(int i=0;i<48;i++){
                    vec3 p=entry+(float(i)+jitter)*stride*dir;
                    float h=(p.y+.5)/max(.02,strength*(1.+.1*draw));
                    vec3 flow=vec3(p.x*9.,h*3.-time*2.6,p.z*2.4);
                    float eddy=noise3(flow);
                    float fold=noise3(flow*2.24+2.*eddy);
                    vec2 foot=p.xz-lean*h*h+(.06+.31*h)*vec2(eddy-.5,fold-.5);
                    float channels=noise3(vec3(foot.x*17.,.8,foot.y*4.));
                    float clinker=noise3(vec3(foot.x*12.3,foot.y*7.2,7.1));
                    float root=.036+.18*clinker;
                    float vent=smoothstep(.34,.68,channels+.17*(eddy-.5));
                    float fuel=.07+.87*channels+.55*(eddy-.5)+.33*(fold-.5);
                    float gap=mix(vent,1.,smoothstep(root+.045,.48,h));
                    float envelope=fuel-h-1.55*abs(foot.y)-2.2*foot.x*foot.x;
                    // Thin, convected folds of luminous soot within the broader plume.
                    vec3 curl=flow*3.6+vec3(2.6*fold,eddy,2.*fold);
                    float wrinkle=noise3(curl)+.25*noise3(2.1*curl);
                    float sheet=smoothstep(-.045,.07,envelope+.095*(wrinkle-.63));
                    float seam=(1.-smoothstep(.015,.19,abs(wrinkle-.60)));
                    float edge=(1.-smoothstep(.38,.49,abs(p.x)))*(1.-smoothstep(.32,.49,abs(p.z)));
                    float opacity=1.-exp(-stride*edge*smoothstep(root-.045,root+.035,h)*gap*strength*((5.7+12.*seam)*sheet));
                    // Soot cools as the entrained air thins the tip of each tongue.
                    float temp=clamp(.14+1.65*envelope+.32*(1.-h)+.12*(fold-.5)+.36*(wrinkle-.62)+.16*(seam-.5),0.,1.);
                    vec3 colour=vec3(.97,.038+.89*temp*temp,.002+.23*pow(temp,4.));
                    float jet=vent*smoothstep(.58,.79,clinker)*(1.-smoothstep(root,root+.075,h));
                    colour=mix(colour,vec3(.23,.14,.30),.45*jet);
                    light+=transmission*opacity*colour;
                    transmission*=1.-opacity;
                }
                float alpha=1.-transmission;
                gl_FragColor=vec4(light/max(.0001,alpha),alpha);
                #include <colorspace_fragment>
			}`,
	});
}

function grateDamper(parent:T.Object3D,x:number,y:number,z:number,iron:T.Material,setOpen:(open:boolean)=>void) {
	const pull=new T.Group();
	pull.name='Grate draught control';
	pull.position.set(x,y,z);
	const handle=new T.Mesh(new T.SphereGeometry(.025,12,8),iron);
	handle.scale.set(1.35,.68,.82);
	pull.add(handle);
	parent.add(pull);
	let open=true;
	pull.userData.operate=()=>{
		open=!open;
		handle.position.y=open ? 0 : -.02;
		setOpen(open);
	};
	handle.userData.pressSwitch=pull.userData.operate;
	return pull;
}

function fireController(position:T.Vector3,tongues:T.Mesh<T.BufferGeometry,T.ShaderMaterial>,
	embers:T.MeshStandardMaterial,glow:T.PointLight,spill?:T.SpotLight) {
	let open=true;
	let radiance=0,emberRadiance=0;
	const flame=tongues.material;
	tongues.visible=false;
	embers.emissiveIntensity=0;
	let strength = 0;
	return {
		position,
		source: glow,
		setOpen(value:boolean) {
			open=value;
			tongues.visible=open && strength>0;
			glow.intensity=open ? radiance : 0;
			if(spill) spill.intensity=.75*glow.intensity;
			embers.emissiveIntensity=open ? emberRadiance : 0;
		},
		advance(lit: boolean, dt: number, draught: HearthDraught) {
			strength = T.MathUtils.damp(
				strength,
				lit ? 1 : 0,
				lit ? 2.6 : 4,
				dt
			);
			if (!lit && strength < 0.003) strength = 0;
			flame.uniforms.lean!.value.set(draught.leanX, draught.leanZ);
			flame.uniforms.draw!.value = draught.draw;
			const time = (flame.uniforms.time!.value += dt * (1 + 0.3 * draught.draw));
			tongues.visible = open && strength > 0;
			flame.uniforms.strength!.value = strength;
			emberRadiance =
				strength * (1 + 0.18 * draught.heat) * (1.35 + 0.12 * Math.sin(time * 1.9));
			embers.emissiveIntensity=open ? emberRadiance : 0;
			radiance =
				strength *
				(1.6 + 0.22 * draught.heat +
					0.23 * Math.sin(time * 7.1) +
					0.13 * Math.sin(time * 12.7));
			glow.intensity=open ? radiance : 0;
			if(spill) spill.intensity = glow.intensity * 0.75;
			return open ? strength : 0;
		},
	};
}

// Fit the same volumetric flame to the fuel bed of an existing open grate.
export function houseGrates() {
	const maps=fireSurface('coal');
	const lump=new T.IcosahedronGeometry(1,1), box=new T.BoxGeometry();
	const fires:(ReturnType<typeof fireController> & {room:Exclude<HearthRoom,'Study'>})[]=[];
	function fit(room:Exclude<HearthRoom,'Study'>,parent:T.Group, x:number,bed:number,z:number,width:number,height:number,depth:number,placement?:T.Matrix4) {
		const grate=new T.Group();
		grate.position.set(-x,bed,z);
		if(placement) grate.applyMatrix4(placement);
		parent.add(grate);
		const material=new T.MeshStandardMaterial({color:0xffffff,map:maps.skin,roughness:.95,emissive:0xffffff,emissiveMap:maps.heat});
		const coal=new T.InstancedMesh(lump,material,27), pose=new T.Object3D();
		for(let i=0;i<coal.count;i++){
			pose.position.set(((i%9-4)+.17*Math.sin(3*i))*width/9,.014*Math.sin(i),
				(Math.floor(i/9)-1)*depth*.27);
			pose.rotation.set(i*.73,i*1.27,i*.31);
			pose.scale.set(width*.075,.047+.008*Math.sin(i),depth*.24);
			pose.updateMatrix();
			coal.setMatrixAt(i,pose.matrix);
		}
		grate.add(coal);
		const tongues=new T.Mesh(box,flameMaterial());
		tongues.scale.set(width,height,depth);
		tongues.position.y=height/2;
		tongues.material.uniforms.time!.value=17.3*fires.length;
		const hearthGlow=new T.PointLight(0xff9c46,0,3.5,.7);
		hearthGlow.name=parent.name+' firelight';
		// Place the luminous centre in the flames above the fuel bed.
		hearthGlow.position.y=height*.54;
		grate.add(tongues,hearthGlow);
		const fire=fireController(new T.Vector3(),tongues,material,hearthGlow);
		grateDamper(grate,width*.38,-.055,-depth*.56,new T.MeshStandardMaterial({color:0x423c33,metalness:.56,roughness:.48}),fire.setOpen);
		fires.push(Object.assign(fire,{room}));
	}
	return {fit,fires};
}
