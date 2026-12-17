import * as T from 'three';
import { isRug } from './furniture-notes.js';
import { shell, studyWindows, windowHead, windowSill } from './room-dimensions.js';
import type { SceneWorkshop } from './scene-workshop.js';

// The floor and the writing leather receive light from the same apertures.
// Bake the fixed fittings once, retaining independent visibility for each
// window so the lighting still responds to closed curtains and nightfall.
interface ContactPlane {
	x: number; z: number; width: number; depth: number; height: number;
}

function renderContactField(renderer: T.WebGLRenderer, casters: readonly T.Object3D[],
	plane: ContactPlane, field: T.WebGLRenderTarget, temporary: { dispose(): void }[]) {
	const { x, z, height, width, depth } = plane;
	const minX = x - width / 2, minZ = z - depth / 2;
	const target = new T.WebGLRenderTarget(field.width, field.height);
	const tops = new T.WebGLRenderTarget(field.width, field.height);
	temporary.push(target, tops);
	const camera = new T.OrthographicCamera(-width / 2, width / 2, depth / 2, -depth / 2, 0.01, 1.21);
	camera.position.set(x, height - 0.11, z);
	camera.up.set(0, 0, 1);
	camera.lookAt(x, height, z);
	const studio = new T.Scene();
	studio.background = new T.Color(0);
	const depthMaterial = new T.MeshDepthMaterial({ side: T.DoubleSide, depthPacking: T.BasicDepthPacking });
	temporary.push(depthMaterial);
	studio.overrideMaterial = depthMaterial;
	studio.add(...casters);
	renderer.setRenderTarget(target);
	renderer.render(studio, camera);
	// The underside alone misses the vertical faces of feet and basket walls.
	// Look down as well, using the same clipping interval above the receiver.
	const upperCamera = camera.clone();
	upperCamera.position.y = height + 1.11;
	upperCamera.up.set(0, 0, -1);
	upperCamera.lookAt(x, height, z);
	renderer.setRenderTarget(tops);
	renderer.render(studio, upperCamera);
	// The two luminous windows have no WebGL shadow maps. Bake their
	// visibility into the spare channels of the floor contact field.
	const windowDepth = new T.MeshDepthMaterial({ side: T.DoubleSide, depthPacking: T.RGBADepthPacking });
	temporary.push(windowDepth);
	studio.overrideMaterial = windowDepth;
	studio.background = new T.Color(0xffffff);
	const apertureViews = studyWindows.map(opening => {
		// Four positions span the actual opening. Sampling only the middle
		// cannot tell which side of a chair leg still sees the window.
		const tile = 512;
		const map = new T.WebGLRenderTarget(tile * 2, tile * 2, { minFilter: T.NearestFilter, magFilter: T.NearestFilter });
		temporary.push(map);
		map.scissorTest = true;
		const projection: T.Matrix4[] = [];
		for (let i = 0; i < 4; i++) {
			const u = (i % 2 - 0.5) * opening.width * 0.5;
			const v = (Math.floor(i / 2) - 0.5) * (windowHead - windowSill) * 0.5;
			const eye = new T.PerspectiveCamera(148, 1, 0.05, 12);
			eye.position.set(opening.x + u * Math.cos(opening.yaw), (windowSill + windowHead) / 2 + v,
				opening.z - u * Math.sin(opening.yaw));
			eye.lookAt(eye.position.clone().add(new T.Vector3(Math.sin(opening.yaw), -0.48, Math.cos(opening.yaw))));
			eye.updateMatrixWorld();
			map.viewport.set(i % 2 * tile, Math.floor(i / 2) * tile, tile, tile);
			map.scissor.copy(map.viewport);
			renderer.setRenderTarget(map);
			renderer.render(studio, eye);
			projection.push(new T.Matrix4().multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse));
		}
		return { map, projection };
	});
	studio.clear();
	studio.overrideMaterial = null;

	const shade = new T.ShaderMaterial({
		uniforms: { underside: { value: target.texture }, tops: { value: tops.texture }, span: { value: new T.Vector2(width, depth) },
			southDepth: {value: apertureViews[0]!.map.texture}, westDepth: {value: apertureViews[1]!.map.texture},
			southProjection: {value: apertureViews[0]!.projection}, westProjection: {value: apertureViews[1]!.projection} },
		vertexShader: `
			varying vec2 coord;
			void main() { coord = uv; gl_Position = vec4(position.xy, 0., 1.); }
		`,
		fragmentShader: `
			#include <packing>
			uniform sampler2D underside, tops, southDepth, westDepth;
			uniform mat4 southProjection[4], westProjection[4];
			float viewDepth(sampler2D map, vec2 uv, vec2 tile) {
				float z = unpackRGBAToDepth(texture2D(map, (clamp(uv, 0.001, 0.999) + tile) * 0.5));
				return -perspectiveDepthToViewZ(z, 0.05, 12.);
			}
			float windowLight(sampler2D map, mat4 projection, vec3 receiverPoint, vec2 tile) {
				vec4 projected = projection * vec4(receiverPoint, 1.);
				vec2 uv = 0.5 + 0.5 * projected.xy / projected.w;
				if (projected.w <= 0. || any(greaterThan(abs(uv - 0.5), vec2(0.49)))) return 1.;
				float clear = 0.;
				// Each sample tests a slightly different direction across the aperture.
				// Its penumbra falls to zero as a leg approaches the pile.
				for (int i = 0; i < 8; ++i) {
					float a = float(i) * 2.39996, radius = sqrt((float(i) + 0.5) / 8.);
					vec2 direction = vec2(cos(a), sin(a)) * radius;
					float blocker = viewDepth(map, uv + direction * 0.004, tile);
					float spread = clamp(0.08 * (1. / max(blocker, 0.05) - 1. / projected.w), 0.0007, 0.018);
					clear += step(projected.w - 0.004, viewDepth(map, uv + direction * spread, tile));
				}
				return clear / 8.;
			}
			uniform vec2 span;
			varying vec2 coord;
			float clearance(vec2 at) {
				return max(0., (1. - texture2D(underside, at).r) * 1.20 - 0.10);
			}
			// Cosine-weighted sky hidden by a disc of radius r at height h.
			// Differences give the contribution of each annulus. In particular
			// a large table masks more sky than a narrow rail at the same height.
			float projectedCover(float r, float h) {
				return r*r / (r*r + max(0.000004, h*h));
			}
			void main() {
				float overhead = clearance(coord);
				float contact = 1. - smoothstep(0.012, 0.065, overhead);
				float blocked = 0.;
				for (int bearing = 0; bearing < 16; bearing++) {
					float a = (float(bearing) + 0.5) * 0.39269908;
					vec2 direction = vec2(cos(a), sin(a)) / span;
					float inner = 0.008;
					float sideCover = 0.;
					float covered = overhead < 1.09 ? projectedCover(inner, overhead) : 0.;
					for (int ring = 0; ring < 13; ring++) {
						float outer = inner * 1.55;
						float distanceM = (inner + outer) * 0.5;
						vec2 at = coord + direction * distanceM;
						float h = clearance(at);
						if (all(greaterThanEqual(at, vec2(0.))) && all(lessThanEqual(at, vec2(1.))) && h < 1.09) {
							// At floor level a nearby vertical face also hides the sky
							// from the horizon to the elevation of its upper edge.
							if (h < 0.018) {
								float top = 1.10 - (1. - texture2D(tops, vec2(at.x, 1. - at.y)).r) * 1.20;
								sideCover = max(sideCover, 1. - projectedCover(distanceM, max(0., top)));
							}
							covered += projectedCover(outer,h) - projectedCover(inner,h);
							contact = max(contact, (1. - smoothstep(0.012, 0.065, h))
								* exp(-distanceM / 0.032));
						}
						inner = outer;
					}
					blocked += clamp(max(covered, sideCover), 0., 1.);
				}
				float ao = 1. - 0.91 * blocked / 16.;
				vec2 world = coord * span + vec2(${minX}, ${minZ});
				vec3 receiver = vec3(world.x, ${(height + (height === 0 ? 0.008 : 0.001)).toFixed(4)}, world.y);
				vec2 clear = vec2(0.);
				for (int i = 0; i < 4; i++) {
					vec2 tile = vec2(mod(float(i), 2.), floor(float(i) * 0.5));
					clear += 0.25 * vec2(windowLight(southDepth, southProjection[i], receiver, tile),
						windowLight(westDepth, westProjection[i], receiver, tile));
				}
				// The indoor hemisphere is filled by the two windows. A blocked
				// path still receives a weaker, diffuse bounce from the room.
				// Weight each opening by projected area at this point on the floor.
				vec2 weights;
				${studyWindows.map((w, i) => `{
					vec3 toward = vec3(${w.x}, ${(windowHead+windowSill)/2}, ${w.z}) - receiver;
					float distance2 = max(dot(toward,toward), 0.0001);
					vec3 inward = vec3(${Math.sin(w.yaw)}, 0., ${Math.cos(w.yaw)});
					weights[${i}] = max(0., dot(inward, -toward)) * max(0., toward.y)
						* ${w.width * (windowHead-windowSill)} / (distance2 * distance2);
				}`).join('\n')}
				float openSky = dot(weights, clear) / max(0.00001, weights.x + weights.y);
				gl_FragColor = vec4(ao * mix(0.32, 1., openSky), clear, 1. - 0.81 * contact);
			}
		`,
	});
	const quad = new T.PlaneGeometry(2, 2);
	temporary.push(shade, quad);
	const screen = new T.Mesh(quad, shade);
	screen.frustumCulled = false;
	studio.add(screen);
	renderer.setRenderTarget(field);
	renderer.render(studio, camera);
}

