import * as T from 'three';
import { reed } from './reed-optics.js';

export function privacyGlass(width:number) {
	const glass=new T.MeshPhysicalMaterial({color:0xf7fcfa,roughness:.10,transmission:.96,
		ior:reed.index,thickness:reed.thickness});
	glass.userData.leadedPane=true;
	glass.userData.optics='reeded';
	glass.userData.reed={pitch:reed.pitch,relief:reed.relief};
	glass.customProgramCacheKey=()=> 'rolled-privacy-glass-'+width;
	glass.onBeforeCompile=shader=>{
		const varying='varying vec2 paneCell; varying float flatFirst;\n';
		shader.vertexShader=varying+shader.vertexShader.replace('#include <begin_vertex>',
			'#include <begin_vertex>\n paneCell=uv; flatFirst=step(0.,normal.x+normal.z);');
		shader.fragmentShader=varying+shader.fragmentShader.replace('#include <normal_fragment_maps>',`
			#include <normal_fragment_maps>
			float phase=paneCell.x*${width/reed.pitch};
			vec3 tangent=cross(dFdy(-vViewPosition),normal)*dFdx(phase)
				+cross(normal,dFdx(-vViewPosition))*dFdy(phase);
			float slope=${2*Math.PI*reed.relief/reed.pitch}*sin(6.2831853*phase);
			normal=normalize(normal+tangent*inversesqrt(max(dot(tangent,tangent),1.e-16))*slope
				*(1.-smoothstep(.18,.5,fwidth(phase))));
		`);
		// Three projects the ray at the exit of a parallel slab. The rolled
		// face also changes its outgoing direction. Project that direction
		// against the background captured by the transmission pass.
		shader.fragmentShader=shader.fragmentShader.replace('#include <transmission_pars_fragment>',
			T.ShaderChunk.transmission_pars_fragment.replaceAll('position + transmissionRay;',`
				position + transmissionRay;
				vec3 flatNormal=normalize(cross(dFdx(position),dFdy(position)));
				flatNormal=faceforward(flatNormal,-v,flatNormal);
				vec3 inside=refract(-v,flatFirst>.5 ? flatNormal : n,1./ior);
				vec3 outgoing=refract(inside,flatFirst>.5 ? n : flatNormal,ior);
				if(dot(outgoing,outgoing)>.5) refractedRayExit+=outgoing*(flatFirst>.5 ? 2. : 25.);
			`)).replace('#include <transmission_fragment>','{\n#include <transmission_fragment>\n}');
	};
	return glass;
}
