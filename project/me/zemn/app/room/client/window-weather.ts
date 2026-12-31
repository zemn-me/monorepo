import { prepareReflection } from './prepare-view.js';
import { libraryPoint, mainStair, storey, toStudy } from './country-house-plan.js';
import { seededRandom } from '#root/ts/math/random/seeded.js';
import { cullGardenForViewer } from './garden-visibility.js';
import { captureReflectionFace } from './cube-reflection.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { reflectionCentre, windowSill, windowHead } from './room-dimensions.js';
import { createEstateRain } from './estate-rain.js';
import { createSillRain } from './sill-rain.js';
import type { Wind } from './wind.js';
import type { buildSashWindow } from './sash-window.js';
import type { Climate, LocalEnvironment } from './weather.js';
import * as T from 'three';
import type { SceneWorkshop } from './scene-workshop.js';
import { type GardenSurfaces, type GardenSpecimens, buildGarden } from './garden.js';
import { studyClimate } from './weather.js';
import { createHouseRain, createWindowRain } from './window-rain.js';

const coolWindowSky = new T.Color(0xdceaff);
// Relative optical depths at representative red, green and blue wavelengths
// (680, 550 and 450 nm). Precompute the wavelength terms; only air mass
// and simulated aerosol loading vary with the weather.
function extinction(wavelength:number) {
	const ratio=550/wavelength;
	return {rayleigh:0.1*ratio**4, aerosol:ratio**1.3};
}
const red=extinction(680), green=extinction(550), blue=extinction(450);

export function directSunColour(target:T.Color, vertical:number, mist:number) {
	const sine=T.MathUtils.clamp(vertical,0,1);
	const elevation=Math.asin(sine)*180/Math.PI;
	// Kasten & Young (1989) relative optical air mass, finite at the horizon.
	const airMass=1/(sine+0.50572*(6.07995+elevation)**-1.6364);
	const aerosolDepth=0.04+0.16*T.MathUtils.clamp(mist,0,1);
	// Beer–Lambert transmittance relative to red, in linear RGB. The
	// existing direct-light intensity handles brightness and cloud cover.
	const transmission=(band:typeof red)=>Math.exp(-airMass*(
		band.rayleigh-red.rayleigh+aerosolDepth*(band.aerosol-red.aerosol)));
	return target.setRGB(1,transmission(green),transmission(blue));
}

// The horizon glow is a broad source, still visible for a while after
// the direct beam drops below the sill. Cloud scatters it across the sky.
function lightAperture(light: T.RectAreaLight, horizonBearing: T.Vector3, sun: T.Vector3, weather: Climate, sunlight:T.Color) {
	const horizontal = Math.hypot(sun.x,sun.z);
	const facing = horizontal ? horizonBearing.dot(sun)/horizontal : 0;
	const toward = (1+facing)*0.5;
	const twilight = weather.twilight * (1-0.80*weather.cloud);
	const glow = twilight * (0.12+0.80*toward*toward);
	light.color.copy(coolWindowSky).lerp(sunlight,glow);
	light.intensity = weather.daylight*(5.5+2*weather.cloud) * (1+twilight*(2.8*toward*toward-0.45));
}

export function windowReflection(opening: { x: number; z: number; yaw: number }) {
	const normal = new T.Vector3(Math.sin(opening.yaw), 0, Math.cos(opening.yaw));
	const camera = new T.PerspectiveCamera(100, 4 / 3, 0.04, 30);
	camera.position.set(opening.x, 1.8, opening.z).addScaledVector(normal, 0.07);
	camera.lookAt(camera.position.clone().add(normal));
	const target = new T.WebGLRenderTarget(1024, 768, { type: T.HalfFloatType });
	return { camera, normal, target };
}