function bakeSurfaceContact(renderer: T.WebGLRenderer, casters: readonly T.Object3D[],
	receivers: T.MeshStandardMaterial[], plane: ContactPlane) {
	const {x, z, width, depth} = plane;
	const minX = x - width / 2, minZ = z - depth / 2;
	const field = new T.WebGLRenderTarget(768, Math.round(768 * depth / width), { depthBuffer: false });
	function repaint() {
		const previous = renderer.getRenderTarget(), face = renderer.getActiveCubeFace();
		const mip = renderer.getActiveMipmapLevel(), xr = renderer.xr.enabled;
		const temporary: { dispose(): void }[] = [];
		try {
			renderer.xr.enabled = false;
			renderContactField(renderer, casters, plane, field, temporary);
		} finally {
			renderer.setRenderTarget(previous, face, mip);
			renderer.xr.enabled = xr;
			for (const resource of temporary) resource.dispose();
		}
	}
	repaint();
	for (const mat of receivers) {
		mat.aoMap = field.texture;
		const pileHeight = mat.userData.pileHeight as number | undefined;
		mat.customProgramCacheKey = () => pileHeight ? 'contact-pile' : 'contact-plane';
		mat.onBeforeCompile = shader => {
			if (pileHeight) {
				shader.uniforms.pileHeight = { value: pileHeight };
				shader.fragmentShader = 'uniform float pileHeight;\n' + shader.fragmentShader;
				// The foot presses the pile flat. Tilt its normal along the slope
				// of that indentation, in view space and in the same units as the rug.
				shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', `
					#include <normal_fragment_maps>
					float pile = pileHeight * texture2D(aoMap, vAoMapUv).a;
					vec3 dx = dFdx(-vViewPosition), dy = dFdy(-vViewPosition);
					vec3 across = cross(dy, normal), along = cross(normal, dx);
					float area = dot(dx, across);
					vec3 slope = across * dFdx(pile) + along * dFdy(pile);
					normal = normalize(normal - slope * sign(area) / max(abs(area), 1e-12));
				`);
			}
			shader.uniforms.contactPlane = { value: new T.Vector4(minX, minZ, 1 / width, 1 / depth) };
			shader.vertexShader = 'uniform vec4 contactPlane;\n' + shader.vertexShader;
			shader.fragmentShader = shader.fragmentShader.replace('#include <lights_physical_pars_fragment>', `
				#include <lights_physical_pars_fragment>
				#undef RE_Direct
				void RE_ContactLight(const in IncidentLight source, const in vec3 p,
					const in vec3 n, const in vec3 v, const in vec3 coat,
					const in PhysicalMaterial m, inout ReflectedLight result) {
					IncidentLight light = source;
					light.color *= texture2D(aoMap, vAoMapUv).a;
					RE_Direct_Physical(light, p, n, v, coat, m, result);
				}
				#define RE_Direct RE_ContactLight
				#if NUM_RECT_AREA_LIGHTS > 0
				#undef RE_Direct_RectArea
				void RE_SurfaceWindow(const in RectAreaLight source, const in vec3 p, const in vec3 n,
					const in vec3 v, const in vec3 coat, const in PhysicalMaterial m, inout ReflectedLight result) {
					RectAreaLight window = source;
					vec3 axis = inverseTransformDirection(cross(source.halfWidth, source.halfHeight), viewMatrix);
					vec4 field = texture2D(aoMap, vAoMapUv);
					float clear = abs(axis.x) > abs(axis.z) ? field.b : field.g;
					// At a foot or basket rim the depth map cannot resolve the
					// last fibres between the furniture and the raised pile.
					window.color *= min(clear, field.a);
					RE_Direct_RectArea_Physical(window, p, n, v, coat, m, result);
				}
				#define RE_Direct_RectArea RE_SurfaceWindow
				#endif
			`);
			shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `
				#include <uv_vertex>
				vec4 roomPoint = vec4(position, 1.);
				#ifdef USE_INSTANCING
					roomPoint = instanceMatrix * roomPoint;
				#endif
				vec2 receiverPoint = (modelMatrix * roomPoint).xz;
				vAoMapUv = (receiverPoint - contactPlane.xy) * contactPlane.zw;
			`);
		};
	}
	return { field, repaint };
}

// A foot receives reflected light from the same patch of rug that it shadows.
// Carry the baked visibility up the lowest part of each wooden support. The
// finish still responds normally to direct daylight and the electric lamps.
function shadeFurnitureFeet(subjects: SceneWorkshop['furniture']['subjects'], floor: T.Texture) {
	const bounds = new T.Box3(), finishes = new Set<T.MeshStandardMaterial>();
	for (const subject of subjects) {
		if (!['deskChair','bureauChair','desk','table'].includes(subject.kind)) continue;
		for (const part of subject.model.children) {
			if (!(part instanceof T.Mesh) || bounds.setFromObject(part).min.y > 0.025) continue;
			for (const finish of Array.isArray(part.material) ? part.material : [part.material]) {
				if (finish instanceof T.MeshStandardMaterial) finishes.add(finish);
			}
		}
	}
	for (const material of finishes) {
		const compile = material.onBeforeCompile.bind(material);
		const key = material.customProgramCacheKey();
		material.customProgramCacheKey = () => key + '-floor-bounce';
		material.onBeforeCompile = (shader, renderer) => {
			compile(shader,renderer);
			shader.uniforms.floorContact = {value:floor};
			shader.vertexShader = 'uniform sampler2D floorContact; varying float floorBounce;\n' + shader.vertexShader;
			shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
				#include <project_vertex>
				vec4 support = vec4(transformed, 1.);
				#ifdef USE_INSTANCING
					support = instanceMatrix * support;
				#endif
				support = modelMatrix * support;
				float nearPile = 1. - smoothstep(0.008, 0.14, support.y);
				vec2 fieldUv = (support.xz - vec2(${shell.east}, ${shell.south}))
					/ vec2(${shell.west-shell.east}, ${shell.north-shell.south});
				floorBounce = mix(1., texture2D(floorContact, fieldUv).r, nearPile);
			`);
			shader.fragmentShader = 'varying float floorBounce;\n' + shader.fragmentShader;
			shader.fragmentShader = shader.fragmentShader.replace('#include <aomap_fragment>', `
				#include <aomap_fragment>
				reflectedLight.indirectDiffuse *= floorBounce;
				reflectedLight.indirectSpecular *= floorBounce;
			`);
		};
	}
}

