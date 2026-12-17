import * as T from 'three';
import { cutGlass } from './cut-glass.js';
import { soundsLike } from './contact-material.js';
import type { SceneWorkshop } from './scene-workshop.js';

export function placeInkwell(w: SceneWorkshop, top: number) {
	// National Trust NT 546922: heavy bevelled glass around a cylindrical
	// ink reservoir, with a hinged brass collar. Model the hollow throat
	// and liquid independently so opening the cap exposes the meniscus.
	const bottle = new T.Group();
	bottle.position.set(0.93, top, -0.63);
	w.scene.add(bottle);
	const profile = (points: readonly (readonly [number, number])[], facets: number) => new T.LatheGeometry(
		points.map(([r, h]) => new T.Vector2(r, h)), facets
	);
	// Cut the four broad faces and the narrower diagonal faces into the
	// outside only. The drilled well and its rolled lip stay circular.
	const glassFoot = 0.034, wellRadius = 0.026;
	const diagonal = 1 + Math.tan(Math.PI / 6);
	const cornerSpan = glassFoot * diagonal;
	const outer = [
		[0,0],[0.029,0],[glassFoot,0.002],[0.0375,0.006],[0.038,0.008],
		[0.038,0.043],[0.037,0.045],[0.030,0.054],[0.0225,0.059],
	] as const;
	const throat = [
		[0.0205,0.061],[0.020,0.068],[0.016,0.068],[0.016,0.058],
		[0.023,0.053],[wellRadius,0.047],[wellRadius,0.021],[0.024,0.016],
		[0.019,0.012],[0.011,0.010],[0,0.010],
	] as const;
	const rings=[...outer,...throat], facets=48;
	const body=profile(rings,facets), positions=body.getAttribute('position');
	for (let i=0;i<=facets;i++) {
		// Closely spaced planes on either side of each arris catch a
		// narrow moving reflection as the visitor turns the bottle.
		const sector=Math.floor(i/4)*Math.PI/6, offset=[0,0.022,Math.PI/12,Math.PI/6-0.022][i%4]!;
		const angle=sector+offset, sx=Math.sin(angle), sz=Math.cos(angle);
		const square=Math.min(1/Math.max(Math.abs(sx),Math.abs(sz)),diagonal/(Math.abs(sx)+Math.abs(sz)));
		for (let j=0;j<rings.length;j++) {
			const index=i*rings.length+j, radius=rings[j]![0];
			if (j>=outer.length) continue;
			const edge=Math.abs(Math.abs(sx)+Math.abs(sz)-diagonal*Math.max(Math.abs(sx),Math.abs(sz)))<0.001;
			const corner=1+(square-1)*(j===outer.length-1 ? 0.58 : 1)-(edge ? 0.0038 : 0);
			positions.setXYZ(index,sx*radius*corner,positions.getY(index),sz*radius*corner);
		}
	}
	body.computeVertexNormals();
	const finish = { color: 0xffffff, roughness: 0.018, ior: 1.52, flatShading: true };
	const near = new T.MeshPhysicalMaterial({
		...finish, transmission: 1, thickness: 0.023,
		attenuationColor: new T.Color(0xd7eae1), attenuationDistance: 0.13,
	});
	const far = new T.MeshPhysicalMaterial({
		...finish, transparent: true, opacity: 0.12, depthWrite: false,
	});
	// The thick heel has a second reflecting interface. The room probe
	// supplies the reflection where a ray inside the glass meets the
	// polished underside beyond the glass–air critical angle.
	for (const pane of [near, far]) {
		pane.onBeforeCompile=shader=>{
			shader.vertexShader='varying vec3 bottlePoint;\n'+shader.vertexShader.replace(
				'#include <begin_vertex>','#include <begin_vertex>\nbottlePoint=position;');
			shader.fragmentShader='varying vec3 bottlePoint;\n'+shader.fragmentShader.replace('#include <opaque_fragment>',`
				#ifdef USE_ENVMAP
				if (bottlePoint.y < 0.024) {
					vec3 ray = refract(-normalize(vViewPosition),normal,1.0/1.52);
					vec3 localRay = inverseTransformDirection(ray,viewMatrix);
					vec2 heel = bottlePoint.xz-localRay.xz*bottlePoint.y/min(-0.001,localRay.y);
					float extent = max(max(abs(heel.x),abs(heel.y))/${glassFoot},(abs(heel.x)+abs(heel.y))/${cornerSpan});
					float trapped = (1.0-smoothstep(0.73,0.78,-localRay.y)) * step(localRay.y,-0.001);
					float weight = trapped*(1.0-smoothstep(0.88,1.04,extent))*(1.0-smoothstep(0.012,0.024,bottlePoint.y));
					vec3 baseNormal = transformDirection(vec3(0,1,0),viewMatrix);
					vec3 reflection = getIBLRadiance(-ray,baseNormal,0.055);
					// Looking through the heel toward the reservoir returns
					// the dark liquid instead of a bright room reflection.
					vec2 atInk=heel+localRay.xz*0.024/max(0.02,-localRay.y);
					reflection *= mix(vec3(0.10,0.15,0.29),vec3(1),smoothstep(${wellRadius * 0.7},${wellRadius + 0.001},length(atInk)));
					outgoingLight=mix(outgoingLight,reflection,weight*0.72);
				}
				#endif
				#include <opaque_fragment>`);
		};
		pane.customProgramCacheKey=()=> 'inkwell-heel';
	}
	bottle.add(cutGlass(body, 'Faceted ink bottle', near, far, 0.76));
	// The ink wets the cylindrical wall and pools in the rounded heel.
	// Its thinner lower and upper edges pass a little more blue light.
	const liquid=profile([[0,0.0101],[0.0108,0.0103],[0.0188,0.0123],[0.0238,0.0163],
		[0.0256,0.021],[0.0257,0.0392],[0.0257,0.0420]],48);
	const dye: number[]=[];
	const p=liquid.getAttribute('position');
	for (let i=0;i<p.count;i++) {
		const h=p.getY(i), edge=Math.min(1,Math.abs(h-0.029)/0.019);
		const tint=new T.Color().setRGB(0.0025+0.005*edge,0.004+0.014*edge,0.011+0.045*edge);
		dye.push(tint.r,tint.g,tint.b);
	}
	liquid.setAttribute('color',new T.Float32BufferAttribute(dye,3));
	const inkWall=new T.Mesh(liquid,soundsLike(new T.MeshPhysicalMaterial({
		vertexColors:true,roughness:0.24,ior:1.10,specularIntensity:0.25
	}),'glass'));
	inkWall.name='Blue-black ink reservoir';
	bottle.add(inkWall);
	const meniscus=new T.Mesh(profile([[0.0257,0.0420],[0.0251,0.0411],[0.0239,0.0404],
		[0.0223,0.0401],[0.018,0.0400],[0,0.0400]],48),
		soundsLike(new T.MeshPhysicalMaterial({color:0x07162a,roughness:0.065,ior:1.34}),'glass'));
	meniscus.name='Ink meniscus';
	bottle.add(meniscus);
	bottle.add(new T.Mesh(profile([
		[0.018, 0.062], [0.022, 0.062], [0.0225, 0.065], [0.021, 0.069],
		[0.016, 0.069], [0.016, 0.066],
	], 32), w.brass));
	const hinge = new T.Group();
	hinge.name = 'Inkwell lid';
	hinge.position.set(0, 0.069, -0.021);
	bottle.add(hinge);
	const lid = new T.Mesh(profile([
		[0, 0], [0.023, 0], [0.023, 0.003], [0.019, 0.004], [0.015, 0.007], [0, 0.008],
	], 32), w.brass);
	lid.position.z = 0.021;
	hinge.add(lid);
	const knuckle = new T.Mesh(w.cylinder, w.brass);
	knuckle.rotation.z = Math.PI / 2;
	knuckle.scale.set(0.003, 0.016, 0.003);
	hinge.add(knuckle);
	return { hinge, inkWall, meniscus };
}