export function buildWindowWeather(
	workshop: SceneWorkshop,
	renderer: T.WebGLRenderer,
	lights: readonly [T.Light, T.Light, T.Light, T.Light],
	setWeatherInstruments: (climate: Climate) => void,
	sun: T.DirectionalLight,
	skyLight: T.HemisphereLight,
	skyColour: T.Color,
	windows: readonly ReturnType<typeof buildSashWindow>[],
	targets: T.Object3D[],
	orchardSpecimen: GardenSpecimens,
	gardenSurfaces: GardenSurfaces
) {
	const { scene } = workshop;
	// The sky subtends a different solid angle at each work surface. The
	// luminous rectangles fill the clear openings between the curtain edges.
	RectAreaLightUniformsLib.init();
	const apertures = windows.map(({opening}) => {
		const light = new T.RectAreaLight(0xdceaff,0,opening.width,windowHead-windowSill);
		light.position.set(opening.x, (windowHead+windowSill)/2, opening.z);
		light.rotation.y = Math.PI + opening.yaw;
		scene.add(light);
		return light;
	});
	const horizonBearings = windows.map(({opening})=>new T.Vector3(-Math.sin(opening.yaw),0,-Math.cos(opening.yaw)));
	const glassWidth = windows.reduce((sum,{opening})=>sum+opening.width,0);
	// Brass and polished hide reflect the lit furniture around them. The
	// exterior probe belongs to the sash and cannot describe the room interior.
	const roomReflection = new T.WebGLCubeRenderTarget(128, {type: T.HalfFloatType});
	const roomProbe = new T.CubeCamera(0.10, 55, roomReflection);
	const houseReflection=new T.WebGLCubeRenderTarget(128,{type:T.HalfFloatType});
	const houseProbe=new T.CubeCamera(0.1,55,houseReflection);
	const studyProbe=new T.Vector3(reflectionCentre.x,reflectionCentre.y,reflectionCentre.z);
	const stair=libraryPoint(mainStair.west+mainStair.width/2,mainStair.turn);
	const landing=toStudy(stair.x,stair.z);
	houseProbe.position.set(landing.x,1.61-storey,landing.z);
	roomProbe.position.copy(studyProbe);
	const snowGeometries: T.BufferGeometry[] = [];
	function snowflakes({ opening }: (typeof windows)[number], index: number) {
		const random = seededRandom(131 + 71 * index);
		const count = 240, width = opening.width + 3, height = 4, depth = 3.8;
		const positions = new Float32Array(count * 3);
		const speeds = new Float32Array(count);
		for (let i = 0; i < count; i++) {
			positions[3*i] = (random() - 0.5) * width;
			positions[3*i+1] = random() * height;
			positions[3*i+2] = -0.3 - random() * depth;
			speeds[i] = 0.35 + random() * 0.65;
		}
		// Keep one trajectory array. Rotating the GPU buffers lets a queued
		// WebGL draw finish reading a previous frame while this one uploads.
		const buffers = Array.from({ length: 3 }, () => {
			const geometry = new T.BufferGeometry();
			geometry.setAttribute('position', new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage));
			return geometry;
		});
		snowGeometries.push(...buffers);
		let slot = 0;
		const material = new T.PointsMaterial({
			size: 0.011, color: 0xffffff, transparent: true, depthWrite: false,
			map: workshop.surface(32, 32, (c) => {
				const flake = c.createRadialGradient(16,16,0,16,16,15);
				flake.addColorStop(0, 'white');
				flake.addColorStop(1, 'rgba(255,255,255,0)');
				c.fillStyle = flake;
				c.fillRect(0,0,32,32);
			}).texture,
		});
		const flakes = new T.Points(buffers[slot]!, material);
		flakes.position.set(opening.x, 0, opening.z);
		flakes.rotation.y = opening.yaw;
		flakes.visible = false;
		scene.add(flakes);
		const cos = Math.cos(opening.yaw), sin = Math.sin(opening.yaw);
		return (now: number, dt: number, wind: Wind, w: Climate) => {
			flakes.visible = w.kind === 'snow';
			if (!flakes.visible) return;
			material.opacity = 0.08 + w.daylight * 0.84;
			const along = wind.x * cos - wind.z * sin, inward = wind.x * sin + wind.z * cos;
			for (let i = 0; i < count; i++) {
				const k = i * 3;
				positions[k] = T.MathUtils.euclideanModulo(positions[k]! + width/2
					+ dt * (0.5 * along + 0.16 * Math.sin(now*0.0016 + i)), width) - width/2;
				positions[k+1] = T.MathUtils.euclideanModulo(positions[k+1]! - dt * speeds[i]!, height);
				positions[k+2] = -0.3 - T.MathUtils.euclideanModulo(-0.3 - positions[k+2]! - dt * 0.5 * inward, depth);
			}
			slot = (slot + 1) % buffers.length;
			const next = buffers[slot]!;
			// Share the first rendered field's culling bound across all slots.
			next.boundingSphere = flakes.geometry.boundingSphere;
			flakes.geometry = next;
			next.getAttribute('position').needsUpdate = true;
		};
	}
	const snow = windows.map(snowflakes);
	// Each sash has a room-facing view at its installed position.
	const probes = windows.map(({ opening }) => windowReflection(opening));
	const garden = buildGarden(scene, orchardSpecimen, gardenSurfaces);
	scene.environment=garden.firstBounce;
	const rain = windows.flatMap((window, index) => {
		const { target, camera, normal } = probes[index]!;
		// The separate casements keep the same 30 Hz physical step. Offset
		// their phases so their collision work and uploads are spread out.
		return window.lights.map((light, pane) =>
			createWindowRain(
				light, garden.target.texture, target.texture,
				camera.position, normal, targets, (pane + 0.5 * index) / window.lights.length
			)
		);
	});
	const houseRain=createHouseRain(garden.rainGlazing,garden.target.texture,houseReflection.texture);
	scene.add(houseRain.group);
	const captureCount = 6 + probes.length;
	let reflectionKey = '', nextProbeCheck = 0, nextFace = captureCount;
	let houseKey='', houseFace=6, lastCapture=-Infinity, capturedLastFrame=false;
	function updateHouseReflection() {
		if(houseKey!==reflectionKey) {
			houseKey=reflectionKey;
			houseFace=0;
		}
		if(houseFace>=6) return false;
		// Never sample the house cube while rendering one of its faces.
		houseRain.group.visible=false;
		try { captureReflectionFace(renderer,scene,houseProbe,houseFace++); }
		finally { houseRain.group.visible=true; }
		if(houseFace===6) garden.setHouseReflection(houseReflection.texture);
		return true;
	}
	function updateRoomReflection(now: number, initial = false) {
		if (nextFace === captureCount) {
			if ((!initial && transition.moving) || now < nextProbeCheck) return;
			nextProbeCheck = now + 250;
			// Refresh fixed architectural probes when their illumination changes.
			const state = [Math.round(diffuseSky * 30), ...apertures.map(light => Math.round(light.width * 12)),
				...windows.flatMap(window => window.lights.map(light => Math.round(light.hinge.rotation.y * 4))),
				...lights.map(light => Math.round(light.intensity * 10)),
				Math.round(transition.sun.x * 20), Math.round(transition.sun.z * 20)].join('/');
			if (state === reflectionKey) {
				return garden.objects.userData.houseVisible && updateHouseReflection();
			}
			reflectionKey = state;
			nextFace = 0;
		}
		// Spread the six views across animation frames. Standard materials
		// keep their previous filtered reflection until the cube is complete.
		if (nextFace < 6) {
			const environment = scene.environment;
			scene.environment = garden.firstBounce;
			try {
				captureReflectionFace(renderer, scene, roomProbe, nextFace);
			} finally {
				scene.environment = environment;
			}
			if (++nextFace === 6) scene.environment=roomReflection.texture;
			return true;
		}
		const probe = probes[nextFace - 6]!;
		const target = renderer.getRenderTarget(), face = renderer.getActiveCubeFace();
		const mip = renderer.getActiveMipmapLevel(), xr = renderer.xr.enabled;
		try {
			// Capture first-bounce radiance. Keep the iron, leading and view
			// outdoors in the adjacent opening, and avoid sampling our target.
			for (const pane of rain) pane.setGlazingVisible(false);
			renderer.xr.enabled = false;
			renderer.setRenderTarget(probe.target);
			renderer.render(scene, probe.camera);
		} finally {
			renderer.setRenderTarget(target, face, mip);
			renderer.xr.enabled = xr;
			for (const pane of rain) pane.setGlazingVisible(true);
		}
		nextFace++;
		return true;
	}
	function primeReflection(now: number) {
		for (let face = 0; face < captureCount; face++) updateRoomReflection(now, true);
	}
	const estateRain = createEstateRain(garden.estatePower);
	scene.add(estateRain.mesh);
	// The regular rain meshes can be empty at startup. Submit one bead
	// of each optical material during the screen and reflection survey.
	const studyDrops=rain[0]?.drops;
	const houseDrop=houseRain.surveySample();
	const samples=new T.Group();
	samples.visible=false;
	if(studyDrops) samples.add(new T.InstancedMesh(studyDrops.geometry,studyDrops.material,1));
	if(houseDrop) samples.add(houseDrop);
	scene.add(samples);
	for(const sample of [...samples.children,estateRain.mesh]) sample.userData.rainSurvey=true;
	const sillRain = windows.map(window => createSillRain(window));
	const { transition } = garden;
	let climate: Climate, climateDate: Date;
	let progress = 1;
	function updateClimate(
		date: Date,
		environment: LocalEnvironment,
		now: number,
		time: Parameters<typeof studyClimate.state>[2],
		sky: Parameters<typeof studyClimate.state>[3],
		season: Parameters<typeof studyClimate.state>[4] = 'Local',
		deferFirstProbe=false
	) {
		climate = studyClimate.state(date, environment, time, sky, season);
		climateDate = date;
		transition.set(climate, now);
		scene.userData.climate = climate;
		if (!transition.moving) applyClimate(deferFirstProbe);
	}
	let diffuseSky = skyLight.intensity, uncovered = 1;
	function applyClimate(deferFirstProbe=false) {
		const w = transition.current;
		setWeatherInstruments(w);
		directSunColour(sun.color,transition.sun.y,w.mist);
		apertures.forEach((light,i)=>lightAperture(light,horizonBearings[i]!,transition.sun,w,sun.color));
		// The hemisphere light represents diffuse sky through the window.
		diffuseSky = 0.14 + w.daylight * (0.52 + 0.34 * w.cloud);
		garden.setWindowLight(skyLight, diffuseSky, uncovered);
		skyColour.setRGB(
			0.001 + 0.22 * w.daylight,
			0.0015 + 0.27 * w.daylight,
			0.003 + 0.34 * w.daylight
		);
		scene.environmentIntensity = 1;
		garden.update(climateDate, renderer, sun, skyLight, !transition.moving,deferFirstProbe);
	}
	function falling(now: number, elapsed: number, wind: Wind, studyEffects: boolean, eye:T.Vector3) {
		const w = transition.current;
		garden.sway(now, wind);
		estateRain.update(now,elapsed,wind,w);
		houseRain.update(garden.objects.userData.houseVisible ? eye : undefined,elapsed,w,wind);
		if (!studyEffects) return;
		const lamp = Math.min(1, lights.reduce((sum, light) => sum + light.intensity, 0));
		for (const update of sillRain) update(elapsed, w.kind === 'rain' ? w.wet : 0, w.daylight, lamp, wind);
		for (const pane of rain) pane.update(elapsed, transition.current, wind);
		for (const update of snow) update(now, Math.min(elapsed, 0.1), wind, w);
	}
	return {
		updateClimate,
		primeReflection,
		async prepareStudyReflections(now: number, yieldToBrowser: () => Promise<void>, prepareEntrance?: () => Promise<void>, onProgress?: (fraction:number)=>void, signal?:AbortSignal) {
			const units=1+6+probes.length+1; // garden, cube faces, sash views, screen programs
			let completed=0;
			const finished=()=>onProgress?.(++completed/units);
			if(signal) await garden.prepareGardenReflection(renderer,signal);
			while (garden.advanceReflection(renderer)) await yieldToBrowser();
			finished();
			async function capture(count:number) {
				for(let face=0;face<count;face++){
					updateRoomReflection(now,true);
					finished();
					await yieldToBrowser();
				}
			}
			// The sixth cube face installs the final environment map. Link the
			// screen programs while the two sash cameras finish their renders.
			if(signal) {
				const environment=scene.environment;
				try {
					scene.environment=garden.firstBounce;
					await prepareReflection(renderer,scene,roomProbe,signal);
				} finally { scene.environment=environment; }
			}
			await capture(6);
			await Promise.all([Promise.resolve(prepareEntrance?.()).then(finished),capture(probes.length)]);
		},
		restoreLighting(now: number) {
			garden.restoreLighting(renderer);
			houseKey='';
			houseFace=0;
			reflectionKey = '';
			nextProbeCheck = -Infinity;
			nextFace = captureCount;
			if (climate) primeReflection(now);
		},
		advance(now: number, widths: readonly number[]) {
			const previousUncovered = uncovered;
			uncovered = widths.reduce((sum, width) => sum + width, 0) / glassWidth;
			if (transition.moving) {
				progress = transition.sample(now);
				applyClimate();
			} else if (uncovered !== previousUncovered) {
				garden.setWindowLight(skyLight, diffuseSky, uncovered);
			}
			apertures.forEach((light,i)=>{light.width=Math.max(0.001,widths[i]!);});
			garden.advanceSky(now);
			// A clock change can invalidate the garden, study and both sashes
			// together. Space the offscreen passes by wall time as well as
			// frames. Two callbacks can be just 7 ms apart on a fast GPU,
			// too short to drain a busy view of the hall and a reflection.
			capturedLastFrame = !capturedLastFrame && now-lastCapture>=60 &&
				(garden.advanceReflection(renderer) || !!updateRoomReflection(now));
			if(capturedLastFrame) lastCapture=now;
			return transition.current;
		},
		falling,
		cullGardenForViewer(viewer: T.Camera) {
			const studyVisible=cullGardenForViewer(renderer, scene, garden.objects, viewer, () => sun.shadow.needsUpdate || garden.sunShadow.needsUpdate ||
				lights.some(light => (light instanceof T.SpotLight || light instanceof T.PointLight) && light.shadow.needsUpdate),garden.probeScene);
			return Object.assign(() => garden.sunShadow.needsUpdate || studyVisible(),{registerInterior:studyVisible.registerInterior});
		},
		snowGeometries,
		gardenShadow: garden.sunShadow,
		solarGlare:garden.glare,
		exterior: garden.target,
		probeScene: garden.probeScene,
		prepareExteriorDetails:garden.prepareExteriorDetails,
		firstBounce:garden.firstBounce,
		ground: garden.groundTarget,
		setPassage: garden.setPassage,
		prepareFurnishings:garden.prepareFurnishings,
		prepareHouseReflection:(signal:AbortSignal)=>prepareReflection(renderer,scene,houseProbe,signal),
		advanceHouseReflection:updateHouseReflection,
		invalidateHouseReflection:()=>{houseFace=0;},
		advanceTrain: garden.advanceTrain,
		terrainHeight: garden.terrainHeight,
		fires:garden.fires,advanceFireSmoke:garden.advanceFireSmoke,
		birdPerches: garden.birdPerches,
		acousticRooms:garden.acousticRooms,wallLoss:garden.wallLoss,
		surfaceAt: garden.surfaceAt,
		floorSurfaceAt: garden.floorSurfaceAt,
		houseReflection,
		fixturePower:garden.fixturePower,
		// Study curtains modulate its local fill, not the outdoor sky.
		get outdoorSky() { return diffuseSky; },
		apertureLighting:garden.apertureLighting,
		reflections: [roomReflection, ...probes.map(probe => probe.target)],
		get progress() {
			return progress;
		},
		get climate() {
			return climate;
		},
	};
}
