import { seededRandom } from '#root/ts/math/random/seeded.js';
import * as T from 'three';
import { firstFloor, gardenFront, groundFloor, hallBayPlanes, houseOrigin, openCourt, roofProfile, serviceEnd, storey, surveyGLSL, tower, wallPlate, yardStore } from './country-house-plan.js';
import { estateLamps } from './estate-lanterns.js';
import type { Climate } from './weather.js';
import type { Wind } from './wind.js';

// Conservative shelter columns, in plan metres. Doors, glazing and furniture
// never have to participate in per-drop ray tests. The open court stays wet.
function shelterMap() {
	const cells = 4, west = -1, south = -1;
	const width = (serviceEnd + 2) * cells, height = 34 * cells;
	const data = new Uint8Array(width * height);
	function cover(x: number, z: number, roof: number) {
		const index = z * width + x;
		data[index] = Math.max(data[index]!, Math.ceil(roof * 10));
	}
	for (const [name,w,s,e,n] of [...groundFloor.rooms,...firstFloor.rooms]) {
		if (openCourt(name)) continue;
		const roof = yardStore(name) ? storey+1.5 : wallPlate+roofProfile.hall+1;
		for (let z=Math.floor((s-south-.18)*cells); z<Math.ceil((n-south+.18)*cells); z++)
			for (let x=Math.floor((w-west-.18)*cells); x<Math.ceil((e-west+.18)*cells); x++)
				cover(x,z,roof);
	}
	for (let z=0;z<height;z++) for (let x=0;x<width;x++) {
		const e=west+(x+.5)/cells, n=south+(z+.5)/cells;
		if (Math.hypot(e-tower.east,n-tower.north)<tower.radius+.24 ||
			(n<=gardenFront+.18 && hallBayPlanes.every(p=>p.east*e+p.north*n>=p.offset-.35)))
			cover(x,z,tower.deck+2*tower.radius);
	}
	const map = new T.DataTexture(data,width,height,T.RedFormat);
	map.needsUpdate = true;
	return {map,region:new T.Vector4(west,south,width/cells,height/cells)};
}

export function createEstateRain(estatePower={value:1}) {
	const count=12000, random=seededRandom(49121);
	const seeds = new Float32Array(count*6), ends = new Float32Array(count*2);
	for (let i=0;i<count;i++) {
		const x=random(), y=random(), z=random();
		seeds.set([x,y,z,x,y,z],6*i);
		ends[i*2+1]=1;
	}
	const geometry=new T.BufferGeometry();
	geometry.setAttribute('position',new T.BufferAttribute(seeds,3));
	geometry.setAttribute('tail',new T.BufferAttribute(ends,1));
	const shelter=shelterMap();
	const uniforms={
		time:{value:0}, drift:{value:new T.Vector2()}, wind:{value:new T.Vector2()},
		sky:{value:1}, estatePower, shelter:{value:shelter.map}, region:{value:shelter.region},
	};
	const material=new T.ShaderMaterial({
		transparent:true,depthWrite:false,uniforms,
		vertexShader:`
			attribute float tail;
			uniform float time, sky, estatePower;
			uniform vec2 drift,wind;
			uniform sampler2D shelter;
			uniform vec4 region;
			varying float opacity;
			varying float lamplight;
			float illumination(vec3 point, vec3 lamp, float bracket) {
				vec3 delta=point-lamp;
				float d2=dot(delta,delta);
				float opening=bracket==0. ? 1. : smoothstep(-.14,.14,delta.x*sign(bracket));
				return opening*(1.-smoothstep(4.,16.,d2))/(.18+d2);
			}
			void main() {
				vec3 span=vec3(36.,18.,36.);
				float size=fract(position.x*743.37+position.y*111.4);
				float speed=mix(4.,8.8,size);
				vec3 velocity=vec3(wind.x,-speed,wind.y);
				vec3 offset=vec3(drift.x,-time*speed,drift.y);
				vec3 centre=cameraPosition+mod(position*span+offset-cameraPosition+.5*span,span)-.5*span;
				vec3 survey=${surveyGLSL('centre')};
				lamplight=0.;
				if (sky<.5 && estatePower>0. && survey.y<7.) {
					${estateLamps.map(({x,y,z,projection}) =>
						`lamplight+=illumination(survey,vec3(${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}),${projection.toFixed(3)});`).join('\n')}
					lamplight*=estatePower*(1.-smoothstep(.03,.5,sky));
				}
				vec2 uv=(survey.zx-vec2(${houseOrigin.z},${houseOrigin.x})-region.xy)/region.zw;
				float roof=texture2D(shelter,uv).r*25.5;
				vec3 relative=centre-cameraPosition;
				float range=length(relative);
				// Both endpoints share visibility; clipping just one makes a spurious long line.
				if ((all(greaterThanEqual(uv,vec2(0.))) && all(lessThan(uv,vec2(1.))) && roof>0. && survey.y<roof+.09) || range<.18) {
					gl_Position=vec4(2.,2.,2.,1.); opacity=0.; return;
				}
				// Exposure integrates a short segment of the trajectory. A distant
				// unresolved droplet covers only a fraction of a raster pixel.
				opacity=(.17+.31*size)*(1.-smoothstep(11.,17.5,range))*(1.-smoothstep(7.,9.,abs(relative.y)))
					*min(1.,3.5/max(.1,range))*(1.-.42*tail);
				gl_Position=projectionMatrix*viewMatrix*vec4(centre-velocity*tail*.014,1.);
			}`,
		fragmentShader:`uniform float sky; varying float opacity; varying float lamplight;
			void main() {
				gl_FragColor=vec4(vec3(.64,.71,.78)*(.009+.991*sky)+vec3(1.,.61,.29)*lamplight,opacity);
				#include <tonemapping_fragment>
				#include <colorspace_fragment>
			}`,
	});
	const mesh=new T.LineSegments(geometry,material);
	mesh.name='Outdoor rainfall'; mesh.frustumCulled=false; mesh.visible=false; mesh.raycast=()=>{};
	material.addEventListener('dispose',()=>shelter.map.dispose());
	return {mesh,update(now:number,elapsed:number,wind:Wind,climate:Climate) {
		mesh.visible=climate.kind==='rain' && climate.wet>0;
		if (!mesh.visible) return;
		geometry.setDrawRange(0,2*Math.round(count*climate.wet));
		uniforms.time.value=now*.001;
		uniforms.wind.value.set(.72*wind.x,.72*wind.z);
		uniforms.drift.value.addScaledVector(uniforms.wind.value,Math.min(.1,elapsed));
		uniforms.sky.value=climate.daylight;
	}};
}
