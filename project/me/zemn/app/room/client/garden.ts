import { studyWindows } from './room-dimensions.js';
import { buildGardenEntrance, footOfSteps } from './garden-entrance.js';
import { gardenGate, gravelSurface } from './garden-path.js';
import * as T from 'three';
import type { Climate } from './weather.js';

// Looking out through the sash faces south. World +X is west and +Z is north.
export function solarDirection(latitude: number, dec: number, ha: number) {
	const lat = (latitude * Math.PI) / 180;
	return new T.Vector3(
		Math.cos(dec) * Math.sin(ha),
		Math.sin(lat) * Math.sin(dec) +
			Math.cos(lat) * Math.cos(dec) * Math.cos(ha),
		Math.cos(lat) * Math.sin(dec) -
			Math.sin(lat) * Math.cos(dec) * Math.cos(ha)
	);
}

export const gardenHeight = (x: number, z: number) =>
	-0.74 +
	0.12 * Math.sin(x * 0.3 + z * 0.14) +
	0.07 * Math.cos(z * 0.47 - x * 0.23) +
	Math.max(0, -z - 30) * (0.12 + 0.07 * Math.sin(x * 0.1 + z * 0.09));

export function buildGarden(scene: T.Scene) {
	const garden = new T.Group();
	garden.name = 'South garden';
	scene.add(garden);
	let seed = 14281;
	const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	const height = gardenHeight;
	const wallZ = -13,
		gateX = 0.45;
	const approach = new T.CubicBezierCurve(
		footOfSteps,
		new T.Vector2(gateX - 0.3, footOfSteps.y),
		new T.Vector2(gateX, wallZ + 2.7),
		new T.Vector2(gateX, wallZ)
	);
	const orchardPathX = (z: number) =>
		gateX +
		1.6 * (1 - Math.cos((z - wallZ) * 0.17)) +
		0.001 * (z - wallZ) ** 2;
	buildGardenEntrance(garden, height(footOfSteps.x, footOfSteps.y) + 0.045);
	const grit = gravelSurface(random);
	const lawn = new T.MeshLambertMaterial({ vertexColors: true, map: grit });
	const soil = new T.PlaneGeometry(154, 140, 120, 150);
	soil.rotateX(-Math.PI / 2);
	soil.translate(0, 0, -10);
	const vertices = soil.getAttribute('position'),
		colors = [];
	const color = new T.Color();
	for (let i = 0; i < vertices.count; i++) {
		const x = vertices.getX(i),
			z = vertices.getZ(i);
		vertices.setY(i, height(x, z));
		soil.getAttribute('uv').setXY(i, x * 0.7, z * 0.7);
		color
			.setRGB(0.13, 0.21, 0.068)
			.multiplyScalar(
				0.72 + 0.18 * Math.sin(z * 0.28 + x * 0.5) + random() * 0.22
			);
		colors.push(color.r, color.g, color.b);
	}
	soil.setAttribute('color', new T.Float32BufferAttribute(colors, 3));
	soil.computeVertexNormals();
	const turf = new T.Mesh(soil, lawn);
	turf.receiveShadow = true;
	garden.add(turf);
	const pathUV = [];
	const points = [],
		indices = [];
	for (let i = 0; i <= 170; i++) {
		const t = Math.min(i / 24, 1);
		const centre = approach.getPoint(t);
		const tangent = approach.getTangent(t);
		if (i > 24) {
			centre.y = wallZ - (i - 24) * 0.44;
			centre.x = orchardPathX(centre.y);
			tangent
				.set(orchardPathX(centre.y - 0.01) - centre.x, -0.01)
				.normalize();
		}
		const width =
			0.78 + 0.045 * Math.sin(i * 0.17) + 0.035 * Math.cos(i * 0.71);
		for (const edge of [-1, 1]) {
			const offset = edge * (width + random() * 0.065);
			const x = centre.x - tangent.y * offset,
				z = centre.y + tangent.x * offset;
			points.push(x, height(x, z) + 0.045, z);
			pathUV.push(x * 0.9, z * 0.9);
		}
		if (i) {
			const k = i * 2;
			indices.push(k - 2, k - 1, k, k, k - 1, k + 1);
		}
	}
	const gravel = new T.BufferGeometry();
	gravel.setAttribute('position', new T.Float32BufferAttribute(points, 3));
	gravel.setAttribute('uv', new T.Float32BufferAttribute(pathUV, 2));
	gravel.setIndex(indices);
	gravel.computeVertexNormals();
	const walk = new T.Mesh(
		gravel,
		new T.MeshLambertMaterial({ color: 0xbcae91, map: grit })
	);
	walk.receiveShadow = true;
	garden.add(walk);

	// Batch individual limbs, crown clusters and bricks by geometry.
	const pose = new T.Object3D(),
		up = new T.Vector3(0, 1, 0);
	const limbs: T.Matrix4[] = [],
		crowns: T.Matrix4[] = [],
		bricks: T.Matrix4[] = [];
	function branch(
		start: T.Vector3,
		direction: T.Vector3,
		length: number,
		radius: number,
		depth: number
	) {
		const tip = start.clone().addScaledVector(direction, length);
		// Side shoots break the silhouette between major scaffold forks.
		if (depth > 0 && depth < 4) {
			const from = start.clone().lerp(tip, 0.3 + 0.35 * random());
			const shoot = direction
				.clone()
				.multiplyScalar(0.4)
				.add(
					new T.Vector3(
						random() - 0.5,
						0.3 + random() * 0.6,
						random() - 0.5
					)
				)
				.normalize();
			branch(from, shoot, length * 0.54, radius * 0.34, 0);
		}
		pose.position.copy(start).lerp(tip, 0.5);
		pose.quaternion.setFromUnitVectors(up, direction);
		pose.scale.set(radius, length, radius);
		pose.updateMatrix();
		limbs.push(pose.matrix.clone());
		if (!depth) {
			pose.position.copy(tip);
			pose.scale.set(
				0.77 + random() * 0.53,
				0.61 + random() * 0.45,
				0.81 + random() * 0.4
			);
			pose.rotation.set(random(), random() * 6, random());
			pose.updateMatrix();
			crowns.push(pose.matrix.clone());
			return;
		}
		const phase = random() * 6;
		const forks = depth < 3 || random() < 0.46 ? 2 : 3;
		for (let j = 0; j < forks; j++) {
			const a = phase + j * 2.39 + random() * 0.95;
			const next = direction
				.clone()
				.multiplyScalar(0.44 + random() * 0.62)
				.add(
					new T.Vector3(
						Math.cos(a) * 0.78,
						-0.4 + random() * 0.85,
						Math.sin(a) * 0.78
					)
				)
				.normalize();
			branch(
				tip,
				next,
				length * (0.61 + random() * 0.16),
				radius * 0.55,
				depth - 1
			);
		}
	}
	const trunks: T.Vector3[] = [];
	for (let i = 0; i < 65; i++) {
		const westOrchard = i >= 46;
		const z = westOrchard ? -12 + random() * 36 : -10 - random() * 55;
		const x = westOrchard ? 11 + random() * 21 : (random() - 0.5) * (18 - z * 0.65);
		if (
			Math.abs(x - orchardPathX(z)) < 3.9 ||
			(z > -27 && Math.abs(x + 2) < 7)
		)
			continue;
		const root = new T.Vector3(x, height(x, z), z);
		trunks.push(root);
		const lean = new T.Vector3(
			random() * 0.38 - 0.19,
			1,
			random() * 0.38 - 0.19
		).normalize();
		branch(root, lean, 0.95 + random() * 2.9, 0.1 + random() * 0.18, 5);
	}
	// Contact shade anchors the trees beyond the indoor shadow map's coverage.
	const grass = soil.getAttribute('color');
	for (let i = 0; i < vertices.count; i++) {
		const x = vertices.getX(i),
			z = vertices.getZ(i);
		let shade = 1;
		for (const root of trunks) {
			const dx = x - root.x,
				dz = z - root.z;
			if (Math.abs(dx) < 4 && Math.abs(dz) < 4)
				shade = Math.min(
					shade,
					1 - 0.46 * Math.exp(-(dx * dx + dz * dz) * 0.51)
				);
		}
		grass.setXYZ(
			i,
			grass.getX(i) * shade,
			grass.getY(i) * shade,
			grass.getZ(i) * shade
		);
	}
	const opening = gateX;
	gardenGate(garden, opening, wallZ);
	for (let row = 0; row < 8; row++)
		for (let i = -53; i < 54; i++) {
			const x = i * 0.42 + (row % 2) * 0.21;
			if (Math.abs(x - opening) < 1.22) continue;
			pose.position.set(x, -0.86 + 0.113 * row, wallZ);
			pose.rotation.set(0, 0, 0);
			pose.scale.set(0.414, 0.109, 0.26);
			pose.updateMatrix();
			bricks.push(pose.matrix.clone());
		}
	function batch(
		name: string,
		geo: T.BufferGeometry,
		mat: T.MeshLambertMaterial,
		matrices: T.Matrix4[],
		slots?: number[]
	) {
		const mesh = new T.InstancedMesh(geo, mat, matrices.length);
		mesh.name = name;
		matrices.forEach((m, i) => {
			const slot = slots?.[i] ?? i;
			mesh.setMatrixAt(slot, m);
			mesh.setColorAt(slot, new T.Color().setScalar(0.7 + 0.3 * random()));
		});
		mesh.castShadow = mesh.receiveShadow = true;
		garden.add(mesh);
		return mesh;
	}
	batch(
		'Garden wall',
		new T.BoxGeometry(),
		new T.MeshLambertMaterial({ color: 0xaf7960 }),
		bricks
	);
	batch(
		'Orchard branches',
		new T.CylinderGeometry(0.58, 1, 1, 7),
		new T.MeshLambertMaterial({ color: 0x675447 }),
		limbs
	);
	const leaves = new T.MeshLambertMaterial({
		color: 0x6e8549,
		flatShading: true,
	});
	// Crown clusters are generated one tree at a time. Scatter their draw
	// slots so changing the instance count affects the whole orchard.
	const crownSlots = Array.from(crowns.keys());
	const shuffleSeed = seed;
	for (let i = crownSlots.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1));
		[crownSlots[i], crownSlots[j]] = [crownSlots[j]!, crownSlots[i]!];
	}
	seed = shuffleSeed;
	const green = new T.Color(0x748b55);
	const russet = new T.Color(0xb0803e);
	const foliage = batch(
		'Orchard foliage',
		new T.IcosahedronGeometry(1, 1),
		leaves,
		crowns,
		crownSlots
	);

	// Evergreen hedging shelters the near orchard even after the fruit trees drop their leaves.
	const boxwood: T.Matrix4[] = [];
	for (let i = 0; i < 190; i++) {
		const x = -14 + random() * 30;
		if (Math.abs(x - gateX) < 1.65) continue;
		const z = wallZ - 0.8 - random() * 0.78;
		const radius = 0.28 + random() * 0.45;
		pose.position.set(x, height(x, z) + 0.32 + random() * 0.45, z);
		pose.rotation.set(random(), random() * Math.PI, random());
		pose.scale.set(radius, radius * 1.22, radius * 0.82);
		pose.updateMatrix();
		boxwood.push(pose.matrix.clone());
		const centre = pose.position.clone();
		for (let j = 0; j < 14; j++) {
			const az = random() * Math.PI * 2,
				rise = random() * 1.8 - 0.8;
			const side = Math.sqrt(1 - rise * rise);
			pose.position.set(
				centre.x + Math.cos(az) * side * radius,
				centre.y + rise * radius * 1.18,
				centre.z + Math.sin(az) * side * radius * 0.85
			);
			const tuft = radius * (0.12 + random() * 0.22);
			pose.scale.set(tuft, tuft * 1.1, tuft);
			pose.updateMatrix();
			boxwood.push(pose.matrix.clone());
		}
	}
	batch(
		'Evergreen shelter hedge',
		new T.IcosahedronGeometry(1, 1),
		new T.MeshLambertMaterial({ color: 0x52613c }),
		boxwood
	);

	// Fallen orchard leaves gather in the lee of the wall and along the gravel verge.
	const litter: T.Matrix4[] = [];
	for (let i = 0; i < 1800; i++) {
		const t = random();
		const edge = approach.getPoint(t),
			tangent = approach.getTangent(t);
		const offset =
			(random() < 0.5 ? -1 : 1) * (0.74 + random() ** 1.8 * 0.58);
		const x = edge.x - tangent.y * offset;
		const z = edge.y + tangent.x * offset;
		pose.position.set(
			x,
			height(x, z) + (Math.abs(offset) < 0.85 ? 0.052 : 0.018),
			z
		);
		pose.rotation.set(-Math.PI / 2 + random() * 0.25, 0, random() * 6.28);
		pose.scale.set(0.012 + random() * 0.022, 0.018 + random() * 0.036, 1);
		pose.updateMatrix();
		litter.push(pose.matrix.clone());
	}
	const leafShape = new T.Shape();
	leafShape.moveTo(0, -1);
	leafShape.quadraticCurveTo(-1, 0, 0, 1);
	leafShape.quadraticCurveTo(1, 0, 0, -1);
	const fallen = batch(
		'Leaves on the orchard walk',
		new T.ShapeGeometry(leafShape, 3),
		new T.MeshLambertMaterial({ color: 0x986e40, side: T.DoubleSide }),
		litter
	);
	fallen.castShadow = false;
	// Three computes bounds lazily from the active instances. Cache the full
	// extents before the first season can reduce either batch to zero.
	foliage.computeBoundingSphere();
	fallen.computeBoundingSphere();
	// The indoor pendant's diffuse fill must not light the grounds after sunset.
	const outdoorColours = new Map<T.MeshLambertMaterial, T.Color>();
	garden.traverse(part => {
		if (
			part instanceof T.Mesh &&
			part.material instanceof T.MeshLambertMaterial
		)
			outdoorColours.set(part.material, part.material.color.clone());
	});
	// Integrate the visible sky hemisphere on the grounds and exterior. These
	// surfaces share indoor scene lights, which have no view of the night sky.
	// Preserve the brick and slate maps and distinguish the two wall normals.
	const blockedSky = { value: new T.Color(0) };
	const blockedGround = { value: new T.Color(0) };
	const skyIrradiance = { value: 0 };
	for (const material of outdoorColours.keys()) {
		material.onBeforeCompile = shader => {
			shader.uniforms.blockedSky = blockedSky;
			shader.uniforms.blockedGround = blockedGround;
			shader.uniforms.studySkyIrradiance = skyIrradiance;
			shader.vertexShader = 'varying vec3 exteriorNormal;\n' + shader.vertexShader.replace(
				'#include <defaultnormal_vertex>',
				'#include <defaultnormal_vertex>\nexteriorNormal = inverseTransformDirection(transformedNormal, viewMatrix);'
			);
			shader.fragmentShader = 'varying vec3 exteriorNormal; uniform float studySkyIrradiance; uniform vec3 blockedSky, blockedGround;\n' + shader.fragmentShader.replace(
				'#include <lights_fragment_end>',
				`irradiance += mix(blockedGround, blockedSky, 0.5 + 0.5 * dot(geometryNormal, viewMatrix[1].xyz));
				#include <lights_fragment_end>`
			).replace(
				'#include <opaque_fragment>',
				`float skyView = 0.19 + 0.81 * max(0.0, dot(normalize(exteriorNormal), normalize(vec3(0.68, 0.72, -0.12))));
				outgoingLight += diffuseColor.rgb * vec3(0.58, 0.77, 1.0) * studySkyIrradiance * skyView;
				#include <opaque_fragment>`
			);
		};
	}
	const uniforms = {
		solar: { value: new T.Vector3() },
		day: { value: 1 },
		cloud: { value: 0 },
		warm: { value: 0 },
		beam: { value: 1 },
		drift: { value: 0 },
	};
	const sky = new T.Mesh(
		new T.SphereGeometry(1, 40, 20),
		new T.ShaderMaterial({
			side: T.BackSide,
			depthWrite: false,
			uniforms,
			vertexShader: `varying vec3 sight; void main(){sight=position;vec4 p=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);gl_Position=p.xyww;}`,
			fragmentShader: `varying vec3 sight;uniform vec3 solar;uniform float day,cloud,warm,beam,drift;
		float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
		float noise(vec2 p){vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);}
		void main(){vec3 d=normalize(sight);float alt=max(d.y,0.);vec3 sky=mix(vec3(.61,.74,.84),vec3(.105,.32,.68),sqrt(alt));
		float towardsSun=dot(normalize(d.xz+vec2(.0001)),normalize(solar.xz+vec2(.0001)))*.5+.5;
		sky=mix(sky,vec3(1.,.46,.20),warm*exp(-5.*alt)*(.12+.8*towardsSun*towardsSun));vec2 p=d.xz/(alt+.18)*1.45+vec2(drift,.0);
		float field=.57*noise(p)+.28*noise(2.*p)+.15*noise(4.*p);
		float cover=smoothstep(.86-cloud*.78,1.06-cloud*.78,field);
		sky=mix(sky,mix(vec3(.32,.39,.46),vec3(.9,.89,.84),field),cover);
		float separation=length(d-solar);float disc=1.-smoothstep(.00465-fwidth(separation)*.5,.00465+fwidth(separation)*.5,separation);
		vec3 sunColor=mix(vec3(1.,.91,.68),vec3(1.,.45,.16),warm);
		vec3 light=mix(vec3(.00045,.0009,.0025),sky,day)+sunColor*(18.*disc+.34*exp(-separation*20.))*beam*(1.-cover);
		gl_FragColor=vec4(light,1.);
		#include <tonemapping_fragment>
		#include <colorspace_fragment>
		}`,
		})
	);
	sky.name = 'Solar sky';
	sky.frustumCulled = false;
	sky.renderOrder = -100;
	sky.raycast = () => {};
	garden.add(sky);
	const fog = new T.Fog(new T.Color(), 14, 76);
	scene.fog = fog;
	// A window-height probe captures the same garden for refraction and polished fittings.
	const probeScene = new T.Scene();
	probeScene.fog = fog;
	const probeSun = new T.DirectionalLight(),
		probeSky = new T.HemisphereLight();
	probeScene.add(probeSun, probeSky);
	const target = new T.WebGLCubeRenderTarget(128, {
		generateMipmaps: true,
		minFilter: T.LinearMipmapLinearFilter,
	});
	const probe = new T.CubeCamera(0.05, 120, target);
	probe.position.set(studyWindows[0].x, 1.8, -3.5);
	let previousProbe = '';
	return {
		target,
		turf,
		// Both scene and probe carry the transmitted hemisphere. Exterior materials
		// receive the blocked portion too, before the usual Lambert response.
		setWindowLight(light: T.HemisphereLight, diffuse: number, uncovered: number) {
			light.intensity = diffuse * (0.18 + 0.82 * uncovered);
			const blocked = diffuse - light.intensity;
			blockedSky.value.copy(light.color).multiplyScalar(blocked);
			blockedGround.value.copy(light.groundColor).multiplyScalar(blocked);
		},
		update(
			w: Climate,
			date: Date,
			renderer: T.WebGLRenderer,
			sun: T.DirectionalLight,
			skyLight: T.HemisphereLight,
			direction: T.Vector3,
			refreshProbe: boolean
		) {
			uniforms.solar.value.copy(direction);
			uniforms.day.value = w.daylight;
			uniforms.cloud.value = w.cloud;
			uniforms.warm.value = w.twilight;
			uniforms.beam.value =
				w.direct * T.MathUtils.smoothstep(direction.y, 0, 0.012);
			uniforms.drift.value = ((date.getTime() / 3600000) % 4096) * 0.09;
			sun.position
				.copy(sun.target.position)
				.addScaledVector(direction, 14);
			sun.intensity = 4 * uniforms.beam.value;
			// Skylight already falls with solar elevation. Suppress the shared
			// indoor fill at night without multiplying dusk illumination twice.
			const skyShare = w.daylight / (w.daylight + 0.10 * (1 - w.daylight));
			// Brick, foliage and ground still return a little diffuse night sky.
			// The scene hemisphere already attenuates with solar elevation.
			const nightReflectance = 0.12 - 0.045 * w.cloud;
			const outdoorLight = T.MathUtils.lerp(nightReflectance, 1, skyShare);
			skyIrradiance.value = (1 - skyShare) * (0.24 - 0.085 * w.cloud) / outdoorLight;
			for (const [material, colour] of outdoorColours)
				material.color.copy(colour).multiplyScalar(outdoorLight);
			lawn.color
				.set(w.kind === 'snow' ? 0xe6e8e4 : 0xffffff)
				.multiplyScalar(outdoorLight);
			if (lawn.vertexColors !== (w.kind !== 'snow')) {
				lawn.vertexColors = w.kind !== 'snow';
				lawn.needsUpdate = true;
			}
			foliage.count = Math.round(foliage.instanceMatrix.count * (1 - w.winter));
			fallen.count = Math.round(fallen.instanceMatrix.count * w.fallenLeafCover);
			foliage.visible = foliage.count > 0;
			fallen.visible = fallen.count > 0;
			leaves.color
				.lerpColors(green, russet, w.autumn)
				.multiplyScalar(outdoorLight);
			fog.color.setRGB(
				0.001 + w.daylight * 0.56,
				0.002 + w.daylight * 0.65,
				0.004 + w.daylight * 0.71
			);
			fog.far = 76 - w.mist * 43 - w.wet * 13;
			const key = [
				Math.floor(date.getTime() / 900000),
				w.zone,
				w.season,
				w.latitude,
				w.longitude,
				w.kind,
				w.daylight,
				w.cloud,
			].join('/');
			if (refreshProbe && previousProbe !== key) {
				probeSun.position.copy(direction);
				probeSun.intensity = sun.intensity;
				probeSun.color.copy(sun.color);
				probeSky.color.copy(skyLight.color);
				probeSky.groundColor.copy(skyLight.groundColor);
				probeSky.intensity = skyLight.intensity;
				probeScene.add(garden);
				try {
					probe.update(renderer, probeScene);
				} finally {
					scene.add(garden);
				}
				scene.environment = target.texture;
				previousProbe = key;
			}
		},
	};
}