export function bakeStudyContacts(renderer: T.WebGLRenderer, workshop: SceneWorkshop,
	floorMaterials: T.MeshStandardMaterial[], blotter: ContactPlane & { material: T.MeshStandardMaterial },
	fittings: readonly T.Object3D[], wainscoting: readonly T.Mesh[]) {
	const floorCasters = workshop.furniture.subjects.filter(subject => subject.bounds.min.y <= 0.15 &&
		!isRug(subject.kind));
	// The foot of the panelling also occludes daylight where the boards
	// meet the wall. Render copies so the installed joinery stays in place.
	const skirting = wainscoting.map(piece => piece.clone(false));
	const floorContact = bakeSurfaceContact(renderer, [...floorCasters.map(subject => subject.model), ...skirting],
		floorMaterials, {
			x: (shell.east + shell.west) / 2, z: (shell.north + shell.south) / 2, height: 0,
			width: shell.west - shell.east, depth: shell.north - shell.south,
		});
	shadeFurnitureFeet(floorCasters, floorContact.field.texture);
	// Isolate the desk's fixed fittings from the insert itself. A loose
	// book or letter must take its shadow with it when the visitor picks it up.
	const bounds = new T.Box3();
	const deskCasters = workshop.furniture.subjects.filter(subject => subject.kind === 'desk')
		.flatMap(subject => subject.model.children)
		.filter(piece => bounds.setFromObject(piece).max.y > blotter.height + 0.001 &&
			bounds.min.y >= blotter.height - 0.001);
	const fixed = [...deskCasters, ...fittings].map(piece => {
		piece.updateWorldMatrix(true, false);
		const copy = piece.clone(false);
		copy.matrixAutoUpdate = false;
		copy.matrix.copy(piece.matrixWorld);
		return copy;
	});
	const deskContact = bakeSurfaceContact(renderer, fixed, [blotter.material], blotter);
	return {
		targets: [floorContact.field, deskContact.field],
		repaint() { floorContact.repaint(); deskContact.repaint(); },
	};
}
